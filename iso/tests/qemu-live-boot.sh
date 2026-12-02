#!/bin/bash
# Boot the ISO (as a CD-ROM) headless in BIOS or UEFI mode and check it reaches the live installer.
# Usage: qemu-live-boot.sh <iso> bios|uefi <outdir>
set -uo pipefail
ISO=$1; MODE=$2; OUT=$3; mkdir -p "$OUT"; source "$(dirname "$0")/qemu-common.sh"
LOG=$OUT/live-$MODE-serial.log; SOCK=$OUT/qmp-live-$MODE.sock; rm -f "$LOG" "$SOCK"
qemu-system-x86_64 $KVM -m 4096 -smp 2 -machine q35 $(fw_args "$MODE" "$OUT") \
  -drive file="$ISO",media=cdrom,if=none,id=cd0,readonly=on -device ahci,id=ahci -device ide-cd,drive=cd0,bus=ahci.0 \
  -vga std -display none -monitor none -serial file:"$LOG" -qmp unix:"$SOCK",server,nowait -netdev user,id=n0 -device virtio-net-pci,netdev=n0 \
  -no-reboot </dev/null & QPID=$!
res=0
wait_log "$LOG" "Install Waypoint OS|Install Project Nomad" 240 && echo "PASS[$MODE] GRUB menu on serial" || { echo "FAIL[$MODE] no GRUB menu"; res=1; }
sleep 3; screenshot "$SOCK" "$OUT/live-$MODE-grub.png"
wait_log "$LOG" "Linux version 7\.0|casper-bottom|hostname=nomad-live" 400 && echo "PASS[$MODE] kernel booted (quiet: casper/systemd on serial)" || { echo "FAIL[$MODE] kernel"; res=1; }
wait_log "$LOG" "nomad-live|Nomad live session|Waypoint OS live session" 1200 && echo "PASS[$MODE] live session service started" || { echo "FAIL[$MODE] live session"; res=1; }
sleep 120; screenshot "$SOCK" "$OUT/live-$MODE-installer.png"
grep -aE "Failed to start|FAILED" "$LOG" | head -20 > "$OUT/live-$MODE-failed-units.txt"
kill $QPID 2>/dev/null; wait $QPID 2>/dev/null
echo "serial log: $LOG"; exit $res
