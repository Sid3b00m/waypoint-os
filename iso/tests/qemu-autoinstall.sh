#!/bin/bash
# Fully automated install into a qcow2 (kernel cmdline nomad.autoinstall via direct kernel boot of the
# ISO's casper kernel), then first boot of the installed disk with user-mode networking and checks
# that the first-boot services come up. Usage: qemu-autoinstall.sh <iso> <outdir> [uefi|bios] [online|offline]
set -uo pipefail
ISO=$1; OUT=$2; FW=${3:-uefi}; NET=${4:-online}; mkdir -p "$OUT"; source "$(dirname "$0")/qemu-common.sh"
DISK=$OUT/nomad-disk.qcow2
K=$OUT/kernel; mkdir -p "$K"
xorriso -osirrox on -indev "$ISO" -extract /casper/vmlinuz "$K/vmlinuz" -extract /casper/initrd "$K/initrd" >/dev/null 2>&1
if [[ ! -s $DISK || ${REINSTALL:-0} == 1 ]]; then
  rm -f "$DISK" "$OUT/OVMF_VARS.fd"; qemu-img create -f qcow2 "$DISK" 40G >/dev/null
  LOG=$OUT/install-serial.log; rm -f "$LOG"
  echo "== installing ($FW firmware)"
  timeout 2400 qemu-system-x86_64 $KVM -m 4096 -smp 4 -machine q35 $(fw_args "$FW" "$OUT") \
    -kernel "$K/vmlinuz" -initrd "$K/initrd" -append "boot=casper nomad.autoinstall noprompt nomad.after=poweroff console=tty0 console=ttyS0,115200n8" \
    -drive file="$ISO",media=cdrom,if=none,id=cd0,readonly=on -device ahci,id=ahci -device ide-cd,drive=cd0,bus=ahci.0 \
    -drive file="$DISK",if=virtio,format=qcow2 -display none -monitor none -serial file:"$LOG" -no-reboot -netdev user,id=n0,restrict=on -device virtio-net-pci,netdev=n0 </dev/null
  grep -aq NOMAD_AUTOINSTALL_OK "$LOG" && echo "PASS install (unattended, offline)" || { echo "FAIL install - see $LOG"; tail -40 "$LOG"; exit 1; }
fi
for fw in ${BOOT_FW:-$FW}; do
  LOG=$OUT/firstboot-$fw-serial.log; SOCK=$OUT/qmp-fb-$fw.sock; rm -f "$LOG" "$SOCK"
  restrict=off; [[ $NET == offline ]] && restrict=on
  echo "== booting installed disk ($fw firmware, network $NET)"
  qemu-system-x86_64 $KVM -m 6144 -smp 4 -machine q35 $(fw_args "$fw" "$OUT") \
    -drive file="$DISK",if=virtio,format=qcow2 -vga std -display none -monitor none -serial file:"$LOG" -qmp unix:"$SOCK",server,nowait \
    -netdev user,id=n0,restrict=$restrict,hostfwd=tcp:127.0.0.1:18080-:8080,hostfwd=tcp:127.0.0.1:18090-:8099,hostfwd=tcp:127.0.0.1:12222-:22 \
    -device virtio-net-pci,netdev=n0 </dev/null & QPID=$!
  res=0
  wait_log "$LOG" "Linux version 7\.0|hostname=nomad|Project Nomad \(Ubuntu 26.04\)|Waypoint OS \(Ubuntu 26.04\)" 120 && echo "PASS[$fw] installed kernel booted" || { echo "FAIL[$fw] boot"; res=1; }
  wait_log "$LOG" "login:" 300 && echo "PASS[$fw] reached login prompt" || { echo "FAIL[$fw] no login prompt"; res=1; }
  for i in $(seq 1 120); do curl -fsS -m 5 http://127.0.0.1:18090/status.json -o "$OUT/status-$fw.json" 2>/dev/null && \
     python3 -c "import json,sys;d=json.load(open('$OUT/status-$fw.json'));sys.exit(0 if d['steps'].get('stack',{}).get('state') in ('done','failed') else 1)" && break; sleep 10; done
  python3 - "$OUT/status-$fw.json" "$fw" <<'PY'
import json, sys
d = json.load(open(sys.argv[1])); fw = sys.argv[2]
for k, v in d.get("steps", {}).items():
    print(f"  step {k}: {v['state']} - {v['detail']}")
for k, v in (d.get("content", {}).get("packs") or {}).items():
    print(f"  pack {k}: {v['state']} - {v['detail']}")
g = d.get("gpu") or {}
print(f"  gpu: {[x['pci_id'] + ' ' + x['vendor'] for x in g.get('gpus', [])]} -> {g.get('ollama', {}).get('variant')} model={g.get('default_model')}")
print(f"  sdr: {d.get('sdr', {}).get('count')} device(s); books password set: {bool(d.get('books', {}).get('BOOKS_PASSWORD_SET'))}; password exposed on :8099: {'BOOKS_PASSWORD' in d.get('books', {})}")
ok = all(d["steps"].get(s, {}).get("state") == "done" for s in ("identity", "gpu", "stack"))
print(("PASS" if ok else "FAIL") + f"[{fw}] first-boot services identity/gpu/stack")
PY
  curl -fsS -m 10 -o /dev/null -w "  Command Center HTTP %{http_code}\n" http://127.0.0.1:18080/ || echo "  Command Center not reachable"
  sleep ${EXTRA_WAIT:-0}
  # WAIT_CONTENT=<s>: keep the first boot running until first-boot content (Books + survival library,
  # Wikipedia, model) reports done, so the VM is not powered off in the middle of app installs.
  if (( ${WAIT_CONTENT:-0} > 0 )); then
    for i in $(seq 1 $(( WAIT_CONTENT / 60 ))); do
      curl -fsS -m 5 http://127.0.0.1:18090/status.json -o "$OUT/status-$fw-late.json" 2>/dev/null && \
        python3 -c "import json,sys,time;d=json.load(open('$OUT/status-$fw-late.json'));p=d.get('content',{}).get('packs') or {};print(time.strftime('%H:%M'),{k:v['state'] for k,v in p.items()},flush=True);sys.exit(0 if d.get('content_done') else 1)" && break
      sleep 60
    done
    python3 - "$OUT/status-$fw-late.json" "$fw" <<'PY2'
import json, sys
d = json.load(open(sys.argv[1]))
for k, v in (d.get("content", {}).get("packs") or {}).items():
    print(f"  pack {k}: {v['state']} - {v['detail']}")
print(f"  books password leaked on :8099: {bool((d.get('books') or {}).get('BOOKS_PASSWORD'))}")
print(("PASS" if d.get("content_done") else "FAIL") + f"[{sys.argv[2]}] first-boot content complete")
PY2
  fi
  curl -fsS -m 5 http://127.0.0.1:18090/status.json -o "$OUT/status-$fw-late.json" 2>/dev/null
  curl -fsS -m 5 http://127.0.0.1:18090/ -o "$OUT/status-$fw.html" 2>/dev/null
  screenshot "$SOCK" "$OUT/firstboot-$fw-console.png"
  qmp "$SOCK" '{"execute":"system_powerdown"}' >/dev/null 2>&1; sleep 20; kill $QPID 2>/dev/null; wait $QPID 2>/dev/null
done
exit $res
