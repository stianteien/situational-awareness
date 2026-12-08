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

Then open <http://localhost:8000/>.

The image-analysis API (stub) runs separately: `python3 api/server.py` → <http://localhost:8001/health>.

## Controls

| Key | Action |
| --- | --- |
| W / S | Move forward / backward |
| A / D | Move left / right |
| Arrow Up / Arrow Down | Raise / lower altitude |
| Arrow Left / Arrow Right | Pan camera left / right |

Click the scene first if keyboard input is not captured. The camera follows the helicopter and never dips below the ground.