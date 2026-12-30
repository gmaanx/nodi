import { calculateBalances, settleBalances, pairwiseDebts, splitAmount, canTransition, makeId, shortCode, formatMoney, makeMember, transitionLobby } from './domain.js';
import { debtWeb, setWebView, shortName } from './web.js';
import { makeBill, billTotal, encodeBill, decodeBill, drawBill } from './bill.js';
import { inkButtons } from './ink.js';
import { toast, dismiss } from './toast.js';
import QRCode from './vendor/qrcode.js';

const app = document.querySelector('#app');
const storeKey = 'nodi.state.v1';
const identityKey = 'nodi.guest.v1';
const themeKey = 'nodi.theme';
const guestId = localStorage.getItem(identityKey) || makeId(24);
localStorage.setItem(identityKey, guestId);

const loadLobbies = () => { try { const value = JSON.parse(localStorage.getItem(storeKey) || '{}'); return Array.isArray(value.lobbies) ? value.lobbies : []; } catch { return []; } };
const state = { lobbies: loadLobbies(), page: 'home', activeId: null, modal: null, editId: null, bill: null };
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
const updateLobby = (id, updater) => { state.lobbies = state.lobbies.map(l => l.id === id ? updater(l) : l); persist(); };
const patchLobby = (id, patch) => updateLobby(id, l => ({ ...l, ...(typeof patch === 'function' ? patch(l) : patch), updatedAt: now() }));
const isHost = l => l?.hostId === guestId;
const activeMembers = l => l.members.filter(m => !m.inactive);
const myMember = l => activeMembers(l).find(m => m.userId === guestId) || null;
const total = l => l.expenses.reduce((n, e) => n + e.amount, 0);
const money = (n, l = lobby()) => formatMoney(n, l?.currency || 'VND');
const memberName = (l, id) => l.members.find(m => m.id === id)?.name || 'Người đã rời nhóm';
const canEdit = (l, e) => l.status === 'active' && (isHost(l) || e.payerId === myMember(l)?.id);
const byNewest = (a, b) => b.createdAt.localeCompare(a.createdAt);
const statusLabel = s => ({ active: 'Đang mở', locked: 'Đang khóa', settling: 'Đang quyết toán', settled: 'Đã quyết toán', archived: 'Đã lưu trữ' })[s] || s;
const dateLabel = iso => new Intl.DateTimeFormat('vi-VN', { day: 'numeric', month: 'short' }).format(new Date(iso));
const inviteUrl = l => { const url = new URL('/', location.href); url.searchParams.set('invite', l.inviteToken); return url.toString(); };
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

function renderHome() {
  const recent = [...state.lobbies].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const rows = recent.map(l => {
    const { values, error } = tryBalances(l), mine = myMember(l), net = values[mine?.id] || 0;
    return `<li><button type="button" class="lobby-row" data-action="open-lobby" data-id="${l.id}"><span class="row-main"><span class="lobby-title">${escapeHtml(l.name)}</span><span class="meta">${activeMembers(l).length} người · ${statusLabel(l.status)} · ${dateLabel(l.updatedAt)}</span></span><span class="row-end"><span class="money strong">${money(total(l), l)}</span>${mine && !error && l.expenses.length ? `<span class="meta money ${net > 0 ? 'positive' : net < 0 ? 'negative' : ''}">${standing(net, l)}</span>` : ''}</span></button></li>`;
  }).join('');
  return `<main id="main" tabindex="-1" class="home ${recent.length ? '' : 'bare'}"><div class="home-intro"><h1>Chia tiền nhóm</h1><p>Ghi lại ai trả gì, xem ai cần chuyển cho ai.</p><div class="actions">${button('Tạo nhóm', 'create', 'primary', 'plus')}${button('Nhập mã nhóm', 'join', 'secondary', 'qr')}</div></div>${recent.length ? `<section class="home-side" aria-labelledby="recent-title"><h2 id="recent-title">Nhóm gần đây</h2><ul class="list">${rows}</ul></section>` : ''}</main>`;
}

function renderCreate() {
  return `<main id="main" tabindex="-1" class="narrow">${backTo('home', 'Trang chủ')}${heading('Tạo nhóm', 'Tạo xong, bạn thêm từng người bằng tên rồi ghi khoản chi đầu tiên.')}<form class="form" data-form="create"><div class="field"><label for="lobby-name">Tên nhóm</label><input class="input" id="lobby-name" name="name" maxlength="60" placeholder="Ví dụ: Ăn tối thứ sáu" value="${escapeHtml(defaultLobbyName())}"></div><div class="field"><label for="host-name">Tên của bạn</label><input class="input" id="host-name" name="host" required maxlength="40" autocomplete="nickname" placeholder="Ví dụ: Minh"></div><label class="check-row"><input type="checkbox" name="approval"><span>Người mới phải chờ bạn duyệt</span></label>${formError}<button class="button primary full" type="submit">Tạo nhóm</button></form></main>`;
}

