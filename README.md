# 3D Helicopter Explorer

A small 3D world rendered in the browser (Three.js r160, vendored locally — no build step, works offline). Fly a floating helicopter around and view the scattered 3D objects.

## Run

```bash
python3 -m http.server
```

Then open <http://localhost:8000/>.

## Controls

| Key | Action |
| --- | --- |
| W / S | Move forward / backward |
| A / D | Move left / right |
| Arrow Up / Arrow Down | Raise / lower altitude |

Click the scene first if keyboard input is not captured. The camera follows the helicopter and never dips below the ground.