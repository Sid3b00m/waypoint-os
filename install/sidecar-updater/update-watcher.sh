#!/bin/bash

# Waypoint OS Update Sidecar - polls for update requests from the Command Center and installs the
# requested release from GitHub (see waypoint-update-lib.sh).

# shellcheck source=waypoint-update-lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/waypoint-update-lib.sh"

SHARED_DIR="${SHARED_DIR:-/shared}"
REQUEST_FILE="${SHARED_DIR}/update-request"
STATUS_FILE="${SHARED_DIR}/update-status"
LOG_FILE="${SHARED_DIR}/update-log"
COMPOSE_FILE="${COMPOSE_FILE:-/opt/project-nomad/compose.yml}"
# Host-side mounts (see management_compose.yaml and the ISO compose template)
BACKUPS_DIR="${BACKUPS_DIR:-/backups}"
HOST_UPDATE_DIR="${HOST_UPDATE_DIR:-/host-update}"
COMPOSE_PROJECT_NAME="project-nomad"

log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" | tee -a "$LOG_FILE"
}

write_status() {
    local stage="$1"
    local progress="$2"
    local message="$3"
    
    cat > "$STATUS_FILE" <<EOF
{
  "stage": "$stage",
  "progress": $progress,
  "message": "$message",
  "timestamp": "$(date -Iseconds)"
}
EOF
}

# Where backups go: /backups is the host's /var/backups/waypoint-update (compose mount); without
# that mount they stay next to compose.yml.
backup_root() {
    if [ -d "$BACKUPS_DIR" ] && [ -w "$BACKUPS_DIR" ]; then echo "$BACKUPS_DIR"; else echo "$(dirname "$COMPOSE_FILE")/backups/waypoint-update"; fi
}

wait_admin_healthy() { # <expected version> <timeout s>
    local want=$1 limit=$2 waited=0 health ver
    while [ "$waited" -lt "$limit" ]; do
        health=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' nomad_admin 2>/dev/null || true)
        if [ "$health" = "healthy" ]; then
            ver=$(docker exec nomad_admin cat /app/version.json 2>/dev/null | jq -r '.version // empty' 2>/dev/null || true)
            if [ -z "$want" ] || [ "$ver" = "$want" ]; then return 0; fi
            log "  Command Center is healthy but reports version '${ver}' (expected ${want})"
            return 1
        fi
        sleep 5; waited=$((waited + 5))
    done
    log "  Command Center not healthy after ${limit}s (last state: ${health:-unknown})"
    return 1
}

rollback() { # <backup dir>
    local bk=$1
    write_status "rolling-back" 90 "New version did not start; restoring the previous one..."
    log "Rolling back: restoring ${bk}/compose.yml"
    cp -a "${bk}/compose.yml" "$COMPOSE_FILE" >> "$LOG_FILE" 2>&1 || { log "ERROR: could not restore compose.yml"; return 1; }
    docker compose -p "$COMPOSE_PROJECT_NAME" -f "$COMPOSE_FILE" up -d --no-deps admin disk-collector >> "$LOG_FILE" 2>&1
    if wait_admin_healthy "" 300; then log "Previous version is running again"; return 0; fi
    log "ERROR: previous version did not come back healthy either; see docker logs nomad_admin"
    return 1
}

