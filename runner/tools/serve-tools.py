#!/usr/bin/env python3
# Serves runner/tools on 127.0.0.1:5302 with CORS, so the signed-in WWS tab (127.0.0.1:5200) can fetch and run
# wws-import-site.js, wws-post-import.js, editor-check.js and cfg/<slug>.json. Local only; start it in its own terminal.
import functools, http.server, os

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *args):
        pass

here = os.path.dirname(os.path.abspath(__file__))
http.server.ThreadingHTTPServer(('127.0.0.1', 5302), functools.partial(Handler, directory=here)).serve_forever()
