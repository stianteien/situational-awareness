#!/usr/bin/env python3
"""MVP REST API skeleton for image analysis (Ticket #25). Stdlib only, no deps.

Endpoints:
  GET  /health  -> 200 {"status": "ok"}
  POST /analyze -> 200 {"status": "accepted", "content_type": ..., "size_bytes": ...}
                   raw image bytes as request body; analysis is stubbed.
  Wrong method / empty body / non-image Content-Type -> 4xx {"error": ...}.

Usage: python3 api/server.py [--port PORT]   (default 8001; the app uses 8000)
"""

import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class ImageAnalysisHandler(BaseHTTPRequestHandler):
    def _json(self, status, payload):
        body = json.dumps(payload).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        # Ticket #31: the app at :8000 POSTs captures from a different origin.
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        # CORS preflight for POST /analyze (Content-Type: image/png is not a
        # CORS-simple content type, so the browser sends a preflight first).
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_GET(self):
        path = self.path.split('?')[0]
        if path == '/health':
            self._json(200, {'status': 'ok'})
        elif path == '/analyze':
            self._json(405, {'error': 'method not allowed: use POST'})
        else:
            self._json(404, {'error': 'not found'})

    def do_POST(self):
        # The capture endpoint carries the drone position as ?pos=x,y,z.
        path = self.path.split('?')[0]
        if path == '/health':
            self._json(405, {'error': 'method not allowed: use GET'})
            return
        if path != '/analyze':
            self._json(404, {'error': 'not found'})
            return
        length = int(self.headers.get('Content-Length') or 0)
        if length:
            self.rfile.read(length)  # raw image bytes; discarded (analysis stubbed)
        content_type = self.headers.get('Content-Type', '')
        if not content_type.startswith('image/'):
            self._json(415, {'error': 'Content-Type must be image/*'})
        elif not length:
            self._json(400, {'error': 'empty body'})
        else:
            self._json(200, {
                'status': 'accepted',
                'content_type': content_type,
                'size_bytes': length,
            })


def main():
    parser = argparse.ArgumentParser(description='MVP image-analysis API skeleton')
    parser.add_argument('--port', type=int, default=8001, help='port to listen on (0 = ephemeral)')
    args = parser.parse_args()
    server = ThreadingHTTPServer(('', args.port), ImageAnalysisHandler)
    print(f'Listening on port {server.socket.getsockname()[1]}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()