function renderJoin() {
  const token = inviteParam(), target = token ? state.lobbies.find(l => l.inviteToken === token) : null;
  const ghosts = target ? activeMembers(target).filter(m => m.isGhost) : [];
  const codeField = target ? '' : `<div class="field"><label for="join-code">Mã nhóm</label><input class="input code" id="join-code" name="code" required maxlength="12" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="ABC234"></div>`;
  const claimField = ghosts.length ? `<div class="field"><label for="claim-member">Bạn đã có tên trong nhóm?</label><select class="input" id="claim-member" name="claimMember"><option value="">Chưa có, thêm tên mới</option>${ghosts.map(m => `<option value="${m.id}">Tôi là ${escapeHtml(m.name)}</option>`).join('')}</select><span class="hint">Nếu chọn tên có sẵn, chủ nhóm cần duyệt trước.</span></div>` : '';
  return `<main id="main" tabindex="-1" class="narrow">${backTo('home', 'Trang chủ')}${heading(target ? `Vào ${escapeHtml(target.name)}` : 'Vào nhóm bằng mã', target ? '' : 'Mã gồm 6 ký tự, chủ nhóm xem được trong mục Mời.')}<form class="form" data-form="join">${codeField}<div class="field"><label for="join-name">Tên của bạn</label><input class="input" id="join-name" name="name" required maxlength="40" autocomplete="nickname" placeholder="Ví dụ: Minh"></div>${claimField}${formError}<button class="button primary full" type="submit">${target?.requireApproval ? 'Gửi yêu cầu vào nhóm' : 'Vào nhóm'}</button></form><p class="callout">Hiện nhóm chỉ được lưu trong trình duyệt đã tạo ra nó, nên mã chỉ dùng được trên cùng trình duyệt đó.</p></main>`;
}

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
  const expenses = [...l.expenses].sort(byNewest), shown = expenses.slice(0, 8), open = l.status === 'active';
  const alone = people.length < 2;
  const empty = alone
    ? `<div class="empty"><p>Nhóm mới có mình bạn. Thêm tên những người đi cùng để chia khoản chi cho họ.</p>${isHost(l) && open ? button('Thêm người', 'members', 'secondary', 'people') : ''}</div>`
    : '<div class="empty"><p>Chưa có khoản chi. Ghi khoản đầu tiên để thấy số dư từng người.</p></div>';
  const closed = open ? '' : `<div class="callout row"><span>${l.status === 'archived' ? 'Nhóm đã lưu trữ, chỉ còn để xem.' : `Nhóm ${statusLabel(l.status).toLocaleLowerCase('vi')}. Mở lại nếu cần ghi hoặc sửa khoản chi.`}</span>${isHost(l) && canTransition(l.status, 'active') ? button('Mở lại', 'toggle-lock', 'secondary') : ''}</div>`;
  const bills = l.bills?.length ? `<section class="bills" aria-labelledby="bills-title"><div class="section-head"><h2 id="bills-title">Hóa đơn đã lưu</h2></div><ul class="list">${[...l.bills].reverse().map(b => `<li><button type="button" class="expense-row" data-action="open-bill" data-id="${escapeHtml(b.t)}"><span class="row-main"><span>${billDate(b.t)}</span><span class="meta">${b.e.length} khoản, ${b.m.length} người</span></span><span class="money strong">${money(billTotal(b), l)}</span></button></li>`).join('')}</ul></section>` : '';
  return `<main id="main" tabindex="-1" class="lobby">
    <header class="lobby-head">${backTo('home', 'Các nhóm')}<div class="titleline"><h1 class="group-title">${escapeHtml(l.name)}</h1><button type="button" class="icon-button" data-action="lobby-menu" aria-label="Tùy chọn nhóm">${icon('more')}</button></div><p class="meta">${people.length} người · ${statusLabel(l.status)}</p></header>
    ${error ? `<p class="form-error wide">${escapeHtml(error)} Số dư tạm thời chưa tính được.</p>` : ''}
    <section class="summary" aria-label="Tổng quan"><div><span class="meta">Cả nhóm đã chi</span><strong class="figure money" data-tween="total-${l.id}" data-value="${total(l)}">${money(total(l), l)}</strong></div>${mine ? `<div><span class="meta">${net > 0 ? 'Bạn được nhận' : net < 0 ? 'Bạn cần trả' : 'Số dư của bạn'}</span><strong class="figure small money ${net > 0 ? 'positive' : net < 0 ? 'negative' : ''}" data-tween="net-${l.id}" data-value="${Math.abs(net)}">${money(Math.abs(net), l)}</strong></div>` : ''}</section>
    ${closed}
    <div class="lobby-bar">${open ? button('Thêm khoản chi', 'expense', 'primary', 'plus') : ''}${button(l.status === 'settled' ? 'Xem các lần chuyển' : 'Quyết toán', 'settle', open ? 'secondary' : 'primary')}</div>
    ${bills}
    <section class="expenses" aria-labelledby="expenses-title"><div class="section-head"><h2 id="expenses-title">Khoản chi</h2>${expenses.length ? `<button type="button" class="text-button" data-action="history">Xem cả ${expenses.length} khoản</button>` : ''}</div>${expenses.length ? `<ul class="list">${shown.map(e => expenseRow(l, e, `${escapeHtml(memberName(l, e.payerId))} trả, chia ${e.participantIds.length} người · ${dateLabel(e.createdAt)}`)).join('')}</ul>` : empty}</section>
    <section class="people" aria-labelledby="people-title"><div class="section-head"><h2 id="people-title">Số dư từng người</h2></div>${error ? '' : balanceList(l, values)}<div class="people-actions">${button('Thành viên', 'members', 'secondary', 'people')}${button('Mời', 'invite', 'secondary', 'qr')}</div></section>
  </main>`;
}

