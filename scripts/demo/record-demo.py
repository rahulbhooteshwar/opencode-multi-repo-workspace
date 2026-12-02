"""Records docs/demo.gif from the real OpenCode v2 TUI.

Requirements: an OpenCode v2 binary (OPENCODE_BIN), Python 3 with `pyte` and
`Pillow`, JetBrains Mono, and demo repositories created by setup-demo.sh under
/projects. The model is a local scripted mock (no network, no API key); every
other part of the recording is the real OpenCode UI running this plugin.

    bash scripts/demo/setup-demo.sh
    OPENCODE_BIN=/path/to/opencode python3 scripts/demo/record-demo.py docs/demo.gif
"""

import http.server
import json
import os
import shutil
import sys
import tempfile
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from terminal import Renderer, Terminal  # noqa: E402

PLUGIN_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
WORKSPACE = "/projects/my-workspace"
MODEL_PORT = 47950

FINAL_ANSWER = (
    "I read frontend's AGENTS.md and backend's handler. Each change stays in its own repository:\n\n"
    "1. shared-library: add `displayName?: string` to `User` in src/user.ts\n"
    "2. backend: accept and persist `displayName` in internal/users (branch develop)\n"
    "3. frontend: add the field to ProfileForm, following its AGENTS.md (react-hook-form + shared zod schema)\n\n"
    "Each repository gets its own commit. Shall I start with shared-library?"
)

SCRIPT = [
    {"tool": "workspace_repo_instructions", "args": {"name": "frontend"}},
    {"tool": "read", "args": {"path": "/projects/backend/internal/users/handler.go"}},
    {"text": FINAL_ANSWER},
]


