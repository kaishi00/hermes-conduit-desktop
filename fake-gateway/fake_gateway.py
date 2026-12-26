#!/usr/bin/env python3
"""Minimal stdlib-only fake Hermes dashboard + gateway for offline testing."""
import base64
import hashlib
import json
import os
import struct
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("FAKE_PORT", "8911"))
TOKEN = "fake-token-123"
COOKIE = "session=fake-cookie"
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

SESSIONS = [
    {"id": "s1", "title": "Fake chat one", "preview": "hello from fake",
     "started_at": 1700000000, "message_count": 2, "source": "tui"},
    {"id": "s2", "title": "Second chat", "preview": "",
     "started_at": 1700000100, "message_count": 0, "source": "tui"},
]
RESUME_S1 = {
    "session_id": "s1",
    "message_count": 2,
    "messages": [
        {"role": "user", "text": "hi fake"},
        {"role": "assistant", "text": "hello from fake gateway"},
    ],
    "info": {},
}


def event(etype, payload, session_id=None):
    params = {"type": etype, "payload": payload}
    if session_id is not None:
        params["session_id"] = session_id
    return {"jsonrpc": "2.0", "method": "event", "params": params}


class WS:
    def __init__(self, handler):
        self.r = handler.rfile
        self.w = handler.wfile

    def _exact(self, n):
        data = self.r.read(n)
        if len(data) != n:
            raise EOFError("short websocket read")
        return data

    def send(self, opcode, payload=b""):
        n = len(payload)
        if n < 126:
            head = struct.pack("!BB", 0x80 | opcode, n)
        elif n < 65536:
            head = struct.pack("!BBH", 0x80 | opcode, 126, n)
        else:
            head = struct.pack("!BBQ", 0x80 | opcode, 127, n)
        self.w.write(head + payload)
        self.w.flush()

    def send_text(self, text):
        self.send(0x1, text.encode("utf-8"))

    def recv(self):
        """Return next text message; handle ping/pong/close inline."""
        buf = b""
        while True:
            b1, b2 = self._exact(2)
            fin, opcode, masked = bool(b1 & 0x80), b1 & 0x0F, bool(b2 & 0x80)
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._exact(8))[0]
            key = self._exact(4) if masked else b""
            data = self._exact(length)
            if masked:
                data = bytes(b ^ key[i % 4] for i, b in enumerate(data))
            if opcode == 0x8:
                self.send(0x8, b"")
                raise EOFError("client closed")
            if opcode == 0x9:
                self.send(0xA, data)
                continue
            if opcode == 0xA:
                continue
            if opcode == 0x1:
                buf = data
            elif opcode == 0x0:
                buf += data
            else:
                continue
            if fin:
                return buf.decode("utf-8", "replace")


def dispatch(ws, msg):
    method = msg.get("method")
    params = msg.get("params") or {}
    rid = msg.get("id")
    events = []
    if method in ("client.capabilities", "client.hello", "gateway.ping"):
        result = {}
    elif method == "session.list":
        result = {"sessions": SESSIONS}
    elif method in ("session.resume", "session.history"):
        sid = params.get("session_id", "s1")
        result = dict(RESUME_S1, session_id=sid) if sid == "s1" else {
            "session_id": sid, "message_count": 0, "messages": [], "info": {}}
    elif method == "session.create":
        result = {"session_id": "s-new"}
    elif method == "prompt.submit":
        sid = params.get("session_id", "s1")
        result = {"status": "streaming"}
        events = [
            event("message.start", {"text": ""}, sid),
            event("message.delta", {"text": "Hel"}, sid),
            event("message.delta", {"text": "lo "}, sid),
            event("message.delta", {"text": "world"}, sid),
            event("message.complete", {"text": "Hello world", "status": "complete"}, sid),
        ]
    elif method == "session.interrupt":
        result = {"ok": True}
    else:
        if rid is not None:
            ws.send_text(json.dumps({"jsonrpc": "2.0", "id": rid,
                                     "error": {"code": -32601, "message": "Method not found"}}))
        return
    if rid is not None:
        ws.send_text(json.dumps({"jsonrpc": "2.0", "id": rid, "result": result}))
    for ev in events:
        ws.send_text(json.dumps(ev))


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def _json(self, status, obj, extra_headers=()):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        for k, v in extra_headers:
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _authorized(self):
        return (COOKIE in self.headers.get("Cookie", "") or
                self.headers.get("X-Hermes-Session-Token") == TOKEN)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/":
            body = ('<!doctype html><html><body><script>\n'
                    f'__HERMES_SESSION_TOKEN__ = "{TOKEN}";\n'
                    '</script></body></html>\n').encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif path == "/api/status":
            self._json(200, {"auth_required": False, "version": "fake-1",
                             "auth_providers": ["basic", "session-token"]})
        elif path == "/api/auth/providers":
            self._json(200, {"providers": [{"name": "basic"}, {"name": "session-token"}]})
        elif path == "/api/ws":
            key = self.headers.get("Sec-WebSocket-Key")
            if key is None or "websocket" not in self.headers.get("Upgrade", "").lower():
                self._json(400, {"error": "websocket upgrade required"})
                return
            accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode("ascii")).digest()).decode("ascii")
            self.send_response(101, "Switching Protocols")
            self.send_header("Upgrade", "websocket")
            self.send_header("Connection", "Upgrade")
            self.send_header("Sec-WebSocket-Accept", accept)
            self.end_headers()
            self.close_connection = True
            ws = WS(self)
            ws.send_text(json.dumps(event("gateway.ready", {
                "replay_epoch": "fake-1", "skin": {}, "change_events": False})))
            try:
                while True:
                    msg = json.loads(ws.recv())
                    if isinstance(msg, dict):
                        dispatch(ws, msg)
            except (EOFError, OSError, ValueError):
                pass
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except ValueError:
            body = {}
        if not isinstance(body, dict):
            body = {}
        if path == "/auth/password-login":
            allowed = (os.environ.get("FAKE_PASSWORD", "testpass"), "testpass")
            if body.get("password") in allowed and body.get("provider", "basic") == "basic":
                self._json(200, {"status": "ok"}, [("Set-Cookie", f"{COOKIE}; Path=/")])
            else:
                self._json(401, {"error": "unauthorized"})
        elif path == "/api/auth/ws-ticket":
            if self._authorized():
                self._json(200, {"ticket": "fakedticket"})
            else:
                self._json(401, {"error": "unauthorized"})
        else:
            self._json(404, {"error": "not found"})


if __name__ == "__main__":
    print(f"fake-gateway listening {PORT}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