# Install a Waypoint OS release from GitHub: download the source of the tag, back up, build the
# images on this machine, switch, verify, roll back if the new Command Center does not come up.
perform_update() {
    local target_tag="$1" ts bk work tgz src ver cur_admin staged=0

    : > "$LOG_FILE"
    log "Update request received - target: GitHub ${WP_REPO} tag ${target_tag}"
    write_status "starting" 0 "Preparing the update to ${target_tag}"

    if ! wp_valid_tag "$target_tag"; then
        log "ERROR: '${target_tag}' is not a version tag; refusing"
        write_status "error" 0 "Not a version tag: ${target_tag}"
        return 1
    fi

    ts=$(date +%Y%m%d-%H%M%S)
    bk="$(backup_root)/${ts}"
    if ! mkdir -p "$bk" || ! cp -a "$COMPOSE_FILE" "$bk/compose.yml"; then
        log "ERROR: could not write the backup to ${bk}"
        write_status "error" 0 "Could not create the backup - nothing was changed"
        return 1
    fi
    for svc in admin updater disk-collector; do
        echo "$svc $(wp_get_service_image "$COMPOSE_FILE" "$svc")" >> "$bk/images.txt"
    done
    cur_admin=$(docker inspect -f '{{.Image}}' nomad_admin 2>/dev/null || true)
    if [ -n "$cur_admin" ] && docker image tag "$cur_admin" "${WP_ADMIN_IMAGE}:rollback-${ts}" >> "$LOG_FILE" 2>&1; then
        echo "admin-image ${WP_ADMIN_IMAGE}:rollback-${ts}" >> "$bk/images.txt"
    fi
    log "Backup: ${bk} (compose.yml, image list; previous Command Center image kept as ${WP_ADMIN_IMAGE}:rollback-${ts})"

    write_status "downloading" 10 "Downloading ${target_tag} from GitHub..."
    work=$(mktemp -d /tmp/waypoint-update.XXXXXX)
    tgz="$work/source.tar.gz"
    log "Downloading $(wp_tarball_url "$target_tag")"
    if ! wp_download "$target_tag" "$tgz" >> "$LOG_FILE" 2>&1; then
        log "ERROR: download from GitHub failed (no internet, or the tag does not exist)"
        write_status "error" 0 "Could not download ${target_tag} from GitHub - nothing was changed"
        rm -rf "$work"; return 1
    fi
    if ! src=$(wp_unpack "$tgz" "$work/src" 2>> "$LOG_FILE") || ! ver=$(wp_check_tree "$src" "$target_tag" 2>> "$LOG_FILE"); then
        log "ERROR: the downloaded archive is not a usable Waypoint OS source tree"
        write_status "error" 0 "The download from GitHub was not usable - nothing was changed"
        rm -rf "$work"; return 1
    fi
    log "Source of ${target_tag} unpacked (version ${ver})"

    write_status "building" 25 "Building the Command Center ${ver} on this machine (this can take 10-20 minutes)..."
    PRE_UPDATE_IMAGE_IDS=$(snapshot_managed_image_ids)
    if ! docker build -t "${WP_ADMIN_IMAGE}:${ver}" --build-arg VERSION="${ver}" --build-arg VCS_REF="${target_tag}" \
            --build-arg BUILD_DATE="$(date -u +%Y-%m-%dT%H:%M:%SZ)" -f "$src/Dockerfile" "$src" >> "$LOG_FILE" 2>&1; then
        log "ERROR: building the Command Center image failed"
        write_status "error" 0 "Building ${target_tag} failed - nothing was changed (see logs)"
        rm -rf "$work"; return 1
    fi
    write_status "building" 60 "Building the helper containers..."
    if ! docker build -t "${WP_DISK_IMAGE}:${ver}" "$src/install/sidecar-disk-collector" >> "$LOG_FILE" 2>&1 ||
       ! docker build -t "${WP_UPDATER_IMAGE}:${ver}" "$src/install/sidecar-updater" >> "$LOG_FILE" 2>&1; then
        log "ERROR: building the helper images failed"
        write_status "error" 0 "Building ${target_tag} failed - nothing was changed (see logs)"
        rm -rf "$work"; return 1
    fi

    # Host files (Waypoint OS ISO installs only): staged here, installed by nomad-update-host on the host,
    # which backs up every file it replaces to /var/backups/waypoint-update/<time>/files.
    if [ -d "$HOST_UPDATE_DIR" ]; then
        if wp_stage_host_files "$src" "$HOST_UPDATE_DIR/staged" "$target_tag" "$ts" >> "$LOG_FILE" 2>&1; then
            staged=1; log "Host files staged for nomad-update-host"
        else
            log "WARNING: could not stage host files; the containers are still updated"
        fi
    fi
    rm -rf "$work"

    write_status "applying" 75 "Switching to ${ver}..."
    if ! wp_set_service_image "$COMPOSE_FILE" admin "${WP_ADMIN_IMAGE}:${ver}" ||
       ! wp_set_service_image "$COMPOSE_FILE" disk-collector "${WP_DISK_IMAGE}:${ver}" ||
       ! wp_set_service_image "$COMPOSE_FILE" updater "${WP_UPDATER_IMAGE}:${ver}"; then
        log "ERROR: could not edit compose.yml; restoring it"
        cp -a "$bk/compose.yml" "$COMPOSE_FILE"
        write_status "error" 0 "Could not switch versions - nothing was changed"
        return 1
    fi
    # The updater itself switches at the next stack start (it cannot replace its own container mid-run).
    if ! docker compose -p "$COMPOSE_PROJECT_NAME" -f "$COMPOSE_FILE" up -d --no-deps admin disk-collector >> "$LOG_FILE" 2>&1; then
        log "ERROR: starting the new containers failed"
        rollback "$bk"
        write_status "error" 0 "Update to ${target_tag} failed and was rolled back (see logs)"
        return 1
    fi

    write_status "verifying" 85 "Waiting for the new Command Center to start..."
    if ! wait_admin_healthy "$ver" 600; then
        rollback "$bk"
        write_status "error" 0 "Update to ${target_tag} failed and was rolled back (see logs)"
        return 1
    fi
    log "Command Center ${ver} is up"

    if [ "$staged" = 1 ]; then
        write_status "host-files" 92 "Installing system files..."
        touch "$HOST_UPDATE_DIR"/apply-request
        local waited=0 state=""
        while [ "$waited" -lt 180 ]; do
            state=$(jq -r --arg t "$target_tag" 'select(.tag == $t) | .state' "$HOST_UPDATE_DIR"/host-state.json 2>/dev/null || true)
            [ "$state" = "done" ] || [ "$state" = "failed" ] && break
            sleep 3; waited=$((waited + 3))
        done
        case "$state" in
            done) log "System files installed: $(jq -r '.message // ""' "$HOST_UPDATE_DIR"/host-state.json 2>/dev/null)" ;;
            failed) log "WARNING: system files were not installed: $(jq -r '.message // ""' "$HOST_UPDATE_DIR"/host-state.json 2>/dev/null)" ;;
            *) log "WARNING: the host did not pick up the system files within 3 minutes (they stay staged; nomad-update-host.path applies them)" ;;
        esac
    fi

    prune_old_images "${WP_ADMIN_IMAGE}:rollback-${ts}"

    write_status "complete" 100 "Updated to ${target_tag}. Backup: /var/backups/waypoint-update/${ts}"
    log "Update to ${target_tag} complete"
    return 0
}

