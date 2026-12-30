// A bill is a frozen copy of a settled group. Its link carries the whole bill
// in the URL fragment, which browsers never send to a server.
const MAX_LINK = 24000, MAX_JSON = 200000;

/** m: [name, paid, share], e: [description, amount, payer index], x: [from, to, amount], s: each expense's share per member */
export function makeBill({ name, currency, members, expenses, moves, settledAt }) {
  const index = new Map(members.map((m, i) => [m.id, i]));
  return {
    v: 1, n: name, c: currency, t: settledAt,
    m: members.map(m => [m.name, expenses.reduce((a, e) => a + (e.payerId === m.id ? e.amount : 0), 0), expenses.reduce((a, e) => a + (e.shares?.[m.id] || 0), 0)]),
    e: expenses.map(e => [e.description, e.amount, index.get(e.payerId)]),
    x: moves.map(m => [index.get(m.from), index.get(m.to), m.amount]),
    s: expenses.map(e => members.map(m => e.shares?.[m.id] || 0)),
  };
}

/** Everything one person had a part in, and what they paid for. Older bills have no shares. */
export function personLines(bill, i) {
  return bill.e.flatMap(([text, amount, payer], k) => bill.s && (bill.s[k][i] || payer === i) ? [{ text, amount, payer, part: bill.s[k][i] }] : []);
}

/** Says how one expense was split: [{ who, n, about, rest }], where rest covers everyone not listed. */
export function splitGroups(bill, k) {
  if (!bill.s) return [];
  const groups = [];
  bill.s[k].forEach((n, i) => {
    // An odd đồng from rounding is not a different share, so the text says "khoảng".
    const g = groups.find(x => n ? x.n && Math.abs(x.n - n) <= 1 : !x.n);
    if (g) { g.about ||= g.n !== n; g.who.push(i); } else groups.push({ n, who: [i] });
  });
  if (groups.length === 1) return [{ ...groups[0], rest: 'all' }];
  const paying = groups.filter(g => g.n), big = paying.reduce((a, g) => g.who.length > a.who.length ? g : a);
  if (big.who.length < 2) return paying;
  return [...groups.filter(g => g !== big), { ...big, rest: 'others' }];
}
export function splitText(bill, k, money) {
  return splitGroups(bill, k).map(g => {
    const n = `${g.about ? 'khoảng ' : ''}${money(g.n)}`;
    return g.rest === 'all' ? `mỗi người ${n}` : g.rest ? `còn lại ${n}` : `${g.who.map(i => bill.m[i][0]).join(', ')}: ${n}`;
  }).join(', ');
}

/** The whole reckoning as text for a chat. */
export function billText(bill, money) {
  const name = i => bill.m[i][0], net = (paid, share) => paid > share ? `được nhận ${money(paid - share)}` : paid < share ? `cần trả ${money(share - paid)}` : 'vừa đủ';
  return [
    bill.n, `Tổng ${money(billTotal(bill))}`,
    '', 'Khoản chi', ...bill.e.map(([text, amount, payer], k) => { const split = splitText(bill, k, money); return `- ${text}: ${money(amount)}, ${name(payer)} trả${split ? ` (${split})` : ''}`; }),
    '', 'Mỗi người', ...bill.m.map(([who, paid, share]) => `- ${who}: phần ${money(share)}, đã trả ${money(paid)}, ${net(paid, share)}`),
    ...(bill.x.length ? ['', 'Chuyển tiền', ...bill.x.map(([from, to, amount]) => `- ${name(from)} chuyển ${name(to)}: ${money(amount)}`)] : []),
  ].join('\n');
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
    && Number.isSafeInteger(billTotal(b))
    && (b.s === undefined || (Array.isArray(b.s) && b.s.length === b.e.length && b.s.every((r, k) => Array.isArray(r) && r.length === b.m.length && r.every(amount) && r.reduce((a, n) => a + n, 0) === b.e[k][1])));
  if (!ok) throw new Error('Liên kết hóa đơn bị thiếu hoặc hỏng. Hãy xin người gửi liên kết mới.');
  return { v: 1, n: b.n, c: b.c, t: b.t, m: b.m, e: b.e, x: b.x, ...(b.s ? { s: b.s } : {}) };
}

const pipe = (bytes, stream) => new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer();

export async function encodeBill(bill) {
  const code = await pack(bill);
  if (code.length <= MAX_LINK || !bill.s) return code;
  const { s, ...short } = bill; // a very long bill still fits in a link without the split details
  return pack(short);
}
async function pack(bill) {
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
  const wrap = text => {
    ctx.font = type(20);
    return text.split(' ').reduce((lines, word) => { const next = `${lines.at(-1)} ${word}`.trim(); if (ctx.measureText(next).width <= W - PAD * 2) lines[lines.length - 1] = next; else lines.push(word); return lines; }, ['']);
  };
  const rule = () => { const at = y + 8; steps.push(() => { ctx.strokeStyle = line; ctx.lineWidth = 2; ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.moveTo(PAD, at); ctx.lineTo(W - PAD, at); ctx.stroke(); }); y += 32; };
  put(bill.n, '', { size: 36, weight: 600, gap: 14 });
  put(`Quyết toán ${date(bill.t)}`, '', { size: 22, color: soft });
  rule();
  bill.e.forEach(([text, amount, payer], k) => {
    const split = splitText(bill, k, money);
    put(text, money(amount), { weight: 600, gap: 8 }); put(`${bill.m[payer][0]} trả`, '', { size: 20, color: soft, gap: split ? 6 : 18 });
    if (split) wrap(split).forEach((line, i, all) => put(line, '', { size: 20, color: soft, gap: i < all.length - 1 ? 6 : 18 }));
  });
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
