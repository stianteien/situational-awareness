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
| rustfs | S3-compatible object store | S3 API <http://localhost:9000>, console <http://localhost:9001> (`rustfsadmin` / `rustfsadmin`) |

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
