#!/usr/bin/env bash
# shellcheck disable=SC1091,SC2016,SC2034,SC2163  # test checks are eval'd strings; sourced files are siblings
# Tests for the GitHub release updater (install/sidecar-updater). docker and curl are stubbed;
# nothing is downloaded or built. Run: bash install/tests/updater_github_test.sh
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); SIDECAR="$HERE/../sidecar-updater"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fails=0; pass=0
ok(){ pass=$((pass+1)); echo "ok - $1"; }
no(){ fails=$((fails+1)); echo "NOT OK - $1"; }
check(){ if eval "$2"; then ok "$1"; else no "$1"; fi; }

# --- fake release source (what GitHub's archive of tag v0.2.0 looks like) ---
R=$T/release/waypoint-os-0.2.0
mkdir -p "$R"/{admin,install/sidecar-updater,install/sidecar-disk-collector,iso/overlay/usr/lib/nomad,iso/overlay/usr/lib/systemd/system,iso/overlay/etc/nomad,iso/hwdetect/tests}
echo 'FROM scratch' > "$R/Dockerfile"; echo '{"version":"0.2.0"}' > "$R/package.json"; echo '{}' > "$R/admin/package.json"
echo 'FROM scratch' > "$R/install/sidecar-updater/Dockerfile"; echo 'FROM scratch' > "$R/install/sidecar-disk-collector/Dockerfile"
echo 'new' > "$R/iso/overlay/usr/lib/nomad/nomad-stack"; echo 'installer' > "$R/iso/overlay/usr/lib/nomad/nomad-autoinstall"
echo '[Unit]' > "$R/iso/overlay/usr/lib/systemd/system/nomad-stack.service"
echo 'NOMAD_PORT=8080' > "$R/iso/overlay/etc/nomad/nomad.conf"
echo 'x' > "$R/iso/hwdetect/nomad_hw.py"; echo 't' > "$R/iso/hwdetect/tests/test_x.py"
tar -C "$T/release" -czf "$T/v0.2.0.tar.gz" waypoint-os-0.2.0

# --- stubs ---
mkdir -p "$T/bin"
cat > "$T/bin/curl" <<'S'
#!/usr/bin/env bash
echo "curl $*" >> "$STUB_LOG"
[[ ${FAIL_DOWNLOAD:-0} == 1 ]] && exit 22
out=""; url="${@: -1}"
while [[ $# -gt 0 ]]; do [[ $1 == -o ]] && { out=$2; shift; }; shift; done
[[ $url == "https://github.com/Sid3b00m/waypoint-os/archive/refs/tags/v0.2.0.tar.gz" ]] || exit 22
cp "$FIXTURE" "$out"
S
cat > "$T/bin/docker" <<'S'
#!/usr/bin/env bash
echo "docker $*" >> "$STUB_LOG"
case "$1 $2" in
  "inspect -f") if [[ $3 == *Health* ]]; then echo healthy; else echo sha256:oldadmin; fi ;;
  "exec nomad_admin") echo "{\"version\":\"${FAKE_VERSION:-0.2.0}\"}" ;;
  "build "*|"build -t") exit "${BUILD_RC:-0}" ;;
esac
[[ $1 == build ]] && exit "${BUILD_RC:-0}"
exit 0
S
chmod +x "$T/bin/"*

compose_fixture(){ cat > "$1" <<'Y'
name: project-nomad
services:
  admin:
    image: ghcr.io/sid3b00m/waypoint-os-admin:latest
    pull_policy: always
    container_name: nomad_admin
    volumes:
      - nomad-update-shared:/app/update-shared # Shared volume
  updater:
    image: localhost/waypoint-os-sidecar-updater:1.0.0
    pull_policy: never  # preloaded
    container_name: nomad_updater
  disk-collector:
    # comment kept
    image: ghcr.io/sid3b00m/waypoint-os-disk-collector:latest
    container_name: nomad_disk_collector
volumes:
  nomad-update-shared:
    driver: local
Y
}

run_case(){ # <name> <tag> [env...]
  local name=$1 tag=$2; shift 2
  C=$T/$name; rm -rf "$C"; mkdir -p "$C"/{shared,backups,host-update}
  compose_fixture "$C/compose.yml"; cp "$C/compose.yml" "$C/compose.orig"
  echo "{\"tag\": \"$tag\", \"state\": \"done\", \"message\": \"2 file(s)\"}" > "$C/host-update/host-state.json"
  ( export PATH="$T/bin:$PATH" STUB_LOG="$C/stub.log" FIXTURE="$T/v0.2.0.tar.gz" "$@"
    export SHARED_DIR="$C/shared" COMPOSE_FILE="$C/compose.yml" BACKUPS_DIR="$C/backups" HOST_UPDATE_DIR="$C/host-update"
    WP_UPDATER_NO_MAIN=1 source "$SIDECAR/update-watcher.sh"
    perform_update "$tag" ) > "$C/out.txt" 2>&1
  echo $? > "$C/rc"
  touch "$C/stub.log"
}
stage(){ jq -r .stage "$T/$1/shared/update-status"; }

