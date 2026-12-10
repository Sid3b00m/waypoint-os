#!/bin/bash
# Runs inside the rootfs chroot during the build. Idempotent.
set -euo pipefail
source /tmp/build.env
export DEBIAN_FRONTEND=noninteractive
echo nomad > /etc/hostname
printf '127.0.0.1\tlocalhost\n127.0.1.1\tnomad\n::1\tlocalhost ip6-localhost ip6-loopback\n' > /etc/hosts
# apt sources: deb822 with keyrings that exist on the target
rm -f /etc/apt/sources.list
cat > /etc/apt/sources.list.d/ubuntu.sources <<S
Types: deb
URIs: http://archive.ubuntu.com/ubuntu
Suites: $UBUNTU_SUITE $UBUNTU_SUITE-updates $UBUNTU_SUITE-security
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
S
cat > /etc/apt/sources.list.d/docker.sources <<S
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $UBUNTU_SUITE
Components: stable
Signed-By: /etc/apt/keyrings/docker.gpg
S
cat > /etc/apt/sources.list.d/nvidia-container-toolkit.sources <<S
Types: deb
URIs: https://nvidia.github.io/libnvidia-container/stable/deb/amd64
Suites: /
Signed-By: /etc/apt/keyrings/nvidia-container-toolkit.gpg
S
# Hold pinned Docker so unattended upgrades don't move it under the stack
apt-mark hold docker-ce docker-ce-cli containerd.io docker-compose-plugin >/dev/null
# locale / tz
sed -i 's/^# *en_US.UTF-8/en_US.UTF-8/' /etc/locale.gen 2>/dev/null || true
locale-gen en_US.UTF-8 >/dev/null 2>&1 || true
echo 'LANG=en_US.UTF-8' > /etc/default/locale
ln -sf /usr/share/zoneinfo/Etc/UTC /etc/localtime
# build metadata for runtime scripts
cp /tmp/build.env /usr/share/nomad/build.env
cp /usr/share/nomad/../nomad/build.env /dev/null 2>&1 || true
# live-only package list for the installers
cat > /usr/share/nomad/packages-live-only.txt <<'L'
casper calamares calamares-data openbox xterm xinit xserver-xorg-core xserver-xorg-input-libinput xserver-xorg-video-fbdev
L
# Survival library (from content-packs/survival-library, installed per its README)
if [[ -d /usr/share/nomad/survival-library ]]; then
  install -m755 /usr/share/nomad/survival-library/nomad-library-fetch /usr/share/nomad/survival-library/nomad-library-import /usr/local/bin/
  install -m644 /usr/share/nomad/survival-library/sources.py /usr/local/bin/sources.py 2>/dev/null || true
  mkdir -p /usr/local/lib/nomad /opt/project-nomad/collections
  install -m755 /usr/share/nomad/survival-library/firstboot/nomad-library-firstboot.sh /usr/local/lib/nomad/
  install -m644 /usr/share/nomad/survival-library/firstboot/nomad-library-firstboot.service /etc/systemd/system/
  cp /usr/share/nomad/collections/survival-library.json /opt/project-nomad/collections/ 2>/dev/null || true
  # Bundled CC BY-SA Wikibooks (~3 MB); nomad-library-fetch copies these instead of downloading
  mkdir -p /opt/project-nomad/content-packs/survival-library/bundled
  install -m644 /usr/share/nomad/survival-library/bundled/*.html /opt/project-nomad/content-packs/survival-library/bundled/
  # Tier: essentials (130 books, ~565 MB on the ISO) is the first-boot default
  mkdir -p /etc/nomad /var/lib/nomad/library
  [[ -f /etc/nomad/library.env ]] || cat > /etc/nomad/library.env <<'LIB'
# Free survival library tier fetched at first boot (nomad-library-firstboot.service).
#   essentials = 130 books, ~565 MB on this ISO (default)
#   full       = 245 books, ~2.5 GB on this ISO
# After changing: sudo rm -f /var/lib/nomad/survival-library.done && sudo systemctl start nomad-library-firstboot
NOMAD_LIBRARY_TIER=essentials
LIB
fi
# hwdetect CLI on PATH
ln -sf /usr/lib/nomad/hwdetect/nomad-hwdetect /usr/local/bin/nomad-hwdetect
ln -sf /usr/lib/nomad/nomad-content /usr/local/bin/nomad-content
# Calamares branding (Waypoint OS artwork generated on the build host by branding/make-branding.py)
if [[ -s /usr/share/nomad/branding/calamares-logo.png ]]; then
  install -m644 /usr/share/nomad/branding/calamares-logo.png /etc/calamares/branding/nomad/logo.png
  install -m644 /usr/share/nomad/branding/calamares-welcome.png /etc/calamares/branding/nomad/welcome.png
fi
# Radio AI gateway: optional, off until the user saves + enables it on the Command Center Radio page.
# It runs as the nomad_radio_gateway container (image built/loaded on first enable by nomad-radio prepare;
# no Python venv on the host). The Command Center writes /etc/radio-ai-gateway/config.yaml and
# /var/lib/nomad/radio/control.json; nomad-radio-ctl.path applies it.
if [[ -d /opt/radio-ai-gateway ]]; then
  mkdir -p /etc/radio-ai-gateway /var/lib/nomad/radio
  cp -n /opt/radio-ai-gateway/config.example.yaml /etc/radio-ai-gateway/config.example.yaml 2>/dev/null || true
  install -m644 /opt/radio-ai-gateway/deploy/90-radio-ai.rules /etc/udev/rules.d/90-radio-ai.rules 2>/dev/null || true
fi
mkdir -p /etc/nomad/dashboard && chmod 700 /etc/nomad/dashboard
# Services: installed system units are enabled by nomad-target-finalize; in the live image only the
# live session runs. Enable the appliance units too (they carry ConditionKernelCommandLine=!boot=casper).
systemctl enable nomad-live.service nomad-identity.service nomad-hwdetect.service nomad-gpu-online.service \
  nomad-stack.service nomad-content.service nomad-content.timer nomad-status.service nomad-sdr.service \
  NetworkManager.service ssh.service avahi-daemon.service nomad-radio-ctl.path nomad-update-host.path nomad-library-ctl.path \
  nomad-hotspot.service nomad-hotspot-ctl.path nomad-admin-init.service nomad-admin-ctl.path nomad-terminal.service nomad-ai-boot.service nomad-ai-ctl.path >/dev/null 2>&1
[[ -f /etc/systemd/system/nomad-library-firstboot.service ]] && systemctl enable nomad-library-firstboot.service >/dev/null 2>&1
# the ttyd package ships its own ttyd.service (loopback TCP, login): we run our own socket-only unit instead
systemctl disable ttyd.service >/dev/null 2>&1 || true; systemctl mask ttyd.service >/dev/null 2>&1 || true
systemctl disable radio-ai-gateway.service >/dev/null 2>&1 || true
# docker/containerd must not start in the live session (no point, and it would write /var/lib/docker)
mkdir -p /etc/systemd/system/docker.service.d /etc/systemd/system/containerd.service.d
printf '[Unit]\nConditionKernelCommandLine=!boot=casper\n' > /etc/systemd/system/docker.service.d/10-nomad-not-live.conf
printf '[Unit]\nConditionKernelCommandLine=!boot=casper\n' > /etc/systemd/system/containerd.service.d/10-nomad-not-live.conf
# SSH: host keys are scrubbed from the image and only generated on the installed system (nomad-identity),
# so sshd would fail in a loop in the live session. No SSH in the live session.
mkdir -p /etc/systemd/system/ssh.service.d /etc/systemd/system/ssh.socket.d
printf '[Unit]\nConditionKernelCommandLine=!boot=casper\n' > /etc/systemd/system/ssh.service.d/10-nomad-not-live.conf
printf '[Unit]\nConditionKernelCommandLine=!boot=casper\n' > /etc/systemd/system/ssh.socket.d/10-nomad-not-live.conf
# casper: live user + no first-login wizard
cat > /etc/casper.conf <<'C'
export USERNAME="nomad-live"
export USERFULLNAME="Waypoint OS live session"
export HOST="nomad-live"
export BUILD_SYSTEM="Ubuntu"
export FLAVOUR="Waypoint OS"
C
# initramfs: casper + common storage/NIC modules
update-initramfs -c -k "$KERNEL_ABI" 2>/dev/null || update-initramfs -u -k "$KERNEL_ABI"
echo "chroot-configure: ok"