class MockModel(http.server.BaseHTTPRequestHandler):
    step = 0

    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"data":[{"id":"mock"}]}')

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        agent_loop = bool(body.get("tools"))
        if agent_loop:
            nxt = SCRIPT[MockModel.step] if MockModel.step < len(SCRIPT) else {"text": "Done."}
            MockModel.step += 1
        else:
            nxt = {"text": "Add displayName across repositories"}
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.end_headers()

        def send(obj):
            base = {"id": "c", "object": "chat.completion.chunk", "created": 1, "model": "mock"}
            self.wfile.write(("data: " + json.dumps({**base, **obj}) + "\n\n").encode())
            self.wfile.flush()

        if "tool" in nxt:
            call = {"index": 0, "id": f"call_{MockModel.step}", "type": "function",
                    "function": {"name": nxt["tool"], "arguments": json.dumps(nxt["args"])}}
            send({"choices": [{"index": 0, "delta": {"role": "assistant", "tool_calls": [call]}}]})
            send({"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]})
        else:
            # Stream word by word so the answer appears progressively.
            words = nxt["text"].split(" ")
            for i, word in enumerate(words):
                send({"choices": [{"index": 0, "delta": {"role": "assistant", "content": word + (" " if i < len(words) - 1 else "")}}]})
                time.sleep(0.03 if agent_loop else 0)
            send({"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
        send({"choices": [], "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}})
        self.wfile.write(b"data: [DONE]\n\n")


class Recorder:
    def __init__(self, term, renderer):
        self.term, self.renderer = term, renderer
        self.frames = []  # (image, duration_ms)
        self.last_text = None

    def snap(self, hold_ms=80):
        text = self.term.text()
        if text == self.last_text and self.frames:
            img, dur = self.frames[-1]
            self.frames[-1] = (img, dur + hold_ms)
            return
        self.last_text = text
        self.frames.append((self.renderer.render(self.term.screen), hold_ms))

    def idle(self, seconds, step=0.1):
        end = time.time() + seconds
        while time.time() < end:
            self.term.pump(step)
            self.snap(int(step * 1000))

    def type(self, text, delay=0.045):
        for ch in text:
            self.term.send(ch)
            self.term.pump(delay)
            self.snap(int(delay * 1000) + 15)

    def enter(self):
        self.term.send("\r")

    def until(self, needle, timeout=30):
        end = time.time() + timeout
        while needle not in self.term.text():
            if time.time() > end:
                raise TimeoutError(f"waiting for {needle!r}\n{self.term.text()}")
            self.term.pump(0.1)
            self.snap(100)


def main(out):
    binary = os.environ.get("OPENCODE_BIN", "opencode")
    home = tempfile.mkdtemp(prefix="mrw-demo-home-")
    os.makedirs(f"{home}/.config/opencode")
    with open(f"{home}/.config/opencode/opencode.jsonc", "w") as f:
        json.dump({
            "model": "mock/mock",
            "providers": {"mock": {
                "name": "Demo", "env": ["MOCK_API_KEY"],
                "package": "@opencode/ai/providers/openai-compatible",
                "settings": {"baseURL": f"http://127.0.0.1:{MODEL_PORT}/v1"},
                "models": {"mock": {"name": "demo-model"}},
            }},
        }, f)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", MODEL_PORT), MockModel)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    env = {
        "HOME": home, "XDG_CONFIG_HOME": f"{home}/.config", "XDG_DATA_HOME": f"{home}/.local/share",
        "XDG_STATE_HOME": f"{home}/.local/state", "XDG_CACHE_HOME": f"{home}/.cache",
        "PATH": os.environ["PATH"], "TERM": "xterm-256color", "COLORTERM": "truecolor",
        "MOCK_API_KEY": "demo", "LANG": "C.UTF-8",
    }
    term = Terminal([binary, "--standalone"], WORKSPACE, env, cols=110, rows=34)
    rec = Recorder(term, Renderer(term.cols, term.rows))
    try:
        term.wait_for("Ask anything", timeout=60)
        rec.idle(1.2)
        right = "\x1b[C"
        for path, desc, answer in [
            ("../frontend", "React web app", "always"),
            ("../backend", "REST API", "no-access"),
            ("../shared-library", "Shared types", "always"),
        ]:
            flag = " --no-access" if answer == "no-access" else ""
            rec.type(f'/repo add {path} --description "{desc}"{flag}')
            rec.idle(0.3)
            rec.enter()
            if answer == "always":
                # OpenCode's own permission prompt, raised by the access request after registration.
                rec.until("Permission required")
                rec.idle(1.6)
                term.send(right)  # Allow once -> Always allow
                rec.idle(0.9)
                term.send("\r")
            rec.until(f"Registered repository \"{path[3:]}\"")
            rec.idle(1.4)
        rec.type("/repo list")
        rec.idle(0.3)
        rec.enter()
        rec.until("Registered repositories:")
        rec.idle(4.0)
        rec.type("Add an optional displayName to user profiles across the workspace")
        rec.idle(0.4)
        rec.enter()
        mode = os.environ.get("DEMO_PROBE")
        if mode == "permission":
            rec.idle(6)
            rec.renderer.render(term.screen).save("/tmp/claude-0/demo/perm.png")
            print(term.text())
            return
        # frontend was approved with "Always allow": no prompt. backend was added with --no-access: OpenCode asks.
        rec.until("Permission required", timeout=60)
        rec.idle(3.0)
        term.send("\r")  # Allow once
        rec.until("Shall I start", timeout=60)
        rec.idle(5.0)
        save_gif(rec.frames, out)
    finally:
        term.close()
        server.shutdown()
        shutil.rmtree(home, ignore_errors=True)


def save_gif(frames, out):
    images = [img.convert("RGB") for img, _ in frames]
    durations = [max(20, int(d)) for _, d in frames]
    # Shared adaptive palette keeps the file small and colors stable across frames.
    palette_src = images[len(images) // 2].quantize(colors=128, method=2)
    paletted = [img.quantize(palette=palette_src, dither=0) for img in images]
    paletted[0].save(out, save_all=True, append_images=paletted[1:], duration=durations, loop=0, optimize=True, disposal=1)
    print(f"wrote {out}: {len(frames)} frames, {sum(durations) / 1000:.1f}s, {os.path.getsize(out) // 1024} KiB")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "docs/demo.gif")
