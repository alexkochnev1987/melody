import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalRanking } from './final-ranking.ts';

test('final results sort scores, preserve players and share rank for ties', () => {
  const players = [{id:'c',name:'Вика',score:40},{id:'b',name:'Борис',score:100},{id:'a',name:'Анна',score:100}];
  assert.deepEqual(finalRanking(players).map(p=>[p.id,p.rank]), [['a',1],['b',1],['c',3]]);
  assert.equal(players[0].id,'c');
});
test('final results support empty rooms and negative scores', () => {
  assert.deepEqual(finalRanking([]),[]);
  assert.deepEqual(finalRanking([{id:'a',name:'A',score:-10},{id:'b',name:'B',score:-5}]).map(p=>[p.id,p.rank]),[['b',1],['a',2]]);
});
