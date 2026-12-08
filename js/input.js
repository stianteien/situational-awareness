export function createInput(canvas) {
  const keys = Object.create(null);
  const HANDLED = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  addEventListener('keydown', (e) => {
    if (HANDLED.has(e.code)) { keys[e.code] = true; e.preventDefault(); }
  });
  addEventListener('keyup', (e) => { delete keys[e.code]; });
  canvas.addEventListener('pointerdown', () => canvas.focus());
  canvas.focus();
  return keys;
}