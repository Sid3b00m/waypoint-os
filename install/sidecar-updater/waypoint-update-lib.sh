#!/bin/bash
# Waypoint OS updater: helpers for installing a release from GitHub (sourced by update-watcher.sh;
# also sourced by install/sidecar-updater/tests). Everything comes from one place: the source
# archive of a version tag of the public repository below. Nothing is pulled from other projects'
# registries.

# shellcheck disable=SC2034  # used by update-watcher.sh, which sources this file
WP_REPO="Sid3b00m/waypoint-os"
WP_ADMIN_IMAGE="localhost/waypoint-os-admin"
WP_UPDATER_IMAGE="localhost/waypoint-os-sidecar-updater"
WP_DISK_IMAGE="localhost/waypoint-os-disk-collector"
WP_MAX_DOWNLOAD="300M"

# Version tags only: v1.2.3, 1.2.3, v1.2.3-rc.1 (matches SAFE_VERSION_TAG in the admin app).
wp_valid_tag() {
    [[ $1 =~ ^v?[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(-[0-9A-Za-z][0-9A-Za-z.-]{0,40})?$ ]]
}

wp_tarball_url() {
    wp_valid_tag "$1" || return 1
    echo "https://github.com/${WP_REPO}/archive/refs/tags/$1.tar.gz"
}

# wp_download <tag> <out file>: HTTPS only, follows GitHub's redirect to codeload.github.com.
wp_download() {
    local url
    url=$(wp_tarball_url "$1") || { echo "not a version tag: $1" >&2; return 1; }
    curl -fsSL --proto '=https' --proto-redir '=https' --max-redirs 5 --retry 3 --retry-delay 5 \
        --connect-timeout 20 --max-filesize "$WP_MAX_DOWNLOAD" -o "$2" "$url"
}

# wp_unpack <tarball> <dir>: refuses absolute paths, "..", and links; prints the source root.
wp_unpack() {
    local tgz=$1 dir=$2 top
    mkdir -p "$dir"
    if tar -tzf "$tgz" | grep -Eq '^/|(^|/)\.\.(/|$)'; then
        echo "archive contains unsafe paths" >&2; return 1
    fi
    tar -xzf "$tgz" -C "$dir" --no-same-owner --no-same-permissions || return 1
    top=$(find "$dir" -mindepth 1 -maxdepth 1 -type d | head -n 2)
    [[ -n $top && $(printf '%s\n' "$top" | wc -l) -eq 1 ]] || { echo "unexpected archive layout" >&2; return 1; }
    echo "$top"
}

# wp_check_tree <src> <tag>: the files the update needs; prints the version from package.json.
wp_check_tree() {
    local src=$1 tag=$2 f ver
    for f in Dockerfile package.json admin/package.json install/sidecar-updater/Dockerfile \
             install/sidecar-disk-collector/Dockerfile; do
        [[ -f $src/$f ]] || { echo "missing $f in the release source" >&2; return 1; }
    done
    ver=$(jq -r '.version // empty' "$src/package.json" 2>/dev/null)
    [[ -n $ver ]] || ver=${tag#v}
    if [[ $ver != "${tag#v}" ]]; then
        echo "note: package.json says $ver, tag is $tag; using the tag" >&2
    fi
    echo "${tag#v}"
}

# wp_get_service_image <compose> <service>
wp_get_service_image() {
    awk -v svc="$2" '
        /^  [A-Za-z0-9_-]+:[[:space:]]*$/ { cur = $1; sub(":", "", cur); next }
        /^[^ #]/ { cur = "" }
        cur == svc && $1 == "image:" { print $2; exit }
    ' "$1"
}

# wp_set_service_image <compose> <service> <image>: set image:, and pull_policy: never (a locally
# built image must never be pulled). Keeps comments and every other line as they are.
wp_set_service_image() {
    local compose=$1 svc=$2 img=$3 tmp
    tmp=$(mktemp "${compose}.XXXXXX") || return 1
    awk -v svc="$svc" -v img="$img" '
        function flush() { if (cur == svc && !pp && ind != "") print ind "pull_policy: never  # built on this machine by the updater"; }
        /^  [A-Za-z0-9_-]+:[[:space:]]*$/ { flush(); cur = $1; sub(":", "", cur); pp = 0; ind = ""; print; next }
        /^[^ #]/ { flush(); cur = ""; print; next }
        cur == svc && $1 == "image:" {
            match($0, /^ */); ind = substr($0, 1, RLENGTH); print ind "image: " img; done = 1; next }
        cur == svc && $1 == "pull_policy:" {
            match($0, /^ */); print substr($0, 1, RLENGTH) "pull_policy: never  # built on this machine by the updater"; pp = 1; next }
        { print }
        END { flush(); if (!done) exit 3 }
    ' "$compose" > "$tmp" || { rm -f "$tmp"; return 1; }
    cat "$tmp" > "$compose" && rm -f "$tmp"
}

# wp_stage_host_files <src> <stage dir> <tag> <timestamp>: appliance-owned files from the ISO overlay
# for the host helper (nomad-update-host) to install. Never user config such as nomad.conf values.
wp_stage_host_files() {
    local src=$1 st=$2 tag=$3 ts=$4 p
    rm -rf "$st"; mkdir -p "$st/root"
    for p in usr/lib/nomad usr/lib/systemd/system usr/lib/tmpfiles.d etc/NetworkManager etc/modprobe.d; do
        [[ -d $src/iso/overlay/$p ]] || continue
        mkdir -p "$st/root/$p"
        cp -R "$src/iso/overlay/$p/." "$st/root/$p/"
    done
    # live-session / installer-only files do not belong on an installed machine
    rm -f "$st"/root/usr/lib/nomad/{nomad-autoinstall,nomad-live-session,calamares-session,nomad-target-finalize} \
          "$st"/root/usr/lib/systemd/system/nomad-live.service
    if [[ -d $src/iso/hwdetect ]]; then
        mkdir -p "$st/root/usr/lib/nomad/hwdetect"
        cp -R "$src/iso/hwdetect/." "$st/root/usr/lib/nomad/hwdetect/"
        rm -rf "$st/root/usr/lib/nomad/hwdetect/tests"
    fi
    find "$st/root" -name __pycache__ -prune -exec rm -rf {} +
    find "$st/root" -type l -delete
    [[ -f $src/iso/overlay/etc/nomad/nomad.conf ]] && cp "$src/iso/overlay/etc/nomad/nomad.conf" "$st/nomad.conf.defaults"
    printf '{"tag": "%s", "timestamp": "%s"}\n' "$tag" "$ts" > "$st/request.json"
}
