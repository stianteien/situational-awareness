# 3D Helicopter Explorer

A small 3D world rendered in the browser (Three.js r160, vendored locally — no build step, works offline). Fly a floating helicopter over green terrain with flat plains and deep, hideable hills, and view the scattered 3D objects.

Source is split into plain ES modules under `js/` (`main.js` bootstrap/loop, `scene.js` renderer/camera/lights/world + `ELEMENTS` registry, `helicopter.js`, `input.js`); a new scene element is one new module plus one `ELEMENTS` entry in `js/scene.js`.

## Run

With Docker Compose:

```bash
docker compose up --build
```

Compose starts four services:

| Service | What it is | Where |
| --- | --- | --- |
| web | the static app | <http://localhost:8000/> |
| api | the image-analysis API | <http://localhost:8001/health> |
| postgres | upload metadata store (user/db/password: `heli`) | container network, port 5432 |
| rustfs | S3-compatible object store | S3 API <http://localhost:9100>, console <http://localhost:9101> (`rustfsadmin` / `rustfsadmin`) |

`POST /analyze` uploads the raw image bytes to the rustfs bucket `uploads` and inserts one metadata row into the postgres `uploads` table, returning the object key:

```bash
curl -s -X POST -H 'Content-Type: image/png' --data-binary @image.png http://localhost:8001/analyze
# -> {"status": "accepted", "content_type": "image/png", "size_bytes": 68, "object_key": "….png"}
docker compose exec postgres psql -U heli -d heli -c 'SELECT object_key, content_type, size_bytes, created_at FROM uploads;'
```

The api container installs its only dependency (`pg8000`) at start-up; the rustfs/postgres data lives in the `rustfsdata`/`pgdata` named volumes.

Without Docker:

```bash
python3 -m http.server        # static app only
python3 api/server.py         # API at <http://localhost:8001/health>, no storage
```

Without storage env vars the API response carries no `object_key` (analysis stubbed); set `STORAGE_BACKEND=stub` to exercise the object-key path without starting postgres/rustfs. See `api/server.py` for the full storage env (`RUSTFS_ENDPOINT`, `PG_HOST`, …).

## Controls

| Key | Action |
| --- | --- |
| W / S | Fly forward / backward along the facing direction |
| A / D | Turn left / right |
| Arrow Left / Arrow Right | Strafe left / right relative to heading |
| Arrow Up / Arrow Down | Raise / lower altitude |
| Space | Take image (sent to the API; shown in the bottom-right corner) |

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
