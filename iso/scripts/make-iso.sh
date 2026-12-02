#!/bin/bash
# Assemble the hybrid ISO: BIOS (GRUB El Torito + hybrid MBR) and UEFI (shim -> signed GRUB, Secure Boot).
# Usage: make-iso.sh <rootfs> <iso-tree> <artifacts-dir>
set -euo pipefail
ROOTFS=$1; STAGE=$2; ART=$3
HERE=$(cd "$(dirname "$0")/.." && pwd); source "$HERE/config/build.env"
NAME="$NOMAD_ISO_NAME-$NOMAD_ISO_VERSION-ubuntu26.04-amd64"
mkdir -p "$ART" "$STAGE/boot/grub/i386-pc" "$STAGE/EFI/boot" "$STAGE/.disk"
echo "Project Nomad clone $NOMAD_ISO_VERSION (Ubuntu 26.04 LTS base, amd64) - unofficial, not an Ubuntu release" > "$STAGE/.disk/info"
touch "$STAGE/.disk/base_installable"; echo full_cd/single > "$STAGE/.disk/cd_type"
G=$ROOTFS/usr/lib/grub
# ---- grub.cfg (shared by BIOS and UEFI)
SER="console=tty0 console=ttyS0,115200n8"
cat > "$STAGE/boot/grub/grub.cfg" <<CFG
set timeout=10
set default=0
serial --unit=0 --speed=115200
terminal_input console serial
terminal_output console serial
insmod all_video
insmod gfxterm
set menu_color_normal=light-gray/black
set menu_color_highlight=black/light-green
menuentry "Install Project Nomad (graphical installer)" {
  linux /casper/vmlinuz boot=casper nomad.installer=gui quiet $SER ---
  initrd /casper/initrd
}
menuentry "Automatic install - ERASES the largest internal disk, then reboots" {
  linux /casper/vmlinuz boot=casper nomad.autoinstall noprompt $SER ---
  initrd /casper/initrd
}
menuentry "Install Project Nomad (graphical, safe graphics)" {
  linux /casper/vmlinuz boot=casper nomad.installer=gui nomodeset $SER ---
  initrd /casper/initrd
}
menuentry "Live / rescue shell (text, installs nothing)" {
  linux /casper/vmlinuz boot=casper nomad.installer=text $SER ---
  initrd /casper/initrd
}
if [ "\$grub_platform" = "efi" ]; then
menuentry "UEFI firmware settings" { fwsetup }
fi
CFG
# ---- BIOS: El Torito core image + hybrid MBR
cp "$G"/i386-pc/*.mod "$G"/i386-pc/*.lst "$STAGE/boot/grub/i386-pc/"
"$ROOTFS/usr/bin/grub-mkimage" -d "$G/i386-pc" -O i386-pc-eltorito -p /boot/grub -o "$STAGE/boot/grub/i386-pc/eltorito.img" \
   biosdisk iso9660 part_msdos part_gpt normal configfile linux search search_fs_file echo test all_video serial terminal 2>/dev/null || \
grub-mkimage -d "$G/i386-pc" -O i386-pc-eltorito -p /boot/grub -o "$STAGE/boot/grub/i386-pc/eltorito.img" \
   biosdisk iso9660 part_msdos part_gpt normal configfile linux search search_fs_file echo test all_video serial terminal
# ---- UEFI: shim (Microsoft-signed) -> grub (Canonical-signed, "gcd" image finds /.disk/info on the ISO)
cp "$ROOTFS/usr/lib/shim/shimx64.efi.signed.latest" "$STAGE/EFI/boot/bootx64.efi" 2>/dev/null || cp "$ROOTFS/usr/lib/shim/shimx64.efi.signed" "$STAGE/EFI/boot/bootx64.efi"
cp "$ROOTFS/usr/lib/shim/mmx64.efi" "$STAGE/EFI/boot/mmx64.efi"
cp "$G/x86_64-efi-signed/gcdx64.efi.signed" "$STAGE/EFI/boot/grubx64.efi"
mkdir -p "$STAGE/boot/grub/x86_64-efi"; cp "$G"/x86_64-efi/*.mod "$G"/x86_64-efi/*.lst "$STAGE/boot/grub/x86_64-efi/" 2>/dev/null || true
EFIIMG=$STAGE/boot/grub/efi.img; rm -f "$EFIIMG"
mkfs.vfat -C -n NOMAD_EFI "$EFIIMG" 8192 >/dev/null
mmd -i "$EFIIMG" ::/EFI ::/EFI/boot
mcopy -i "$EFIIMG" "$STAGE/EFI/boot/bootx64.efi" "$STAGE/EFI/boot/grubx64.efi" "$STAGE/EFI/boot/mmx64.efi" ::/EFI/boot/
# ---- checksums inside the ISO
( cd "$STAGE" && find . -type f ! -name md5sum.txt ! -name '*.box-store-snap-*' ! -path './boot/grub/*' -print0 | sort -z | xargs -0 md5sum > md5sum.txt )
# ---- xorriso: ISO9660 level 3 (files > 4 GiB OK), hybrid GPT/MBR, BIOS + UEFI El Torito
OUT=$ART/$NAME.iso
xorriso -as mkisofs -r -V "$NOMAD_ISO_LABEL" -o "$OUT" -m "*.box-store-snap-*" -iso-level 3 -J -joliet-long -l \
  --modification-date="$(date -u -d @"${SOURCE_DATE_EPOCH:-0}" +%Y%m%d%H%M%S00)" \
  --grub2-mbr "$G/i386-pc/boot_hybrid.img" -partition_offset 16 --mbr-force-bootable \
  -append_partition 2 28732ac11ff8d211ba4b00a0c93ec93b "$EFIIMG" -appended_part_as_gpt \
  -iso_mbr_part_type a2a0d0ebe5b9334487c068b6b72699c7 \
  -c /boot.catalog -b /boot/grub/i386-pc/eltorito.img -no-emul-boot -boot-load-size 4 -boot-info-table --grub2-boot-info \
  -eltorito-alt-boot -e '--interval:appended_partition_2:::' -no-emul-boot \
  "$STAGE"
( cd "$ART" && sha256sum "$NAME.iso" > "$NAME.iso.sha256" )
cp "$STAGE/casper/filesystem.manifest" "$ART/$NAME.manifest"
ls -la "$OUT"; cat "$ART/$NAME.iso.sha256"
