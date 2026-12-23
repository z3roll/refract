#!/usr/bin/env python3
"""收自测页发来的报告：python3 tests/safari/collect.py <保存到哪个文件>

只听本机的 8765 端口，每收到一份就覆盖写入，一直运行到被停掉。
"""
import http.server
import pathlib
import sys

PORT = 8765


class Handler(http.server.BaseHTTPRequestHandler):
    def reply(self, code):
        self.send_response(code)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "content-type")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_OPTIONS(self):
        self.reply(204)

    def do_POST(self):
        if self.path != "/report":
            return self.reply(404)
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        OUT.write_bytes(body)
        self.reply(200)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    OUT = pathlib.Path(sys.argv[1])
    http.server.HTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
