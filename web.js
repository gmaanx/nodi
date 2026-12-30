// The debt web: every pairwise debt in a group, pulled down to the few
// transfers that settle it. Both edge sets come from real domain results.
const W = 360, CX = 180, CY = 140, RX = 122, RY = 80, R = 20;
const round = n => Math.round(n * 10) / 10;

// Vietnamese given names come last, so that is the part worth keeping.
export function shortName(full) {
  const name = full.trim(), short = name.length > 10 ? name.split(/\s+/).pop() : name;
  return short.length > 10 ? `${short.slice(0, 9)}…` : short;
}

function edgePath(a, b) {
  // Bend each line toward the centre so neighbouring debts stay apart.
  const c = { x: (a.x + b.x) / 2 * .62 + CX * .38, y: (a.y + b.y) / 2 * .62 + CY * .38 };
  const trim = (p, gap) => { const d = Math.hypot(c.x - p.x, c.y - p.y) || 1; return { x: p.x + (c.x - p.x) / d * gap, y: p.y + (c.y - p.y) / d * gap }; };
  const start = trim(a, R + 4), end = trim(b, R + 9);
  return `M${round(start.x)} ${round(start.y)}Q${round(c.x)} ${round(c.y)} ${round(end.x)} ${round(end.y)}`;
}

/** people: [{id, name, balance}], raw/plan: [{from, to}] */
export function debtWeb({ people, raw, plan, view = 'plan', escape, money, label }) {
  const n = people.length;
  const first = n % 2 ? -90 : -90 - 180 / n;
  const at = new Map(people.map((p, i) => {
    const angle = (first + i * 360 / n) * Math.PI / 180;
    return [p.id, { ...p, x: CX + Math.cos(angle) * RX, y: CY + Math.sin(angle) * RY }];
  }));
  // Crop to the nodes plus their two-line labels.
  const ys = [...at.values()].map(p => p.y), top = Math.min(...ys) - R - 36, height = Math.max(...ys) + R + 36 - top;
  const edges = (list, kind) => list.map((e, i) => `<path class="edge ${kind}" pathLength="1" style="--i:${i}" d="${edgePath(at.get(e.from), at.get(e.to))}" marker-end="url(#tip-${kind})"/>`).join('');
  const tip = kind => `<marker id="tip-${kind}" class="tip ${kind}" viewBox="0 0 8 8" refX="4" refY="4" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 1 7 4 1 7Z"/></marker>`;
  const nodes = [...at.values()].map(p => {
    const above = p.y < CY - 1, name = shortName(p.name);
    const y1 = p.y + (above ? -R - 20 : R + 16);
    return `<g class="node ${p.balance > 0 ? 'receives' : ''}"><circle cx="${round(p.x)}" cy="${round(p.y)}" r="${R}"/><text class="initial" x="${round(p.x)}" y="${round(p.y + 5)}">${escape(name.slice(0, 1).toLocaleUpperCase('vi'))}</text><text class="name" x="${round(p.x)}" y="${round(y1)}">${escape(name)}</text><text class="sum" x="${round(p.x)}" y="${round(y1 + 14)}">${p.balance > 0 ? '+' : ''}${money(p.balance)}</text></g>`;
  }).join('');
  const toggle = raw.length > plan.length ? `<div class="segments" role="group" aria-label="Cách trả">
    <button data-action="web-view" data-view="raw" aria-pressed="${view === 'raw'}">Trả từng người <span>${raw.length} lần</span></button>
    <button data-action="web-view" data-view="plan" aria-pressed="${view === 'plan'}">Gom lại <span>${plan.length} lần</span></button>
  </div>` : '';
  return `<div class="web" data-view="${toggle ? view : 'plan'}"><svg viewBox="0 ${round(top)} ${W} ${round(height)}" role="img" aria-label="${escape(label)}"><defs>${tip('raw')}${tip('plan')}</defs>${edges(raw, 'raw')}${edges(plan, 'plan')}${nodes}</svg>${toggle}</div>`;
}

export function setWebView(web, view) {
  web.dataset.view = view;
  web.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
}
