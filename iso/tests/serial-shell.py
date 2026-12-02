#!/usr/bin/env python3
"""Drive a QEMU serial console on a unix socket: log in and run commands.
serial-shell.py <sock> <user> <wait-login-s> <cmd>...  (prints output; marker-delimited)"""
import socket, sys, time, re
sock, user, wait = sys.argv[1], sys.argv[2], int(sys.argv[3])
s = socket.socket(socket.AF_UNIX); s.connect(sock); s.settimeout(1)
buf = b""
def read(t):
    global buf
    end = time.time() + t
    while time.time() < end:
        try:
            d = s.recv(65536)
            if d: buf += d
        except socket.timeout:
            pass
def until(pat, t):
    end = time.time() + t
    while time.time() < end:
        read(2)
        if re.search(pat, buf): return True
        s.send(b"\r") if b"login:" not in buf[-300:] and time.time() % 30 < 2 else None
    return False
if not until(rb"login: ?$|login: \S*$|login:", wait):
    print("no login prompt"); print(buf[-2000:].decode(errors="replace")); sys.exit(1)
s.send(user.encode() + b"\r"); read(4)
if b"assword" in buf[-200:]:
    s.send(b"\r"); read(4)
for i, c in enumerate(sys.argv[4:]):
    buf = b""
    s.send(f"sudo -n bash -c '{c}' 2>&1; echo __END{i}__\r".encode())
    until(rf"__END{i}__\r?\n".encode(), 600)
    print(re.sub(rb"\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\\]*\\\\?", b"", buf).decode(errors="replace"))
