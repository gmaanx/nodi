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

/** Splits a total where some items were only for some people: each item among its
 * own people, everything else among everyone. extras: [{ amount, ids }] */
export function splitWithExtras(amount, participantIds, extras) {
  const shared = amount - extras.reduce((n, x) => n + x.amount, 0);
  if (shared < 0) throw new Error('Món riêng đang nhiều hơn tổng tiền.');
  const shares = splitAmount(shared, participantIds);
  for (const x of extras) for (const [id, part] of Object.entries(splitAmount(x.amount, x.ids))) {
    if (!Object.hasOwn(shares, id)) throw new Error('Người dùng món riêng phải có trong phần chia.');
    shares[id] += part;
  }
  return shares;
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

// Fewest transfers = people minus the most groups that already sum to zero.
// Subsets are scored once each, so even a full group settles in milliseconds.
const MAX_OPEN = 16;
function exactSettle(balances) {
  const items = Object.entries(balances).filter(([, n]) => n !== 0).map(([id, amount]) => ({ id, amount }));
  const n = items.length, size = 1 << n, sums = new Float64Array(size), groups = new Int8Array(size);
  for (let mask = 1; mask < size; mask++) {
    const low = mask & -mask;
    sums[mask] = sums[mask ^ low] + items[31 - Math.clz32(low)].amount;
    let best = 0;
    for (let bits = mask; bits; bits &= bits - 1) best = Math.max(best, groups[mask ^ (bits & -bits)]);
    groups[mask] = best + (sums[mask] === 0 ? 1 : 0);
  }
  const moves = [];
  let group = [];
  for (let mask = size - 1; mask;) {
    const target = groups[mask] - (sums[mask] === 0 ? 1 : 0);
    let bit = 0;
    for (let bits = mask; bits; bits &= bits - 1) { bit = bits & -bits; if (groups[mask ^ bit] === target) break; }
    group.push({ ...items[31 - Math.clz32(bit)] });
    mask ^= bit;
    if (sums[mask] === 0) { moves.push(...settleGroup(group)); group = []; }
  }
  return moves;
}

// Largest debt meets largest credit; each transfer clears at least one person.
function settleGroup(group) {
  const byAmount = (a, b) => Math.abs(b.amount) - Math.abs(a.amount);
  const debtors = group.filter(x => x.amount < 0).sort(byAmount), creditors = group.filter(x => x.amount > 0).sort(byAmount), moves = [];
  for (let d = 0, c = 0; d < debtors.length && c < creditors.length;) {
    const amount = Math.min(-debtors[d].amount, creditors[c].amount);
    moves.push({ from: debtors[d].id, to: creditors[c].id, amount });
    debtors[d].amount += amount; creditors[c].amount -= amount;
    if (!debtors[d].amount) d++;
    if (!creditors[c].amount) c++;
  }
  return moves;
}

export function settleBalances(balances) {
  const values = Object.values(balances);
  if (values.some(n => !Number.isSafeInteger(n))) throw new Error('Số dư không hợp lệ.');
  const sum = values.reduce((a, n) => a + BigInt(n), 0n);
  if (sum !== 0n) throw new Error('Tổng số dư phải bằng 0.');
  if (values.filter(n=>n!==0).length > MAX_OPEN) throw new Error(`Chỉ tính được khi có tối đa ${MAX_OPEN} người còn nợ hoặc được nhận. Nhóm này đang vượt mức đó.`);
  if (!Number.isSafeInteger(values.reduce((a, n) => a + Math.max(0, n), 0))) throw new Error('Số dư vượt giới hạn an toàn.');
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
