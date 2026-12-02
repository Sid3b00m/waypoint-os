import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

from radio_ai_gateway.llm import HTTPChat


class Fake(BaseHTTPRequestHandler):
    seen = []

    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Fake.seen.append((self.path, body))
        if self.path == "/api/chat":
            if "think" in body and body["model"] == "old":
                self.send_response(400)
                self.end_headers()
                self.wfile.write(b'{"error":"think value not supported"}')
                return
            out = {"message": {"role": "assistant", "content": "ollama ok"}}
        else:
            out = {"choices": [{"message": {"content": "openai ok"}}]}
        data = json.dumps(out).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(data)


def serve():
    s = HTTPServer(("127.0.0.1", 0), Fake)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, f"http://127.0.0.1:{s.server_port}"


BASE = {"temperature": 0.4, "max_tokens": 100, "timeout_s": 5, "think": False, "api_key_env": ""}


def test_ollama_failover_and_request_shape():
    s, url = serve()
    c = HTTPChat({**BASE, "provider": "ollama",
                  "endpoints": [{"url": "http://127.0.0.1:9", "model": "x"}, {"url": url, "model": "llama3.2:3b"}]})
    assert c.chat([{"role": "user", "content": "hi"}]) == "ollama ok"
    path, body = Fake.seen[-1]
    assert path == "/api/chat" and body["stream"] is False and body["think"] is False
    assert body["options"]["num_predict"] == 100
    s.shutdown()


def test_ollama_think_fallback_and_openai():
    s, url = serve()
    c = HTTPChat({**BASE, "provider": "ollama", "endpoints": [{"url": url, "model": "old"}]})
    assert c.chat([{"role": "user", "content": "hi"}]) == "ollama ok"
    o = HTTPChat({**BASE, "provider": "openai", "endpoints": [{"url": url, "model": "m"}]})
    assert o.chat([{"role": "user", "content": "hi"}]) == "openai ok"
    assert Fake.seen[-1][0] == "/v1/chat/completions"
    s.shutdown()
