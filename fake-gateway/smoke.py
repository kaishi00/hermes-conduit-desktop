#!/usr/bin/env python3
"""Tiny stdlib WebSocket smoke test for fake_gateway.py."""
import base64
import hashlib
import json
import os
import socket
import struct
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8913


def recv_exact(sock, n):
    out = b""
    while len(out) < n:
        chunk = sock.recv(n - len(out))
        if not chunk:
            raise EOFError("short read")
        out += chunk
    return out


def send(sock, obj):
    data = json.dumps(obj).encode("utf-8")
    mask = os.urandom(4)
    head = struct.pack("!BB", 0x81, 0x80 | (len(data) if len(data) < 126 else 126))
    if len(data) >= 126:
        head += struct.pack("!H", len(data))
    sock.sendall(head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))


def recv(sock):
    b1, b2 = recv_exact(sock, 2)
    n = b2 & 0x7F
    if n == 126:
        n = struct.unpack("!H", recv_exact(sock, 2))[0]
    elif n == 127:
        n = struct.unpack("!Q", recv_exact(sock, 8))[0]
    assert not (b2 & 0x80), "server frame must be unmasked"
    return json.loads(recv_exact(sock, n))


with socket.create_connection(("127.0.0.1", PORT), timeout=5) as s:
    key = base64.b64encode(os.urandom(16)).decode("ascii")
    s.sendall((f"GET /api/ws HTTP/1.1\r\nHost: 127.0.0.1:{PORT}\r\n"
               "Upgrade: websocket\r\nConnection: Upgrade\r\n"
               f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode("ascii"))
    resp = b""
    while b"\r\n\r\n" not in resp:
        resp += s.recv(4096)
    accept = base64.b64encode(hashlib.sha1(
        (key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode("ascii")).digest()).decode("ascii")
    assert b"101 Switching Protocols" in resp and accept.encode() in resp, resp

    ready = recv(s)
    assert ready["method"] == "event" and ready["params"]["type"] == "gateway.ready", ready
    assert ready["params"]["payload"]["replay_epoch"] == "fake-1", ready

    send(s, {"jsonrpc": "2.0", "id": 1, "method": "session.list", "params": {}})
    ans = recv(s)
    assert ans["id"] == 1 and any(x["id"] == "s1" for x in ans["result"]["sessions"]), ans

    send(s, {"jsonrpc": "2.0", "id": 2, "method": "prompt.submit",
             "params": {"session_id": "s1", "text": "hi", "submission_id": "sub-1"}})
    assert recv(s)["result"]["status"] == "streaming"
    deltas = []
    for _ in range(5):
        ev = recv(s)
        assert ev["method"] == "event" and ev["params"]["session_id"] == "s1", ev
        deltas.append((ev["params"]["type"], ev["params"]["payload"].get("text")))
    assert deltas == [("message.start", ""), ("message.delta", "Hel"),
                      ("message.delta", "lo "), ("message.delta", "world"),
                      ("message.complete", "Hello world")], deltas

    send(s, {"jsonrpc": "2.0", "id": 3, "method": "does.not.exist", "params": {}})
    assert recv(s)["error"]["code"] == -32601
    print("smoke ok: gateway.ready, session.list(s1), prompt.submit stream, -32601")
