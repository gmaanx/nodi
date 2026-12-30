import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateBalances, pairwiseDebts, settleBalances, splitAmount, transitionLobby } from './domain.js';

test('equal split distributes remainder without losing VND', () => {
  assert.deepEqual(splitAmount(100, ['a','b','c']), { a:34,b:33,c:33 });
  assert.throws(() => splitAmount(1, []));
});

test('balances net out and exact settlement clears them', () => {
  const members=[{id:'a'},{id:'b'},{id:'c'}];
  const expenses=[{amount:900, payerId:'a', shares:{a:300,b:300,c:300}}];
  const b=calculateBalances(members,expenses);
  assert.deepEqual(b,{a:600,b:-300,c:-300});
  const moves=settleBalances(b);
  assert.equal(moves.length,2);
  for(const move of moves){b[move.from]+=move.amount;b[move.to]-=move.amount;}
  assert.deepEqual(b,{a:0,b:0,c:0});
});

test('optimizer finds minimum direct-transfer settlement', () => {
  const moves=settleBalances({a:-5,b:-5,c:5,d:5});
  assert.equal(moves.length,2);
  const balances={a:-5,b:-5,c:5,d:5};
  for(const move of moves){assert.ok(move.amount>0);assert.ok(balances[move.from]<0);balances[move.from]+=move.amount;balances[move.to]-=move.amount;}
  assert.deepEqual(balances,{a:0,b:0,c:0,d:0});
  assert.equal(settleBalances({a:-6,b:-4,c:5,d:5}).length,3);
});

test('zero-sum validation uses exact integer arithmetic', () => {
  assert.throws(()=>settleBalances({a:Number.MAX_SAFE_INTEGER,b:2,c:-Number.MAX_SAFE_INTEGER,d:-1}));
});

test('shares cannot reference departed or invalid members', () => {
  assert.throws(()=>calculateBalances([{id:'a'}],[{amount:100,payerId:'a',shares:{ghost:100}}]));
  assert.throws(()=>calculateBalances([{id:'a'},{id:'b'}],[{amount:100,payerId:'a',shares:{a:-1,b:101}}]));
});

test('malformed totals rejected', () => {
  assert.throws(()=>settleBalances({a:1,b:0}));
  assert.throws(()=>calculateBalances([{id:'a'}],[{amount:50,payerId:'a',shares:{a:40}}]));
});

test('lobby state transitions reject impossible movement', () => {
  const locked=transitionLobby({status:'active'},'locked');
  assert.equal(locked.status,'locked');
  assert.throws(()=>transitionLobby(locked,'settled'));
});

test('pairwise debts net opposite directions and drop settled pairs', () => {
  const expenses=[
    {amount:300,payerId:'a',shares:{a:100,b:100,c:100}},
    {amount:120,payerId:'b',shares:{a:40,b:40,c:40}},
    {amount:200,payerId:'c',shares:{a:100,c:100}},
  ];
  assert.deepEqual(pairwiseDebts(expenses),[{from:'b',to:'a',amount:60},{from:'c',to:'b',amount:40}]);
});

test('large groups settle exactly and quickly', () => {
  const balances={};
  for(let i=0;i<8;i++){balances['d'+i]=-(1000+i*137);balances['c'+i]=1000+i*137;}
  const start=performance.now(), moves=settleBalances(balances);
  assert.ok(performance.now()-start<1000);
  assert.equal(moves.length,8);
  for(const m of moves){assert.ok(m.amount>0);balances[m.from]+=m.amount;balances[m.to]-=m.amount;}
  assert.ok(Object.values(balances).every(n=>n===0));
});

test('one person who skipped the beer pays only for the shared part', async () => {
  const { splitWithExtras } = await import('./domain.js');
  assert.deepEqual(splitWithExtras(500000, ['a', 'b', 'c', 'd'], [{ amount: 180000, ids: ['a', 'b', 'c'] }]), { a: 140000, b: 140000, c: 140000, d: 80000 });
  const odd = splitWithExtras(100001, ['a', 'b', 'c'], [{ amount: 10001, ids: ['a', 'b'] }]);
  assert.equal(Object.values(odd).reduce((x, y) => x + y, 0), 100001);
  assert.throws(() => splitWithExtras(10, ['a'], [{ amount: 20, ids: ['a'] }]));
});