# 1. happy path
run_case ok v0.2.0
check "update succeeds" '[[ $(cat $T/ok/rc) == 0 && $(stage ok) == complete ]]'
check "downloads only the GitHub archive of the tag" 'grep -q "curl .*--proto =https .*https://github.com/Sid3b00m/waypoint-os/archive/refs/tags/v0.2.0.tar.gz" $T/ok/stub.log'
check "builds the Command Center with the release version" 'grep -q "docker build -t localhost/waypoint-os-admin:0.2.0 --build-arg VERSION=0.2.0" $T/ok/stub.log'
check "builds both sidecars from the release" 'grep -q "docker build -t localhost/waypoint-os-disk-collector:0.2.0" $T/ok/stub.log && grep -q "docker build -t localhost/waypoint-os-sidecar-updater:0.2.0" $T/ok/stub.log'
check "never pulls from a registry" '! grep -Eq "docker (pull|compose .* pull)" $T/ok/stub.log'
check "compose points admin at the local build, pull_policy never" 'grep -A1 "^  admin:" $T/ok/compose.yml | grep -q "image: localhost/waypoint-os-admin:0.2.0" && [[ $(awk "/^  admin:/{f=1;next} /^  [a-z-]+:\$/{f=0} f&&/pull_policy/" $T/ok/compose.yml) == "    pull_policy: never  # built on this machine by the updater" ]]'
check "disk-collector without pull_policy gets one, comment kept" 'awk "/^  disk-collector:/{f=1;next} /^[a-z]/{f=0} f" $T/ok/compose.yml | grep -q "pull_policy: never" && grep -q "# comment kept" $T/ok/compose.yml'
check "updater switches at next stack start (not recreated now)" 'grep -q "image: localhost/waypoint-os-sidecar-updater:0.2.0" $T/ok/compose.yml && grep -q "up -d --no-deps admin disk-collector" $T/ok/stub.log && ! grep -q "up -d --no-deps .*updater" $T/ok/stub.log'
check "volumes section untouched" 'tail -3 $T/ok/compose.yml | grep -q "driver: local"'
B=$(ls -d $T/ok/backups/*/ | head -1)
check "backup has the old compose.yml and the image list" 'cmp -s $B/compose.yml $T/ok/compose.orig && grep -q "admin ghcr.io/sid3b00m/waypoint-os-admin:latest" $B/images.txt && grep -q "rollback-" $B/images.txt'
check "previous admin image tagged for rollback" 'grep -q "docker image tag sha256:oldadmin localhost/waypoint-os-admin:rollback-" $T/ok/stub.log'
S=$T/ok/host-update/staged
check "host files staged (appliance files only, no installer files, no tests)" '[[ -f $S/root/usr/lib/nomad/nomad-stack && -f $S/root/usr/lib/systemd/system/nomad-stack.service && -f $S/root/usr/lib/nomad/hwdetect/nomad_hw.py && ! -e $S/root/usr/lib/nomad/nomad-autoinstall && ! -e $S/root/usr/lib/nomad/hwdetect/tests && -f $S/nomad.conf.defaults ]]'
check "host apply requested for this tag" '[[ -f $T/ok/host-update/apply-request ]] && jq -e ".tag == \"v0.2.0\"" $S/request.json >/dev/null'

# 2. a non-version tag is refused before anything happens
run_case badtag 'main;reboot'
check "non-version tag refused" '[[ $(cat $T/badtag/rc) != 0 && $(stage badtag) == error ]] && ! grep -q curl $T/badtag/stub.log && cmp -s $T/badtag/compose.yml $T/badtag/compose.orig'

# 3. GitHub unreachable: nothing changes
run_case offline v0.2.0 FAIL_DOWNLOAD=1
check "download failure leaves the machine unchanged" '[[ $(cat $T/offline/rc) != 0 && $(stage offline) == error ]] && cmp -s $T/offline/compose.yml $T/offline/compose.orig && ! grep -q "docker build" $T/offline/stub.log'

# 4. build fails: nothing changes
run_case buildfail v0.2.0 BUILD_RC=1
check "build failure leaves the machine unchanged" '[[ $(cat $T/buildfail/rc) != 0 ]] && cmp -s $T/buildfail/compose.yml $T/buildfail/compose.orig && ! grep -q "up -d" $T/buildfail/stub.log'

# 5. new version does not come up as 0.2.0: rolled back
run_case rollback v0.2.0 FAKE_VERSION=0.1.0
check "unhealthy update is rolled back to the old compose.yml" '[[ $(cat $T/rollback/rc) != 0 && $(stage rollback) == error ]] && cmp -s $T/rollback/compose.yml $T/rollback/compose.orig && grep -c "up -d --no-deps admin disk-collector" $T/rollback/stub.log | grep -q 2'

# 6. archive with unsafe paths is refused
mkdir -p "$T/evil/x"; echo hi > "$T/evil/x/f"; tar -C "$T/evil" -czf "$T/evil.tgz" --transform 's|^x|../x|' x 2>/dev/null
( source "$SIDECAR/waypoint-update-lib.sh"; wp_unpack "$T/evil.tgz" "$T/evil-out" ) >/dev/null 2>&1 && no "unsafe archive refused" || ok "unsafe archive refused"

echo "# $pass passed, $fails failed"
[[ $fails == 0 ]]
