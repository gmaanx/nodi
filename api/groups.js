// Shared groups. The caller's browser secret arrives as a bearer token and only
// its hash is stored or shown to other members.
import { createHash } from 'node:crypto';
import { getStore } from './_store.js';
import { applyOp, cleanLobby, closingBill, joinLobby, memberOf } from '../ops.js';
import { shortCode } from '../domain.js';

const MAX_BODY = 600_000, MAX_OPS = 100, BILL_TTL = 30 * 86400;
class HttpError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
const sha = v => createHash('sha256').update(String(v)).digest('hex');
const pack = (v, data) => `${v}|${JSON.stringify(data)}`;
const unpack = raw => { const cut = raw.indexOf('|'); return { v: Number(raw.slice(0, cut)), ...JSON.parse(raw.slice(cut + 1)) }; };
const refuse = err => { throw err instanceof HttpError ? err : new HttpError(400, err.message); };

async function readBody(req) {
  if (Number(req.headers['content-length']) > MAX_BODY) throw new HttpError(413, 'Nhóm quá lớn để chia sẻ.');
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > MAX_BODY) throw new HttpError(413, 'Nhóm quá lớn để chia sẻ.'); }
  return JSON.parse(raw);
}

const gone = () => new HttpError(404, 'Không tìm thấy nhóm. Mã sai, đã đổi, hoặc nhóm không dùng quá lâu.', 'gone');
// A finished group leaves only its bill, and only for the people who were in it.
async function load(store, id, user) {
  const raw = typeof id === 'string' && /^[a-f0-9]{16,64}$/.test(id) ? await store.get(`g:${id}`) : null;
  if (!raw) throw gone();
  const group = unpack(raw);
  if (!group.closed) return group;
  if (!group.closed.users.includes(user)) throw gone();
  throw Object.assign(new HttpError(410, 'Nhóm đã chuyển đủ tiền và đã được xóa.', 'closed'), { bill: group.closed.bill });
}
// Indexes may outlive a changed link, so the group itself has the last word.
async function find(store, { token, code }, user) {
  const byToken = typeof token === 'string' && token.length <= 64, clean = String(code || '').trim().toUpperCase();
  const id = byToken ? await store.get(`i:${sha(token)}`) : /^[A-Z2-9]{6}$/.test(clean) ? await store.get(`c:${clean}`) : null;
  const group = await load(store, id, user);
  if (byToken ? group.lobby.inviteToken !== token : group.lobby.code !== clean) throw gone();
  return { group, byToken };
}
async function change(store, first, user, edit) {
  let group = first;
  for (let i = 0; i < 8; i++) {
    const next = edit(group);
    if (!next) return group;
    const value = pack(group.v + 1, next);
    if (value.length > MAX_BODY) throw new HttpError(413, 'Nhóm đã quá lớn. Hãy tạo nhóm mới cho các khoản tiếp theo.');
    if (await store.swap(`g:${group.lobby.id}`, group.v, value)) return { v: group.v + 1, ...next };
    group = await load(store, group.lobby.id, user);
  }
  throw new HttpError(409, 'Nhiều người đang sửa cùng lúc. Hãy thử lại.');
}

