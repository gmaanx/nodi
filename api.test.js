import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createHandler } from './api/groups.js';
import { memoryStore } from './api/_store.js';
import { makeId } from './domain.js';

const pub = s => createHash('sha256').update(s).digest('hex');
const at = '2026-12-30T05:00:00.000Z';
function world(store = memoryStore()) {
  const handler = createHandler(() => store);
  return async (secret, body) => {
    const res = { headers: {}, setHeader() {}, end(raw) { this.data = JSON.parse(raw); } };
    await handler({ method: 'POST', headers: { authorization: `Bearer ${secret}` }, body }, res);
    return { status: res.statusCode, ...res.data };
  };
}
function group(host, over = {}) {
  const h = makeId(), g = makeId();
  return { id: makeId(16), code: 'ABC234', inviteToken: makeId(32), name: 'Đà Lạt', hostId: pub(host), hostMemberId: h, status: 'active', requireApproval: false, currency: 'VND', createdAt: at, updatedAt: at, expenses: [], pendingClaims: [], bills: [],
    members: [{ id: h, name: 'gm', isGhost: false, userId: pub(host), joinedAt: at }, { id: g, name: 'Lan', isGhost: true, userId: null, joinedAt: at }], ...over };
}
const op = (type, rest) => ({ id: makeId(), type, at, ...rest });
const expense = (l, payer = 0, amount = 100) => ({ id: makeId(), amount, description: 'cf', payerId: l.members[payer].id, participantIds: [l.members[payer].id], shares: { [l.members[payer].id]: amount }, createdAt: at, updatedAt: at });

test('scanning the invite and picking a name puts a second device in the group', async () => {
  const call = world(), A = makeId(24), B = makeId(24), l = group(A);
  assert.equal((await call(A, { action: 'create', lobby: l })).v, 1);
  const seen = await call(B, { action: 'open', token: l.inviteToken });
  assert.equal(seen.lobby, undefined);
  assert.deepEqual(seen.preview.free, [{ id: l.members[1].id, name: 'Lan' }]);
  const joined = await call(B, { action: 'join', token: l.inviteToken, memberId: l.members[1].id, newId: makeId() });
  assert.equal(joined.lobby.members[1].userId, pub(B));
  assert.equal(JSON.stringify(joined).includes(A), false);
  const e = expense(l, 1);
  await call(B, { action: 'sync', id: l.id, v: joined.v, ops: [op('saveExpense', { expense: e })] });
  assert.equal((await call(A, { action: 'sync', id: l.id, v: 1 })).lobby.expenses[0].id, e.id);
});

test('concurrent expenses are all kept and retries are not applied twice', async () => {
  const call = world(), A = makeId(24), l = group(A);
  await call(A, { action: 'create', lobby: l });
  const ops = Array.from({ length: 5 }, () => op('saveExpense', { expense: expense(l) }));
  await Promise.all(ops.map(o => call(A, { action: 'sync', id: l.id, v: 1, ops: [o] })));
  const r = await call(A, { action: 'sync', id: l.id, v: 1, ops });
  assert.equal(r.lobby.expenses.length, 5);
  assert.deepEqual(r.errors, []);
});

test('strangers, guests and old links cannot get past the server', async () => {
  const call = world(), A = makeId(24), B = makeId(24), C = makeId(24), l = group(A);
  assert.equal((await call(B, { action: 'create', lobby: l })).status, 403);
  await call(A, { action: 'create', lobby: l });
  assert.equal((await call(C, { action: 'sync', id: l.id })).status, 403);
  await call(B, { action: 'join', token: l.inviteToken, name: 'Bo', newId: makeId() });
  const r = await call(B, { action: 'sync', id: l.id, ops: [op('removeMember', { member: l.members[1].id }), op('transferHost', { member: l.members[1].id })] });
  assert.equal(r.errors.length, 2);
  await call(A, { action: 'sync', id: l.id, ops: [op('rotateInvite', { token: makeId(32) })] });
  assert.equal((await call(C, { action: 'open', token: l.inviteToken })).status, 404);
  const bad = { ...expense(l), shares: { [l.members[0].id]: 1 } };
  assert.equal((await call(A, { action: 'sync', id: l.id, ops: [op('saveExpense', { expense: bad })] })).errors.length, 1);
  assert.equal((await call(A, { action: 'create', lobby: group(A, { members: [{ id: '"><img>', name: 'x', joinedAt: at }] }) })).status, 400);
});

test('joining by short code always waits for the host', async () => {
  const call = world(), A = makeId(24), B = makeId(24), l = group(A);
  await call(A, { action: 'create', lobby: l });
  assert.deepEqual((await call(B, { action: 'open', code: 'abc234' })).preview.free, []);
  assert.equal((await call(B, { action: 'join', code: 'ABC234', name: 'lan', newId: makeId() })).pending, true);
  assert.equal((await call(B, { action: 'sync', id: l.id })).status, 403);
  const { lobby } = await call(A, { action: 'sync', id: l.id });
  await call(A, { action: 'sync', id: l.id, ops: [op('answerClaim', { claim: lobby.pendingClaims[0].id, accept: true })] });
  assert.equal((await call(B, { action: 'open', code: 'ABC234' })).lobby.members[1].userId, pub(B));
});

test('missing storage says so instead of losing data', async () => {
  const res = { setHeader() {}, end(raw) { this.data = JSON.parse(raw); } };
  await createHandler(() => null)({ method: 'POST', headers: {}, body: {} }, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.data.code, 'storage');
});

test('finishing deletes the group and leaves members only the bill', async () => {
  const store = memoryStore(), call = world(store), A = makeId(24), B = makeId(24), C = makeId(24), l = group(A);
  await call(A, { action: 'create', lobby: l });
  await call(B, { action: 'join', token: l.inviteToken, memberId: l.members[1].id, newId: makeId() });
  const { v } = await call(A, { action: 'sync', id: l.id, ops: [op('saveExpense', { expense: expense(l) })] });
  assert.equal((await call(B, { action: 'finish', id: l.id, v })).status, 403);
  assert.equal((await call(A, { action: 'finish', id: l.id, v: v - 1 })).code, 'changed');
  const { bill } = await call(A, { action: 'finish', id: l.id, v });
  assert.equal(bill.e.length, 1);
  assert.equal((await store.get(`g:${l.id}`)).includes('inviteToken'), false);
  const later = await call(B, { action: 'sync', id: l.id, v, ops: [op('saveExpense', { expense: expense(l, 1) })] });
  assert.equal(later.code, 'closed'); assert.deepEqual(later.bill, bill);
  assert.equal((await call(C, { action: 'sync', id: l.id })).code, 'gone');
  assert.equal((await call(C, { action: 'open', token: l.inviteToken })).code, 'gone');
});

test('the server checks items against the shares', async () => {
  const call = world(), A = makeId(24), l = group(A), [a, b] = l.members.map(m => m.id);
  await call(A, { action: 'create', lobby: l });
  const base = { ...expense(l), amount: 100, participantIds: [a, b], extras: [{ name: 'Bia', amount: 40, ids: [a] }] };
  const good = await call(A, { action: 'sync', id: l.id, ops: [op('saveExpense', { expense: { ...base, shares: { [a]: 70, [b]: 30 } } })] });
  assert.deepEqual(good.errors, []); assert.equal(good.lobby.expenses[0].extras[0].name, 'Bia');
  assert.equal((await call(A, { action: 'sync', id: l.id, ops: [op('saveExpense', { expense: { ...base, id: makeId(), shares: { [a]: 50, [b]: 50 } } })] })).errors.length, 1);
});