# Record the full image IDs currently backing our compose-managed repositories
# BEFORE we pull. After the pull, the old digests of moving tags (e.g. :latest)
# become dangling <none> images; knowing their IDs lets the cleanup target only
# Waypoint's own images and leave every other app's dangling images on this shared
# host's Docker daemon alone. --no-trunc so IDs match `docker images` output later.
snapshot_managed_image_ids() {
    local managed_repos
    managed_repos=$(docker compose -p "$COMPOSE_PROJECT_NAME" -f "$COMPOSE_FILE" config --images 2>/dev/null \
        | sed 's/[:@].*$//' | sort -u)
    [ -z "$managed_repos" ] && return 0
    docker images --no-trunc --format '{{.Repository}} {{.ID}}' | while IFS=' ' read -r repo id; do
        echo "$managed_repos" | grep -qxF "$repo" && echo "$id"
    done | sort -u
}

# Reclaim disk left behind by updates. Every update pulls new image versions but
# never removed the old ones, so /var/lib/containerd grows unbounded across
# releases (observed 50+ GB of orphaned layers on long-running installs; issue
# #858). This runs only after a confirmed-successful recreate.
#
# Deliberately conservative for an offline-first appliance: we do NOT run
# `docker system/image prune -a`, which would delete images for installed-but-
# stopped Supply Depot / curated services and force a re-pull that fails with no
# internet. Instead we (1) drop dangling layers and (2) remove only superseded
# tags of the core services this updater manages (the images in compose.yml),
# keeping the refs now in use. Optional/offline images are never touched.
prune_old_images() {
    local keep_ref="${1:-}"
    write_status "pruning" 97 "Reclaiming disk from old images..."
    log "Pruning superseded Docker images to reclaim disk space..."

    # 1. Drop the prior image layers this update left dangling — but ONLY ours.
    #    We snapshotted the managed repos' image IDs before pulling; any of those
    #    IDs now untagged (<none>) is a superseded Waypoint image, safe to remove.
    #    We deliberately do NOT run `docker image prune`, which would also delete
    #    unrelated dangling images from other apps sharing this host's daemon.
    if [ -n "$PRE_UPDATE_IMAGE_IDS" ]; then
        local dangling_now
        dangling_now=$(docker images --no-trunc --filter 'dangling=true' --quiet | sort -u)
        while read -r id; do
            [ -z "$id" ] && continue
            echo "$dangling_now" | grep -qxF "$id" || continue   # keep unless now dangling
            log "  Removing superseded dangling layer: $id"
            # No -f: docker refuses if a container still references it, so
            # anything unexpectedly in use is safely skipped.
            docker rmi "$id" >> "$LOG_FILE" 2>&1 || log "  Skipped $id (still in use or removal failed)"
        done <<< "$PRE_UPDATE_IMAGE_IDS"
    else
        log "  No pre-update image snapshot available; skipping dangling cleanup"
    fi

    # 2. Superseded tags of compose-managed repositories only.
    local in_use_raw in_use managed_repos
    in_use_raw=$(docker compose -p "$COMPOSE_PROJECT_NAME" -f "$COMPOSE_FILE" config --images 2>/dev/null)
    # `compose config --images` emits an untagged repo as a bare name, but
    # `docker images` always reports `repo:tag`. Normalise bare refs to `:latest`
    # so the in-use check below matches (otherwise the current image, e.g. the
    # updater's own, looks superseded). Digest refs are left as-is.
    in_use=$(echo "$in_use_raw" | while read -r r; do
        [ -z "$r" ] && continue
        case "${r##*/}" in
            *:*|*@*) echo "$r" ;;
            *) echo "$r:latest" ;;
        esac
    done | sort -u)
    if [ -z "$in_use" ]; then
        log "  Could not resolve in-use images from compose; skipped targeted cleanup"
        log "Image cleanup complete"
        return 0
    fi

    # Repositories we manage = the in-use refs with the tag/digest stripped off.
    managed_repos=$(echo "$in_use" | sed 's/[:@].*$//' | sort -u)

    while IFS=' ' read -r _img_id img_ref; do
        [ -z "$img_ref" ] && continue
        local repo="${img_ref%%:*}"
        # Only touch repositories this updater manages.
        echo "$managed_repos" | grep -qxF "$repo" || continue
        # Keep any ref that is still in use by the current stack, and this update's rollback image.
        echo "$in_use" | grep -qxF "$img_ref" && continue
        [ -n "$keep_ref" ] && [ "$img_ref" = "$keep_ref" ] && continue
        log "  Removing superseded image: $img_ref"
        # No -f: docker refuses to remove an image still referenced by a
        # container, which keeps us safe against removing anything in use.
        docker rmi "$img_ref" >> "$LOG_FILE" 2>&1 || log "  Skipped $img_ref (still in use or removal failed)"
    done < <(docker images --format '{{.ID}} {{.Repository}}:{{.Tag}}' | grep -v '<none>')

    log "Image cleanup complete"
}

