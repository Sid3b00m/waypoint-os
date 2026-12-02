#!/bin/bash
# Install build + test dependencies on a Debian 13 / Ubuntu 24.04+ build host.
set -e
sudo apt-get update
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y mmdebstrap debootstrap xorriso python3-pil fonts-dejavu-core squashfs-tools mtools dosfstools \
  grub-pc-bin grub-efi-amd64-bin skopeo ubuntu-keyring gpgv rsync python3 python3-yaml curl \
  qemu-system-x86 qemu-utils ovmf
command -v docker >/dev/null || sudo DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io   # builds the admin image