function renderMembers(l) {
  const { values, error } = tryBalances(l), people = activeMembers(l), host = isHost(l);
  const rows = people.map(m => {
    const n = values[m.id] || 0, tag = m.userId === guestId ? 'Bạn' : m.id === l.hostMemberId ? 'Chủ nhóm' : m.isGhost ? 'Thêm bằng tên' : '';
    const text = n > 0 ? `Được nhận ${money(n, l)}` : n < 0 ? `Cần trả ${money(-n, l)}` : 'Không nợ ai';
    return `<li class="member-row${m.id === freshId ? ' fresh' : ''}"><span class="avatar" aria-hidden="true">${initial(m.name)}</span><span class="row-main"><span class="member-name">${escapeHtml(m.name)}</span><span class="meta">${[tag, error ? '' : text].filter(Boolean).join(' · ')}</span></span>${m.id !== l.hostMemberId && host ? `<button type="button" class="text-button" data-action="remove-member" data-id="${m.id}" aria-label="Xóa ${escapeHtml(m.name)}">Xóa</button>` : ''}</li>`;
  }).join('');
  const claims = (l.pendingClaims || []).map(c => `<li class="member-row"><span class="row-main"><span class="member-name">${escapeHtml(c.name)}</span><span class="meta">${c.memberId ? `Nhận là ${escapeHtml(memberName(l, c.memberId))} trong nhóm` : 'Muốn vào nhóm'}</span></span>${host ? `<button type="button" class="button secondary" data-action="approve-claim" data-id="${c.id}">Duyệt</button>` : ''}</li>`).join('');
  const add = host && l.status === 'active'
    ? `<form class="add-row" data-form="add-member"><div class="field"><label for="new-member">Thêm người bằng tên</label><input class="input" id="new-member" name="name" required maxlength="40" autocomplete="off" placeholder="Ví dụ: Lan"></div><button class="button primary" type="submit">Thêm</button>${formError}</form><p class="hint">Họ không cần cài hay đăng nhập gì. Bạn ghi khoản chi thay họ.</p>`
    : `<p class="callout">${host ? 'Mở lại nhóm để thêm người.' : 'Chỉ chủ nhóm thêm được người.'}</p>`;
  return `<main id="main" tabindex="-1" class="narrow">${backTo('lobby', l.name)}${heading('Thành viên', `${people.length} người trong nhóm`)}${add}${error ? `<p class="form-error">${escapeHtml(error)}</p>` : ''}${claims ? `<h2 class="spaced">Chờ duyệt</h2><ul class="list">${claims}</ul><h2 class="spaced">Trong nhóm</h2>` : ''}<ul class="list ${claims ? '' : 'spaced'}">${rows}</ul>${people.length > 1 && !l.expenses.length && l.status === 'active' ? `<div class="actions">${button('Ghi khoản chi đầu tiên', 'first-expense', 'primary', 'plus')}</div>` : ''}</main>`;
}

const settlePlan = l => settleBalances(calculateBalances(l.members, l.expenses));

function renderSettlement(l) {
  let moves, values;
  try { values = calculateBalances(l.members, l.expenses); moves = settleBalances(values); }
  catch (err) { return `<main id="main" tabindex="-1" class="narrow">${backTo('lobby', l.name)}${heading('Quyết toán')}<p class="form-error">${escapeHtml(err.message)}</p></main>`; }
  if (!moves.length) return `<main id="main" tabindex="-1" class="narrow">${backTo('lobby', l.name)}${heading('Không ai nợ ai', l.expenses.length ? 'Các khoản đã trả vừa khớp phần của từng người, không cần chuyển thêm.' : 'Nhóm chưa có khoản chi nào để quyết toán.')}</main>`;
  const web = webFor(l, values, moves), done = l.status === 'settled';
  const rows = moves.map(m => `<li class="transfer-row"><span class="transfer-people"><span>${escapeHtml(memberName(l, m.from))}</span><span class="to">${icon('arrow')}<span class="sr-only">chuyển cho</span><span>${escapeHtml(memberName(l, m.to))}</span></span></span><span class="money strong">${money(m.amount, l)}</span></li>`).join('');
  return `<main id="main" tabindex="-1" class="settle ${web ? '' : 'narrow'}"><div class="settle-main">${backTo('lobby', l.name)}${heading(done ? 'Nhóm đã quyết toán' : `Chuyển ${moves.length} lần là xong`, done ? 'Đây là các khoản mọi người đã chuyển.' : 'Mỗi dòng là một lần chuyển khoản, mọi người tự chuyển qua ngân hàng.')}<ul class="list">${rows}</ul><div class="actions">${isHost(l) && ['active', 'locked', 'settling'].includes(l.status) ? button('Đã chuyển đủ', 'mark-settled', 'primary') : ''}${done ? billButton(l, 'primary') : ''}${button('Sao chép danh sách', 'copy-plan', 'secondary', 'copy')}</div></div>${web}</main>`;
}

