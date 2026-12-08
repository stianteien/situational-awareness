"""Depth API: send an image, get a metric depth map (Apple DepthPro2).

Endpoints:
  GET  /health -> {"status": "ok", "model_loaded": bool}
  POST /depth  -> raw image bytes as body (Content-Type image/*)
      ?format=png (default) 16-bit grayscale PNG, pixel value = depth in millimeters (clipped to 65.535 m)
      ?format=npy           float32 NumPy array, depth in meters
      ?f_px=<float>         optional focal length in pixels; estimated by the model when omitted
  POST /image  -> multipart/form-data upload (field "file"), returns an 8-bit colorized depth PNG
                  (red = near, blue = far). Meant for testing: use the upload button at /docs.
  Both POST endpoints add headers X-Depth-Min-M, X-Depth-Max-M, X-Focal-Px (when known).

The model loads lazily on the first POST request.
"""

import io
import threading

import numpy as np
from fastapi import FastAPI, File, Query, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from PIL import Image, ImageOps, UnidentifiedImageError

MAX_BYTES = 25 * 1024 * 1024

app = FastAPI(title='Depth API')
_estimator = None
_lock = threading.Lock()
_infer_lock = threading.Lock()


def get_estimator():
    global _estimator
    with _lock:
        if _estimator is None:
            from model import DepthEstimator
            _estimator = DepthEstimator()
        return _estimator


def _error(status, message):
    return JSONResponse({'error': message}, status_code=status)


# Piecewise-linear near-to-far palette (red -> yellow -> green -> cyan -> blue).
_STOPS = np.array([[215, 25, 28], [253, 174, 97], [255, 255, 191], [171, 221, 164], [43, 131, 186]], dtype=np.float32)


def _colorize(depth_m):
    d = np.nan_to_num(depth_m)
    lo, hi = float(d.min()), float(d.max())
    t = (d - lo) / (hi - lo) if hi > lo else np.zeros_like(d)
    pos = t * (len(_STOPS) - 1)
    i = np.minimum(pos.astype(int), len(_STOPS) - 2)
    frac = (pos - i)[..., None]
    return (_STOPS[i] * (1 - frac) + _STOPS[i + 1] * frac).astype(np.uint8)


@app.get('/health')
def health():
    return {'status': 'ok', 'model_loaded': _estimator is not None}


def _run(image, f_px):
    estimator = get_estimator()
    # Inference is blocking and GPU-bound; run off the event loop, one at a time.
    with _infer_lock:
        return estimator.infer(image, f_px)


async def _predict(body, content_type, f_px):
    """Decode the image and run the model. Returns (depth_m, headers) or an error Response."""
    if not content_type.startswith('image/'):
        return _error(415, 'Content-Type must be image/*')
    if not body:
        return _error(400, 'empty body')
    if len(body) > MAX_BYTES:
        return _error(413, f'image larger than {MAX_BYTES} bytes')
    try:
        image = np.array(ImageOps.exif_transpose(Image.open(io.BytesIO(body))).convert('RGB'))
    except (UnidentifiedImageError, OSError):
        return _error(400, 'could not decode image')

    depth_m, focal = await run_in_threadpool(_run, image, f_px)
    depth_m = np.asarray(depth_m, dtype=np.float32)
    headers = {
        'X-Depth-Min-M': f'{float(depth_m.min()):.4f}',
        'X-Depth-Max-M': f'{float(depth_m.max()):.4f}',
    }
    if focal is not None:
        headers['X-Focal-Px'] = f'{focal:.2f}'
    return depth_m, headers


def _png(array):
    buf = io.BytesIO()
    Image.fromarray(array).save(buf, format='PNG')
    return buf.getvalue()


@app.post('/depth')
async def depth(request: Request, format: str = Query('png', pattern='^(png|npy)$'),
                f_px: float | None = Query(None, gt=0)):
    result = await _predict(await request.body(), request.headers.get('content-type', ''), f_px)
    if isinstance(result, Response):
        return result
    depth_m, headers = result
    if format == 'npy':
        buf = io.BytesIO()
        np.save(buf, depth_m)
        return Response(buf.getvalue(), media_type='application/octet-stream', headers=headers)
    mm = np.clip(np.nan_to_num(depth_m) * 1000.0, 0, 65535).astype(np.uint16)
    return Response(_png(mm), media_type='image/png', headers=headers)


@app.post('/image')
async def image(file: UploadFile = File(...), f_px: float | None = Query(None, gt=0)):
    result = await _predict(await file.read(), file.content_type or '', f_px)
    if isinstance(result, Response):
        return result
    depth_m, headers = result
    return Response(_png(_colorize(depth_m)), media_type='image/png', headers=headers)
