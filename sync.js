// Keeps shared groups the same on every device. A group stays in this browser
// until its host opens the invite; from then on each change is applied here at
// once, queued, and sent. The queue survives reloads and lost connections.
import { applyOp, closingBill } from './ops.js';
import { makeId } from './domain.js';

export const isShared = l => l?.sync?.v > 0;

export function createSync({ secret, me, get, put, onUpdate, onProblem, onClosed }) {
  const busy = new Map();
  const failing = new Set();

  async function call(body) {
    let res, data;
    try {
      res = await fetch('/api/groups', { method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
      data = await res.json();
    } catch { throw Object.assign(new Error('Chưa kết nối được. Kiểm tra mạng rồi thử lại.'), { code: res ? 'storage' : 'offline' }); }
    if (!res.ok) throw Object.assign(new Error(data.error || 'Máy chủ đang gặp lỗi. Hãy thử lại sau.'), { code: data.code, bill: data.bill });
    return data;
  }

  // The server's copy, plus whatever is still waiting to be sent.
  function merge(reply, ops, base) {
    let l = reply.lobby;
    for (const op of ops) try { l = applyOp(l, op, me); } catch { /* the server will report it */ }
    return { ...l, sync: { v: reply.v, ops, base: reply.base || base || null } };
  }

  const adopt = reply => { const l = merge(reply, get(reply.lobby.id)?.sync?.ops || []); put(l); return l; };

  function change(id, op) {
    const l = get(id);
    if (l?.sync?.lost) throw new Error('Bạn không còn trong nhóm này.');
    const full = { ...op, id: makeId(), at: new Date().toISOString() }, next = applyOp(l, full, me);
    put(l.sync ? { ...next, sync: { ...l.sync, ops: [...l.sync.ops, full] } } : next);
    if (isShared(l)) sync(id);
    return next;
  }

  async function run(id) {
    const before = get(id);
    if (!isShared(before) || before.sync.lost) return;
    const sent = before.sync.ops.slice(0, 100), ids = new Set(sent.map(op => op.id));
    try {
      const reply = await call({ action: 'sync', id, v: before.sync.v, ops: sent }), now = get(id);
      const recovered = failing.delete(id);
      if (!isShared(now)) return;
      const rest = now.sync.ops.filter(op => !ids.has(op.id));
      if (reply.lobby && reply.v >= now.sync.v) { const next = merge(reply, rest, now.sync.base); put(next); onUpdate(now, next); }
      else if (sent.length) put({ ...now, sync: { ...now.sync, ops: rest } });
      if (recovered && !reply.lobby) onUpdate(now, get(id));
      if (reply.errors?.length) onProblem(reply.errors[0]);
    } catch (err) {
      const now = get(id);
      if (!now) return;
      if (err.code === 'closed') onClosed(id, err.bill);
      else if (err.code === 'out') { const next = { ...now, sync: { ...now.sync, ops: [], lost: true } }; put(next); onUpdate(now, next); }
      else if (err.code === 'gone') { const { sync: _, ...next } = now; put(next); onUpdate(now, next); onProblem('Nhóm chung không còn trên mạng. Bản trên máy này vẫn giữ nguyên.'); }
      else if (!failing.has(id)) { failing.add(id); onUpdate(now, now); }
    }
  }

  // One request per group at a time; a change made meanwhile goes right after.
  function sync(id) {
    const going = busy.get(id);
    if (going) { going.again = true; return going.done; }
    const job = { again: false };
    job.done = (async () => { do { job.again = false; await run(id); } while (job.again); busy.delete(id); })();
    busy.set(id, job);
    return job.done;
  }

  async function share(id) {
    const l = get(id);
    if (isShared(l)) return l;
    if (!l.sync) put({ ...l, sync: { v: 0, ops: [] } });
    const { sync: _, ...body } = get(id);
    const next = adopt(await call({ action: 'create', lobby: body }));
    if (next.sync.ops.length) sync(id);
    return next;
  }

  // Returns the bill. The caller removes the group from this browser.
  async function finish(id) {
    if (!isShared(get(id))) return closingBill(get(id), new Date().toISOString());
    try {
      if (get(id).sync.ops.length) await sync(id);
      if (get(id).sync.ops.length) throw new Error('Chưa kết nối được. Kiểm tra mạng rồi thử lại.');
      return (await call({ action: 'finish', id, v: get(id).sync.v })).bill;
    } catch (err) {
      if (err.code === 'closed') return err.bill; // an earlier try went through but its reply was lost
      if (err.code === 'changed') await sync(id);
      throw err;
    }
  }

  return {
    change, sync, finish, share, adopt,
    isFailing: id => failing.has(id),
    open: target => call({ action: 'open', ...target }),
    join: (target, who) => call({ action: 'join', ...target, ...who, newId: makeId() }),
  };
}
