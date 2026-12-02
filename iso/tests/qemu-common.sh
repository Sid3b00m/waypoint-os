# shellcheck shell=bash
# Shared QEMU helpers for the ISO tests (headless; serial console to a log, QMP for screenshots).
OVMF_CODE=${OVMF_CODE:-$(ls /usr/share/OVMF/OVMF_CODE_4M.fd /usr/share/OVMF/OVMF_CODE.fd 2>/dev/null | head -1)}
OVMF_VARS_TPL=${OVMF_VARS_TPL:-$(ls /usr/share/OVMF/OVMF_VARS_4M.fd /usr/share/OVMF/OVMF_VARS.fd 2>/dev/null | head -1)}
# KVM only when explicitly allowed (USE_KVM=1): on nested/odd hosts KVM can hang silently.
KVM="-accel tcg,thread=multi -cpu max"; [[ ${USE_KVM:-0} == 1 && -w /dev/kvm ]] && KVM="-enable-kvm -cpu host"
fw_args(){ # fw_args uefi|bios <workdir>
  if [[ $1 == uefi ]]; then
    cp -n "$OVMF_VARS_TPL" "$2/OVMF_VARS.fd"
    echo "-drive if=pflash,format=raw,readonly=on,file=$OVMF_CODE -drive if=pflash,format=raw,file=$2/OVMF_VARS.fd"
  fi
}
qmp(){ python3 "$(dirname "${BASH_SOURCE[0]}")/qmp.py" "$@"; }
screenshot(){ # screenshot <sock> <out.png>
  local ppm=${2%.png}.ppm
  qmp "$1" "{\"execute\":\"screendump\",\"arguments\":{\"filename\":\"$ppm\"}}" >/dev/null && sleep 1 && \
    python3 "$(dirname "${BASH_SOURCE[0]}")/ppm2png.py" "$ppm" "$2" && rm -f "$ppm"
}
wait_log(){ # wait_log <file> <regex> <timeout-s>
  local t=0; while (( t < $3 )); do grep -aEq "$2" "$1" 2>/dev/null && return 0; sleep 5; t=$((t+5)); done; return 1
}
