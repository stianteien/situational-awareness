import io
import os
import sys

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import app as depth_app  # noqa: E402


class FakeEstimator:
    def infer(self, image, f_px=None):
        h, w, _ = image.shape
        return np.full((h, w), 2.5, dtype=np.float32), f_px or 500.0


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(depth_app, 'get_estimator', lambda: FakeEstimator())
    return TestClient(depth_app.app)


def png_bytes(w=8, h=6):
    buf = io.BytesIO()
    Image.new('RGB', (w, h), 'red').save(buf, format='PNG')
    return buf.getvalue()


def test_health(client):
    assert client.get('/health').json()['status'] == 'ok'


def test_depth_png_is_16bit_millimeters(client):
    r = client.post('/depth', content=png_bytes(), headers={'Content-Type': 'image/png'})
    assert r.status_code == 200
    img = Image.open(io.BytesIO(r.content))
    assert img.size == (8, 6) and img.mode == 'I;16'
    assert np.asarray(img)[0, 0] == 2500
    assert r.headers['x-focal-px'] == '500.00'


def test_depth_npy_meters_with_focal(client):
    r = client.post('/depth?format=npy&f_px=800', content=png_bytes(),
                    headers={'Content-Type': 'image/png'})
    arr = np.load(io.BytesIO(r.content))
    assert arr.shape == (6, 8) and np.allclose(arr, 2.5)
    assert r.headers['x-focal-px'] == '800.00'


@pytest.mark.parametrize('body,ctype,status', [
    (b'', 'image/png', 400),
    (b'not an image', 'image/png', 400),
    (b'x', 'text/plain', 415),
])
def test_bad_requests(client, body, ctype, status):
    r = client.post('/depth', content=body, headers={'Content-Type': ctype})
    assert r.status_code == status and 'error' in r.json()


def test_bad_format(client):
    r = client.post('/depth?format=gif', content=png_bytes(), headers={'Content-Type': 'image/png'})
    assert r.status_code == 422


def test_image_upload_returns_colorized_png(client):
    r = client.post('/image', files={'file': ('a.png', png_bytes(), 'image/png')})
    img = Image.open(io.BytesIO(r.content))
    assert r.status_code == 200 and img.size == (8, 6) and img.mode == 'RGB'
    assert r.headers['x-depth-max-m'] == '2.5000'


def test_image_upload_rejects_non_image(client):
    r = client.post('/image', files={'file': ('a.txt', b'hello', 'text/plain')})
    assert r.status_code == 415 and 'error' in r.json()
