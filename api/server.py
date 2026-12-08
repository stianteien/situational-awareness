#!/usr/bin/env python3
"""Image-analysis API with persistent storage (Ticket #30).

Endpoints:
  GET  /health  -> 200 {"status": "ok"}
  POST /analyze -> 200 {"status": "accepted", "content_type": ..., "size_bytes": ...,
                   "object_key": ...}
                   raw image bytes as request body; bytes are uploaded to a
                   rustfs (S3-compatible) bucket object and one metadata row is
                   inserted into postgres. Without storage env the response
                   omits "object_key" and the bytes are discarded (analysis
                   itself is still stubbed).
  Wrong method / empty body / non-image Content-Type -> 4xx {"error": ...}.

Storage config (env; persistence activates when RUSTFS_ENDPOINT + PG_HOST set):
  RUSTFS_ENDPOINT (e.g. http://rustfs:9000), RUSTFS_ACCESS_KEY, RUSTFS_SECRET_KEY,
  RUSTFS_BUCKET (default "uploads")
  PG_HOST, PG_PORT (default 5432), PG_USER, PG_PASSWORD, PG_DB
  STORAGE_BACKEND=stub -> object_key path with no I/O (for tests without docker).

pg8000 is imported lazily, so the server runs without it in stub/no-storage mode.
Usage: python3 api/server.py [--port PORT]   (default 8001; the app uses 8000)
"""

import argparse
import hashlib
import hmac
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

EXTENSIONS = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/bmp': 'bmp',
    'image/tiff': 'tiff',
}

RUSTFS_ENDPOINT = os.environ.get('RUSTFS_ENDPOINT', '')
RUSTFS_ACCESS_KEY = os.environ.get('RUSTFS_ACCESS_KEY', '')
RUSTFS_SECRET_KEY = os.environ.get('RUSTFS_SECRET_KEY', '')
RUSTFS_BUCKET = os.environ.get('RUSTFS_BUCKET', 'uploads')
PG_HOST = os.environ.get('PG_HOST', '')
PG_PORT = int(os.environ.get('PG_PORT', '5432'))
PG_USER = os.environ.get('PG_USER', '')
PG_PASSWORD = os.environ.get('PG_PASSWORD', '')
PG_DB = os.environ.get('PG_DB', '')
STUB_BACKEND = os.environ.get('STORAGE_BACKEND') == 'stub'


def storage_enabled():
    return STUB_BACKEND or bool(RUSTFS_ENDPOINT and PG_HOST)


def _hmac(key, msg):
    return hmac.new(key, msg.encode('utf-8'), hashlib.sha256).digest()


def _sigv4_headers(method, path, body, now=None):
    """SigV4 headers for an S3 request against RUSTFS_ENDPOINT (path style)."""
    now = now or datetime.now(timezone.utc)
    host = re.sub(r'^\w+://', '', RUSTFS_ENDPOINT)
    amzdate = now.strftime('%Y%m%dT%H%M%SZ')
    datestamp = amzdate[:8]
    payload_hash = hashlib.sha256(body).hexdigest()
    canonical_uri = urllib.parse.quote(path, safe='/')
    canonical_headers = (
        f'host:{host}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amzdate}\n'
    )
    signed_headers = 'host;x-amz-content-sha256;x-amz-date'
    canonical_request = (
        f'{method}\n{canonical_uri}\n\n{canonical_headers}\n{signed_headers}\n{payload_hash}'
    )
    scope = f'{datestamp}/us-east-1/s3/aws4_request'
    string_to_sign = (
        f'AWS4-HMAC-SHA256\n{amzdate}\n{scope}\n'
        f'{hashlib.sha256(canonical_request.encode("utf-8")).hexdigest()}'
    )
    key = f'AWS4{RUSTFS_SECRET_KEY}'.encode('utf-8')
    for part in (datestamp, 'us-east-1', 's3', 'aws4_request'):
        key = _hmac(key, part)
    signature = hmac.new(key, string_to_sign.encode('utf-8'), hashlib.sha256).hexdigest()
    return {
        'x-amz-date': amzdate,
        'x-amz-content-sha256': payload_hash,
        'Authorization': (
            f'AWS4-HMAC-SHA256 Credential={RUSTFS_ACCESS_KEY}/{scope}, '
            f'SignedHeaders={signed_headers}, Signature={signature}'
        ),
    }


