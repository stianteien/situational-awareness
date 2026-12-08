# 3D Helicopter Explorer

A small 3D world rendered in the browser (Three.js r160, vendored locally — no build step, works offline). Fly a floating helicopter over hilly green terrain and view the scattered 3D objects.

Source is split into plain ES modules under `js/` (`main.js` bootstrap/loop, `scene.js` renderer/camera/lights/world + `ELEMENTS` registry, `helicopter.js`, `input.js`); a new scene element is one new module plus one `ELEMENTS` entry in `js/scene.js`.

## Run

With Docker Compose:

```bash
docker compose up --build
```

Or, without Docker:

```bash
python3 -m http.server
```

Compose starts both services: the static app at <http://localhost:8000/> and the image-analysis API (stub) at <http://localhost:8001/health>.

Without Docker, the API runs separately: `python3 api/server.py` → <http://localhost:8001/health>.

## Controls

| Key | Action |
| --- | --- |
| W / S | Move forward / backward |
| A / D | Move left / right |
| Arrow Up / Arrow Down | Raise / lower altitude |

Click the scene first if keyboard input is not captured. You fly in first-person view from the cockpit: the camera is mounted on the helicopter and inherits its pitch and bank.

## Depth API

`depth/` is a separate service that returns a metric depth map for an image using [apple/DepthPro2-S](https://huggingface.co/apple/DepthPro2-S) by default (set `DEPTH_MODEL` in `compose.yaml` to e.g. `apple/DepthPro2-H` for the larger, more accurate model) (non-commercial research license). Compose exposes it on <http://localhost:8002>; model weights download on the first request into the `models` volume. A CUDA GPU is strongly recommended; CPU works but is slow.

To test with your own image, open <http://localhost:8002/docs>, expand `POST /image`, click *Try it out*, choose a file and execute: the response is the colorized depth map. The same from the command line:

```bash
curl -X POST http://localhost:8002/image -F file=@photo.jpg -o depth_preview.png
```

The raw-body endpoint, for programmatic use:

```bash
curl -X POST 'http://localhost:8002/depth' -H 'Content-Type: image/jpeg' --data-binary @photo.jpg -o depth.png
```

- `format=png` (default): 16-bit grayscale PNG, pixel value = depth in millimeters.
- `format=npy`: float32 NumPy array in meters.
- `f_px=<float>`: optional focal length in pixels (estimated when omitted).
- `POST /image` (multipart upload) returns an 8-bit colorized PNG (red = near, blue = far).
- Min/max depth and focal length come back as `X-Depth-Min-M`, `X-Depth-Max-M`, `X-Focal-Px` headers.

Tests: `pip install -r depth/requirements-test.txt && pytest depth/tests`.