const billDate = iso => new Intl.DateTimeFormat('vi-VN', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
const settledTime = l => l.settledAt || l.updatedAt;
const savedBill = l => l.status === 'settled' ? (l.bills || []).find(b => b.t === settledTime(l)) : null;
const billButton = (l, cls) => savedBill(l) ? `<button type="button" class="button ${cls}" data-action="open-bill" data-id="${escapeHtml(savedBill(l).t)}">${icon('receipt')}Xem hóa đơn</button>` : isHost(l) ? button('Lưu hóa đơn', 'save-bill', cls, 'receipt') : '';

function renderBill(bill) {
  const m = n => formatMoney(n, bill.c), who = i => escapeHtml(bill.m[i][0]), own = lobby();
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const line = (left, right, note = '') => `<li><span>${left}${note ? `<small>${note}</small>` : ''}</span><span class="money">${right}</span></li>`;
  return `<main id="main" tabindex="-1" class="bill-page">${backTo(own ? 'lobby' : 'home', own ? own.name : 'Trang chủ')}
    <article class="bill ${freshBill ? 'printing' : ''}"><header><h1>${escapeHtml(bill.n)}</h1><p>Quyết toán ${billDate(bill.t)}</p></header>
      <ul>${bill.e.map(([text, amount, payer]) => line(escapeHtml(text), m(amount), `${who(payer)} trả`)).join('')}</ul>
      <p class="bill-total"><span>Tổng</span><span class="money">${m(billTotal(bill))}</span></p>
      <section><h2>Phần mỗi người</h2><ul>${bill.m.map(([name, , share]) => line(escapeHtml(name), m(share))).join('')}</ul></section>
      ${bill.x.length ? `<section><h2>Đã chuyển</h2><ul>${bill.x.map(([from, to, amount]) => line(`<span class="to">${who(from)}${icon('arrow')}<span class="sr-only">chuyển cho</span>${who(to)}</span>`, m(amount))).join('')}</ul></section>` : ''}
    </article>
    <div class="actions">${button('Lưu ảnh', 'bill-image', 'primary', 'download')}${button('Sao chép liên kết', 'bill-link', 'secondary', 'copy')}</div>
    <p class="hint">${local ? 'Trang đang chạy trên máy này nên liên kết chưa mở được ở máy khác. Hãy gửi ảnh.' : 'Ai có liên kết đều xem được tên và số tiền trong hóa đơn.'}</p></main>`;
}

function renderHistory(l) {
  const days = new Map();
  for (const e of [...l.expenses].sort(byNewest)) {
    const day = new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(e.createdAt));
    days.set(day, [...(days.get(day) || []), e]);
  }
  const time = iso => new Intl.DateTimeFormat('vi-VN', { timeStyle: 'short' }).format(new Date(iso));
  return `<main id="main" tabindex="-1" class="narrow">${backTo('lobby', l.name)}${heading('Tất cả khoản chi', `${l.expenses.length} khoản, tổng ${money(total(l), l)}${l.status === 'active' ? '. Chạm vào một khoản để sửa.' : ''}`)}${[...days].map(([day, items]) => `<section><h2 class="day">${day}</h2><ul class="list">${items.map(e => expenseRow(l, e, `${escapeHtml(memberName(l, e.payerId))} trả, chia ${e.participantIds.length} người · ${time(e.createdAt)}`)).join('')}</ul></section>`).join('')}</main>`;
}

function renderSettings() {
  const theme = localStorage.getItem(themeKey) || 'system';
  const row = (title, text, control) => `<div class="settings-row"><div><h2>${title}</h2><p class="meta">${text}</p></div>${control}</div>`;
  return `<main id="main" tabindex="-1" class="narrow">${backTo('home', 'Trang chủ')}${heading('Cài đặt')}
    ${row('Giao diện', 'Sáng, tối hoặc theo máy', `<div class="segments" role="group" aria-label="Giao diện">${[['system', 'Theo máy'], ['light', 'Sáng'], ['dark', 'Tối']].map(([v, t]) => `<button type="button" data-action="theme" data-theme-value="${v}" aria-pressed="${theme === v}">${t}</button>`).join('')}</div>`)}
    ${row('Sao lưu', 'Tải mọi nhóm về máy dưới dạng tệp JSON', button('Tải bản sao lưu', 'export'))}
    ${row('Mã trình duyệt', 'Dùng để nhận ra bạn trong nhóm ở trình duyệt này. Không mở được nhóm trên máy khác.', button('Sao chép', 'copy-identity', 'secondary', 'copy'))}
    ${row('Xóa dữ liệu', 'Xóa mọi nhóm và khoản chi khỏi trình duyệt này', button('Xóa tất cả', 'clear-data', 'danger'))}
    <p class="callout">Nhóm chỉ nằm trong trình duyệt này. Xóa dữ liệu trình duyệt cũng xóa luôn nhóm, nên hãy tải bản sao lưu trước.</p></main>`;
}

