import test from 'node:test';
import assert from 'node:assert/strict';
import { splitText, billText, personLines, makeBill, billTotal, encodeBill, decodeBill } from './bill.js';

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

test('each expense says who bore what', () => {
  const members = ['gm', 'Lan', 'Huy', 'An'].map(n => ({ id: n, name: n })), money = n => String(n);
  const make = (amount, shares) => makeBill({ name: 'x', currency: 'VND', settledAt: '2026-12-30T12:00:00.000Z', members, moves: [{ from: 'Lan', to: 'gm', amount: 35 }], expenses: [{ description: 'Tiền nước', amount, payerId: 'gm', shares }] });
  const water = make(146, { gm: 41, Lan: 35, Huy: 35, An: 35 });
  assert.equal(splitText(water, 0, money), 'gm: 41, còn lại 35');
  assert.match(billText(water, money), /- Tiền nước: 146, gm trả \(gm: 41, còn lại 35\)/);
  assert.equal(splitText(make(101, { gm: 26, Lan: 25, Huy: 25, An: 25 }), 0, money), 'mỗi người khoảng 26');
  assert.equal(splitText(make(70, { Lan: 35, Huy: 35 }), 0, money), 'gm, An: 0, còn lại 35');
  assert.equal(splitText(make(70, { Lan: 70 }), 0, money), 'Lan: 70');
  assert.deepEqual(personLines(water, 1), [{ text: 'Tiền nước', amount: 146, payer: 0, part: 35 }]);
});

test('bills saved before shares were recorded still open', async () => {
  const { s, ...old } = bill;
  assert.deepEqual(await decodeBill(await encodeBill(old)), old);
  assert.equal(splitText(old, 0, String), '');
  await assert.rejects(async () => decodeBill(await encodeBill({ ...bill, s: [[1, 1]] })));
});
