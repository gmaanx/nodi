// Every change to a group is one small operation. The browser applies it at
// once and the server applies it again with the same rules, so permissions hold
// and two people adding expenses together never overwrite each other.
import { transitionLobby, settleBalances, calculateBalances, splitWithExtras, LOBBY_STATES } from './domain.js';
import { makeBill, readBill } from './bill.js';

const HEX = /^[a-f0-9]{16,64}$/, CODE = /^[A-HJ-NP-Z2-9]{6}$/;
const MAX_MEMBERS = 60, MAX_EXPENSES = 1000, MAX_AMOUNT = 999999999999999;
const need = (ok, message) => { if (!ok) throw new Error(message); };
const id = v => { need(typeof v === 'string' && HEX.test(v), 'Dữ liệu nhóm không hợp lệ.'); return v; };
const text = (v, max, message) => { const s = String(v ?? '').trim().slice(0, max); need(s, message); return s; };
const time = v => { need(typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v)), 'Dữ liệu nhóm không hợp lệ.'); return new Date(v).toISOString(); };
const active = l => l.members.filter(m => !m.inactive);
export const memberOf = (l, user) => active(l).find(m => m.userId === user) || null;
export const canEditExpense = (l, e, user) => l.status === 'active' && Boolean(memberOf(l, user)) && (l.hostId === user || e.createdBy === user || e.payerId === memberOf(l, user).id);
const newMember = (memberId, name, at, user = null) => ({ id: id(memberId), name: text(name, 40, 'Nhập tên thành viên.'), isGhost: !user, joinedAt: time(at), userId: user });

function cleanExpense(l, e, createdBy) {
  const people = new Set(active(l).map(m => m.id)), ids = [...new Set(Array.isArray(e?.participantIds) ? e.participantIds : [])];
  need(Number.isSafeInteger(e?.amount) && e.amount > 0 && e.amount <= MAX_AMOUNT, 'Nhập số tiền lớn hơn 0.');
  need(people.has(e.payerId) && ids.every(x => people.has(x)), 'Có người trong khoản chi không còn trong nhóm.');
  need(ids.length, 'Chọn ít nhất một người để chia.');
  const shares = Object.fromEntries(ids.map(x => [x, e.shares?.[x]]));
  need(Object.values(shares).every(n => Number.isSafeInteger(n) && n >= 0) && Object.values(shares).reduce((a, n) => a + n, 0) === e.amount, 'Các phần chia không khớp tổng tiền.');
  const extras = (Array.isArray(e.extras) ? e.extras : []).map(x => {
    need(Number.isSafeInteger(x?.amount) && x.amount > 0 && Array.isArray(x.ids) && x.ids.length, 'Món riêng cần có số tiền và người dùng.');
    return { name: text(x.name, 40, 'Nhập tên món riêng.'), amount: x.amount, ids: [...new Set(x.ids)] };
  });
  need(extras.length <= 8, 'Mỗi khoản có tối đa 8 món riêng.');
  if (extras.length) { const parts = splitWithExtras(e.amount, ids, extras); need(ids.every(x => parts[x] === shares[x]), 'Các phần chia không khớp món riêng.'); }
  return { id: id(e.id), amount: e.amount, description: text(e.description, 100, 'Nhập nội dung khoản chi.'), payerId: e.payerId, participantIds: ids, shares, custom: Boolean(e.custom), ...(extras.length ? { extras } : {}), createdBy, createdAt: time(e.createdAt), updatedAt: time(e.updatedAt) };
}

/** The receipt that outlives a group once everyone has paid. */
export function closingBill(l, at) {
  need(['active', 'locked', 'settling', 'settled'].includes(l.status) && l.expenses.length, 'Nhóm này chưa có gì để kết thúc.');
  return makeBill({ name: l.name, currency: l.currency || 'VND', members: active(l), expenses: [...l.expenses].sort((a, b) => a.createdAt.localeCompare(b.createdAt)), moves: settleBalances(calculateBalances(l.members, l.expenses)), settledAt: (l.status === 'settled' && l.settledAt) || at });
}

/** Rebuilds an uploaded group from known fields only. */
export function cleanLobby(raw) {
  need(raw && Array.isArray(raw.members) && Array.isArray(raw.expenses) && raw.members.length <= MAX_MEMBERS && raw.expenses.length <= MAX_EXPENSES && LOBBY_STATES.includes(raw.status) && CODE.test(raw.code), 'Dữ liệu nhóm không hợp lệ.');
  const l = {
    id: id(raw.id), code: raw.code, inviteToken: id(raw.inviteToken), name: text(raw.name, 60, 'Nhập tên nhóm.'), hostId: id(raw.hostId), hostMemberId: id(raw.hostMemberId),
    status: raw.status, requireApproval: Boolean(raw.requireApproval), currency: 'VND', createdAt: time(raw.createdAt), updatedAt: time(raw.updatedAt), settledAt: raw.settledAt ? time(raw.settledAt) : null,
    members: raw.members.map(m => ({ ...newMember(m.id, m.name, m.joinedAt, m.userId ? id(m.userId) : null), isGhost: Boolean(m.isGhost), ...(m.inactive ? { inactive: true } : {}) })),
    expenses: [], pendingClaims: [], bills: (raw.bills || []).slice(-20).map(readBill),
  };
  need(new Set(l.members.map(m => m.id)).size === l.members.length && memberOf(l, l.hostId)?.id === l.hostMemberId, 'Dữ liệu nhóm không hợp lệ.');
  l.expenses = raw.expenses.map(e => cleanExpense(l, e, e.createdBy ? id(e.createdBy) : null));
  need(new Set(l.expenses.map(e => e.id)).size === l.expenses.length, 'Dữ liệu nhóm không hợp lệ.');
  return l;
}

