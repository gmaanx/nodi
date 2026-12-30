import { calculateBalances, settleBalances, pairwiseDebts, splitAmount, splitWithExtras, canTransition, makeId, shortCode, formatMoney, makeMember } from './domain.js';
import { canEditExpense } from './ops.js';
import { createSync, isShared } from './sync.js';
import { debtWeb, setWebView, shortName } from './web.js';
import { makeBill, billText, splitText, personLines, billTotal, encodeBill, decodeBill, drawBill } from './bill.js';
import { inkButtons } from './ink.js';
import { toast, dismiss } from './toast.js';
import QRCode from './vendor/qrcode.js';

const app = document.querySelector('#app');
const storeKey = 'nodi.state.v1';
const identityKey = 'nodi.guest.v1';
const themeKey = 'nodi.theme';
const nameKey = 'nodi.name';
const billsKey = 'nodi.bills.v1';
const guestId = localStorage.getItem(identityKey) || makeId(24);
localStorage.setItem(identityKey, guestId);

// The stored identity is a secret that proves who this browser is. Groups only
// ever carry its hash, so members cannot act as each other.
const me = crypto.subtle ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(guestId)))].map(n => n.toString(16).padStart(2, '0')).join('') : guestId;
const loadLobbies = () => {
  try {
    const { lobbies } = JSON.parse(localStorage.getItem(storeKey) || '{}'), own = v => v === guestId ? me : v;
    return Array.isArray(lobbies) ? lobbies.map(l => ({ ...l, hostId: own(l.hostId), members: l.members.map(m => ({ ...m, userId: own(m.userId) })), pendingClaims: l.pendingClaims || [] })) : [];
  } catch { return []; }
};
const loadBills = () => { try { const list = JSON.parse(localStorage.getItem(billsKey) || '[]'); return Array.isArray(list) ? list : []; } catch { return []; } };
const state = { lobbies: loadLobbies(), bills: loadBills(), page: 'home', activeId: null, modal: null, editId: null, bill: null, join: null, share: null };
const inviteParam = () => new URLSearchParams(location.search).get('invite');