cleanup() {
    log "Update sidecar shutting down"
    exit 0
}

# Tests source this file with WP_UPDATER_NO_MAIN=1 to call perform_update directly.
[ "${WP_UPDATER_NO_MAIN:-}" = 1 ] && return 0

trap cleanup SIGTERM SIGINT

# Main watch loop
log "Update sidecar started - watching for update requests"
write_status "idle" 0 "Ready for update requests"

while true; do
    # Check if an update request file exists
    if [ -f "$REQUEST_FILE" ]; then
        log "Found update request file"
        
        # Read request details
        REQUEST_DATA=$(cat "$REQUEST_FILE" 2>/dev/null || echo "{}")
        log "Request data: $REQUEST_DATA"

        # Version tag to install from GitHub (the Command Center only sends version tags)
        TARGET_TAG=$(echo "$REQUEST_DATA" | jq -r '.target_tag // ""')
        log "Target tag: ${TARGET_TAG}"

        # Remove the request file to prevent re-processing
        rm -f "$REQUEST_FILE"

        if perform_update "$TARGET_TAG"; then
            log "Update completed successfully"
        else
            log "Update failed - see logs for details"
        fi
        
        sleep 5
        write_status "idle" 0 "Ready for update requests"
    fi
    
    # Sleep before next check (1 second polling)
    sleep 1
done
