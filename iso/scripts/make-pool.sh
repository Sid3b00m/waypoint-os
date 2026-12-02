#!/bin/bash
# Runs in the build chroot: download (not install) the GPU driver + bootloader .debs into an offline
# apt repo at /usr/share/nomad/pool, so first boot can install drivers with no internet.
set -euo pipefail
source /tmp/build.env
export DEBIAN_FRONTEND=noninteractive
POOL=/usr/share/nomad/pool
rm -rf "$POOL" /tmp/pooldl; mkdir -p "$POOL" /tmp/pooldl
apt-get -q update
dl(){ # each set resolved separately: closed/open NVIDIA flavours and grub-pc/grub-efi conflict
  rm -rf /tmp/pooldl/partial; mkdir -p /tmp/pooldl/partial
  apt-get -q -y --no-install-recommends --download-only -o Dir::Cache::archives=/tmp/pooldl install "$@"
  mv /tmp/pooldl/*.deb "$POOL/" 2>/dev/null || true
}
L=$NVIDIA_BRANCH_LEGACY; O=$NVIDIA_BRANCH_OPEN
dl nvidia-headless-no-dkms-$L nvidia-utils-$L linux-modules-nvidia-$L-$KERNEL_ABI nvidia-container-toolkit=$NVIDIA_CTK_VERSION nvidia-container-toolkit-base=$NVIDIA_CTK_VERSION
dl nvidia-headless-no-dkms-$O-open nvidia-utils-$O linux-modules-nvidia-$O-open-$KERNEL_ABI
dl grub-pc
dl grub-efi-amd64 grub-efi-amd64-signed shim-signed
cd "$POOL"
apt-ftparchive packages . > Packages
gzip -9kn Packages
apt-ftparchive release . > Release
ls *.deb | wc -l; du -sh "$POOL"
apt-get clean; rm -rf /tmp/pooldl
