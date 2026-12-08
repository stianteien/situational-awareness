# 3D Helicopter Explorer

A small 3D world rendered in the browser (Three.js r160, vendored locally — no build step, works offline). Fly a floating helicopter over green terrain with flat plains and deep, hideable hills, and view the scattered 3D objects.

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
| W / S | Fly forward / backward along the facing direction |
| A / D | Turn left / right |
| Arrow Left / Arrow Right | Strafe left / right relative to heading |
| Arrow Up / Arrow Down | Raise / lower altitude |
| Space | Take image (sent to the API; shown in the bottom-right corner) |

Click the scene first if keyboard input is not captured. You fly in first-person view from the cockpit: the camera is mounted on the helicopter and inherits its pitch and bank.