const actions = {
  async create({ lobby }, user, store) {
    let clean;
    try { clean = cleanLobby(lobby); } catch (err) { refuse(err); }
    if (clean.hostId !== user) throw new HttpError(403, 'Chỉ chủ nhóm chia sẻ được nhóm.');
    for (let i = 0; !await store.add(`c:${clean.code}`, clean.id); i++) {
      if (await store.get(`c:${clean.code}`) === clean.id) break;
      if (i > 5) throw new HttpError(500, 'Không tạo được mã nhóm. Hãy thử lại.');
      clean.code = shortCode();
    }
    if (!await store.add(`g:${clean.id}`, pack(1, { lobby: clean, seen: [] }))) {
      const group = await load(store, clean.id, user);
      if (!memberOf(group.lobby, user)) throw new HttpError(403, 'Bạn không còn trong nhóm này.', 'out');
      return { v: group.v, lobby: group.lobby };
    }
    await store.set(`i:${sha(clean.inviteToken)}`, clean.id);
    return { v: 1, lobby: clean };
  },

  async sync({ id, v, ops = [] }, user, store) {
    if (!Array.isArray(ops) || ops.length > MAX_OPS) throw new HttpError(400, 'Thao tác không hợp lệ.');
    const first = await load(store, id, user);
    if (!memberOf(first.lobby, user)) throw new HttpError(403, 'Bạn không còn trong nhóm này.', 'out');
    let errors = [];
    const group = ops.length ? await change(store, first, user, current => {
      let { lobby } = current; const seen = [...current.seen]; errors = [];
      for (const op of ops) {
        if (typeof op?.id !== 'string' || op.id.length > 64 || seen.includes(op.id)) continue; // a retry after a lost reply
        try { lobby = applyOp(lobby, op, user); seen.push(op.id); } catch (err) { errors.push(err.message); }
      }
      return seen.length === current.seen.length ? null : { lobby, seen: seen.slice(-200) };
    }) : first;
    if (group.lobby.inviteToken !== first.lobby.inviteToken) await store.set(`i:${sha(group.lobby.inviteToken)}`, id);
    return group.v === v && !ops.length ? { v } : { v: group.v, lobby: group.lobby, errors };
  },

  // Everyone has paid: keep the bill for a month so each device can collect it, delete the rest.
  async finish({ id, v }, user, store) {
    const group = await load(store, id, user), { lobby } = group;
    if (lobby.hostId !== user) throw new HttpError(403, 'Chỉ chủ nhóm làm được việc này.');
    let bill;
    try { bill = closingBill(lobby, new Date().toISOString()); } catch (err) { refuse(err); }
    const closed = { bill, users: lobby.members.filter(m => m.userId && !m.inactive).map(m => m.userId) };
    if (group.v !== v || !await store.swap(`g:${id}`, v, pack(v + 1, { closed }), BILL_TTL)) throw new HttpError(409, 'Nhóm vừa có thay đổi. Xem lại danh sách chuyển tiền rồi bấm lại.', 'changed');
    await store.drop(`i:${sha(lobby.inviteToken)}`, `c:${lobby.code}`);
    return { bill };
  },

  // What a guest sees before they are in: enough to recognise the group and themselves.
  async open(body, user, store) {
    const { group: { v, lobby }, byToken } = await find(store, body, user);
    if (memberOf(lobby, user)) return { v, lobby };
    const people = lobby.members.filter(m => !m.inactive);
    return { preview: { name: lobby.name, count: people.length, host: people.find(m => m.id === lobby.hostMemberId)?.name || '', approve: !byToken || lobby.requireApproval, pending: lobby.pendingClaims.some(c => c.userId === user), free: byToken ? people.filter(m => m.isGhost && !m.userId).map(m => ({ id: m.id, name: m.name })) : [] } };
  },

  async join(body, user, store) {
    const { group, byToken } = await find(store, body, user);
    let pending = false;
    const next = await change(store, group, user, current => {
      let result;
      try { result = joinLobby(current.lobby, { user, memberId: byToken ? body.memberId : null, newId: body.newId, name: body.name, at: new Date().toISOString(), approve: !byToken }); } catch (err) { refuse(err); }
      pending = result.pending;
      return result.lobby === current.lobby ? null : { lobby: result.lobby, seen: current.seen };
    });
    return pending ? { pending: true } : { v: next.v, lobby: next.lobby };
  },
};

export function createHandler(storeFactory = getStore) {
  return async (req, res) => {
    const send = (status, data) => { res.statusCode = status; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(data)); };
    try {
      const store = storeFactory();
      if (req.method === 'GET') return send(200, { ok: true, storage: Boolean(store) });
      if (req.method !== 'POST') throw new HttpError(405, 'Phương thức không được hỗ trợ.');
      if (!store) throw new HttpError(503, 'Trang chưa được nối với nơi lưu nhóm chung.', 'storage');
      const secret = /^Bearer ([a-f0-9]{48})$/.exec(req.headers.authorization || '')?.[1];
      if (!secret) throw new HttpError(401, 'Thiếu mã trình duyệt.');
      let body;
      try { body = await readBody(req); } catch (err) { throw err instanceof HttpError ? err : new HttpError(400, 'Dữ liệu không hợp lệ.'); }
      if (!Object.hasOwn(actions, body?.action)) throw new HttpError(400, 'Thao tác không hợp lệ.');
      if (!['sync', 'finish'].includes(body.action)) {
        // Guessing codes or filling storage is what the limits are for.
        const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'local').split(',')[0].trim();
        if (await store.hit(`r:${body.action}:${sha(ip).slice(0, 24)}`, 60) > (body.action === 'create' ? 20 : 120)) throw new HttpError(429, 'Bạn thử quá nhanh. Chờ một phút rồi thử lại.');
      }
      const result = await actions[body.action](body, sha(secret), store);
      // Preview addresses may ask for a Vercel login; invitations use the public one.
      const base = process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : null;
      return send(200, { ...result, base });
    } catch (err) {
      if (!(err instanceof HttpError)) console.error(err);
      return send(err.status || 500, { error: err instanceof HttpError ? err.message : 'Máy chủ đang gặp lỗi. Hãy thử lại sau.', code: err.code, bill: err.bill });
    }
  };
}
export default createHandler();
