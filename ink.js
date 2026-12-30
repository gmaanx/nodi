// Button hover: a drop of ink lands where the pointer enters, spreads with a
// loose liquid edge, and is drawn back to where the pointer leaves. The ink is
// a solid layer with its own label, built on first hover and removed when dry,
// so idle buttons cost nothing.
const POINTS = 40, SPREAD = 560, DRY = 380;
const drops = new Map();
let frame = 0;
const ease = t => 1 - (1 - t) ** 3;
const clamp = t => Math.min(1, Math.max(0, t));

function paint(drop, now) {
  const t = clamp((now - drop.start) / drop.time), e = ease(t);
  const p = drop.from + (drop.to - drop.from) * e;
  drop.p = p;
  drop.x = drop.x0 + (drop.x1 - drop.x0) * e; drop.y = drop.y0 + (drop.y1 - drop.y0) * e;
  if (t === 1) return true;
  const { w, h, x, y, seed } = drop, reach = Math.hypot(Math.max(x, w - x), Math.max(y, h - y)) * 1.06 * p;
  const loose = 1 - p ** 3, s = now / 1000;
  let shape = '';
  for (let i = 0; i < POINTS; i++) {
    const a = i / POINTS * Math.PI * 2;
    const r = reach * (1 + loose * (.15 * Math.sin(2 * a + seed + s * 2.6) + .09 * Math.sin(3 * a - seed * 2 - s * 3.4) + .05 * Math.sin(5 * a + seed * 3 + s * 4.5)));
    shape += `${i ? ',' : ''}${(x + Math.cos(a) * r).toFixed(1)}px ${(y + Math.sin(a) * r).toFixed(1)}px`;
  }
  drop.layer.style.clipPath = `polygon(${shape})`;
  return false;
}

function tick(now) {
  for (const [el, drop] of drops) {
    if (!el.isConnected) { drops.delete(el); continue; }
    if (drop.still || !paint(drop, now)) continue;
    drop.still = true;
    if (drop.to) { drop.layer.style.clipPath = 'none'; el.classList.add('inked'); }
    else { drop.layer.remove(); drops.delete(el); }
  }
  frame = [...drops.values()].some(d => !d.still) ? requestAnimationFrame(tick) : 0;
}

function pour(el, event, on) {
  let drop = drops.get(el);
  if (!drop && !on) return;
  const box = el.getBoundingClientRect(), x = event.clientX - box.x, y = event.clientY - box.y;
  if (!drop) {
    const layer = document.createElement('span');
    layer.className = 'ink'; layer.setAttribute('aria-hidden', 'true');
    layer.innerHTML = el.innerHTML; layer.style.clipPath = 'circle(0)';
    el.append(layer);
    drop = { layer, p: 0, x, y, w: box.width, h: box.height, seed: Math.random() * 6 };
    drops.set(el, drop);
  }
  if (drop.to === Number(on)) return;
  el.classList.remove('inked');
  // A reversed drop keeps its place and drifts, so quick passes never jump.
  const full = drop.p > .999 || drop.p < .001;
  Object.assign(drop, { from: drop.p, to: Number(on), start: performance.now(), time: (on ? SPREAD : DRY) * (.4 + .6 * Math.abs(on - drop.p)), x0: full ? x : drop.x, y0: full ? y : drop.y, x1: x, y1: y, still: false });
  if (!frame) frame = requestAnimationFrame(tick);
}

export function inkButtons(root, selector, enabled) {
  for (const [type, on] of [['pointerover', true], ['pointerout', false]]) root.addEventListener(type, e => {
    const el = e.pointerType === 'mouse' && e.target.closest(selector);
    if (el && !el.disabled && !el.contains(e.relatedTarget) && (enabled() || !on)) pour(el, e, on);
  });
}
