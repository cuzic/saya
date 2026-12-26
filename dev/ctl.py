#!/usr/bin/env python3
"""testcomp の制御ソケットに命令を送る。usage: ctl.py <socket> <command>...  （"sleep S" で待つ）"""
import socket, sys, time
s = socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); f = s.makefile()
for cmd in sys.argv[2:]:
    if cmd.startswith('sleep'): time.sleep(float(cmd.split()[1])); continue
    s.sendall((cmd + '\n').encode()); print(f.readline().strip())