/* ---------- Helpers ---------- */

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icons = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  receipt: '<path d="M5 3v18l2.5-1.5L10 21l2-1.5 2 1.5 2.5-1.5L19 21V3l-2.5 1.5L14 3l-2 1.5L10 3 7.5 4.5Z"/><path d="M9 10h6M9 14h6"/>',
  download: '<path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/>',
  arrow: '<path d="M5 12h14m-7-7 7 7-7 7"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  sliders: '<path d="M20 7h-9M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  people: '<path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="4"/><path d="M21 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM21 14v3M14 21h3M21 21h-1"/>',
  close: '<path d="m18 6-12 12M6 6l12 12"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  equal: '<path d="M5 9h14M5 15h14"/>',
  custom: '<path d="M4 7h9M4 12h6M4 17h9"/><path d="m14.5 15.5 5-5 1.5 1.5-5 5-2 .5Z"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
};
const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${icons[name] || ''}</svg>`;
const button = (label, action, cls = 'secondary', glyph = '') => `<button type="button" class="button ${cls}" data-action="${action}">${glyph ? icon(glyph) : ''}${label}</button>`;
const initial = name => escapeHtml(name.trim().slice(0, 1).toLocaleUpperCase('vi'));
const fail = (message, field) => { throw Object.assign(new Error(message), { field }); };
const now = () => new Date().toISOString();

const lobby = () => state.lobbies.find(l => l.id === state.activeId) || null;
const persist = () => localStorage.setItem(storeKey, JSON.stringify({ lobbies: state.lobbies }));
const getLobby = id => state.lobbies.find(l => l.id === id) || null;
const putLobby = next => { state.lobbies = getLobby(next.id) ? state.lobbies.map(l => l.id === next.id ? next : l) : [...state.lobbies, next]; persist(); };
const shared = createSync({ secret: guestId, me, get: getLobby, put: putLobby, onUpdate: remoteUpdate, onProblem: message => toast(message, { kind: 'warn' }), onClosed: groupClosed });
const findBill = t => lobby()?.bills?.find(b => b.t === t) || state.bills.find(b => b.t === t) || null;
const saveBills = bills => { state.bills = bills; localStorage.setItem(billsKey, JSON.stringify(bills)); };
// The group goes, its bills stay on this device.
function removeGroup(id, bill) {
  const kept = [...state.bills, ...(getLobby(id)?.bills || []), bill];
  saveBills([...new Map(kept.map(b => [`${b.t} ${b.n}`, b])).values()].slice(-100));
  state.lobbies = state.lobbies.filter(l => l.id !== id); persist();
}
let finishing = null;
function groupClosed(id, bill) {
  if (finishing === id) return;
  const watching = state.activeId === id && state.page !== 'home';
  removeGroup(id, bill);
  if (watching) { openPeople.clear(); state.activeId = null; state.bill = findBill(bill.t); go('bill', { replace: true }); toast('Mọi người đã chuyển đủ. Nhóm đã xóa, hóa đơn được giữ lại'); }
  else if (state.page === 'home') { stale = true; refresh(); }
}
const isHost = l => l?.hostId === me && !l.sync?.lost;
const activeMembers = l => l.members.filter(m => !m.inactive);
const myMember = l => activeMembers(l).find(m => m.userId === me) || null;
const total = l => l.expenses.reduce((n, e) => n + e.amount, 0);
const money = (n, l = lobby()) => formatMoney(n, l?.currency || 'VND');
const memberName = (l, id) => l.members.find(m => m.id === id)?.name || 'Người đã rời nhóm';
const isOpen = l => l.status === 'active' && !l.sync?.lost;
const canEdit = (l, e) => isOpen(l) && canEditExpense(l, e, me);
const byNewest = (a, b) => b.createdAt.localeCompare(a.createdAt);
const statusLabel = s => ({ active: 'Đang mở', locked: 'Đang khóa', settling: 'Đang quyết toán', settled: 'Đã quyết toán', archived: 'Đã lưu trữ' })[s] || s;
const dateLabel = iso => new Intl.DateTimeFormat('vi-VN', { day: 'numeric', month: 'short' }).format(new Date(iso));
const inviteUrl = l => { const url = new URL('/', l.sync?.base || location.href); url.searchParams.set('invite', l.inviteToken); return url.toString(); };
const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const digits = value => String(value ?? '').replace(/\D/g, '').slice(0, 15);
const grouped = value => { const d = digits(value); return d ? new Intl.NumberFormat('vi-VN').format(Number(d)) : ''; };
const tryBalances = l => { try { return { values: calculateBalances(l.members, l.expenses), error: '' }; } catch (err) { return { values: {}, error: err.message }; } };
const standing = (n, l) => n > 0 ? `Bạn được nhận ${money(n, l)}` : n < 0 ? `Bạn cần trả ${money(-n, l)}` : 'Bạn không nợ ai';

/* ---------- Views ---------- */

const backTo = (action, label) => `<button type="button" class="text-button back" data-action="${action}">${icon('back')}<span>${escapeHtml(label)}</span></button>`;
const heading = (title, text = '') => `<header class="page-heading"><h1>${title}</h1>${text ? `<p>${text}</p>` : ''}</header>`;
const formError = '<p class="form-error" data-error role="alert" hidden></p>';

function webFor(l, balances, plan) {
  const raw = pairwiseDebts(l.expenses);
  const involved = new Set([...raw, ...plan].flatMap(m => [m.from, m.to]));
  const people = activeMembers(l).filter(m => involved.has(m.id)).map(m => ({ id: m.id, name: m.name, balance: balances[m.id] || 0 }));
  if (people.length < 3 || people.length > 8) return '';
  return debtWeb({ people, raw, plan, view: entering && motionOk() ? 'raw' : 'plan', escape: escapeHtml, money: n => money(n, l), label: `Sơ đồ chuyển tiền: ${plan.map(m => `${memberName(l, m.from)} chuyển ${memberName(l, m.to)} ${money(m.amount, l)}`).join('; ')}` });
}

const billList = (bills, named = false) => bills.length ? `<section class="bills" aria-labelledby="bills-title"><h2 id="bills-title">Hóa đơn đã lưu</h2><ul class="list">${[...bills].reverse().map(b => `<li><button type="button" class="expense-row" data-action="open-bill" data-id="${escapeHtml(b.t)}"><span class="row-main"><span>${named ? escapeHtml(b.n) : billDate(b.t)}</span><span class="meta">${named ? `${billDate(b.t)} · ` : ''}${b.e.length} khoản, ${b.m.length} người</span></span><span class="money strong">${formatMoney(billTotal(b), b.c)}</span></button></li>`).join('')}</ul></section>` : '';

function renderHome() {
  const recent = [...state.lobbies].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const rows = recent.map(l => {
    const { values, error } = tryBalances(l), mine = myMember(l), net = values[mine?.id] || 0;
    return `<li><button type="button" class="lobby-row" data-action="open-lobby" data-id="${l.id}"><span class="row-main"><span class="lobby-title">${escapeHtml(l.name)}</span><span class="meta">${activeMembers(l).length} người · ${statusLabel(l.status)} · ${dateLabel(l.updatedAt)}</span></span><span class="row-end"><span class="money strong">${money(total(l), l)}</span>${mine && !error && l.expenses.length ? `<span class="meta money ${net > 0 ? 'positive' : net < 0 ? 'negative' : ''}">${standing(net, l)}</span>` : ''}</span></button></li>`;
  }).join('');
  const bills = billList([...state.bills].sort((a, b) => a.t.localeCompare(b.t)), true);
  return `<main id="main" tabindex="-1" class="home ${recent.length || bills ? '' : 'bare'}"><div class="home-intro"><h1>Chia tiền nhóm</h1><p>Ghi lại ai trả gì, xem ai cần chuyển cho ai.</p><div class="actions">${button('Tạo nhóm', 'create', 'primary', 'plus')}${button('Nhập mã nhóm', 'join', 'secondary', 'qr')}</div></div>${recent.length || bills ? `<div class="home-side">${recent.length ? `<section aria-labelledby="recent-title"><h2 id="recent-title">Nhóm gần đây</h2><ul class="list">${rows}</ul></section>` : ''}${bills}</div>` : ''}</main>`;
}

function renderCreate() {
  return `<main id="main" tabindex="-1" class="narrow">${backTo('home', 'Trang chủ')}${heading('Tạo nhóm', 'Tạo xong, bạn thêm từng người bằng tên rồi ghi khoản chi đầu tiên.')}<form class="form" data-form="create"><div class="field"><label for="lobby-name">Tên nhóm</label><input class="input" id="lobby-name" name="name" maxlength="60" placeholder="Ví dụ: Ăn tối thứ sáu" value="${escapeHtml(defaultLobbyName())}"></div><div class="field"><label for="host-name">Tên của bạn</label><input class="input" id="host-name" name="host" required maxlength="40" autocomplete="nickname" value="${escapeHtml(localStorage.getItem(nameKey))}" placeholder="Ví dụ: Minh"></div><label class="check-row"><input type="checkbox" name="approval"><span>Người mới phải chờ bạn duyệt</span></label>${formError}<button class="button primary full" type="submit">Tạo nhóm</button></form></main>`;
}

function renderJoin() {
  const j = state.join || {}, page = (title, text, body) => `<main id="main" tabindex="-1" class="narrow join">${backTo('home', 'Trang chủ')}${heading(title, text)}${body}</main>`;
  if (j.loading) return page('Đang mở nhóm…', '', '<p class="hint" role="status">Chờ một chút.</p>');
  if (j.error) return page('Chưa vào được nhóm', escapeHtml(j.error), `<div class="actions">${button('Thử lại', 'retry-join', 'primary')}${button('Nhập mã nhóm', 'enter-code', 'secondary')}</div>`);
  if (!j.preview) return page('Vào nhóm bằng mã', 'Mã gồm 6 ký tự, chủ nhóm xem được trong mục Mời.', `<form class="form" data-form="code"><div class="field"><label for="join-code">Mã nhóm</label><input class="input code" id="join-code" name="code" required maxlength="12" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="ABC234"></div>${formError}<button class="button primary full" type="submit">Tìm nhóm</button></form>`);
  const { name, count, host, approve, pending, free } = j.preview, title = `Vào ${escapeHtml(name)}`;
  if (pending) return page(title, '', `<p class="callout" role="status">Đã gửi yêu cầu. Khi ${escapeHtml(host || 'chủ nhóm')} duyệt, nhóm sẽ tự mở ở đây.</p>`);
  const known = localStorage.getItem(nameKey) || '';
  return page(title, `${count} người, ${escapeHtml(host)} là chủ nhóm.${approve ? ' Chủ nhóm sẽ duyệt trước khi bạn vào.' : ''}`, `<form class="form" data-form="join">
    ${free.length ? `<fieldset><legend>Chạm vào tên của bạn</legend><div class="people-grid">${free.map(m => `<button type="button" class="person" data-action="join-as" data-id="${m.id}" aria-label="Tôi là ${escapeHtml(m.name)}"><span class="avatar" aria-hidden="true">${initial(shortName(m.name))}</span><span class="person-name">${escapeHtml(shortName(m.name))}</span></button>`).join('')}</div></fieldset>` : ''}
    <div class="field"><label for="join-name">${free.length ? 'Không thấy tên mình? Nhập tên mới' : 'Tên của bạn'}</label><input class="input" id="join-name" name="name" required maxlength="40" autocomplete="nickname" enterkeyhint="go" value="${escapeHtml(known)}" placeholder="Ví dụ: Minh"></div>${formError}
    <button class="button ${free.length ? 'secondary' : 'primary'} full" type="submit">${approve ? 'Gửi yêu cầu' : 'Vào nhóm'}</button></form>`);
}

const extraNote = e => (e.extras || []).map(x => `, ${escapeHtml(x.name)} ${x.ids.length} người`).join('');
function expenseRow(l, e, meta) {
  const inner = `<span class="row-main"><span class="expense-name">${escapeHtml(e.description)}</span><span class="meta">${meta}</span></span><span class="row-end"><span class="money strong">${money(e.amount, l)}</span></span>`;
  const fresh = e.id === freshId ? ' fresh' : '';
  return canEdit(l, e) ? `<li><button type="button" class="expense-row${fresh}" data-action="edit-expense" data-id="${e.id}" aria-label="Sửa ${escapeHtml(e.description)}, ${money(e.amount, l)}">${inner}</button></li>` : `<li class="expense-row${fresh}">${inner}</li>`;
}

function balanceList(l, values) {
  const max = Math.max(1, ...Object.values(values).map(Math.abs));
  return `<ul class="balances">${activeMembers(l).map(m => {
    const n = values[m.id] || 0;
    return `<li><span class="balance-name">${escapeHtml(m.name)}</span><span class="money ${n > 0 ? 'positive' : n < 0 ? 'negative' : 'muted'}">${n > 0 ? '+' : ''}${money(n, l)}</span><span class="balance-bar" aria-hidden="true"><i class="${n < 0 ? 'owes' : 'gets'}" style="--v:${(Math.abs(n) / max).toFixed(4)}"></i></span></li>`;
  }).join('')}</ul>`;
}

function renderLobby(l) {
  const { values, error } = tryBalances(l), people = activeMembers(l), mine = myMember(l), net = values[mine?.id] || 0;
  const expenses = [...l.expenses].sort(byNewest), shown = expenses.slice(0, 8), open = isOpen(l);
  const alone = people.length < 2;
  const empty = alone
    ? `<div class="empty"><p>Nhóm mới có mình bạn. Thêm tên những người đi cùng để chia khoản chi cho họ.</p>${isHost(l) && open ? button('Thêm người', 'members', 'secondary', 'people') : ''}</div>`
    : '<div class="empty"><p>Chưa có khoản chi. Ghi khoản đầu tiên để thấy số dư từng người.</p></div>';
  const notice = l.sync?.lost ? 'Bạn không còn trong nhóm này. Đây là bản cuối cùng trên máy bạn.' : shared.isFailing(l.id) ? 'Mất kết nối. Thay đổi được giữ trên máy này và sẽ tự gửi khi có mạng.' : '';
  const waiting = isHost(l) && l.pendingClaims.length;
  const closed = notice ? `<p class="callout notice" role="status">${notice}</p>` : open ? '' : `<div class="callout row"><span>${l.status === 'archived' ? 'Nhóm đã lưu trữ, chỉ còn để xem.' : `Nhóm ${statusLabel(l.status).toLocaleLowerCase('vi')}. Mở lại nếu cần ghi hoặc sửa khoản chi.`}</span>${isHost(l) && canTransition(l.status, 'active') ? button('Mở lại', 'toggle-lock', 'secondary') : ''}</div>`;
  const bills = billList(l.bills || []);
  return `<main id="main" tabindex="-1" class="lobby">
    <header class="lobby-head">${backTo('home', 'Các nhóm')}<div class="titleline"><h1 class="group-title">${escapeHtml(l.name)}</h1><button type="button" class="icon-button" data-action="lobby-menu" aria-label="Tùy chọn nhóm">${icon('more')}</button></div><p class="meta">${people.length} người · ${statusLabel(l.status)}</p></header>
    ${error ? `<p class="form-error wide">${escapeHtml(error)} Số dư tạm thời chưa tính được.</p>` : ''}
    <section class="summary" aria-label="Tổng quan"><div><span class="meta">Cả nhóm đã chi</span><strong class="figure money" data-tween="total-${l.id}" data-value="${total(l)}">${money(total(l), l)}</strong></div>${mine ? `<div><span class="meta">${net > 0 ? 'Bạn được nhận' : net < 0 ? 'Bạn cần trả' : 'Số dư của bạn'}</span><strong class="figure small money ${net > 0 ? 'positive' : net < 0 ? 'negative' : ''}" data-tween="net-${l.id}" data-value="${Math.abs(net)}">${money(Math.abs(net), l)}</strong></div>` : ''}</section>
    ${closed}${waiting ? `<div class="callout row"><span>${waiting === 1 ? `${escapeHtml(l.pendingClaims[0].name)} đang chờ bạn duyệt` : `${waiting} người đang chờ bạn duyệt`}</span>${button('Xem', 'members', 'secondary')}</div>` : ''}
    <div class="lobby-bar">${open ? button('Thêm khoản chi', 'expense', 'primary', 'plus') : ''}${button(l.status === 'settled' ? 'Xem các lần chuyển' : 'Quyết toán', 'settle', open ? 'secondary' : 'primary')}</div>
    ${bills}
    <section class="expenses" aria-labelledby="expenses-title"><div class="section-head"><h2 id="expenses-title">Khoản chi</h2>${expenses.length ? `<button type="button" class="text-button" data-action="history">Xem cả ${expenses.length} khoản</button>` : ''}</div>${expenses.length ? `<ul class="list">${shown.map(e => expenseRow(l, e, `${escapeHtml(memberName(l, e.payerId))} trả, chia ${e.participantIds.length} người${extraNote(e)} · ${dateLabel(e.createdAt)}`)).join('')}</ul>` : empty}</section>
    <section class="people" aria-labelledby="people-title"><div class="section-head"><h2 id="people-title">Số dư từng người</h2>${l.expenses.length && !error ? '<button type="button" class="text-button" data-action="detail">Xem chi tiết</button>' : ''}</div>${error ? '' : balanceList(l, values)}<div class="people-actions">${button('Thành viên', 'members', 'secondary', 'people')}${button('Mời', 'invite', 'secondary', 'qr')}</div></section>
  </main>`;
}

function renderMembers(l) {
  const { values, error } = tryBalances(l), people = activeMembers(l), host = isHost(l);
  const rows = people.map(m => {
    const n = values[m.id] || 0, tag = m.userId === me ? 'Bạn' : m.id === l.hostMemberId ? 'Chủ nhóm' : m.isGhost ? 'Thêm bằng tên' : '';
    const text = n > 0 ? `Được nhận ${money(n, l)}` : n < 0 ? `Cần trả ${money(-n, l)}` : 'Không nợ ai';
    return `<li class="member-row${m.id === freshId ? ' fresh' : ''}"><span class="avatar" aria-hidden="true">${initial(m.name)}</span><span class="row-main"><span class="member-name">${escapeHtml(m.name)}</span><span class="meta">${[tag, error ? '' : text].filter(Boolean).join(' · ')}</span></span>${m.id !== l.hostMemberId && host ? `<button type="button" class="text-button" data-action="remove-member" data-id="${m.id}" aria-label="Xóa ${escapeHtml(m.name)}">Xóa</button>` : ''}</li>`;
  }).join('');
  const claims = (l.pendingClaims || []).map(c => `<li class="member-row"><span class="row-main"><span class="member-name">${escapeHtml(c.name)}</span><span class="meta">${c.memberId ? `Nhận là ${escapeHtml(memberName(l, c.memberId))} trong nhóm` : 'Muốn vào nhóm'}</span></span>${host ? `<button type="button" class="button secondary" data-action="approve-claim" data-id="${c.id}">Duyệt</button><button type="button" class="text-button" data-action="decline-claim" data-id="${c.id}" aria-label="Từ chối ${escapeHtml(c.name)}">Từ chối</button>` : ''}</li>`).join('');
  const add = host && l.status === 'active'
    ? `<form class="add-row" data-form="add-member"><div class="field"><label for="new-member">Thêm người bằng tên</label><input class="input" id="new-member" name="name" required maxlength="40" autocomplete="off" placeholder="Ví dụ: Lan"></div><button class="button primary" type="submit">Thêm</button>${formError}</form><p class="hint">Bạn ghi khoản chi thay họ được ngay. Khi họ quét mã mời, họ chỉ cần chạm vào tên mình.</p>`
    : `<p class="callout">${host ? 'Mở lại nhóm để thêm người.' : 'Chỉ chủ nhóm thêm được người.'}</p>`;
  return `<main id="main" tabindex="-1" class="narrow">${backTo('lobby', l.name)}${heading('Thành viên', `${people.length} người trong nhóm`)}${add}${error ? `<p class="form-error">${escapeHtml(error)}</p>` : ''}${claims ? `<h2 class="spaced">Chờ duyệt</h2><ul class="list">${claims}</ul><h2 class="spaced">Trong nhóm</h2>` : ''}<ul class="list ${claims ? '' : 'spaced'}">${rows}</ul>${people.length > 1 && !l.expenses.length && l.status === 'active' ? `<div class="actions">${button('Ghi khoản chi đầu tiên', 'first-expense', 'primary', 'plus')}</div>` : ''}</main>`;
}

const settlePlan = l => settleBalances(calculateBalances(l.members, l.expenses));

const finishHint = '<p class="hint finish-hint">Nhóm sẽ được xóa khỏi máy của mọi người và khỏi mạng. Mỗi máy giữ lại một hóa đơn.</p>';
function renderSettlement(l) {
  let moves, values;
  try { values = calculateBalances(l.members, l.expenses); moves = settleBalances(values); }
  catch (err) { return `<main id="main" tabindex="-1" class="narrow">${backTo('lobby', l.name)}${heading('Quyết toán')}<p class="form-error">${escapeHtml(err.message)}</p></main>`; }
  if (!moves.length) return `<main id="main" tabindex="-1" class="narrow">${backTo('lobby', l.name)}${heading('Không ai nợ ai', l.expenses.length ? 'Các khoản đã trả vừa khớp phần của từng người, không cần chuyển thêm.' : 'Nhóm chưa có khoản chi nào để quyết toán.')}${l.expenses.length ? `<div class="actions">${isHost(l) && l.status !== 'archived' ? button('Xóa nhóm, giữ hóa đơn', 'finish', 'primary') : ''}${button('Xem chi tiết từng người', 'detail', 'secondary', 'people')}</div>${isHost(l) && l.status !== 'archived' ? finishHint : ''}` : ''}</main>`;
  const web = webFor(l, values, moves), done = l.status === 'settled';
  const rows = moves.map(m => `<li class="transfer-row"><span class="transfer-people"><span>${escapeHtml(memberName(l, m.from))}</span><span class="to">${icon('arrow')}<span class="sr-only">chuyển cho</span><span>${escapeHtml(memberName(l, m.to))}</span></span></span><span class="money strong">${money(m.amount, l)}</span></li>`).join('');
  return `<main id="main" tabindex="-1" class="settle ${web ? '' : 'narrow'}"><div class="settle-main">${backTo('lobby', l.name)}${heading(done ? 'Nhóm đã quyết toán' : `Chuyển ${moves.length} lần là xong`, done ? 'Đây là các khoản mọi người đã chuyển.' : 'Mỗi dòng là một lần chuyển khoản, mọi người tự chuyển qua ngân hàng.')}<ul class="list">${rows}</ul><div class="actions">${isHost(l) && l.status !== 'archived' ? button(done ? 'Xóa nhóm, giữ hóa đơn' : 'Đã chuyển đủ', 'finish', 'primary') : ''}${savedBill(l) ? `<button type="button" class="button secondary" data-action="open-bill" data-id="${escapeHtml(savedBill(l).t)}">${icon('receipt')}Xem hóa đơn</button>` : ''}${button('Xem chi tiết từng người', 'detail', 'secondary', 'people')}${button('Sao chép chi tiết', 'copy-plan', 'secondary', 'copy')}</div>${isHost(l) && l.status !== 'archived' ? finishHint : ''}</div>${web}</main>`;
}

const billDate = iso => new Intl.DateTimeFormat('vi-VN', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
const settledTime = l => l.settledAt || l.updatedAt;
const savedBill = l => l.status === 'settled' ? (l.bills || []).find(b => b.t === settledTime(l)) : null;

// The running group in the same shape as its future bill, so both explain themselves the same way.
function liveBill(l) {
  let moves = [];
  try { moves = settlePlan(l); } catch { /* too many open balances: shares are still exact */ }
  return makeBill({ name: l.name, currency: l.currency || 'VND', members: activeMembers(l), expenses: [...l.expenses].sort((a, b) => a.createdAt.localeCompare(b.createdAt)), moves, settledAt: settledTime(l) });
}

function personDetail(bill, i, m) {
  const [, paid, share] = bill.m[i], who = k => escapeHtml(bill.m[k][0]), net = paid - share;
  const line = (left, right, note = '', cls = '') => `<li class="${cls}"><span>${left}${note ? `<small>${note}</small>` : ''}</span><span class="money">${right}</span></li>`;
  const parts = personLines(bill, i), had = parts.filter(x => x.part), bought = parts.filter(x => x.payer === i);
  const moves = bill.x.filter(([from, to]) => from === i || to === i);
  return `<h3>Phần phải chịu</h3><ul>${had.map(x => line(escapeHtml(x.text), m(x.part), `trong ${m(x.amount)}, ${who(x.payer)} trả`)).join('')}${line('Cộng', m(share), '', 'sum')}</ul>
    <h3>Đã trả trước</h3><ul>${bought.map(x => line(escapeHtml(x.text), m(x.amount))).join('')}${line('Cộng', m(paid), '', 'sum')}</ul>
    <h3>Sau cấn trừ</h3><ul>${line(net > 0 ? 'Được nhận' : net < 0 ? 'Cần trả' : 'Không nợ ai', m(Math.abs(net)), net ? `${m(Math.max(paid, share))} − ${m(Math.min(paid, share))}` : '', 'sum')}${moves.map(([from, to, n]) => line(from === i ? `Chuyển cho ${who(to)}` : `Nhận từ ${who(from)}`, m(n))).join('')}</ul>`;
}

// People whose breakdown is open, kept across redraws.
const openPeople = new Set();
const personRow = (bill, i, m, right) => `<details class="person-detail" data-person="${i}" ${openPeople.has(i) ? 'open' : ''}><summary><span class="row-main">${escapeHtml(bill.m[i][0])}</span>${right}${icon('back')}</summary><div class="person-body">${personDetail(bill, i, m)}</div></details>`;

function renderDetail(l) {
  const bill = liveBill(l), m = n => money(n, l), back = entry?.prev === 'settle' ? backTo('settle', 'Quyết toán') : backTo('lobby', l.name);
  const right = ([, paid, share]) => `<span class="row-end"><span class="money strong">${m(share)}</span><span class="meta money ${paid > share ? 'positive' : paid < share ? 'negative' : ''}">${paid > share ? `Được nhận ${m(paid - share)}` : paid < share ? `Cần trả ${m(share - paid)}` : 'Không nợ ai'}</span></span>`;
  return `<main id="main" tabindex="-1" class="narrow">${back}${heading('Chi tiết từng người', 'Chạm vào một người để xem họ chịu những khoản nào và cấn trừ ra sao.')}
    <div class="person-list">${bill.m.map((x, i) => personRow(bill, i, m, right(x))).join('')}</div>
    <h2 class="spaced">Từng khoản chia thế nào</h2><ul class="list">${bill.e.map(([text, amount, payer], k) => `<li class="expense-row"><span class="row-main"><span class="expense-name">${escapeHtml(text)}</span><span class="meta">${escapeHtml(bill.m[payer][0])} trả · ${escapeHtml(splitText(bill, k, m))}</span></span><span class="row-end"><span class="money strong">${m(amount)}</span></span></li>`).join('')}</ul>
    <div class="actions">${button('Sao chép chi tiết', 'copy-plan', 'primary', 'copy')}</div></main>`;
}

function renderBill(bill) {
  const m = n => formatMoney(n, bill.c), who = i => escapeHtml(bill.m[i][0]), own = lobby();
  const line = (left, right, note = '') => `<li><span>${left}${note ? `<small>${note}</small>` : ''}</span><span class="money">${right}</span></li>`;
  return `<main id="main" tabindex="-1" class="bill-page">${backTo(own ? 'lobby' : 'home', own ? own.name : 'Trang chủ')}
    <article class="bill ${freshBill ? 'printing' : ''}"><header><h1>${escapeHtml(bill.n)}</h1><p>Quyết toán ${billDate(bill.t)}</p></header>
      <ul>${bill.e.map(([text, amount, payer], k) => line(escapeHtml(text), m(amount), `${who(payer)} trả${bill.s ? ` · ${escapeHtml(splitText(bill, k, m))}` : ''}`)).join('')}</ul>
      <p class="bill-total"><span>Tổng</span><span class="money">${m(billTotal(bill))}</span></p>
      <section><h2>Phần mỗi người</h2>${bill.s ? bill.m.map(([, , share], i) => personRow(bill, i, m, `<span class="money">${m(share)}</span>`)).join('') : `<ul>${bill.m.map(([name, , share]) => line(escapeHtml(name), m(share))).join('')}</ul>`}</section>
      ${bill.x.length ? `<section><h2>Đã chuyển</h2><ul>${bill.x.map(([from, to, amount]) => line(`<span class="to">${who(from)}${icon('arrow')}<span class="sr-only">chuyển cho</span>${who(to)}</span>`, m(amount))).join('')}</ul></section>` : ''}
    </article>
    <div class="actions">${button('Lưu ảnh', 'bill-image', 'primary', 'download')}${button('Sao chép chi tiết', 'copy-bill', 'secondary', 'copy')}${button('Sao chép liên kết', 'bill-link', 'secondary', 'arrow')}${state.bills.includes(bill) ? button('Xóa hóa đơn', 'delete-bill', 'danger') : ''}</div>
    <p class="hint">${isLocal ? 'Trang đang chạy trên máy này nên liên kết chưa mở được ở máy khác. Hãy gửi ảnh.' : 'Ai có liên kết đều xem được tên và số tiền trong hóa đơn.'}</p></main>`;
}

function renderHistory(l) {
  const days = new Map();
  for (const e of [...l.expenses].sort(byNewest)) {
    const day = new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(e.createdAt));
    days.set(day, [...(days.get(day) || []), e]);
  }
  const time = iso => new Intl.DateTimeFormat('vi-VN', { timeStyle: 'short' }).format(new Date(iso));
  return `<main id="main" tabindex="-1" class="narrow">${backTo('lobby', l.name)}${heading('Tất cả khoản chi', `${l.expenses.length} khoản, tổng ${money(total(l), l)}${l.status === 'active' ? '. Chạm vào một khoản để sửa.' : ''}`)}${[...days].map(([day, items]) => `<section><h2 class="day">${day}</h2><ul class="list">${items.map(e => expenseRow(l, e, `${escapeHtml(memberName(l, e.payerId))} trả, chia ${e.participantIds.length} người${extraNote(e)} · ${time(e.createdAt)}`)).join('')}</ul></section>`).join('')}</main>`;
}

function renderSettings() {
  const theme = localStorage.getItem(themeKey) || 'system';
  const row = (title, text, control) => `<div class="settings-row"><div><h2>${title}</h2><p class="meta">${text}</p></div>${control}</div>`;
  return `<main id="main" tabindex="-1" class="narrow">${backTo('home', 'Trang chủ')}${heading('Cài đặt')}
    ${row('Giao diện', 'Sáng, tối hoặc theo máy', `<div class="segments" role="group" aria-label="Giao diện">${[['system', 'Theo máy'], ['light', 'Sáng'], ['dark', 'Tối']].map(([v, t]) => `<button type="button" data-action="theme" data-theme-value="${v}" aria-pressed="${theme === v}">${t}</button>`).join('')}</div>`)}
    ${row('Sao lưu', 'Tải mọi nhóm về máy dưới dạng tệp JSON', button('Tải bản sao lưu', 'export'))}
    ${row('Xóa dữ liệu', 'Xóa mọi nhóm, khoản chi và hóa đơn khỏi trình duyệt này. Nhóm đã mời người khác vẫn còn ở máy của họ.', button('Xóa tất cả', 'clear-data', 'danger'))}
    <p class="callout">Nhóm chưa mời ai chỉ nằm trong trình duyệt này. Khi chủ nhóm mở mục Mời, nhóm được lưu trên mạng để mọi thành viên cùng xem và ghi. Sau 180 ngày không có thay đổi, bản trên mạng tự xóa.</p></main>`;
}

/* ---------- Sheets ---------- */

function renderInvite(l) {
  const ready = isShared(l) && !l.sync.lost && !l.sync.ops.some(op => op.type === 'rotateInvite');
  const byName = isHost(l) ? button('Thêm bằng tên', 'members', 'secondary', 'people') : '';
  if (!ready) return state.share?.error
    ? `<p class="callout" role="alert">${escapeHtml(state.share.error)}</p><div class="sheet-actions">${button('Thử lại', 'invite', 'primary')}${byName}</div>`
    : '<div class="qr-wrap"><div class="qr-wait"></div><p role="status">Đang tạo liên kết mời…</p></div>';
  const note = isLocal && !l.sync.base ? 'Trang đang chạy trên máy này nên máy khác chưa mở được liên kết.' : l.requireApproval ? 'Người quét mã sẽ chờ bạn duyệt rồi mới vào nhóm.' : 'Ai quét mã này đều vào được nhóm, xem và ghi khoản chi.';
  return `<div class="qr-wrap"><img id="invite-qr" alt="Mã QR mở liên kết mời vào ${escapeHtml(l.name)}" width="220" height="220"><p>Mã nhóm <strong class="code">${escapeHtml(l.code)}</strong></p></div><p class="callout">${note}</p><div class="sheet-actions">${navigator.share ? button('Chia sẻ', 'share-invite', 'primary') : ''}${button('Sao chép liên kết', 'copy-invite', navigator.share ? 'secondary' : 'primary', 'copy')}${byName}</div>`;
}

// Opening the invite is what puts a group online, so nothing leaves the browser before that.
async function openInvite(l) {
  if (!l || l.sync?.lost) return;
  state.share = {};
  openModal('invite');
  if (isShared(l) && !l.sync.ops.length) return;
  try {
    if (!isShared(l)) await shared.share(l.id);
    else { await shared.sync(l.id); if (getLobby(l.id)?.sync?.ops.length) throw new Error('Chưa kết nối được. Kiểm tra mạng rồi thử lại.'); }
  } catch (err) { state.share = { error: err.code === 'storage' ? 'Trang này chưa nối với nơi lưu nhóm chung nên chưa mời được máy khác. Bạn vẫn thêm mọi người bằng tên được.' : err.message }; }
  if (state.modal === 'invite' && state.activeId === l.id) render();
}

const personTile = (type, name, m, checked) => `<label class="person"><input type="${type}" name="${name}" value="${m.id}" aria-label="${escapeHtml(m.name)}" ${checked ? 'checked' : ''}><span class="avatar" aria-hidden="true">${initial(shortName(m.name))}<i>${icon('check')}</i></span><span class="person-name" title="${escapeHtml(m.name)}">${escapeHtml(shortName(m.name))}</span></label>`;

const guesses = [20, 30, 40, 50];
const itemBlock = (people, x) => `<div class="item" data-item><div class="item-fields"><label>Món gì?<input class="input" data-item-name maxlength="40" autocomplete="off" placeholder="Ví dụ: Bia" value="${escapeHtml(x?.name || '')}"></label><label>Hết bao nhiêu?<input class="input money-in" data-money data-item-amount inputmode="numeric" autocomplete="off" placeholder="0" value="${grouped(x?.amount)}"></label><button type="button" class="icon-button" data-action="remove-item" aria-label="Bỏ món này">${icon('close')}</button></div>
  <div class="guess" role="group" aria-label="Ước lượng theo phần trăm bill"><span>Không rõ giá? Ước lượng</span>${guesses.map(n => `<button type="button" data-action="guess" data-pct="${n}" aria-pressed="false" aria-label="${n}% bill">${n}%</button>`).join('')}</div>
  <p class="item-who">Ai dùng? Bỏ chọn người không dùng</p><div class="people-grid">${people.map(m => personTile('checkbox', 'eater', m, !x || x.ids.includes(m.id))).join('')}</div></div>`;

function renderExpenseForm(l, editId) {
  const e = editId ? l.expenses.find(x => x.id === editId) : null, people = activeMembers(l), payer = e?.payerId || myMember(l)?.id || l.hostMemberId;
  const current = e?.extras?.length ? 'items' : e?.custom ? 'custom' : 'equal';
  const mode = (value, label, glyph) => `<label><input type="radio" name="mode" value="${value}" ${current === value ? 'checked' : ''}><span>${icon(glyph)}${label}</span></label>`;
  return `<form class="form" data-form="expense" data-edit="${editId || ''}" novalidate>
    <div class="field"><label for="expense-amount">Số tiền</label><div class="amount-field"><input id="expense-amount" name="amount" class="input" data-money inputmode="numeric" autocomplete="off" aria-describedby="expense-error" value="${grouped(e?.amount)}" placeholder="0"><span aria-hidden="true">₫</span></div></div>
    <div class="field"><label for="expense-description">Chi cho việc gì?</label><input class="input" id="expense-description" name="description" maxlength="100" autocomplete="off" enterkeyhint="done" aria-describedby="expense-error" value="${escapeHtml(e?.description || '')}" placeholder="Ví dụ: Bữa tối"></div>
    <fieldset><legend>Ai đã trả?</legend><div class="people-grid">${people.map(m => personTile('radio', 'payer', m, m.id === payer)).join('')}</div></fieldset>
    <fieldset><legend>Chia cho</legend>${people.length > 2 ? '<button type="button" class="text-button all" data-action="all-sharers"></button>' : ''}<div class="people-grid">${people.map(m => personTile('checkbox', 'participant', m, !e || e.participantIds.includes(m.id))).join('')}</div></fieldset>
    <fieldset><legend>Cách chia</legend><div class="segments modes">${mode('equal', 'Chia đều', 'equal')}${mode('items', 'Món riêng', 'receipt')}${mode('custom', 'Tự nhập', 'custom')}</div>
      <div class="items"><p class="hint">Dành cho món chỉ vài người dùng, như bia. Phần còn lại của bill vẫn chia đều.</p><div data-items>${(e?.extras || [null]).map(x => itemBlock(people, x)).join('')}</div><button type="button" class="text-button add-item" data-action="add-item">${icon('plus')}Thêm món khác</button><ul class="preview" data-preview aria-label="Phần mỗi người"></ul></div>
      <div class="shares">${people.map(m => `<label class="share-row" data-row="${m.id}"><span>${escapeHtml(m.name)}</span><input class="input share" data-money data-share="${m.id}" ${e?.custom && e.participantIds.includes(m.id) ? 'data-touched' : ''} inputmode="numeric" autocomplete="off" placeholder="0" value="${e?.custom ? grouped(e.shares?.[m.id]) : ''}"></label>`).join('')}</div></fieldset>
    <div class="form-foot"><output class="split-note" data-split></output><p class="form-error" id="expense-error" data-error role="alert" hidden></p><div class="foot-actions">${e ? button('Xóa', 'delete-expense', 'danger') : ''}<button class="button primary" type="submit">${e ? 'Lưu thay đổi' : 'Thêm khoản chi'}</button></div></div></form>`;
}

function renderLobbyMenu(l) {
  const host = isHost(l), items = [button('Thành viên', 'members', 'menu', 'people'), button('Mời vào nhóm', 'invite', 'menu', 'qr')];
  if (host) {
    items.push(button(l.requireApproval ? 'Cho vào nhóm không cần duyệt' : 'Bắt buộc duyệt người mới', 'toggle-approval', 'menu'));
    if (transferCandidates(l).length) items.push(button('Chuyển quyền chủ nhóm', 'transfer-host', 'menu'));
    items.push(button('Đổi liên kết mời', 'revoke-invite', 'menu'));
    if (l.status === 'active') items.push(button('Khóa nhóm', 'toggle-lock', 'menu', 'lock'));
    else if (canTransition(l.status, 'active')) items.push(button('Mở lại nhóm', 'toggle-lock', 'menu', 'lock'));
    if (canTransition(l.status, 'archived')) items.push(button('Lưu trữ nhóm', 'archive', 'menu'));
  }
  return `<div class="menu-list">${items.join('')}</div>`;
}

const renderTransfer = l => `<form class="form" data-form="transfer"><fieldset><legend>Ai sẽ quản lý nhóm?</legend><div class="people-grid">${transferCandidates(l).map((m, i) => personTile('radio', 'member', m, !i)).join('')}</div></fieldset><p class="hint">Bạn vẫn ở trong nhóm nhưng không quản lý nhóm nữa.</p>${formError}<button class="button primary full" type="submit">Chuyển quyền</button></form>`;

const sheets = {
  transfer: { title: () => 'Chuyển quyền chủ nhóm', body: renderTransfer },
  invite: { title: l => `Mời vào ${escapeHtml(l.name)}`, body: renderInvite },
  expense: { title: () => state.editId ? 'Sửa khoản chi' : 'Thêm khoản chi', body: l => renderExpenseForm(l, state.editId) },
  'lobby-menu': { title: () => 'Tùy chọn nhóm', body: renderLobbyMenu },
};
const views = { lobby: renderLobby, members: renderMembers, settle: renderSettlement, history: renderHistory, detail: renderDetail };

/* ---------- Rendering and motion ---------- */

let entering = true;   // true only while drawing a page the user just arrived at
let shownModal = null; // keeps an open sheet from replaying its entrance
let opener = null;     // control to refocus once a sheet closes
let freshBill = false; // true while a just-saved bill prints out
let freshId = null;    // row that was just added or changed
let webTimer = 0;
const lastValues = new Map();
const motionOk = () => !matchMedia('(prefers-reduced-motion: reduce)').matches;

function render() {
  stale = false;
  const l = lobby(), page = state.page;
  const content = page === 'create' ? renderCreate() : page === 'join' ? renderJoin() : page === 'settings' ? renderSettings() : page === 'bill' && state.bill ? renderBill(state.bill) : views[page] && l ? views[page](l) : renderHome();
  const sheet = l && sheets[state.modal];
  const dialog = sheet ? `<dialog class="sheet ${shownModal === state.modal ? 'settled' : ''}" aria-labelledby="sheet-title"><div class="sheet-body"><div class="sheet-head"><h2 id="sheet-title">${sheet.title(l)}</h2><button type="button" class="icon-button" data-action="close-modal" aria-label="Đóng">${icon('close')}</button></div>${sheet.body(l)}</div></dialog>` : '';
  app.innerHTML = `<header class="topbar"><a class="wordmark" href="/" data-action="home" aria-label="nodi, trang chủ">nodi.</a><button type="button" class="icon-button" data-action="settings" aria-label="Cài đặt">${icon('sliders')}</button></header>${content}${dialog}`;
  if (sheet) openSheet(l);
  shownModal = sheet ? state.modal : null;
  tweenFigures();
  if (entering) playWeb();
  entering = false;
  freshId = null;
  freshBill = false;
}

function openSheet(l) {
  const dialog = app.querySelector('dialog.sheet');
  dialog.showModal();
  if (shownModal === null) dismiss();
  dialog.addEventListener('cancel', e => { e.preventDefault(); closeModal(); });
  // Forms stay open on an outside tap so typed amounts are not lost.
  dialog.addEventListener('click', e => { if (e.target === dialog && !dialog.querySelector('form')) closeModal(); });
  const form = dialog.querySelector('[data-form="expense"]');
  if (form) { updateSplit(form); if (!state.editId) form.elements.amount.focus(); }
  form?.setAttribute('data-initial', formKey(form));
  const image = dialog.querySelector('#invite-qr');
  if (image) QRCode.toString(inviteUrl(l), { type: 'svg', margin: 2, errorCorrectionLevel: 'M', color: { dark: '#223F35', light: '#FFFFFF' } }).then(svg => { image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`; }).catch(() => toast('Không tạo được mã QR. Hãy sao chép liên kết.', { kind: 'warn' }));
}
const formKey = form => JSON.stringify([...new FormData(form)]);