/* ---------- Sheets ---------- */

function renderInvite(l) {
  return `<div class="qr-wrap"><img id="invite-qr" alt="Mã QR mở liên kết mời vào ${escapeHtml(l.name)}" width="220" height="220"><p>Mã nhóm <strong class="code">${escapeHtml(l.code)}</strong></p></div><p class="callout">Nhóm chỉ lưu trong trình duyệt này, nên liên kết chưa mở được trên máy khác. Để chia tiền ngay, hãy thêm mọi người bằng tên.</p><div class="sheet-actions">${button('Thêm bằng tên', 'members', 'primary', 'people')}${button('Sao chép liên kết', 'copy-invite', 'secondary', 'copy')}${navigator.share ? button('Chia sẻ', 'share-invite') : ''}</div>`;
}

const personTile = (type, name, m, checked) => `<label class="person"><input type="${type}" name="${name}" value="${m.id}" aria-label="${escapeHtml(m.name)}" ${checked ? 'checked' : ''}><span class="avatar" aria-hidden="true">${initial(shortName(m.name))}<i>${icon('check')}</i></span><span class="person-name" title="${escapeHtml(m.name)}">${escapeHtml(shortName(m.name))}</span></label>`;

function renderExpenseForm(l, editId) {
  const e = editId ? l.expenses.find(x => x.id === editId) : null, people = activeMembers(l), payer = e?.payerId || myMember(l)?.id || l.hostMemberId;
  const mode = (value, label, glyph) => `<label><input type="radio" name="mode" value="${value}" ${Boolean(e?.custom) === (value === 'custom') ? 'checked' : ''}><span>${icon(glyph)}${label}</span></label>`;
  return `<form class="form" data-form="expense" data-edit="${editId || ''}" novalidate>
    <div class="field"><label for="expense-amount">Số tiền</label><div class="amount-field"><input id="expense-amount" name="amount" class="input" data-money inputmode="numeric" autocomplete="off" aria-describedby="expense-error" value="${grouped(e?.amount)}" placeholder="0"><span aria-hidden="true">₫</span></div></div>
    <div class="field"><label for="expense-description">Chi cho việc gì?</label><input class="input" id="expense-description" name="description" maxlength="100" autocomplete="off" enterkeyhint="done" aria-describedby="expense-error" value="${escapeHtml(e?.description || '')}" placeholder="Ví dụ: Bữa tối"></div>
    <fieldset><legend>Ai đã trả?</legend><div class="people-grid">${people.map(m => personTile('radio', 'payer', m, m.id === payer)).join('')}</div></fieldset>
    <fieldset><legend>Chia cho</legend>${people.length > 2 ? '<button type="button" class="text-button all" data-action="all-sharers"></button>' : ''}<div class="people-grid">${people.map(m => personTile('checkbox', 'participant', m, !e || e.participantIds.includes(m.id))).join('')}</div></fieldset>
    <fieldset><legend>Cách chia</legend><div class="segments modes">${mode('equal', 'Chia đều', 'equal')}${mode('custom', 'Số tiền riêng', 'custom')}</div>
      <div class="shares">${people.map(m => `<label class="share-row" data-row="${m.id}"><span>${escapeHtml(m.name)}</span><input class="input share" data-money data-share="${m.id}" ${e?.custom && e.participantIds.includes(m.id) ? 'data-touched' : ''} inputmode="numeric" autocomplete="off" placeholder="0" value="${e?.custom ? grouped(e.shares?.[m.id]) : ''}"></label>`).join('')}</div></fieldset>
    <div class="form-foot"><output class="split-note" data-split></output><p class="form-error" id="expense-error" data-error role="alert" hidden></p><div class="foot-actions">${e ? button('Xóa', 'delete-expense', 'danger') : ''}<button class="button primary" type="submit">${e ? 'Lưu thay đổi' : 'Thêm khoản chi'}</button></div></div></form>`;
}

function renderLobbyMenu(l) {
  const host = isHost(l), items = [button('Thành viên', 'members', 'menu', 'people'), button('Mời vào nhóm', 'invite', 'menu', 'qr')];
  if (host) {
    items.push(button(l.requireApproval ? 'Cho vào nhóm không cần duyệt' : 'Bắt buộc duyệt người mới', 'toggle-approval', 'menu'));
    if (transferCandidate(l)) items.push(button('Chuyển quyền chủ nhóm', 'transfer-host', 'menu'));
    items.push(button('Đổi liên kết mời', 'revoke-invite', 'menu'));
    if (l.status === 'active') items.push(button('Khóa nhóm', 'toggle-lock', 'menu', 'lock'));
    else if (canTransition(l.status, 'active')) items.push(button('Mở lại nhóm', 'toggle-lock', 'menu', 'lock'));
    if (canTransition(l.status, 'archived')) items.push(button('Lưu trữ nhóm', 'archive', 'menu'));
  }
  return `<div class="menu-list">${items.join('')}</div>`;
}

