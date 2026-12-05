#!/usr/bin/env python3
"""A local stand-in for the Gemies API, to test the chat's stream from the emulator (10.0.2.2:8787).

It is not the API and no model is behind it: every reply is invented test text that says so. What it checks
is what the app does with a stream: text arriving in pieces, the paragraph separator that starts another
bubble, an error before the stream, an error in it, a connection that drops, a slow reply to cancel. The text
of the person's message picks the case:

  fail402   -> HTTP 402 {"error": {"code": "insufficient_credits"}}   (no stream)
  fail401   -> HTTP 401 every time
  midfail   -> some text, then an in-stream {"error": {"code": "turn_interrupted"}}
  drop      -> some text, then the connection closes with no [DONE]
  slow      -> a reply that takes 20 seconds (cancel it)
  markdown  -> a reply with a heading, a list and code
  anything else -> a short reply of two bubbles

Each request is logged on stdout (method, path, the headers that matter, the body).

    python3 packages/native/scripts/mock-chat-server.py [port]
"""
import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SEP = " "
SEEN_TURNS = {}

# The assistant's settings (Settings -> Memory, Personalization, Notifications, Devices): shapes of `GET /memory`,
# `GET /notifications/email-alerts` and `GET /devices` as packages/api/src/routes write them, with invented values;
# the PUTs and the DELETE change them so a second read shows what the app wrote.
MEMORY = {"_id": "m-fixture", "settings": {"autoSaveEnabled": True, "recallEnabled": True}, "preferences": {"language": "es-ES"}}
ALERTS = {"alia": {"enabled": True}, "agents": []}
DEVICES = [
    {"id": "d-fixture-1", "name": "FIXTURE Pixel", "model": "Pixel 10 Pro", "os": "Android 16", "agentIds": [],
     "capabilities": ["contacts", "location"], "lastSeenAt": "2026-12-05T08:12:00.000Z", "createdAt": "2026-11-20T10:00:00.000Z"},
]


def frame(n, payload):
    return f"id: {n}\ndata: {json.dumps(payload) if not isinstance(payload, str) else payload}\n\n"


def delta(text):
    return {"choices": [{"delta": {"content": text}}]}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def _json(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        return json.loads(raw) if raw else {}

    def do_GET(self):
        print("GET", self.path, "authorization=" + str(self.headers.get("Authorization")), flush=True)
        if self.path == "/memory":
            return self._json(200, MEMORY)
        if self.path == "/notifications/email-alerts":
            return self._json(200, ALERTS)
        if self.path == "/devices":
            return self._json(200, {"devices": DEVICES})
        if self.path.startswith("/agents/me"):
            return self._json(200, {"agents": []})
        if self.path.startswith("/conversations"):
            return self._json(200, {"conversations": [], "nextCursor": None, "hasMore": False})
        self._json(404, {"error": "not found"})

    def do_PUT(self):
        body = self._read()
        print("PUT", self.path, "authorization=" + str(self.headers.get("Authorization")), json.dumps(body), flush=True)
        if self.path == "/memory/settings":
            MEMORY["settings"]["recallEnabled"] = bool(body.get("recallEnabled"))
            return self._json(200, MEMORY["settings"])
        if self.path == "/memory/preferences":
            # Replaces the block: what is not named is cleared, as the API does.
            MEMORY["preferences"] = {k: body[k] for k in ("language", "tone", "responseLength") if body.get(k) is not None}
            return self._json(200, MEMORY)
        if self.path == "/notifications/email-alerts":
            if body.get("agentId") is None:
                ALERTS["alia"]["enabled"] = bool(body.get("enabled"))
            return self._json(200, {"agentId": body.get("agentId"), "enabled": bool(body.get("enabled"))})
        self._json(404, {"error": "not found"})

    def do_DELETE(self):
        print("DELETE", self.path, "authorization=" + str(self.headers.get("Authorization")), flush=True)
        if self.path.startswith("/devices/"):
            DEVICES[:] = [d for d in DEVICES if d["id"] != self.path.split("/")[2]]
            self.send_response(204)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self._json(404, {"error": "not found"})

    def do_POST(self):
        body = self._read()
        print("POST", self.path, "authorization=" + str(self.headers.get("Authorization")),
              "idempotency-key=" + str(self.headers.get("Idempotency-Key")), json.dumps(body), flush=True)
        if self.path == "/conversations/new":
            return self._json(200, {"id": "conv-fixture-1", "title": "FIXTURE"})
        if self.path != "/v1/chat/completions":
            return self._json(404, {"error": "not found"})
        text = ""
        for message in body.get("messages", []):
            if message.get("role") == "user":
                text = message.get("content", "")
        if "fail401" in text:
            return self._json(401, {"error": "Unauthorized"})
        if "fail402" in text:
            return self._json(402, {"error": {"code": "insufficient_credits", "message": "FIXTURE: no credits"}})
        turn = body.get("turnId")
        SEEN_TURNS[turn] = SEEN_TURNS.get(turn, 0) + 1
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()

        def send(data):
            raw = data.encode()
            self.wfile.write(f"{len(raw):x}\r\n".encode() + raw + b"\r\n")
            self.wfile.flush()

        n = 0

        def emit(payload, pause=0.12):
            nonlocal n
            n += 1
            send(frame(n, payload))
            time.sleep(pause)

        try:
            if "markdown" in text:
                pieces = ["# FIXTURE heading\n\nA reply ", "with **bold**, ", "a list:\n\n- one\n- two\n\n", "and `code`:\n\n```kotlin\nval x = 1\n```\n"]
            elif "slow" in text:
                pieces = ["FIXTURE slow reply, word %d " % i for i in range(100)]
            elif "midfail" in text or "drop" in text:
                pieces = ["FIXTURE partial reply that ", "will not finish"]
            else:
                pieces = ["FIXTURE reply: you said \"" + text[:40] + "\". ", "This is invented test text.", SEP, "A second bubble starts here ", "and finishes."]
            for piece in pieces:
                emit(delta(piece), 0.2 if "slow" in text else 0.12)
            if "midfail" in text:
                emit({"error": {"code": "turn_interrupted", "message": "FIXTURE interrupted"}})
            elif "drop" in text:
                self.close_connection = True
                return
            else:
                emit("[DONE]", 0)
            send("")
        except (BrokenPipeError, ConnectionResetError):
            print("client closed the connection", flush=True)
            self.close_connection = True


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8787
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