def _s3_request(method, path, body=b'', content_type=None):
    headers = _sigv4_headers(method, path, body)
    if content_type:
        headers['Content-Type'] = content_type
    req = urllib.request.Request(
        RUSTFS_ENDPOINT + urllib.parse.quote(path, safe='/'),
        data=body, method=method, headers=headers,
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status


def _ensure_bucket(attempts=30):
    """Create the bucket if missing; retry while rustfs is still starting up."""
    for attempt in range(attempts):
        try:
            _s3_request('PUT', f'/{RUSTFS_BUCKET}')
            return
        except urllib.error.HTTPError as exc:
            if exc.code == 409:  # BucketAlreadyOwnedByYou: bucket is there
                return
            if attempt == attempts - 1:
                raise
        except OSError:
            if attempt == attempts - 1:
                raise
        time.sleep(1)


def _upload(content_type, key, body):
    _s3_request('PUT', f'/{RUSTFS_BUCKET}/{key}', body, content_type)


def _pg_connect():
    import pg8000  # lazy: only the real backend needs it
    return pg8000.connect(
        user=PG_USER, password=PG_PASSWORD, host=PG_HOST, port=PG_PORT, database=PG_DB,
    )


def _ensure_table():
    conn = _pg_connect()
    try:
        cur = conn.cursor()
        cur.execute(
            'CREATE TABLE IF NOT EXISTS uploads ('
            ' id SERIAL PRIMARY KEY,'
            ' object_key TEXT NOT NULL,'
            ' content_type TEXT NOT NULL,'
            ' size_bytes BIGINT NOT NULL,'
            ' created_at TIMESTAMPTZ NOT NULL)'
        )
        conn.commit()
    finally:
        conn.close()


def _record_upload(key, content_type, size):
    conn = _pg_connect()
    try:
        cur = conn.cursor()
        cur.execute(
            'INSERT INTO uploads (object_key, content_type, size_bytes, created_at) '
            'VALUES (%s, %s, %s, %s)',
            (key, content_type, size, datetime.now(timezone.utc)),
        )
        conn.commit()
    finally:
        conn.close()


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
        body = self.rfile.read(length)  # raw image bytes
        content_type = self.headers.get('Content-Type', '')
        if not content_type.startswith('image/'):
            self._json(415, {'error': 'Content-Type must be image/*'})
        elif not length:
            self._json(400, {'error': 'empty body'})
        else:
            payload = {
                'status': 'accepted',
                'content_type': content_type,
                'size_bytes': length,
            }
            if storage_enabled():
                key = f'{uuid.uuid4().hex}.{EXTENSIONS.get(content_type, "bin")}'
                try:
                    if not STUB_BACKEND:
                        _upload(content_type, key, body)
                        _record_upload(key, content_type, length)
                    payload['object_key'] = key
                except Exception as exc:
                    self._json(502, {'error': f'storage backend failed: {exc}'})
                    return
            self._json(200, payload)


def main():
    parser = argparse.ArgumentParser(description='MVP image-analysis API')
    parser.add_argument('--port', type=int, default=8001, help='port to listen on (0 = ephemeral)')
    args = parser.parse_args()
    if storage_enabled() and not STUB_BACKEND:
        _ensure_bucket()
        _ensure_table()
        print(f'storage ready: rustfs bucket {RUSTFS_BUCKET!r} + postgres {PG_DB!r}', flush=True)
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