const sheets = {
  invite: { title: l => `Mời vào ${escapeHtml(l.name)}`, body: renderInvite },
  expense: { title: () => state.editId ? 'Sửa khoản chi' : 'Thêm khoản chi', body: l => renderExpenseForm(l, state.editId) },
  'lobby-menu': { title: () => 'Tùy chọn nhóm', body: renderLobbyMenu },
};
const views = { lobby: renderLobby, members: renderMembers, settle: renderSettlement, history: renderHistory };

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
  state.bill = lobby()?.bills?.find(b => b.t === entry.bill) || null;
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
  const amount = Number(digits(form.elements.amount.value)), custom = form.elements.mode.value === 'custom';
  const ids = [...form.querySelectorAll('[name="participant"]:checked')].map(x => x.value);
  const parts = Object.fromEntries(ids.map(id => [id, Number(digits(form.querySelector(`[data-share="${id}"]`).value))]));
  return { amount, custom, ids, parts, left: amount - Object.values(parts).reduce((a, n) => a + n, 0) };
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
  if (mode === 'custom') balanceShares(form);
  const { amount, custom, ids, left } = readSplit(form), boxes = form.querySelectorAll('[name="participant"]');
  form.querySelectorAll('[data-row]').forEach(row => { row.hidden = !ids.includes(row.dataset.row); });
  const all = form.querySelector('[data-action="all-sharers"]');
  if (all) all.textContent = ids.length === boxes.length ? 'Bỏ chọn hết' : 'Chọn hết';
  const extra = ids.length ? amount % ids.length : 0, note = form.querySelector('[data-split]');
  note.textContent = !ids.length ? 'Chưa chọn ai để chia'
    : !amount ? `Chia cho ${ids.length} người`
    : !custom ? `${ids.length} người, mỗi người ${money(Math.floor(amount / ids.length))}${extra ? `, ${extra} người thêm ${money(1)}` : ''}`
    : left > 0 ? `Còn ${money(left)} chưa chia` : left < 0 ? `Đang chia dư ${money(-left)}` : `Đã chia đủ cho ${ids.length} người`;
  note.classList.toggle('negative', !ids.length || (custom && amount > 0 && left !== 0));
}

/* ---------- Actions ---------- */

function defaultLobbyName() { return `Buổi đi chơi ${new Intl.DateTimeFormat('vi-VN', { day: 'numeric', month: 'numeric' }).format(new Date())}`; }
function transferCandidate(l) { return l.members.find(m => m.id !== l.hostMemberId && !m.inactive && m.userId); }
function createLobby(name, hostName, approval) {
  const host = { ...makeMember(hostName), userId: guestId }, at = now();
  const l = { id: makeId(16), code: shortCode(), inviteToken: makeId(32), name: name.trim() || defaultLobbyName(), hostId: guestId, hostMemberId: host.id, status: 'active', requireApproval: Boolean(approval), members: [host], expenses: [], pendingClaims: [], currency: 'VND', createdAt: at, updatedAt: at };
  state.lobbies.push(l); persist();
  return l;
}
async function copyText(value, message = 'Đã sao chép') {
  try { await navigator.clipboard.writeText(value); toast(message); }
  catch { toast('Trình duyệt chặn sao chép. Hãy cho phép quyền bộ nhớ tạm rồi thử lại.', { kind: 'warn' }); }
}