async function closeModal(saved) {
  const dialog = app.querySelector('dialog.sheet');
  if (!dialog || dialog.classList.contains('closing')) return;
  const form = dialog.querySelector('form');
  if (form && !saved && formKey(form) !== form.dataset.initial && !confirm('Bỏ những gì vừa nhập?')) return;
  dialog.classList.add('closing');
  await new Promise(done => setTimeout(done, motionOk() ? 170 : 90));
  if (!dialog.isConnected) return;
  state.modal = null; state.editId = null;
  render();
  if (opener) app.querySelector(opener)?.focus({ preventScroll: true });
}

function openModal(type) {
  if (!state.modal) { const el = document.activeElement?.closest?.('[data-action]'); opener = el ? `[data-action="${el.dataset.action}"]${el.dataset.id ? `[data-id="${el.dataset.id}"]` : ''}` : null; }
  state.modal = type;
  render();
}

// Pages swap at once and input is never held up. New content settles in from
// the direction of travel, and a group's name glides between its row and page.
const groupTitle = () => app.querySelector('.group-title') || app.querySelector(`.lobby-row[data-id="${state.activeId}"] .lobby-title`);
function show(direction, scroll = 0) {
  const before = groupTitle(), start = before && { box: before.getBoundingClientRect(), size: parseFloat(getComputedStyle(before).fontSize) };
  state.modal = null; state.editId = null; entering = true;
  nextLook = 0; // a page that just opened asks for the latest at once
  render();
  scrollTo(0, scroll);
  const main = app.querySelector('#main');
  main.focus({ preventScroll: true });
  if (!motionOk()) return;
  const title = groupTitle(), easing = 'cubic-bezier(.22,1,.36,1)';
  if (start && title && title !== before) {
    const box = title.getBoundingClientRect(), scale = start.size / parseFloat(getComputedStyle(title).fontSize);
    title.animate([{ transformOrigin: '0 0', transform: `translate(${start.box.x - box.x}px,${start.box.y - box.y}px) scale(${scale})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 300, easing });
  }
  for (const el of main.children) {
    if (el.matches('.lobby-bar') || el.contains(title)) continue;
    el.animate([{ opacity: 0, transform: `translateX(${direction * 14}px)` }, { opacity: 1, transform: 'none' }], { duration: 220, easing });
  }
}

// Every page is a history entry, so the browser's own Back works inside the app.
let entry = null;
function go(page, { replace = false } = {}) {
  const from = state.page, moved = from !== page || page === 'home';
  if (moved) {
    if (!replace) history.replaceState({ ...history.state, y: scrollY }, '');
    entry = { page, id: state.activeId, bill: state.bill?.t || null, prev: replace ? history.state?.prev : from };
    history[replace ? 'replaceState' : 'pushState'](entry, '', location.pathname);
  }
  state.page = page;
  show(page === 'home' ? -1 : 1);
}
window.addEventListener('popstate', e => {
  if (location.hash.startsWith('#bill=')) return; // hashchange opens it
  if (state.modal) { history.pushState(entry, '', location.pathname + location.search); closeModal(); return; }
  entry = e.state || { page: inviteParam() ? 'join' : 'home' };
  state.page = entry.page; state.activeId = entry.id || null;
  state.bill = findBill(entry.bill);
  show(-1, entry.y || 0);
});

// Totals count from the previous figure so a new expense visibly lands.
function tweenFigures() {
  app.querySelectorAll('[data-tween]').forEach(el => {
    const key = el.dataset.tween, to = Number(el.dataset.value), from = lastValues.get(key);
    lastValues.set(key, to);
    if (from === undefined || from === to || !motionOk() || document.hidden) return;
    const l = lobby(), start = performance.now();
    const step = t => {
      if (!el.isConnected) return;
      const p = Math.min(1, Math.max(0, (t - start) / 500));
      el.textContent = money(p === 1 ? to : Math.round(from + (to - from) * (1 - (1 - p) ** 4)), l);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

inkButtons(app, '.button.primary, .button.secondary, .button.danger', motionOk);

function playWeb() {
  clearTimeout(webTimer);
  const web = app.querySelector('.web[data-view="raw"]');
  if (web) webTimer = setTimeout(() => { if (web.isConnected) setWebView(web, 'plan'); }, 1100);
}

function applyTheme() {
  const theme = localStorage.getItem(themeKey);
  if (theme) document.documentElement.dataset.theme = theme; else delete document.documentElement.dataset.theme;
  document.querySelectorAll('meta[name="theme-color"]').forEach(meta => { meta.content = (theme || (meta.media.includes('dark') ? 'dark' : 'light')) === 'dark' ? '#151815' : '#F7F7F2'; });
}

/* ---------- Expense form ---------- */

function formatMoneyInput(input) {
  const before = digits(input.value.slice(0, input.selectionStart)).length;
  input.value = grouped(input.value);
  let caret = 0, seen = 0;
  while (seen < before && caret < input.value.length) if (/\d/.test(input.value[caret++])) seen++;
  input.setSelectionRange(caret, caret);
}

function readSplit(form) {
  const amount = Number(digits(form.elements.amount.value)), custom = form.elements.mode.value === 'custom', byItem = form.elements.mode.value === 'items';
  const ids = [...form.querySelectorAll('[name="participant"]:checked')].map(x => x.value);
  const parts = Object.fromEntries(ids.map(id => [id, Number(digits(form.querySelector(`[data-share="${id}"]`).value))]));
  const extras = byItem ? [...form.querySelectorAll('[data-item]')].map(el => ({ el, name: el.querySelector('[data-item-name]').value.trim() || 'món riêng', amount: Number(digits(el.querySelector('[data-item-amount]').value)), ids: [...el.querySelectorAll('[name="eater"]:checked')].map(x => x.value).filter(id => ids.includes(id)) })) : [];
  return { amount, custom, byItem, extras, ids, parts, left: amount - Object.values(parts).reduce((a, n) => a + n, 0) };
}

// Shares nobody typed into split whatever is left, so changing one person's
// part keeps the total right without mental arithmetic.
function balanceShares(form) {
  const { amount, ids } = readSplit(form), inputs = ids.map(id => form.querySelector(`[data-share="${id}"]`));
  const typed = x => 'touched' in x.dataset || x === document.activeElement, open = inputs.filter(x => !typed(x));
  const rest = amount - inputs.filter(typed).reduce((n, x) => n + Number(digits(x.value)), 0);
  if (!open.length) return;
  const parts = splitAmount(Math.max(0, rest), open.map(x => x.dataset.share));
  for (const x of open) x.value = grouped(parts[x.dataset.share]) || '0';
}

function updateSplit(form) {
  const mode = form.elements.mode.value;
  form.classList.toggle('custom', mode === 'custom');
  form.classList.toggle('by-item', mode === 'items');
  if (mode === 'custom') balanceShares(form);
  if (mode === 'items') {
    const sum = Number(digits(form.elements.amount.value)), chosen = new Set([...form.querySelectorAll('[name="participant"]:checked')].map(x => x.value));
    form.querySelectorAll('[data-item]').forEach(el => {
      // A guess follows the total until someone types the real figure.
      if (el.dataset.pct) { const n = sum * el.dataset.pct / 100; el.querySelector('[data-item-amount]').value = grouped(n < 10000 ? Math.round(n) : Math.round(n / 1000) * 1000); }
      el.querySelectorAll('.guess button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.pct === el.dataset.pct)));
      el.querySelectorAll('[name="eater"]').forEach(x => { x.closest('.person').hidden = !chosen.has(x.value); });
    });
  }
  const { amount, custom, byItem, extras, ids, left } = readSplit(form), boxes = form.querySelectorAll('[name="participant"]');
  form.querySelectorAll('[data-row]').forEach(row => { row.hidden = !ids.includes(row.dataset.row); });
  const all = form.querySelector('[data-action="all-sharers"]');
  if (all) all.textContent = ids.length === boxes.length ? 'Bỏ chọn hết' : 'Chọn hết';
  const extra = ids.length ? amount % ids.length : 0, note = form.querySelector('[data-split]');
  note.textContent = !ids.length ? 'Chưa chọn ai để chia'
    : !amount ? `Chia cho ${ids.length} người`
    : !custom ? `${ids.length} người, mỗi người ${money(Math.floor(amount / ids.length))}${extra ? `, ${extra} người thêm ${money(1)}` : ''}`
    : left > 0 ? `Còn ${money(left)} chưa chia` : left < 0 ? `Đang chia dư ${money(-left)}` : `Đã chia đủ cho ${ids.length} người`;
  if (byItem) {
    const priced = extras.filter(x => x.amount && x.ids.length), rest = amount - priced.reduce((n, x) => n + x.amount, 0), over = rest < 0, l = lobby();
    if (amount && ids.length) note.textContent = over ? `Món riêng đang nhiều hơn tổng ${money(-rest)}` : priced.length ? `Phần chung ${money(rest)}, chia ${ids.length} người` : 'Nhập tiền món riêng hoặc chọn mức ước lượng';
    const parts = amount && ids.length && !over && priced.length ? splitWithExtras(amount, ids, priced) : {};
    form.querySelector('[data-preview]').innerHTML = Object.entries(parts).map(([id, n]) => `<li><span>${escapeHtml(memberName(l, id))}</span><span class="money strong">${money(n, l)}</span></li>`).join('');
    note.classList.toggle('negative', over || !ids.length);
    return;
  }
  note.classList.toggle('negative', !ids.length || (custom && amount > 0 && left !== 0));
}

/* ---------- Actions ---------- */

function defaultLobbyName() { return `Buổi đi chơi ${new Intl.DateTimeFormat('vi-VN', { day: 'numeric', month: 'numeric' }).format(new Date())}`; }
const transferCandidates = l => activeMembers(l).filter(m => m.id !== l.hostMemberId && m.userId);
function createLobby(name, hostName, approval) {
  const host = { ...makeMember(hostName), userId: me }, at = now();
  const l = { id: makeId(16), code: shortCode(), inviteToken: makeId(32), name: name.trim() || defaultLobbyName(), hostId: me, hostMemberId: host.id, status: 'active', requireApproval: Boolean(approval), members: [host], expenses: [], pendingClaims: [], currency: 'VND', createdAt: at, updatedAt: at };
  localStorage.setItem(nameKey, host.name);
  putLobby(l);
  return l;
}
async function copyText(value, message = 'Đã sao chép') {
  try { await navigator.clipboard.writeText(value); toast(message); }
  catch { toast('Trình duyệt chặn sao chép. Hãy cho phép quyền bộ nhớ tạm rồi thử lại.', { kind: 'warn' }); }
}

const actions = {
  home: () => go('home'),
  create: () => go('create'),
  join: () => { state.join = null; go('join'); },
  'enter-code': () => { state.join = null; go('join', { replace: true }); },
  'retry-join': () => openJoin(state.join.target),
  'join-as': (l, id) => joinGroup({ memberId: id }),
  settings: () => go('settings'),
  lobby: () => go('lobby'),
  members: () => go('members'),
  settle: () => go('settle'),
  detail: l => { openPeople.clear(); openPeople.add(activeMembers(l).findIndex(m => m.userId === me)); go('detail'); },
  'copy-bill': () => copyText(billText(state.bill, n => formatMoney(n, state.bill.c)), 'Đã sao chép chi tiết hóa đơn'),
  history: () => go('history'),
  'first-expense': () => { if (history.state?.prev === 'lobby') { addEventListener('popstate', () => openModal('expense'), { once: true }); history.back(); } else { go('lobby'); openModal('expense'); } },
  'open-lobby': (l, id) => { state.activeId = id; go('lobby'); },
  'close-modal': () => closeModal(),
  invite: l => openInvite(l),
  'lobby-menu': () => openModal('lobby-menu'),
  expense: () => { state.editId = null; openModal('expense'); },
  'edit-expense': (l, id) => { const e = l?.expenses.find(x => x.id === id); if (!e || !canEdit(l, e)) return; state.editId = id; openModal('expense'); },
  'all-sharers': (l, id, el) => { const boxes = [...el.form.querySelectorAll('[name="participant"]')], on = !boxes.every(b => b.checked); boxes.forEach(b => { b.checked = on; }); updateSplit(el.form); },
  'add-item': (l, id, el) => { const list = el.form.querySelector('[data-items]'); if (list.children.length >= 8) return toast('Mỗi khoản có tối đa 8 món riêng', { kind: 'warn' }); list.insertAdjacentHTML('beforeend', itemBlock(activeMembers(l), null)); updateSplit(el.form); list.lastElementChild.querySelector('input').focus(); },
  'remove-item': (l, id, el) => {
    const form = el.form, item = el.closest('[data-item]');
    if (form.querySelectorAll('[data-item]').length > 1) item.remove(); else form.querySelector('[name="mode"][value="equal"]').checked = true;
    updateSplit(form);
  },
  guess: (l, id, el) => {
    const item = el.closest('[data-item]'), form = el.form;
    if (!digits(form.elements.amount.value)) { toast('Nhập tổng bill trước để ước lượng', { kind: 'warn' }); return form.elements.amount.focus(); }
    item.dataset.pct = el.dataset.pct; form.querySelector('[data-error]').hidden = true; updateSplit(form);
  },
  'delete-expense': async l => {
    const e = l?.expenses.find(x => x.id === state.editId);
    if (!e || !canEdit(l, e)) return;
    shared.change(l.id, { type: 'deleteExpense', expense: e.id });
    await closeModal(true);
    toast(`Đã xóa ${e.description}`, { action: { label: 'Hoàn tác', run: () => {
      const back = state.lobbies.find(x => x.id === l.id), ids = new Set(back ? activeMembers(back).map(m => m.id) : []);
      if (back?.status !== 'active' || ![e.payerId, ...e.participantIds].every(id => ids.has(id))) return toast('Nhóm đã thay đổi nên không hoàn tác được', { kind: 'warn' });
      shared.change(l.id, { type: 'saveExpense', expense: e }); freshId = e.id;
      if (!state.modal) render();
    } } });
  },
  'web-view': (l, id, el) => { clearTimeout(webTimer); setWebView(el.closest('.web'), el.dataset.view); },
  theme: (l, id, el) => {
    const value = el.dataset.themeValue;
    if (value === 'system') localStorage.removeItem(themeKey); else localStorage.setItem(themeKey, value);
    applyTheme();
    el.parentElement.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === el)));
  },
  'copy-invite': l => copyText(inviteUrl(l), 'Đã sao chép liên kết mời'),
  'copy-plan': l => copyText(billText(liveBill(l), n => money(n, l)), 'Đã sao chép. Dán vào nhóm chat để mọi người cùng xem'),
  'open-bill': (l, id) => { state.bill = findBill(id); if (state.bill) { openPeople.clear(); go('bill'); } },
  'delete-bill': () => {
    if (!confirm('Xóa hóa đơn này khỏi máy của bạn? Không khôi phục được.')) return;
    saveBills(state.bills.filter(b => b !== state.bill)); state.bill = null;
    go('home', { replace: true }); toast('Đã xóa hóa đơn');
  },
  'bill-link': async () => { const url = new URL('/', location.href); url.hash = `bill=${await encodeBill(state.bill)}`; await copyText(url.toString(), 'Đã sao chép liên kết hóa đơn'); },
  'bill-image': async () => {
    const bill = state.bill, blob = await drawBill(bill, { money: n => formatMoney(n, bill.c), date: billDate, font: getComputedStyle(document.body).fontFamily });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `hoa-don-${bill.t.slice(0, 10)}.png`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Đã lưu ảnh hóa đơn');
  },
  'share-invite': async l => { try { await navigator.share({ title: `Vào nhóm ${l.name}`, url: inviteUrl(l) }); } catch (err) { if (err.name !== 'AbortError') copyText(inviteUrl(l), 'Đã sao chép liên kết mời'); } },
  export: () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, lobbies: state.lobbies.map(({ sync, ...l }) => l), bills: state.bills }, null, 2)], { type: 'application/json' }));
    a.download = 'nodi-backup.json'; a.click(); URL.revokeObjectURL(a.href);
    toast('Đã tải bản sao lưu');
  },
  'clear-data': () => {
    if (!confirm('Xóa mọi nhóm, khoản chi và hóa đơn trên trình duyệt này? Không thể khôi phục nếu bạn chưa tải bản sao lưu.')) return;
    localStorage.removeItem(storeKey); localStorage.removeItem(billsKey); state.lobbies = []; state.bills = []; state.activeId = null;
    go('home'); toast('Đã xóa mọi nhóm');
  },
};

const hostActions = {
  'toggle-lock': l => {
    const next = l.status === 'active' ? 'locked' : 'active';
    shared.change(l.id, { type: 'status', to: next });
    state.modal = null; render(); toast(next === 'locked' ? 'Đã khóa nhóm' : 'Đã mở lại nhóm');
  },
  archive: l => {
    if (!confirm(`Lưu trữ ${l.name}? Nhóm sẽ chỉ còn để xem và không mở lại được.`)) return;
    shared.change(l.id, { type: 'status', to: 'archived' }); go('home'); toast('Đã lưu trữ nhóm');
  },
  'toggle-approval': l => { shared.change(l.id, { type: 'approval', on: !l.requireApproval }); render(); toast(l.requireApproval ? 'Người mới vào nhóm không cần duyệt' : 'Người mới phải chờ bạn duyệt'); },
  'revoke-invite': l => {
    if (!confirm('Đổi liên kết mời? Mã QR và liên kết cũ sẽ không dùng được nữa.')) return;
    shared.change(l.id, { type: 'rotateInvite', token: makeId(32) });
    openInvite(lobby());
  },
  finish: async (l, id, el) => {
    if (finishing || !confirm(`Mọi người đã chuyển đủ? ${l.name} sẽ bị xóa khỏi máy của tất cả thành viên và không khôi phục được. Hóa đơn vẫn được giữ lại.`)) return;
    finishing = l.id; el.disabled = true;
    try {
      const bill = await shared.finish(l.id);
      removeGroup(l.id, bill);
      openPeople.clear(); state.activeId = null; state.bill = findBill(bill.t); freshBill = true;
      go('bill', { replace: true }); toast('Đã xóa nhóm, hóa đơn được giữ lại');
    } catch (err) { if (el.isConnected) el.disabled = false; throw err; }
    finally { finishing = null; }
  },
  'transfer-host': () => openModal('transfer'),
  'remove-member': (l, id) => {
    const m = l.members.find(x => x.id === id);
    if (!m) return;
    if (l.expenses.some(e => e.payerId === id || Object.hasOwn(e.shares || {}, id))) return toast(`${m.name} đang có trong khoản chi nên chưa xóa được. Sửa các khoản đó trước.`, { kind: 'warn' });
    if (!confirm(`Xóa ${m.name} khỏi nhóm?`)) return;
    shared.change(l.id, { type: 'removeMember', member: id }); render(); toast(`Đã xóa ${m.name}`);
  },
  'approve-claim': (l, id) => { const c = l.pendingClaims.find(x => x.id === id); shared.change(l.id, { type: 'answerClaim', claim: id, accept: true }); render(); toast(`${c.name} đã vào nhóm`); },
  'decline-claim': (l, id) => { const c = l.pendingClaims.find(x => x.id === id); shared.change(l.id, { type: 'answerClaim', claim: id, accept: false }); render(); toast(`Đã từ chối ${c.name}`); },
};

/* ---------- Joining from another device ---------- */

function enterGroup(reply) {
  const l = shared.adopt(reply);
  state.join = null; state.activeId = l.id;
  go('lobby', { replace: true });
  return l;
}

// Someone already in the group goes straight to it; anyone else picks a name first.
async function openJoin(target, quiet = false) {
  const job = quiet ? state.join : { target, loading: true };
  if (!quiet) { state.join = job; state.page = 'join'; render(); }
  try {
    const reply = await shared.open(target);
    if (state.join !== job || state.page !== 'join') return;
    if (reply.lobby) { const l = enterGroup(reply); if (quiet) toast(`Đã vào ${l.name}`); return; }
    const answered = job.preview?.pending && !reply.preview.pending;
    if (quiet && !answered) return;
    state.join = { target, preview: reply.preview };
    if (answered) toast('Yêu cầu của bạn chưa được chấp nhận', { kind: 'warn' });
  } catch (err) {
    if (quiet || state.join !== job) return;
    // Without a connection, a group already on this device can still be read.
    const own = state.lobbies.find(l => l.inviteToken === target.token && myMember(l) && !l.sync?.lost);
    if (own && err.code !== 'gone') { state.join = null; state.activeId = own.id; return go('lobby', { replace: true }); }
    state.join = { target, error: err.code === 'gone' && target.token ? 'Liên kết mời này không còn dùng được. Hãy xin chủ nhóm mã mới.' : err.message };
  }
  render();
}

let joining = false;
async function joinGroup(who) {
  if (joining) return;
  joining = true;
  const job = state.join;
  try {
    const reply = await shared.join(job.target, who);
    if (who.name) localStorage.setItem(nameKey, who.name);
    if (state.join !== job || state.page !== 'join') return;
    if (reply.pending) { state.join = { ...job, preview: { ...job.preview, pending: true } }; return render(); }
    const l = enterGroup(reply);
    toast(`Đã vào ${l.name}`);
  } catch (err) {
    if (who.memberId && !err.code) openJoin(job.target); // the name was just taken, so show who is left
    throw err;
  } finally { joining = false; }
}

/* ---------- Changes from other devices ---------- */

let stale = false, lastChange = Date.now();
function remoteUpdate(before, after) {
  if (after.sync?.v !== before.sync?.v) lastChange = Date.now();
  if (after.id === state.activeId && state.page !== 'home') {
    const had = new Set(before.members.filter(m => m.userId && !m.inactive).map(m => m.userId)), known = new Set(before.expenses.map(e => e.id));
    const person = after.members.find(m => m.userId && !m.inactive && !had.has(m.userId)), expense = after.expenses.find(e => !known.has(e.id) && e.createdBy !== me);
    const claim = isHost(after) && after.pendingClaims.find(c => !before.pendingClaims.some(x => x.id === c.id));
    if (claim) toast(`${claim.name} đang chờ bạn duyệt`, { action: { label: 'Duyệt', run: () => { if (getLobby(after.id)?.pendingClaims.some(c => c.id === claim.id)) hostActions['approve-claim'](getLobby(after.id), claim.id); } } });
    else if (person) toast(`${person.name} đã vào nhóm`);
    else if (expense) { freshId = expense.id; toast(`${after.members.find(m => m.userId === expense.createdBy)?.name || 'Có người'} thêm ${expense.description}`); }
  }
  if (after.id === state.activeId || state.page === 'home') { stale = true; refresh(); }
}

// Never redraws under an open sheet or a field in use; the update waits instead.
function refresh() {
  const at = document.activeElement, typing = at?.matches?.('input') && at.value && app.contains(at);
  if (!stale || state.modal || typing || ['create', 'join', 'bill', 'settings'].includes(state.page)) return;
  const focus = at?.dataset?.action && app.contains(at) ? `[data-action="${at.dataset.action}"]${at.dataset.id ? `[data-id="${at.dataset.id}"]` : ''}` : at?.id && app.contains(at) ? `#${at.id}` : null;
  render();
  if (focus) app.querySelector(focus)?.focus({ preventScroll: true });
}

// Quick while a group is changing, slower once it goes quiet, nothing in a hidden tab.
let nextLook = 0;
function look(now = false) {
  if (document.hidden || (!now && Date.now() < nextLook)) return;
  const quiet = Date.now() - lastChange > 120000, l = lobby();
  refresh();
  if (state.page === 'join') { nextLook = Date.now() + 6000; if (state.join?.preview?.pending) openJoin(state.join.target, true); return; }
  const open = l && state.page !== 'home';
  nextLook = Date.now() + (!open ? 30000 : quiet ? 12000 : 4000);
  for (const x of open ? [l] : state.lobbies) if (isShared(x)) shared.sync(x.id);
}
setInterval(look, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastChange = Date.now(); look(true); } });
window.addEventListener('online', () => look(true));

app.addEventListener('click', async e => {
  const target = e.target.closest('[data-action]');
  if (!target) return;
  if (target.matches('a')) { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); }
  const { action, id } = target.dataset, l = lobby();
  if (target.matches('.back') && history.state?.prev === action) return history.back();
  try {
    if (hostActions[action]) { if (isHost(l)) await hostActions[action](l, id, target); }
    else await actions[action]?.(l, id, target);
  } catch (err) { toast(err.message, { kind: 'warn' }); }
});

app.addEventListener('toggle', e => { const i = Number(e.target.dataset?.person); if (e.target.matches('.person-detail')) openPeople[e.target.open ? 'add' : 'delete'](i); }, true);

app.addEventListener('input', e => {
  if (e.target.matches('[data-money]')) formatMoneyInput(e.target);
  if (e.target.matches('[data-item-amount]')) delete e.target.closest('[data-item]').dataset.pct;
  if (e.target.matches('[data-share]')) e.target.toggleAttribute('data-touched', Boolean(e.target.value));
  e.target.removeAttribute('aria-invalid');
  const form = e.target.closest('[data-form]');
  if (!form) return;
  form.querySelector('[data-error]').hidden = true;
  if (form.dataset.form === 'expense') updateSplit(form);
});

app.addEventListener('focusout', e => { if (e.target.matches('[data-share]')) queueMicrotask(() => { if (e.target.isConnected) updateSplit(e.target.form); }); });

const submits = {
  create(data) {
    const l = createLobby(data.get('name'), data.get('host'), data.has('approval'));
    state.activeId = l.id; go('lobby', { replace: true }); go('members'); app.querySelector('#new-member')?.focus();
  },
  code(data) { const code = String(data.get('code') || '').trim().toUpperCase(); if (!/^[A-Z2-9]{6}$/.test(code)) fail('Mã gồm 6 chữ và số. Kiểm tra lại mã.', 'code'); return openJoin({ code }); },
  join(data) { return joinGroup({ name: String(data.get('name')).trim() }); },
  transfer(data) {
    const l = lobby(), next = l.members.find(m => m.id === data.get('member'));
    shared.change(l.id, { type: 'transferHost', member: next?.id });
    state.modal = null; render(); toast(`${next.name} là chủ nhóm mới`);
  },
  'add-member'(data) {
    const l = lobby();
    if (l.status !== 'active' || !isHost(l)) throw Error('Chỉ chủ nhóm thêm được người, khi nhóm đang mở.');
    const member = makeMember(data.get('name'), true);
    shared.change(l.id, { type: 'addMember', member: member.id, name: member.name });
    freshId = member.id; render(); app.querySelector('#new-member')?.focus(); toast(`Đã thêm ${member.name}`);
  },
  async expense(data, form) {
    const l = lobby(), { amount, custom, byItem, extras, ids, parts, left } = readSplit(form), description = String(data.get('description')).trim(), payerId = data.get('payer');
    const editId = form.dataset.edit, old = editId ? l.expenses.find(x => x.id === editId) : null, active = new Set(activeMembers(l).map(m => m.id));
    if (l.status !== 'active') throw Error('Nhóm không còn mở. Mở lại nhóm để lưu khoản chi.');
    if (editId && (!old || !canEdit(l, old))) throw Error('Chỉ người ghi, người trả hoặc chủ nhóm sửa được khoản này.');
    if (amount < 1) fail('Nhập số tiền lớn hơn 0.', 'amount');
    if (!description) fail('Nhập nội dung khoản chi, ví dụ "Bữa tối".', 'description');
    if (!active.has(payerId) || ids.some(id => !active.has(id))) throw Error('Có người vừa rời nhóm. Đóng và mở lại biểu mẫu để cập nhật.');
    if (!ids.length) throw Error('Chọn ít nhất một người để chia.');
    if (custom && left) throw Error(left > 0 ? `Còn ${money(left)} chưa chia cho ai.` : `Các phần đang vượt tổng ${money(-left)}.`);
    for (const x of extras) {
      if (!x.amount) { x.el.querySelector('[data-item-amount]').focus(); throw Error(`Nhập tiền ${x.name}, hoặc chọn một mức ước lượng.`); }
      if (!x.ids.length) throw Error(`Chọn ít nhất một người dùng ${x.name}.`);
    }
    const own = extras.map(({ name, amount, ids }) => ({ name, amount, ids }));
    const at = now(), item = { id: editId || makeId(), amount, description, payerId, participantIds: ids, shares: custom ? parts : byItem ? splitWithExtras(amount, ids, own) : splitAmount(amount, ids), custom, ...(byItem ? { extras: own } : {}), createdAt: old?.createdAt || at, updatedAt: at };
    shared.change(l.id, { type: 'saveExpense', expense: item });
    freshId = item.id; await closeModal(true); toast(old ? 'Đã lưu thay đổi' : `Đã thêm ${description}`);
  },
};

app.addEventListener('submit', async e => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  try { await submits[form.dataset.form](new FormData(form), form); }
  catch (err) { const box = form.querySelector('[data-error]'); box.textContent = err.message; box.hidden = false; const field = form.elements[err.field]; field?.setAttribute('aria-invalid', 'true'); field?.focus(); }
});

window.addEventListener('storage', e => { if (e.key === billsKey) state.bills = loadBills();
  if (e.key === storeKey) { state.lobbies = loadLobbies(); stale = true; refresh(); } });

async function openBillLink() {
  if (!location.hash.startsWith('#bill=')) return false;
  try { state.bill = await decodeBill(location.hash.slice(6)); state.activeId = null; state.modal = null; state.page = 'bill'; }
  catch (err) { state.page = 'home'; toast(err.message, { kind: 'warn' }); }
  entering = true; render();
  return true;
}
window.addEventListener('hashchange', openBillLink);

history.scrollRestoration = 'manual';
applyTheme();
if (inviteParam()) { state.page = 'join'; state.join = { loading: true }; }
if (!location.hash) { entry = { page: state.page }; history.replaceState(entry, ''); }
if (!await openBillLink()) { if (inviteParam()) openJoin({ token: inviteParam() }); else render(); }
look(true);
