// A bill is a frozen copy of a settled group. Its link carries the whole bill
// in the URL fragment, which browsers never send to a server.
const MAX_LINK = 24000, MAX_JSON = 200000;

/** m: [name, paid, share], e: [description, amount, payer index], x: [from, to, amount] */
export function makeBill({ name, currency, members, expenses, moves, settledAt }) {
  const index = new Map(members.map((m, i) => [m.id, i]));
  return {
    v: 1, n: name, c: currency, t: settledAt,
    m: members.map(m => [m.name, expenses.reduce((a, e) => a + (e.payerId === m.id ? e.amount : 0), 0), expenses.reduce((a, e) => a + (e.shares?.[m.id] || 0), 0)]),
    e: expenses.map(e => [e.description, e.amount, index.get(e.payerId)]),
    x: moves.map(m => [index.get(m.from), index.get(m.to), m.amount]),
  };
}

export const billTotal = bill => bill.e.reduce((n, e) => n + e[1], 0);

// Links come from other people, so every field is checked before it is shown.
export function readBill(b) {
  const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
  const amount = v => Number.isSafeInteger(v) && v >= 0;
  const person = i => Number.isInteger(i) && i >= 0 && i < b.m.length;
  const rows = (list, check) => Array.isArray(list) && list.length <= 1000 && list.every(r => Array.isArray(r) && r.length === 3 && check(r));
  const ok = b && b.v === 1 && text(b.n, 60) && b.c === 'VND' && text(b.t, 40) && !Number.isNaN(Date.parse(b.t))
    && rows(b.m, r => text(r[0], 40) && amount(r[1]) && amount(r[2]))
    && rows(b.e, r => text(r[0], 100) && amount(r[1]) && person(r[2]))
    && rows(b.x, r => person(r[0]) && person(r[1]) && amount(r[2]))
    && Number.isSafeInteger(billTotal(b));
  if (!ok) throw new Error('Liên kết hóa đơn bị thiếu hoặc hỏng. Hãy xin người gửi liên kết mới.');
  return { v: 1, n: b.n, c: b.c, t: b.t, m: b.m, e: b.e, x: b.x };
}

const pipe = (bytes, stream) => new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer();

export async function encodeBill(bill) {
  const bytes = new Uint8Array(await pipe(new TextEncoder().encode(JSON.stringify(bill)), new CompressionStream('deflate-raw')));
  let raw = '';
  for (const b of bytes) raw += String.fromCharCode(b);
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function decodeBill(code) {
  let data = null;
  try {
    if (code.length <= MAX_LINK) {
      const raw = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
      const json = await pipe(Uint8Array.from(raw, c => c.charCodeAt(0)), new DecompressionStream('deflate-raw'));
      if (json.byteLength <= MAX_JSON) data = JSON.parse(new TextDecoder().decode(json));
    }
  } catch { /* readBill reports one clear message */ }
  return readBill(data);
}

/** Draws the same receipt as a PNG for chat apps. */
export function drawBill(bill, { money, date, font }) {
  const W = 720, PAD = 48, ink = '#191C19', soft = '#5E635D', line = '#D9DBD2';
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
  const steps = []; let y = PAD + 8;
  const type = (size, weight = 400) => `${weight} ${size}px ${font}`;
  const fit = (text, max) => { if (ctx.measureText(text).width <= max) return text; let t = text; while (t && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1); return `${t}…`; };
  const put = (left, right, { size = 24, weight = 400, color = ink, gap = 16 } = {}) => {
    y += size;
    const at = y;
    steps.push(() => {
      ctx.font = type(size, weight); ctx.fillStyle = color;
      const end = right ? ctx.measureText(right).width : 0;
      ctx.textAlign = 'left'; ctx.fillText(fit(left, W - PAD * 2 - (end ? end + 24 : 0)), PAD, at);
      if (right) { ctx.textAlign = 'right'; ctx.fillText(right, W - PAD, at); }
    });
    y += gap;
  };
  const rule = () => { const at = y + 8; steps.push(() => { ctx.strokeStyle = line; ctx.lineWidth = 2; ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.moveTo(PAD, at); ctx.lineTo(W - PAD, at); ctx.stroke(); }); y += 32; };
  put(bill.n, '', { size: 36, weight: 600, gap: 14 });
  put(`Quyết toán ${date(bill.t)}`, '', { size: 22, color: soft });
  rule();
  for (const [text, amount, payer] of bill.e) { put(text, money(amount), { weight: 600, gap: 8 }); put(`${bill.m[payer][0]} trả`, '', { size: 20, color: soft, gap: 18 }); }
  rule();
  put('Tổng', money(billTotal(bill)), { size: 34, weight: 600 });
  rule();
  put('Phần mỗi người', '', { size: 22, color: soft });
  for (const [name, , share] of bill.m) put(name, money(share));
  if (bill.x.length) {
    rule();
    put('Đã chuyển', '', { size: 22, color: soft });
    for (const [from, to, amount] of bill.x) put(`${bill.m[from][0]} → ${bill.m[to][0]}`, money(amount));
  }
  const H = y + PAD, scale = Math.min(2, 16000 / H);
  canvas.width = W * scale; canvas.height = H * scale;
  ctx.scale(scale, scale);
  ctx.fillStyle = '#FBFBF6'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(W, 0); ctx.lineTo(W, H - 12);
  for (let x = W; x > 0; x -= 24) { ctx.lineTo(x - 12, H); ctx.lineTo(x - 24, H - 12); }
  ctx.fill();
  steps.forEach(step => step());
  return new Promise((ok, fail) => canvas.toBlob(b => b ? ok(b) : fail(new Error('Không tạo được ảnh. Hãy sao chép liên kết.')), 'image/png'));
}