/** Adds someone from an invite. Returns the group and whether they must wait. */
export function joinLobby(l, { user, memberId, newId, name, at, approve }) {
  if (memberOf(l, user)) return { lobby: l, pending: false };
  if (l.pendingClaims.some(c => c.userId === user)) return { lobby: l, pending: true };
  need(l.status !== 'archived', 'Nhóm này đã lưu trữ nên không nhận thêm người.');
  need(active(l).length + l.pendingClaims.length < MAX_MEMBERS, 'Nhóm đã đủ người.');
  const free = active(l).filter(m => m.isGhost && !m.userId), clean = name ? text(name, 40, 'Nhập tên của bạn.') : '';
  const same = free.filter(m => m.name.toLocaleLowerCase('vi') === clean.toLocaleLowerCase('vi'));
  const seat = memberId ? free.find(m => m.id === memberId) : same.length === 1 ? same[0] : null;
  need(!memberId || seat, 'Tên này vừa có người nhận. Hãy chọn tên khác.');
  if (approve || l.requireApproval) return { pending: true, lobby: { ...l, updatedAt: at, pendingClaims: [...l.pendingClaims, { id: id(newId), memberId: seat?.id || null, name: clean || seat.name, userId: user }] } };
  return { pending: false, lobby: { ...l, updatedAt: at, members: seat ? l.members.map(m => m.id === seat.id ? { ...m, isGhost: false, userId: user } : m) : [...l.members, newMember(newId, clean, at, user)] } };
}

const hostOps = {
  addMember(l, op) {
    need(l.status === 'active', 'Mở lại nhóm để thêm người.');
    if (l.members.some(m => m.id === op.member)) return l;
    need(active(l).length < MAX_MEMBERS, 'Nhóm đã đủ người.');
    return { ...l, members: [...l.members, newMember(op.member, op.name, op.at)] };
  },
  removeMember(l, op) {
    const m = l.members.find(x => x.id === op.member);
    need(m && m.id !== l.hostMemberId, 'Không xóa được người này.');
    need(!l.expenses.some(e => e.payerId === m.id || Object.hasOwn(e.shares, m.id)), `${m.name} đang có trong khoản chi nên chưa xóa được. Sửa các khoản đó trước.`);
    return { ...l, members: l.members.map(x => x.id === m.id ? { ...x, inactive: true } : x) };
  },
  answerClaim(l, op) {
    const claim = l.pendingClaims.find(c => c.id === op.claim), rest = { ...l, pendingClaims: l.pendingClaims.filter(c => c.id !== op.claim) };
    if (!claim || !op.accept || memberOf(l, claim.userId)) return rest;
    const seat = active(l).find(m => m.id === claim.memberId && m.isGhost && !m.userId);
    return { ...rest, members: seat ? l.members.map(m => m.id === seat.id ? { ...m, isGhost: false, userId: claim.userId } : m) : [...l.members, newMember(claim.id, claim.name, op.at, claim.userId)] };
  },
  status(l, op) { return l.status === op.to ? l : transitionLobby(l, op.to); },
  settle(l, op) { return l.status === 'settled' ? l : { ...transitionLobby(l.status === 'settling' ? l : transitionLobby(l, 'settling'), 'settled'), settledAt: op.at }; },
  approval(l, op) { return { ...l, requireApproval: Boolean(op.on) }; },
  rotateInvite(l, op) { return { ...l, inviteToken: id(op.token) }; },
  transferHost(l, op) {
    const m = active(l).find(x => x.id === op.member);
    need(m?.userId, 'Người này chưa vào nhóm nên chưa nhận quyền được.');
    return { ...l, hostId: m.userId, hostMemberId: m.id };
  },
  saveBill(l) {
    need(l.status === 'settled', 'Quyết toán nhóm trước khi lưu hóa đơn.');
    const settledAt = l.settledAt || l.updatedAt, bills = l.bills || [];
    if (bills.some(b => b.t === settledAt)) return l;
    const bill = closingBill(l, settledAt);
    return { ...l, settledAt, bills: [...bills, bill].slice(-20) };
  },
};

const memberOps = {
  saveExpense(l, op, user) {
    need(l.status === 'active', 'Nhóm không còn mở. Mở lại nhóm để lưu khoản chi.');
    const old = l.expenses.find(e => e.id === op.expense?.id);
    need(!old || canEditExpense(l, old, user), 'Chỉ người ghi, người trả hoặc chủ nhóm sửa được khoản này.');
    need(old || l.expenses.length < MAX_EXPENSES, 'Nhóm đã có quá nhiều khoản chi.');
    const e = cleanExpense(l, op.expense, old ? old.createdBy : user);
    return { ...l, expenses: old ? l.expenses.map(x => x.id === e.id ? e : x) : [...l.expenses, e] };
  },
  deleteExpense(l, op, user) {
    const old = l.expenses.find(e => e.id === op.expense);
    if (!old) return l;
    need(canEditExpense(l, old, user), 'Chỉ người ghi, người trả hoặc chủ nhóm xóa được khoản này.');
    return { ...l, expenses: l.expenses.filter(e => e !== old) };
  },
};

export function applyOp(l, op, user) {
  need(memberOf(l, user), 'Bạn không còn trong nhóm này.');
  const host = Object.hasOwn(hostOps, op.type) && hostOps[op.type], own = Object.hasOwn(memberOps, op.type) && memberOps[op.type];
  need(host || own, 'Thao tác không hợp lệ.');
  need(own || l.hostId === user, 'Chỉ chủ nhóm làm được việc này.');
  const at = time(op.at), next = (host || own)(l, { ...op, at }, user);
  return next === l ? l : { ...next, updatedAt: at };
}
