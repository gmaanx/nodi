export const DEFAULT_CURRENCY = 'VND';
export const LOBBY_STATES = ['active', 'locked', 'settling', 'settled', 'archived'];
const transitions = { active: ['locked', 'settling', 'archived'], locked: ['active', 'settling', 'archived'], settling: ['active', 'settled', 'archived'], settled: ['active', 'archived'], archived: [] };

export function canTransition(from, to) { return Boolean(transitions[from]?.includes(to)); }
export function transitionLobby(lobby, next) {
  if (!canTransition(lobby.status, next)) throw new Error('Trạng thái hiện tại của nhóm không cho phép thao tác này.');
  return { ...lobby, status: next, updatedAt: new Date().toISOString() };
}

export function splitAmount(amount, participantIds) {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Số tiền không hợp lệ.');
  const ids = [...new Set(participantIds)];
  if (!ids.length) throw new Error('Chọn ít nhất một người để chia.');
  const base = Math.floor(amount / ids.length), remainder = amount % ids.length;
  return Object.fromEntries(ids.map((id, i) => [id, base + (i < remainder ? 1 : 0)]));
}

export function calculateBalances(members, expenses) {
  const active = members.filter(m => !m.inactive);
  const balances = Object.fromEntries(active.map(m => [m.id, 0]));
  if (new Set(active.map(m=>m.id)).size !== active.length) throw new Error('Thành viên trùng mã định danh.');
  for (const expense of expenses) {
    if (!Number.isSafeInteger(expense.amount) || expense.amount < 0) throw new Error('Tổng khoản chi không hợp lệ.');
    if (!Object.hasOwn(balances, expense.payerId)) throw new Error('Có khoản chi do người không còn trong nhóm đã trả.');
    const shares = expense.shares || {};
    const entries = Object.entries(shares);
    if (entries.some(([id, amount]) => !Object.hasOwn(balances, id) || !Number.isSafeInteger(amount) || amount < 0)) throw new Error('Có khoản chi chia cho người không còn trong nhóm.');
    const sum = entries.reduce((a, [, n]) => a + BigInt(n), 0n);
    if (sum !== BigInt(expense.amount)) throw new Error('Có khoản chi mà các phần chia không khớp tổng tiền.');
    balances[expense.payerId] += expense.amount;
    for (const [id, amount] of entries) balances[id] -= amount;
    if (Object.values(balances).some(n => !Number.isSafeInteger(n))) throw new Error('Số dư vượt giới hạn an toàn.');
  }
  return balances;
}

// What people would owe each other if every pair settled separately.
// Opposite debts inside a pair are netted; amounts are always positive.
export function pairwiseDebts(expenses) {
  const net = new Map();
  for (const { payerId, shares = {} } of expenses) {
    for (const [id, amount] of Object.entries(shares)) {
      if (id === payerId || !amount) continue;
      const [a, b] = id < payerId ? [id, payerId] : [payerId, id];
      const key = JSON.stringify([a, b]);
      net.set(key, (net.get(key) || 0) + (id === a ? amount : -amount));
    }
  }
  return [...net].filter(([, n]) => n !== 0).map(([key, n]) => {
    const [a, b] = JSON.parse(key);
    return n > 0 ? { from: a, to: b, amount: n } : { from: b, to: a, amount: -n };
  });
}

// Enumerate exact net-balance partitions. Search is capped in settleBalances()
// to keep a larger-than-target lobby from freezing a mobile browser.
function exactSettle(balances) {
  const initial = Object.entries(balances).filter(([, n]) => n !== 0).map(([id, amount]) => ({ id, amount }));
  const memo = new Map();
  function visit(items) {
    const active = items.filter(x => x.amount !== 0);
    if (active.length < 2) return [];
    const key = JSON.stringify(active.map(({id,amount})=>[id,amount]).sort(([a],[b])=>String(a).localeCompare(String(b))));
    if (memo.has(key)) return memo.get(key);
    const first = active[0]; let best = null;
    for (let i = 1; i < active.length; i++) {
      const other = active[i];
      if (Math.sign(first.amount) === Math.sign(other.amount)) continue;
      const transfer = Math.min(Math.abs(first.amount), Math.abs(other.amount));
      const from = first.amount < 0 ? first.id : other.id;
      const to = first.amount > 0 ? first.id : other.id;
      const next = active.map((x,j) => j === 0 ? { ...x, amount:x.amount - Math.sign(x.amount) * transfer } : j === i ? { ...x, amount:x.amount - Math.sign(x.amount) * transfer } : x);
      const result = [{ from, to, amount:transfer }, ...visit(next)];
      if (!best || result.length < best.length) best = result;
      if (Math.abs(first.amount) === Math.abs(other.amount)) break;
    }
    const result = best || [];
    memo.set(key, result);
    return result;
  }
  return visit(initial);
}

export function settleBalances(balances) {
  const values = Object.values(balances);
  if (values.some(n => !Number.isSafeInteger(n))) throw new Error('Số dư không hợp lệ.');
  const sum = values.reduce((a, n) => a + BigInt(n), 0n);
  if (sum !== 0n) throw new Error('Tổng số dư phải bằng 0.');
  if (values.filter(n=>n!==0).length > 14) throw new Error('Chỉ tính được khi có tối đa 14 người còn nợ hoặc được nhận. Nhóm này đang vượt mức đó.');
  return exactSettle(balances);
}

export function makeId(bytes = 12) {
  const buffer = new Uint8Array(bytes); crypto.getRandomValues(buffer);
  return [...buffer].map(n => n.toString(16).padStart(2, '0')).join('');
}

export function shortCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6); crypto.getRandomValues(bytes);
  return [...bytes].map(n => alphabet[n % alphabet.length]).join('');
}

export function formatMoney(amount, currency = DEFAULT_CURRENCY) {
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency, maximumFractionDigits: currency === 'VND' ? 0 : 2 }).format(amount);
}

export function makeMember(name, isGhost = false) {
  const clean = String(name).trim().slice(0, 40);
  if (!clean) throw new Error('Nhập tên thành viên.');
  return { id: makeId(), name: clean, isGhost, joinedAt: new Date().toISOString(), userId: null };
}
