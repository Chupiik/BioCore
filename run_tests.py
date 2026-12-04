"""Run all automatic tests of BioCore.

Run:  .venv/bin/python run_tests.py      (needs Google Chrome and internet)

A local web server lives only inside this script and stops with it. Chrome runs headless with a
fresh temporary profile, so progress saved in your own browser is not touched.
"""
import functools
import http.server
import os
import queue
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

ROOT = Path(__file__).parent.resolve()
CHROME = os.environ.get("CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
reports = queue.Queue()

# tests.html only writes its result into the page; this snippet sends it back to the script
REPORTER = b"""<script>const timer = setInterval(() => { if (/^(PASS|FAIL)/.test(document.title)) {
clearInterval(timer); fetch('/report', {method: 'POST', body: document.getElementById('out').textContent}); } }, 200);</script>"""


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        if self.path.startswith("/tests.html"):
            body = (ROOT / "tests.html").read_bytes().replace(b"</body>", REPORTER + b"</body>")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(body)
        else:
            super().do_GET()

    def do_POST(self):
        reports.put(self.rfile.read(int(self.headers["Content-Length"])).decode())
        self.send_response(204)
        self.end_headers()


def run_page(base, page, timeout):
    with tempfile.TemporaryDirectory() as profile:
        chrome = subprocess.Popen(
            [CHROME, "--headless=new", f"--user-data-dir={profile}", "--window-size=1000,1000",
             "--no-first-run", f"{base}/{page}"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            return reports.get(timeout=timeout)
        except queue.Empty:
            return f"FAIL: {page} gave no result within {timeout} s"
        finally:
            chrome.terminate()
            chrome.wait(timeout=20)


def main():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    ok = True
    try:
        for title, page, timeout in [("Logic", "tests.html", 90), ("Click-through", "e2e.html?report=1", 240)]:
            result = run_page(base, page, timeout)
            ok &= result.startswith("PASS")
            if title == "Logic":                      # the list of question kinds is long, keep it short
                head, *rest = result.split("\n")
                result = "\n".join([head.split(" (")[0], *rest])
            print(f"== {title}\n{result}\n", flush=True)
    finally:
        server.shutdown()
    print("== Data", flush=True)
    data = subprocess.run([sys.executable, "-B", str(ROOT / "check_data.py")], cwd=ROOT, timeout=180)
    ok &= data.returncode == 0
    print("\nALL PASS" if ok else "\nSOMETHING FAILED")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
