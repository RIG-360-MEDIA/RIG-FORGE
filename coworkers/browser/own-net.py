"""Starts Chromium in a network of its own (Linux), in which nothing stands but the way to the filter.

    python3 -I own-net.py <port> <the filter's socket> <chromium> <words for chromium...>

The kernel gives this program an empty network. Chromium finds one address in it, 127.0.0.1:<port>, and whatever is said
there goes to the filter's socket. A page that breaks out of Chromium still finds no other program of this computer, no
other machine and no internet: only the filter, which lets it go to public addresses alone. Needs no rights of its own.
Whatever fails here ends it, so Chromium never starts without this wall.
"""
import ctypes
import fcntl
import os
import signal
import socket
import struct
import sys
import threading

NEW_USER, NEW_NET = 0x10000000, 0x40000000
GET_FLAGS, SET_FLAGS, UP = 0x8913, 0x8914, 0x1
END_WITH_PARENT = 1
libc = ctypes.CDLL(None, use_errno=True)


def put(path, words):
    with open(path, "w", encoding="ascii") as f:
        f.write(words)


def empty_network():
    uid, gid = os.getuid(), os.getgid()
    if libc.unshare(NEW_USER | NEW_NET) != 0:
        raise OSError(ctypes.get_errno(), "this computer allows no network of its own")
    put("/proc/self/setgroups", "deny")
    put("/proc/self/uid_map", f"{uid} {uid} 1")
    put("/proc/self/gid_map", f"{gid} {gid} 1")
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        name = b"lo".ljust(16, b"\0")
        flags = struct.unpack("16xH22x", fcntl.ioctl(s, GET_FLAGS, struct.pack("16sH22x", name, 0)))[0]
        fcntl.ioctl(s, SET_FLAGS, struct.pack("16sH22x", name, flags | UP))


def pour(a, b):
    try:
        while True:
            part = a.recv(65536)
            if not part:
                break
            b.sendall(part)
        b.shutdown(socket.SHUT_WR)
    except OSError:
        # One side is gone: so is the other. Both threads of the pair end by it.
        for s in (a, b):
            try:
                s.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


def carry(near, way):
    with near, socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as far:
        try:
            far.connect(way)
        except OSError:
            return
        back = threading.Thread(target=pour, args=(far, near), daemon=True)
        back.start()
        pour(near, far)
        back.join()


def serve(door, way):
    threading.stack_size(256 * 1024)
    while True:
        near, _ = door.accept()
        near.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        threading.Thread(target=carry, args=(near, way), daemon=True).start()


def main():
    port, way, program = int(sys.argv[1]), sys.argv[2], sys.argv[3]
    empty_network()
    door = socket.create_server(("127.0.0.1", port), backlog=256)
    parent = os.getpid()
    if os.fork() == 0:
        libc.prctl(END_WITH_PARENT, signal.SIGKILL, 0, 0, 0)
        if os.getppid() != parent:
            os._exit(1)
        # The lines between Playwright and Chromium are not for this part: held open here, their end would never be seen.
        keep = door.fileno()
        for d in os.listdir("/proc/self/fd"):
            if int(d) != keep:
                try:
                    os.close(int(d))
                except OSError:
                    pass
        serve(door, way)
    door.close()
    os.execv(program, [program, *sys.argv[4:]])


main()
