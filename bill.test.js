import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBill, billTotal, encodeBill, decodeBill } from './bill.js';

const bill = makeBill({ name: 'Ăn tối', currency: 'VND', settledAt: '2026-12-30T12:00:00.000Z',
  members: [{ id: 'a', name: 'Lan' }, { id: 'b', name: 'Hùng' }],
  expenses: [{ description: 'Lẩu', amount: 101, payerId: 'a', shares: { a: 51, b: 50 } }],
  moves: [{ from: 'b', to: 'a', amount: 50 }] });

test('bill survives a link round trip', async () => {
  const code = await encodeBill(bill);
  assert.match(code, /^[\w-]+$/);
  assert.deepEqual(await decodeBill(code), bill);
  assert.equal(billTotal(bill), 101);
  assert.deepEqual(bill.m, [['Lan', 101, 51], ['Hùng', 0, 50]]);
});

test('damaged or malformed bill links are rejected', async () => {
  await assert.rejects(decodeBill('hello'));
  await assert.rejects(decodeBill(''));
  for (const patch of [{ x: [[0, 9, 5]] }, { e: [['Lẩu', '<b>', 0]] }, { n: 1 }, { m: null }]) await assert.rejects(async () => decodeBill(await encodeBill({ ...bill, ...patch })));
});