const actions = {
  home: () => go('home'),
  create: () => go('create'),
  join: () => go('join'),
  settings: () => go('settings'),
  lobby: () => go('lobby'),
  members: () => go('members'),
  settle: () => go('settle'),
  history: () => go('history'),
  'first-expense': () => { if (history.state?.prev === 'lobby') { addEventListener('popstate', () => openModal('expense'), { once: true }); history.back(); } else { go('lobby'); openModal('expense'); } },
  'open-lobby': (l, id) => { state.activeId = id; go('lobby'); },
  'close-modal': () => closeModal(),
  invite: () => openModal('invite'),
  'lobby-menu': () => openModal('lobby-menu'),
  expense: () => { state.editId = null; openModal('expense'); },
  'edit-expense': (l, id) => { const e = l?.expenses.find(x => x.id === id); if (!e || !canEdit(l, e)) return; state.editId = id; openModal('expense'); },
  'all-sharers': (l, id, el) => { const boxes = [...el.form.querySelectorAll('[name="participant"]')], on = !boxes.every(b => b.checked); boxes.forEach(b => { b.checked = on; }); updateSplit(el.form); },
  'delete-expense': async l => {
    const e = l?.expenses.find(x => x.id === state.editId);
    if (!e || !canEdit(l, e)) return;
    patchLobby(l.id, x => ({ expenses: x.expenses.filter(y => y.id !== e.id) }));
    await closeModal(true);
    toast(`Đã xóa ${e.description}`, { action: { label: 'Hoàn tác', run: () => {
      const back = state.lobbies.find(x => x.id === l.id), ids = new Set(back ? activeMembers(back).map(m => m.id) : []);
      if (back?.status !== 'active' || ![e.payerId, ...e.participantIds].every(id => ids.has(id))) return toast('Nhóm đã thay đổi nên không hoàn tác được', { kind: 'warn' });
      patchLobby(l.id, x => ({ expenses: [...x.expenses, e] })); freshId = e.id;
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
  'copy-plan': l => copyText([l.name, ...settlePlan(l).map(m => `${memberName(l, m.from)} chuyển ${memberName(l, m.to)}: ${money(m.amount, l)}`)].join('\n'), 'Đã sao chép. Dán vào nhóm chat để mọi người cùng xem'),
  'open-bill': (l, id) => { state.bill = l?.bills?.find(b => b.t === id) || null; if (state.bill) go('bill'); },
  'bill-link': async () => { const url = new URL('/', location.href); url.hash = `bill=${await encodeBill(state.bill)}`; await copyText(url.toString(), 'Đã sao chép liên kết hóa đơn'); },
  'bill-image': async () => {
    const bill = state.bill, blob = await drawBill(bill, { money: n => formatMoney(n, bill.c), date: billDate, font: getComputedStyle(document.body).fontFamily });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `hoa-don-${bill.t.slice(0, 10)}.png`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Đã lưu ảnh hóa đơn');
  },
  'copy-identity': () => copyText(guestId, 'Đã sao chép mã trình duyệt'),
  'share-invite': async l => { try { await navigator.share({ title: `Vào nhóm ${l.name}`, url: inviteUrl(l) }); } catch (err) { if (err.name !== 'AbortError') copyText(inviteUrl(l), 'Đã sao chép liên kết mời'); } },
  export: () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, lobbies: state.lobbies }, null, 2)], { type: 'application/json' }));
    a.download = 'nodi-backup.json'; a.click(); URL.revokeObjectURL(a.href);
    toast('Đã tải bản sao lưu');
  },
  'clear-data': () => {
    if (!confirm('Xóa mọi nhóm và khoản chi trên trình duyệt này? Không thể khôi phục nếu bạn chưa tải bản sao lưu.')) return;
    localStorage.removeItem(storeKey); state.lobbies = []; state.activeId = null;
    go('home'); toast('Đã xóa mọi nhóm');
  },
};

const hostActions = {
  'toggle-lock': l => {
    const next = l.status === 'active' ? 'locked' : 'active';
    updateLobby(l.id, x => transitionLobby(x, next));
    state.modal = null; render(); toast(next === 'locked' ? 'Đã khóa nhóm' : 'Đã mở lại nhóm');
  },
  archive: l => {
    if (!confirm(`Lưu trữ ${l.name}? Nhóm sẽ chỉ còn để xem và không mở lại được.`)) return;
    updateLobby(l.id, x => transitionLobby(x, 'archived')); go('home'); toast('Đã lưu trữ nhóm');
  },
  'toggle-approval': l => { patchLobby(l.id, { requireApproval: !l.requireApproval }); render(); toast(l.requireApproval ? 'Người mới vào nhóm không cần duyệt' : 'Người mới phải chờ bạn duyệt'); },
  'revoke-invite': l => {
    if (!confirm('Đổi liên kết mời? Liên kết cũ sẽ không dùng được nữa.')) return;
    patchLobby(l.id, { inviteToken: makeId(32) }); state.modal = 'invite'; render(); toast('Đã đổi liên kết mời');
  },
  'mark-settled': l => {
    updateLobby(l.id, x => transitionLobby(x.status === 'settling' ? x : transitionLobby(x, 'settling'), 'settled'));
    patchLobby(l.id, { settledAt: now() });
    go('settle'); toast('Nhóm đã quyết toán');
  },
  'save-bill': l => {
    if (l.status !== 'settled') return;
    const settledAt = settledTime(l);
    const bill = makeBill({ name: l.name, currency: l.currency || 'VND', members: activeMembers(l), expenses: [...l.expenses].sort((a, b) => -byNewest(a, b)), moves: settlePlan(l), settledAt });
    patchLobby(l.id, x => ({ settledAt, bills: [...(x.bills || []), bill] }));
    state.bill = bill; freshBill = true; go('bill');
  },
  'transfer-host': l => {
    const next = transferCandidate(l);
    if (!next || !confirm(`Chuyển quyền chủ nhóm cho ${next.name}? Bạn sẽ không quản lý nhóm này nữa.`)) return;
    patchLobby(l.id, { hostId: next.userId, hostMemberId: next.id }); state.modal = null; render(); toast(`${next.name} là chủ nhóm mới`);
  },
  'remove-member': (l, id) => {
    const m = l.members.find(x => x.id === id);
    if (!m) return;
    if (l.expenses.some(e => e.payerId === id || Object.hasOwn(e.shares || {}, id))) return toast(`${m.name} đang có trong khoản chi nên chưa xóa được. Sửa các khoản đó trước.`, { kind: 'warn' });
    if (!confirm(`Xóa ${m.name} khỏi nhóm?`)) return;
    patchLobby(l.id, x => ({ members: x.members.map(a => a.id === id ? { ...a, inactive: true } : a) })); render(); toast(`Đã xóa ${m.name}`);
  },
  'approve-claim': (l, id) => {
    const claim = l.pendingClaims.find(c => c.id === id);
    if (!claim) return;
    const target = claim.memberId && l.members.find(m => m.id === claim.memberId && m.isGhost && !m.userId);
    const stale = l.members.some(m => m.userId === claim.userId) || (claim.memberId && !target);
    patchLobby(l.id, x => ({
      members: stale ? x.members : claim.memberId ? x.members.map(m => m.id === claim.memberId ? { ...m, isGhost: false, userId: claim.userId } : m) : [...x.members, { ...makeMember(claim.name), userId: claim.userId }],
      pendingClaims: x.pendingClaims.filter(c => c.id !== id),
    }));
    render(); toast(stale ? 'Yêu cầu này không còn hiệu lực' : `${claim.name} đã vào nhóm`, { kind: stale ? 'warn' : 'done' });
  },
};

