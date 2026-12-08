// Ticket #31: the pilot captures the current view with Space; each shot is
// POSTed to the API with the drone position and shown as a thumbnail in the
// bottom-right corner (newest first, capped).
const MAX_THUMBS = 6;

export function createCamera(canvas, getPosition) {
  const box = document.getElementById('captures');

  addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.repeat) return;
    e.preventDefault();
    capture();
  });

  async function capture() {
    const pos = getPosition();
    const posParam = `${pos.x.toFixed(2)},${pos.y.toFixed(2)},${pos.z.toFixed(2)}`;
    const item = document.createElement('li');
    item.dataset.pos = posParam;
    item.dataset.state = 'pending';
    const img = document.createElement('img');
    img.src = canvas.toDataURL('image/png');
    img.alt = `Drone capture at ${posParam}`;
    item.appendChild(img);
    box.prepend(item);
    while (box.children.length > MAX_THUMBS) box.lastChild.remove();

    const origin = window.__API_ORIGIN || 'http://localhost:8001';
    try {
      const blob = await (await fetch(img.src)).blob();
      const res = await fetch(`${origin}/analyze?pos=${posParam}`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/png' },
        body: blob,
      });
      item.dataset.state = res.ok ? 'sent' : 'failed';
    } catch {
      item.dataset.state = 'failed';
    }
  }
}