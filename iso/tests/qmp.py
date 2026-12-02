#!/usr/bin/env python3
"""Minimal QMP client: qmp.py <sock> '<json cmd>' ... (prints each 'return'/'error' reply, skips events)."""
import json, socket, sys
s = socket.socket(socket.AF_UNIX); s.settimeout(30); s.connect(sys.argv[1]); f = s.makefile("rw")
f.readline()
def cmd(c):
    f.write(c + "\n"); f.flush()
    while True:
        r = json.loads(f.readline())
        if "return" in r or "error" in r:
            return r
cmd('{"execute":"qmp_capabilities"}')
for c in sys.argv[2:]:
    print(json.dumps(cmd(c)), flush=True)