app.addEventListener('click', async e => {
  const target = e.target.closest('[data-action]');
  if (!target) return;
  if (target.matches('a')) { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); }
  const { action, id } = target.dataset, l = lobby();
  if (target.matches('.back') && history.state?.prev === action) return history.back();
  try {
    if (hostActions[action]) { if (isHost(l)) hostActions[action](l, id); }
    else await actions[action]?.(l, id, target);
  } catch (err) { toast(err.message, { kind: 'warn' }); }
});

app.addEventListener('input', e => {
  if (e.target.matches('[data-money]')) formatMoneyInput(e.target);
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
  join(data) {
    const code = String(data.get('code') || '').trim().toUpperCase(), token = inviteParam();
    const target = (token && state.lobbies.find(l => l.inviteToken === token)) || state.lobbies.find(l => l.code === code);
    if (!target) throw Error('Không có nhóm nào dùng mã này trên trình duyệt này. Kiểm tra lại mã, hoặc mở lại bằng trình duyệt đã tạo nhóm.');
    state.activeId = target.id;
    if (target.members.some(m => m.userId === guestId)) return go('lobby', { replace: true });
    const member = { ...makeMember(data.get('name')), userId: guestId }, claimId = String(data.get('claimMember') || '');
    if (claimId && !target.members.some(m => m.id === claimId && m.isGhost && !m.userId)) throw Error('Tên này đã có người nhận. Hãy chọn tên khác.');
    if (target.pendingClaims?.some(c => c.userId === guestId || (claimId && c.memberId === claimId))) throw Error('Đã có yêu cầu đang chờ chủ nhóm duyệt.');
    if (claimId || target.requireApproval) {
      patchLobby(target.id, x => ({ pendingClaims: [...(x.pendingClaims || []), { id: makeId(), memberId: claimId || null, name: member.name, userId: guestId }] }));
      go('home'); return toast('Đã gửi yêu cầu. Chờ chủ nhóm duyệt');
    }
    patchLobby(target.id, x => ({ members: [...x.members, member] })); go('lobby', { replace: true }); toast(`Đã vào ${target.name}`);
  },
  'add-member'(data) {
    const l = lobby();
    if (l.status !== 'active' || !isHost(l)) throw Error('Chỉ chủ nhóm thêm được người, khi nhóm đang mở.');
    const member = makeMember(data.get('name'), true);
    patchLobby(l.id, x => ({ members: [...x.members, member] }));
    freshId = member.id; render(); app.querySelector('#new-member')?.focus(); toast(`Đã thêm ${member.name}`);
  },
  async expense(data, form) {
    const l = lobby(), { amount, custom, ids, parts, left } = readSplit(form), description = String(data.get('description')).trim(), payerId = data.get('payer');
    const editId = form.dataset.edit, old = editId ? l.expenses.find(x => x.id === editId) : null, active = new Set(activeMembers(l).map(m => m.id));
    if (l.status !== 'active') throw Error('Nhóm không còn mở. Mở lại nhóm để lưu khoản chi.');
    if (editId && (!old || !canEdit(l, old))) throw Error('Chỉ người đã trả hoặc chủ nhóm sửa được khoản này.');
    if (amount < 1) fail('Nhập số tiền lớn hơn 0.', 'amount');
    if (!description) fail('Nhập nội dung khoản chi, ví dụ "Bữa tối".', 'description');
    if (!active.has(payerId) || ids.some(id => !active.has(id))) throw Error('Có người vừa rời nhóm. Đóng và mở lại biểu mẫu để cập nhật.');
    if (!ids.length) throw Error('Chọn ít nhất một người để chia.');
    if (custom && left) throw Error(left > 0 ? `Còn ${money(left)} chưa chia cho ai.` : `Các phần đang vượt tổng ${money(-left)}.`);
    const at = now(), item = { id: editId || makeId(), amount, description, payerId, participantIds: ids, shares: custom ? parts : splitAmount(amount, ids), custom, createdAt: old?.createdAt || at, updatedAt: at };
    patchLobby(l.id, x => ({ expenses: old ? x.expenses.map(e => e.id === editId ? item : e) : [...x.expenses, item] }));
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

window.addEventListener('storage', e => { if (e.key === storeKey) { state.lobbies = loadLobbies(); if (!state.modal && !['create', 'join'].includes(state.page)) render(); } });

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
if (inviteParam()) state.page = 'join';
if (!location.hash) { entry = { page: state.page }; history.replaceState(entry, ''); }
if (!await openBillLink()) render();
