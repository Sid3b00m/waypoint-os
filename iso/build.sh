#!/usr/bin/env bash
# Waypoint OS - live/installer ISO build (Ubuntu 26.04 + Calamares + preloaded container stack)
# Usage: sudo ./build.sh [all|rootfs|configure|pool|images|squashfs|iso|clean]   (default: all)
# Requires a Debian/Ubuntu build host with: mmdebstrap xorriso squashfs-tools mtools dosfstools
#   grub-pc-bin grub-efi-amd64-bin skopeo ubuntu-keyring (scripts/host-deps.sh installs them)
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
source "$HERE/config/build.env"
WORK=${WORK:-$HERE/work}
ROOTFS=$WORK/rootfs
STAGE=$WORK/iso-tree
ART=$HERE/artifacts
NOMAD_SRC=${NOMAD_SRC:-$(cd "$HERE/.." && pwd)}          # our nomad-clone work tree
RADIO_SRC=${RADIO_SRC:-$([[ -d $NOMAD_SRC/radio-ai-gateway ]] && echo "$NOMAD_SRC/radio-ai-gateway" || echo /workspace/radio-ai-gateway)}   # optional
CONTENT_SRC=${CONTENT_SRC:-/workspace/nomad-content}      # optional (manifest only; packs downloaded at first boot)
export SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH:-$(git -C "$HERE" log -1 --format=%ct 2>/dev/null || echo "$SOURCE_DATE_EPOCH_DEFAULT")}
[[ $EUID -eq 0 ]] || { echo "run as root (sudo)"; exit 1; }
log(){ printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
MIRROR=$UBUNTU_MIRROR; [[ -n $UBUNTU_SNAPSHOT ]] && MIRROR="https://snapshot.ubuntu.com/ubuntu/$UBUNTU_SNAPSHOT"

pkgs(){ grep -vE '^\s*(#|$)' "$HERE/config/packages.txt" | sed -e "s/@KERNEL_ABI@/$KERNEL_ABI/g" \
  -e "s/@DOCKER_VERSION@/$DOCKER_VERSION/g" -e "s/@CONTAINERD_VERSION@/$CONTAINERD_VERSION/g" \
  -e "s/@COMPOSE_VERSION@/$COMPOSE_VERSION/g" | tr -s ' \n' ','; }

mounts_on(){ for d in proc sys dev dev/pts run; do mountpoint -q "$ROOTFS/$d" || mount --bind "/$d" "$ROOTFS/$d"; done; }
mounts_off(){ for d in run dev/pts dev sys proc; do mountpoint -q "$ROOTFS/$d" && umount -l "$ROOTFS/$d" || true; done; }
in_chroot(){ mounts_on; cp --remove-destination /etc/resolv.conf "$ROOTFS/etc/resolv.conf"; chroot "$ROOTFS" /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin HOME=/root LANG=C.UTF-8 DEBIAN_FRONTEND=noninteractive "$@"; }
trap mounts_off EXIT

stage_rootfs(){
  log "rootfs: mmdebstrap Ubuntu $UBUNTU_SUITE"
  rm -rf "$ROOTFS"; mkdir -p "$WORK"
  rm -rf "$WORK/keyring"; mkdir -p "$WORK/keyring"
  cp /usr/share/keyrings/ubuntu-archive-keyring.gpg "$HERE"/config/keys/*.gpg "$WORK/keyring/"
  mmdebstrap --mode=root --variant=minbase --components="main restricted universe multiverse" \
    --keyring="$WORK/keyring" \
    --setup-hook="mkdir -p \"\$1/etc/apt/keyrings\" && cp $HERE/config/keys/*.gpg \"\$1/etc/apt/keyrings/\"" \
    --essential-hook='echo "path-exclude=/usr/share/doc/*/changelog*" > "$1/etc/dpkg/dpkg.cfg.d/nomad-slim"' \
    --include="$(pkgs)" \
    "$UBUNTU_SUITE" "$ROOTFS" \
    "deb $MIRROR $UBUNTU_SUITE main restricted universe multiverse" \
    "deb $MIRROR $UBUNTU_SUITE-updates main restricted universe multiverse" \
    "deb $MIRROR $UBUNTU_SUITE-security main restricted universe multiverse" \
    "deb https://download.docker.com/linux/ubuntu $UBUNTU_SUITE stable"
}

stage_configure(){
  log "configure: overlay + chroot setup"
  cp -a --no-preserve=ownership "$HERE/overlay/." "$ROOTFS/"
  # License texts and attributions (Apache-2.0 NOTICE, third-party licenses) on the installed system.
  install -d "$ROOTFS/usr/share/doc/waypoint-os"
  for f in LICENSE NOTICE THIRD_PARTY_LICENSES.md; do
    [[ -f $NOMAD_SRC/$f ]] && install -m644 "$NOMAD_SRC/$f" "$ROOTFS/usr/share/doc/waypoint-os/"
  done
  mkdir -p "$ROOTFS/usr/share/nomad"
  rm -rf "$ROOTFS/usr/lib/nomad/hwdetect"; cp -a "$HERE/hwdetect" "$ROOTFS/usr/lib/nomad/hwdetect"
  rm -rf "$ROOTFS/usr/lib/nomad/hwdetect/tests" "$ROOTFS/usr/lib/nomad/hwdetect/__pycache__"
  # Waypoint management stack template (from upstream compose, pinned + offline-friendly)
  python3 "$HERE/scripts/render-compose-template.py" "$NOMAD_SRC/install/management_compose.yaml" \
     "$HERE/config/images.list" > "$ROOTFS/usr/share/nomad/compose.template.yml"
  install -m755 "$NOMAD_SRC/install/start_nomad.sh" "$NOMAD_SRC/install/stop_nomad.sh" "$NOMAD_SRC/install/update_nomad.sh" "$ROOTFS/usr/share/nomad/"
  cp "$HERE/config/content-manifest.yaml" "$ROOTFS/usr/share/nomad/content-manifest.yaml"
  if [[ -f $CONTENT_SRC/manifest.yaml || -f $CONTENT_SRC/library-manifest.json ]]; then
    mkdir -p "$ROOTFS/usr/share/nomad/content-src"; cp -a "$CONTENT_SRC"/*.{yaml,json} "$ROOTFS/usr/share/nomad/content-src/" 2>/dev/null || true
  fi
  # Optional radio AI gateway (disabled by default)
  if [[ -d $RADIO_SRC ]]; then
    rm -rf "$ROOTFS/opt/radio-ai-gateway"; mkdir -p "$ROOTFS/opt/radio-ai-gateway"
    rsync -a --exclude out --exclude .venv --exclude venv --exclude '*.egg-info' --exclude __pycache__ --exclude .pytest_cache --exclude .git \
      "$RADIO_SRC/" "$ROOTFS/opt/radio-ai-gateway/"
  fi
  # Survival library pack scripts (only the 74 KB manifest goes on the ISO; books download at first boot)
  if [[ -d $NOMAD_SRC/content-packs/survival-library ]]; then
    rm -rf "$ROOTFS/usr/share/nomad/survival-library"
    rsync -a --exclude __pycache__ --exclude tests "$NOMAD_SRC/content-packs/survival-library/" "$ROOTFS/usr/share/nomad/survival-library/"
  fi
  mkdir -p "$ROOTFS/usr/share/nomad/collections"
  cp "$NOMAD_SRC"/collections/*.json "$ROOTFS/usr/share/nomad/collections/"
  # Shared ISO: drop personal-use-only titles (Hesperian; redistribution permission pending) from the
  # shipped survival-library manifest. Backcountry 101 is not in the manifest at all (permission pending).
  python3 "$HERE/scripts/filter-library-manifest.py" "$NOMAD_SRC/collections/survival-library.json" \
     "$ROOTFS/usr/share/nomad/collections/survival-library.json"
  # Waypoint OS artwork (GRUB background, Calamares logo/welcome) + logo files
  rm -rf "$ROOTFS/usr/share/nomad/branding"; mkdir -p "$ROOTFS/usr/share/nomad/branding"
  python3 "$HERE/branding/make-branding.py" "$ROOTFS/usr/share/nomad/branding"
  cp "$HERE"/branding/waypoint-logo.svg "$HERE"/branding/waypoint-logo-*.png "$ROOTFS/usr/share/nomad/branding/"
  install -m755 "$HERE/scripts/chroot-configure.sh" "$ROOTFS/tmp/chroot-configure.sh"
  cp "$HERE/config/build.env" "$ROOTFS/tmp/build.env"
  in_chroot /bin/bash /tmp/chroot-configure.sh
  rm -f "$ROOTFS/tmp/chroot-configure.sh" "$ROOTFS/tmp/build.env"
  fix_owner
}

# Files copied from the (unprivileged) build checkout keep the builder's uid, which becomes the first
# installed user (uid 1000 = nomad) on the target: / and /usr/lib/nomad would be writable by that user.
# The image has no uid/gid >= 1000 of its own, so everything such goes to root.
fix_owner(){
  local n; n=$(find "$ROOTFS" -xdev \( -uid +999 -o -gid +999 \) ! -uid 65534 ! -gid 65534 | wc -l)
  find "$ROOTFS" -xdev \( -uid +999 -o -gid +999 \) ! -uid 65534 ! -gid 65534 -exec chown -h root:root {} +
  echo "fix_owner: $n paths re-owned to root"
}

stage_pool(){
  log "pool: offline GPU driver repo (NVIDIA ${NVIDIA_BRANCH_LEGACY} closed + ${NVIDIA_BRANCH_OPEN} open, container toolkit)"
  install -m755 "$HERE/scripts/make-pool.sh" "$ROOTFS/tmp/make-pool.sh"
  cp "$HERE/config/build.env" "$ROOTFS/tmp/build.env"
  in_chroot /bin/bash /tmp/make-pool.sh
  rm -f "$ROOTFS/tmp/make-pool.sh" "$ROOTFS/tmp/build.env"
  du -sh "$ROOTFS/usr/share/nomad/pool"
}

stage_images(){
  log "images: docker-archive tarballs via skopeo (no daemon)"
  local admin_ref; admin_ref=$(awk '$1=="admin"{print $2}' "$HERE/config/images.list")
  mkdir -p "$WORK/images"
  if [[ $admin_ref == build:* ]]; then
    if [[ ! -s $WORK/images/admin.tar || ${REBUILD_ADMIN:-0} == 1 ]]; then
      bash "$HERE/scripts/build-admin-image.sh" "$NOMAD_SRC" "$WORK/images/admin.tar" "${admin_ref#build:}"
    fi
  fi
  # Sidecars are built from install/ in our tree (not pulled from the upstream project's registry).
  local name ctx ref
  for name in updater disk-collector; do
    ref=$(awk -v n="$name" '$1==n{print $2}' "$HERE/config/images.list")
    [[ $ref == build:* ]] || continue
    case $name in updater) ctx=install/sidecar-updater ;; disk-collector) ctx=install/sidecar-disk-collector ;; esac
    if [[ ! -s $WORK/images/$name.tar || ${REBUILD_ADMIN:-0} == 1 ]]; then
      bash "$HERE/scripts/build-context-image.sh" "$NOMAD_SRC/$ctx" "$WORK/images/$name.tar" "${ref#build:}"
    fi
  done
  "$HERE/scripts/fetch-images.sh" "$HERE/config/images.list" "$WORK/images"
  cp "$WORK/images/images.lock" "$HERE/config/images.lock"
  mkdir -p "$ROOTFS/usr/share/nomad/images"
  rm -f "$ROOTFS/usr/share/nomad/images/"*.tar
  for n in $(grep -vE '^\s*(#|$)' "$HERE/config/images.list" | awk '{print $1}'); do
    cp --reflink=auto "$WORK/images/$n.tar" "$ROOTFS/usr/share/nomad/images/"; done
  if [[ ${PRELOAD_OPTIONAL:-0} == 1 ]]; then
    "$HERE/scripts/fetch-images.sh" "$HERE/config/images-optional.list" "$WORK/images-optional"
    cp "$WORK/images-optional/"*.tar "$ROOTFS/usr/share/nomad/images/"
  fi
  cp "$WORK/images/images.lock" "$ROOTFS/usr/share/nomad/images/"
}

stage_squashfs(){
  log "squashfs: scrub identity + compress"
  in_chroot /bin/bash -c 'apt-get clean; rm -rf /var/lib/apt/lists/*_Packages /var/lib/apt/lists/*_InRelease /var/cache/apt/*.bin
     rm -f /etc/ssh/ssh_host_*; truncate -s0 /etc/machine-id; rm -f /var/lib/dbus/machine-id; ln -sf /etc/machine-id /var/lib/dbus/machine-id
     rm -f /var/lib/systemd/random-seed /var/lib/systemd/credential.secret; rm -rf /tmp/* /var/tmp/* /root/.bash_history
     rm -f /etc/nomad/secrets.env; find /var/log -type f -exec truncate -s0 {} +'
  mounts_off
  fix_owner
  ln -sf ../run/systemd/resolve/stub-resolv.conf "$ROOTFS/etc/resolv.conf"
  rm -rf "$STAGE"; mkdir -p "$STAGE/casper" "$STAGE/.disk" "$STAGE/boot/grub"
  cp "$ROOTFS/boot/vmlinuz-$KERNEL_ABI" "$STAGE/casper/vmlinuz"
  cp "$ROOTFS/boot/initrd.img-$KERNEL_ABI" "$STAGE/casper/initrd"
  chroot "$ROOTFS" dpkg-query -W --showformat='${Package} ${Version}\n' > "$STAGE/casper/filesystem.manifest"
  grep -oE '\S+' "$HERE/config/packages-live-only.txt" > "$STAGE/casper/filesystem.manifest-remove"
  mksquashfs "$ROOTFS" "$STAGE/casper/filesystem.squashfs" -noappend -comp xz -Xbcj x86 -b 1M \
     -wildcards -e 'proc/*' 'sys/*' 'dev/*' 'run/*' 'tmp/*' '... *.box-store-snap-*' -mkfs-time "$SOURCE_DATE_EPOCH" -all-time "$SOURCE_DATE_EPOCH"
  printf '%s' "$(du -sx --block-size=1 "$ROOTFS" | cut -f1)" > "$STAGE/casper/filesystem.size"
}

stage_iso(){
  log "iso: hybrid BIOS+UEFI (shim/Secure Boot) via xorriso, iso-level 3"
  bash "$HERE/scripts/make-iso.sh" "$ROOTFS" "$STAGE" "$ART"
}

case "${1:-all}" in
  all) stage_rootfs; stage_configure; stage_pool; stage_images; stage_squashfs; stage_iso;;
  rootfs|configure|pool|images|squashfs|iso) "stage_$1";;
  clean) mounts_off; rm -rf "$WORK/rootfs" "$WORK/iso-tree";;
  *) echo "unknown stage $1"; exit 2;;
esac
