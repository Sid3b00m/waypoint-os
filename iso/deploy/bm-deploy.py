#!/usr/bin/env python3
"""Push a Waypoint OS update bundle (iso/deploy/make-bundle.sh) to an installed machine and apply it.

  python bm-deploy.py BUNDLE.tar.gz --host 192.168.1.50 --user nomad --password-file PATH [--log PATH]

Uploads over SFTP, unpacks in /tmp, runs install.sh with sudo (same password), prints the output.
Requires paramiko. The password is never printed.
"""
import argparse, datetime, os, sys
import paramiko

ap = argparse.ArgumentParser()
ap.add_argument("bundle"); ap.add_argument("--host", required=True); ap.add_argument("--user", default="nomad")
ap.add_argument("--password-file", required=True); ap.add_argument("--log")
a = ap.parse_args()
pw = open(a.password_file).read().strip()
name = os.path.basename(a.bundle).removesuffix(".tar.gz")

def log(msg):
    line = f"{datetime.datetime.now().isoformat(timespec='seconds')} {a.host}: {msg}"
    print(line)
    if a.log:
        with open(a.log, "a") as f:
            f.write(line + "\n")

c = paramiko.SSHClient(); c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect(a.host, username=a.user, password=pw, look_for_keys=False, allow_agent=False, timeout=15)
sftp = c.open_sftp(); remote = f"/tmp/{name}.tar.gz"
sftp.put(a.bundle, remote); sftp.close()
log(f"uploaded {name}")
script = f"set -e; rm -rf /tmp/wp-update; mkdir -p /tmp/wp-update; tar -C /tmp/wp-update -xzf {remote}; bash /tmp/wp-update/{name}/install.sh; rm -f {remote}\n"
i, o, e = c.exec_command("sudo -S -p '' bash -s", timeout=1800, get_pty=False)
i.write(pw + "\n" + script); i.flush(); i.channel.shutdown_write()
for line in iter(o.readline, ""):
    print(line.replace(pw, "***"), end="")
err = e.read().decode(errors="ignore").replace(pw, "***")
rc = o.channel.recv_exit_status()
if err.strip():
    print(err, file=sys.stderr)
log(f"install {name} exit {rc}")
c.close(); sys.exit(rc)
