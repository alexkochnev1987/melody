import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, publicGame, hasActivePlayback, playbackUsedMs, validateBid, DEFAULT_BID_SECONDS } from './game.ts';

const songs = [
  { id: 'a', title: 'Secret song', artist: 'Hidden artist', youtubeId: 'abcdefghijk', points: 50,
    category: 'Pop', introHint: 'Вас ждёт весёлая загадка', hints: ['old hint 1','old hint 2'] },
  { id: 'b', title: 'Other song', artist: 'Another artist', youtubeId: '12345678901', points: 30,
    category: 'Rock', introHint: 'Другая история' },
];
type G = ReturnType<typeof createGame>;
const exec = (g: G, cmd: Parameters<typeof applyCommand>[1]) => applyCommand(g, cmd);
function room() {
  let g = createGame('room', songs, 'owner');
  g = exec(g, { type: 'join', id: 'j1', playerId: 'one', name: 'Anna' });
  g = exec(g, { type: 'join', id: 'j2', playerId: 'two', name: 'Max' });
  return g;
}
function auction() {
  const g = exec(room(), { type: 'choose', id: 'pick', songId: 'a' });
  assert.equal(g.status, 'bidding');
  return g;
}
function prepared() {
  let g = auction();
  g = exec(g, { type: 'bid', id: 'first', songId: 'a', playerId: 'one', points: 50, seconds: 20 });
  g = exec(g, { type: 'closeBidding', id: 'close' });
  assert.equal(g.status, 'selected');
  g = exec(g, { type: 'start', id: 'start' });
  return exec(g, { type: 'playback', id: 'playing', songId: 'a', active: true });
}

test('new rooms require a selected song and closed auction to start', () => {
  let g = room();
  assert.throws(() => exec(g, { type: 'start', id: 'early' }), /выберите песню/);
  g = exec(g, { type: 'choose', id: 'pick', songId: 'a' });
  assert.equal(publicGame(g).introHint, 'Вас ждёт весёлая загадка');
  assert.equal(JSON.stringify(publicGame(g)).includes('Secret song'), false);
  assert.equal(JSON.stringify(publicGame(g)).includes('Hidden artist'), false);
  assert.equal(JSON.stringify(publicGame(g)).includes('abcdefghijk'), false);
  assert.throws(() => exec(g, { type: 'closeBidding', id: 'empty' }), /ставка/);
});

test('first bid accepts arbitrary integer seconds >=2 and points >=nominal', () => {
  validateBid(50, 2, 50);
  validateBid(50, 123456, 50);
  assert.throws(() => validateBid(50, 1, 50), /от 2/);
  assert.throws(() => validateBid(49, 3, 50), /от 50/);
  assert.throws(() => validateBid(50, 2.5, 50), /целое/);
  assert.throws(() => validateBid(100001, 10, 50), /100000/);
});

test('outbidding always reduces time and never reduces points', () => {
  let g = auction();
  g = exec(g, { type: 'bid', id: 'b1', songId: 'a', playerId: 'one', points: 50, seconds: 20 });
  g = exec(g, { type: 'bid', id: 'b2', songId: 'a', playerId: 'two', points: 60, seconds: 19 });
  assert.throws(() => exec(g, { type: 'bid', id: 'bad1', songId: 'a', playerId: 'one', points: 70, seconds: 21 }));
  assert.throws(() => exec(g, { type: 'bid', id: 'bad2', songId: 'a', playerId: 'one', points: 70, seconds: 19 }));
  assert.throws(() => exec(g, { type: 'bid', id: 'bad3', songId: 'a', playerId: 'one', points: 59, seconds: 19 }));
  g = exec(g, { type: 'bid', id: 'b3', songId: 'a', playerId: 'one', points: 60, seconds: 18 });
  assert.equal(g.currentBid?.playerId, 'one');
  assert.equal(g.currentBid?.seconds, 18);
  assert.equal(g.bidHistory?.length, 3);
  assert.equal(exec(g, { type: 'bid', id: 'b3', songId: 'a', playerId: 'one', points: 60, seconds: 18 }), g);
});

test('only the host judges the winner after the full clip ends', () => {
  let g = prepared();
  assert.throws(() => exec(g,{type:'buzz',id:'winner-early',playerId:'one',songId:'a'}));
  assert.throws(() => exec(g,{type:'judge',id:'judge-early',correct:true}));
  g = exec(g,{type:'expire',id:'clip-end',songId:'a'});
  assert.equal(g.status,'awaitingJudgment');
  assert.equal(g.playbackActive,false);
  assert.equal(g.players[0].score,300);
  assert.equal(g.winnerId,'one');
  assert.equal(publicGame(g).roundResult,null);
  assert.equal(JSON.stringify(publicGame(g)).includes('Secret song'), false);
  assert.throws(()=>exec(g,{type:'judge',id:'other-person',correct:true,playerId:'two'}),/победителя/);
  g = exec(g,{type:'judge',id:'correct',correct:true});
  assert.equal(g.players[0].score,350);
  assert.equal(g.chooserId,'one');
  assert.equal(g.status,'revealed');
  assert.equal(publicGame(g).roundResult?.playerId,'one');
  assert.equal(publicGame(g).roundResult?.points,50);
  assert.equal(publicGame(g).song.title,'Secret song');
  assert.equal(g.scoreEvents.length,1);
  assert.throws(()=>exec(g,{type:'judge',id:'second-judgment',correct:false}));
});

test('wrong answer loses wager once and opens second-chance replay', () => {
  let g = prepared();
  g = exec(g,{type:'expire',id:'clip-end',songId:'a'});
  g = exec(g,{type:'judge',id:'wrong',correct:false});
  assert.equal(g.players[0].score,250);
  assert.equal(g.scoreEvents.length,1);
  assert.equal(g.status,'openAnswer');
  assert.equal(g.chooserId,null);
  assert.throws(()=>exec(g,{type:'buzz',id:'silent-stop',songId:'a',playerId:'two'}),/повторного воспроизведения/);
  g = exec(g,{type:'playback',id:'replay-play',songId:'a',active:true});
  assert.equal(hasActivePlayback(g),true);
  assert.throws(()=>exec(g,{type:'buzz',id:'bidder-retry',songId:'a',playerId:'one'}),/STOP недоступен/);
  g = exec(g,{type:'buzz',id:'new-player',songId:'a',playerId:'two'});
  assert.equal(g.status,'secondBuzzed');
  assert.equal(g.playbackActive,false);
  g = exec(g,{type:'judge',id:'second-correct',correct:true});
  assert.equal(g.players[1].score,350);
  assert.equal(g.players[0].score,250);
  assert.equal(g.scoreEvents.length,2);
  assert.deepEqual(g.scoreEvents.map(e=>e.reason),
    ['Аукцион: неправильный ответ','Второй шанс: правильный ответ']);
  assert.equal(g.chooserId,'two');
  assert.equal(publicGame(g).roundResult?.points,50);
  assert.equal(g.status,'revealed');
});

test('host pause and reconnect do not reset listening time', () => {
  let g = prepared();
  g.playbackSegmentStartedAt = new Date(Date.now() - 3000).toISOString();
  g.playbackConfirmedAt = new Date().toISOString();
  assert.ok(playbackUsedMs(g) >= 2900);
  g = exec(g,{type:'playback',id:'pause',songId:'a',active:false});
  const used = g.playbackElapsedMs ?? 0;
  assert.ok(used >= 2900);
  g = exec(g,{type:'playback',id:'replay',songId:'a',active:true});
  assert.ok(playbackUsedMs(g) >= used);
  g = exec(g,{type:'playback',id:'heartbeat',songId:'a',active:true});
  assert.ok(playbackUsedMs(g) >= used);
  g.playbackConfirmedAt = new Date(Date.now() - 13000).toISOString();
  assert.equal(hasActivePlayback(g),false);
});

test('cannot reactivate STOP after time has elapsed or on another song', () => {
  const g = prepared();
  g.playbackElapsedMs = 20_000;
  g.playbackActive = false;
  assert.throws(()=>exec(g,{type:'buzz',id:'late',playerId:'one',songId:'a'}));
  assert.throws(()=>exec(g,{type:'playback',id:'old',active:true,songId:'b'}));
});

test('after a correct wager the winning player chooses the next song', () => {
  let g = prepared();
  g = exec(g,{type:'expire',id:'end',songId:'a'});
  g = exec(g,{type:'judge',id:'j',correct:true});
  assert.equal(publicGame(g).choiceOpen,false);
  assert.throws(()=>exec(g,{type:'choose',id:'early-choice',songId:'b',playerId:'one'}));
  g = exec(g,{type:'allowChoice',id:'host-allows'});
  g = exec(g,{type:'choose',id:'next-song',songId:'b',playerId:'one'});
  assert.equal(g.status,'bidding');
  assert.equal(g.currentBid,null);
  assert.equal(g.bidHistory?.length,1);
  assert.equal(publicGame(g).introHint,'Другая история');
  assert.equal(publicGame(g).board.find(x=>x.id==='a')?.played,true);
  assert.equal(publicGame(g).roundResult,null);
});

test('legacy stored rooms continue with old start and STOP semantics', () => {
  let g = room();
  delete g.auctionEnabled;
  // Simulate a room saved before starting credits were introduced.
  g.players.forEach(p => { p.score = 0; });
  g = exec(g,{type:'start',id:'legacy-start'});
  g = exec(g,{type:'playback',id:'legacy-playing',songId:'a',active:true});
  g = exec(g,{type:'buzz',id:'legacy-buzz',playerId:'two',songId:'a'});
  g = exec(g,{type:'judge',id:'legacy-judge',correct:true});
  assert.equal(g.players[1].score,50);
  assert.equal(g.chooserId,'two');
});

test('finished auction records loss only after host judgment, then reveal', () => {
  let g = createGame('room',[songs[0]],'owner');
  g = exec(g,{type:'join',id:'join',playerId:'one',name:'Anna'});
  g = exec(g,{type:'choose',id:'pick',songId:'a'});
  g = exec(g,{type:'bid',id:'bid',songId:'a',playerId:'one',points:60,seconds:2});
  g = exec(g,{type:'closeBidding',id:'close'});
  g = exec(g,{type:'start',id:'start'});
  g = exec(g,{type:'playback',id:'play',songId:'a',active:true});
  g = exec(g,{type:'expire',id:'expire',songId:'a'});
  assert.equal(g.status,'awaitingJudgment');
  assert.equal(g.players[0].score,300);
  g = exec(g,{type:'judge',id:'judge-wrong',correct:false});
  assert.equal(g.players[0].score,240);
  assert.equal(g.status,'openAnswer');
  g = exec(g,{type:'skip',id:'end-second-chance'});
  assert.equal(g.status,'finished');
  assert.equal(g.bidHistory?.length,1);
  assert.equal(g.scoreEvents.length,1);
  assert.ok(g.endedAt);
});

test('every participant receives 300 initial points by default and custom balance is preserved', () => {
  const newRoom = room();
  assert.equal(newRoom.startingPoints, 300);
  assert.deepEqual(newRoom.players.map(p => p.score), [300, 300]);
  let custom = createGame('custom', songs, undefined, 450);
  custom = exec(custom, { type: 'join', id: 'join-custom', playerId: 'new', name: 'New' });
  assert.equal(custom.players[0].score, 450);
  assert.equal(publicGame(custom).startingPoints, 450);
  assert.throws(() => createGame('bad', songs, undefined, 0), /от 1/);
  assert.throws(() => createGame('bad', songs, undefined, 1.5), /от 1/);
});

test('auction forbids wagering more than current balance or with zero points', () => {
  let game = auction();
  assert.throws(() => exec(game, { type: 'bid', id: 'too-high', songId: 'a',
    playerId: 'one', points: 301, seconds: 3 }), /Недостаточно очков/);
  game = exec(game, { type: 'adjust', id: 'reduce', playerId: 'one',
    delta: -300, reason: 'Test spend' });
  assert.throws(() => exec(game, { type: 'bid', id: 'empty', songId: 'a',
    playerId: 'one', points: 50, seconds: 3 }), /нужны очки/);
  assert.throws(() => exec(game, { type: 'bid', id: 'nominal', songId: 'a',
    playerId: 'two', points: 301, seconds: 3 }), /Недостаточно/);
  game = exec(game, { type: 'bid', id: 'full', songId: 'a',
    playerId: 'two', points: 300, seconds: 3 });
  assert.equal(game.currentBid?.points, 300);
  assert.throws(() => exec(game, { type: 'adjust', id: 'reduce-active', playerId: 'two',
    delta: -1, reason: 'Manual change' }), /ниже уже принятой ставки/);
});

test('losing an all-in wager leaves no bidding power in the following round', () => {
  let g = auction();
  g = exec(g,{type:'bid',id:'all-in',songId:'a',playerId:'one',points:300,seconds:2});
  g = exec(g,{type:'closeBidding',id:'close-all'});
  g = exec(g,{type:'start',id:'start-all'});
  g = exec(g,{type:'playback',id:'playing-all',songId:'a',active:true});
  g = exec(g,{type:'expire',id:'clip-end',songId:'a'});
  g = exec(g,{type:'judge',id:'miss-all',correct:false});
  assert.equal(g.players[0].score,0);
  g = exec(g,{type:'skip',id:'skip-second-chance'});
  g = exec(g,{type:'allowChoice',id:'open-next-choice'});
  g = exec(g,{type:'choose',id:'next',songId:'b'});
  assert.throws(()=>exec(g,{type:'bid',id:'broke',songId:'b',playerId:'one',points:30,seconds:2}),/нужны очки/);
});

test('server serializes clip completion and judgment with no double awarding', () => {
  let g = prepared();
  assert.throws(()=>exec(g,{type:'judge',id:'early',correct:true}));
  g = exec(g,{type:'expire',id:'end',songId:'a'});
  assert.equal(g.scoreEvents.length,0);
  assert.throws(()=>exec(g,{type:'expire',id:'end-twice',songId:'a'}));
  g = exec(g,{type:'judge',id:'correct',correct:true});
  assert.equal(g.scoreEvents.length,1);
  assert.equal(g.players[0].score,350);
  assert.throws(()=>exec(g,{type:'judge',id:'wrong-after-correct',correct:false}));
  assert.equal(g.scoreEvents.length,1);
});

test('bidder cannot outbid their own leading offer, but may re-enter after someone else', () => {
  let g = auction();
  g = exec(g,{type:'bid',id:'first',songId:'a',playerId:'one',points:50,seconds:9});
  assert.throws(()=>exec(g,{type:'bid',id:'self',songId:'a',playerId:'one',points:80,seconds:8}),/собственную ставку/);
  assert.equal(g.bidHistory?.length,1);
  g = exec(g,{type:'bid',id:'other',songId:'a',playerId:'two',points:70,seconds:8});
  g = exec(g,{type:'bid',id:'return',songId:'a',playerId:'one',points:70,seconds:7});
  assert.equal(g.currentBid?.playerId,'one');
});

test('wrong second-chance answer deducts points and blocks repeat STOP', () => {
  let g = prepared();
  g = exec(g,{type:'expire',id:'end',songId:'a'});
  g = exec(g,{type:'judge',id:'wrong',correct:false});
  g = exec(g,{type:'playback',id:'play-full',songId:'a',active:true});
  g = exec(g,{type:'buzz',id:'two-stop',songId:'a',playerId:'two'});
  assert.equal(g.status,'secondBuzzed');
  assert.throws(()=>exec(g,{type:'playback',id:'invalid-play',songId:'a',active:true}));
  g = exec(g,{type:'judge',id:'two-wrong',correct:false});
  assert.equal(g.status,'openAnswer');
  assert.deepEqual(g.scoreEvents.map(e=>e.delta),[-50,-50]);
  assert.deepEqual(g.blockedPlayerIds,['one','two']);
  g = exec(g,{type:'playback',id:'play-again',songId:'a',active:true});
  assert.throws(()=>exec(g,{type:'buzz',id:'bidder',songId:'a',playerId:'one'}));
  assert.throws(()=>exec(g,{type:'buzz',id:'two-retry',songId:'a',playerId:'two'}),/STOP недоступен/);
  assert.equal(g.players[1].score,250);
  assert.equal(g.status,'openAnswer');
  assert.equal(g.scoreEvents.length,2);
});

test('host can reveal answer without a winner if nobody guesses', () => {
  let g = prepared();
  g = exec(g,{type:'expire',id:'end',songId:'a'});
  g = exec(g,{type:'judge',id:'wrong',correct:false});
  g = exec(g,{type:'skip',id:'give-up'});
  assert.equal(g.status,'revealed');
  assert.equal(g.roundResult,null);
  assert.equal(publicGame(g).song.title,'Secret song');
  assert.equal(g.scoreEvents.length,1);
});

test('late playback and STOP events cannot spoil revealed answer or award twice', () => {
  let g = prepared();
  g = exec(g,{type:'expire',id:'end',songId:'a'});
  g = exec(g,{type:'judge',id:'right',correct:true});
  assert.throws(()=>exec(g,{type:'playback',id:'late',songId:'a',active:true}));
  assert.throws(()=>exec(g,{type:'buzz',id:'late-stop',songId:'a',playerId:'two'}));
  assert.deepEqual(g.scoreEvents.map(e=>e.delta),[50]);
});

test('zero-bid round opens all buzzers only during playback, with nominal scoring', () => {
  const cmd = { type: 'beginAuctionRound', id: 'open', songId: 'a', bidCommandId: null } as const;
  let g = exec(auction(), cmd);
  assert.equal(g.status, 'openAnswer');
  assert.equal(g.currentBid, null);
  assert.equal(g.startedAt !== undefined, true);
  assert.equal(publicGame(g).song.title, undefined);
  assert.equal(g.scoreEvents.length, 0);
  assert.equal(exec(g, cmd), g);
  assert.throws(() => exec(g, { type: 'bid', id: 'late', songId: 'a', playerId: 'one', points: 50, seconds: 8 }), /недоступны/);
  const buzz = { type: 'buzz', id: 'first-buzz', songId: 'a', playerId: 'one' } as const;
  assert.throws(() => exec(g, buzz), /пока играет музыка/);
  g = exec(g, { type: 'playback', id: 'play', songId: 'a', active: true });
  assert.equal(publicGame(g).playbackActive, true);
  g = exec(g, buzz);
  assert.throws(() => exec(g, { ...buzz, id: 'late-buzz', playerId: 'two' }), /пока играет музыка/);
  g = exec(g, { type: 'judge', id: 'wrong', correct: false });
  assert.equal(g.status, 'openAnswer');
  assert.equal(g.players[0].score, 250);
  g = exec(g, { type: 'playback', id: 'replay', songId: 'a', active: true });
  assert.throws(() => exec(g, { ...buzz, id: 'blocked' }), /недоступен/);
  g = exec(g, { ...buzz, id: 'other-buzz', playerId: 'two' });
  assert.equal(publicGame(g).song.title, undefined);
  g = exec(g, { type: 'judge', id: 'right', correct: true });
  assert.equal(g.status, 'revealed');
  assert.deepEqual(g.players.map(p => p.score), [250, 350]);
  assert.equal(g.chooserId, 'two');
});

test('host cannot accidentally bypass a new bid, a replacement song, or start with no players', () => {
  const start = { type: 'beginAuctionRound', id: 'open', songId: 'a', bidCommandId: null } as const;
  const before = auction();
  const after = exec(before, { type: 'bid', id: 'accepted', songId: 'a', playerId: 'one', points: 80, seconds: 9 });
  assert.throws(() => exec(after, start), /ставка изменилась/);
  const newer = exec(after, { type: 'bid', id: 'newer', songId: 'a', playerId: 'two', points: 90, seconds: 8 });
  assert.throws(() => exec(newer, { ...start, bidCommandId: 'accepted' }), /ставка изменилась/);
  const playing = exec(after, { ...start, bidCommandId: 'accepted' });
  assert.equal(playing.status, 'playing');
  assert.equal(playing.currentBid?.points, 80);
  assert.equal(playing.currentBid?.seconds, 9);
  assert.throws(() => exec(exec(before, { type: 'choose', id: 'swap', songId: 'b' }), start), /Песня/);
  assert.throws(() => exec({ ...before, players: [] }, start), /хотя бы один игрок/);
});

test('empty auction cancellation preserves song and balances; selected recovery consumes only that song', () => {
  const before = auction();
  const cancel = { type: 'cancelBidding', id: 'cancel', songId: 'a' } as const;
  const cancelled = exec(before, cancel);
  assert.equal(cancelled.status, 'lobby');
  assert.equal(cancelled.playedSongIds?.length, 0);
  assert.equal(publicGame(cancelled).song.title, undefined);
  assert.deepEqual(cancelled.players, before.players);
  assert.equal(exec(cancelled, cancel), cancelled);
  const bid = exec(before, { type: 'bid', id: 'accepted', songId: 'a', playerId: 'one', points: 80, seconds: 9 });
  assert.throws(() => exec(bid, cancel), /без ставок/);
  const selected = exec(bid, { type: 'closeBidding', id: 'close' });
  const skip = { type: 'skip', id: 'skip', songId: 'a', expectedStatus: 'selected' } as const;
  assert.throws(() => exec(selected, { ...skip, songId: 'b' }), /Нельзя пропустить/);
  assert.throws(() => exec(exec(selected, { type: 'start', id: 'old-start' }), skip), /Нельзя пропустить/);
  const skipped = exec(selected, skip);
  assert.deepEqual(skipped.players, before.players);
  assert.equal(skipped.scoreEvents.length, 0);
  assert.deepEqual(skipped.playedSongIds, ['a']);
  assert.equal(skipped.status, 'revealed');
});

test('retrying clip completion is idempotent and preserves the wager until judgment', () => {
  const cmd = { type: 'expire', id: 'pending-clip', songId: 'a' } as const;
  assert.throws(() => exec(prepared(), { ...cmd, songId: 'b' }), /нельзя завершить/);
  const waiting = exec(prepared(), cmd);
  assert.equal(exec(waiting, cmd), waiting);
  assert.deepEqual(waiting.players.map(p => p.score), [300, 300]);
  assert.throws(() => exec(waiting, { type: 'adjust', id: 'correction', playerId: 'one', delta: -280, reason: 'Коррекция' }), /принятой ставки/);
});

test('seven-second opening default; later bids can shorten by one or more but cannot match the duration', () => {
  assert.equal(DEFAULT_BID_SECONDS, 7);
  const previous = { playerId: 'one', points: 50, seconds: 7, songId: 'a', commandId: 'lead' };
  validateBid(50, 6, 50, previous);
  validateBid(60, 2, 50, previous);
  assert.throws(() => validateBid(60, 7, 50, previous), /1 секунду/);
  assert.throws(() => validateBid(49, 6, 50, previous));
  assert.throws(() => validateBid(60, 2, 50, { ...previous, seconds: 2 }));
});

test('host can cancel accepted bids without penalty and the room remembers the preference', () => {
  let g = exec(auction(), { type: 'bid', id: 'lead', songId: 'a', playerId: 'one', points: 80, seconds: 7 });
  const enable = { type: 'setSkipAuction', id: 'disable-auction', enabled: true } as const;
  const before = g.players;
  g = exec(g, enable);
  assert.equal(g.status, 'selected');
  assert.equal(g.currentBid, null);
  assert.deepEqual(g.bidHistory, []);
  assert.deepEqual(g.players, before);
  assert.equal(g.scoreEvents.length, 0);
  assert.equal(publicGame(g).skipAuction, true);
  assert.equal(exec(g, enable), g);
  assert.throws(() => exec(g, { type: 'bid', id: 'late', songId: 'a', playerId: 'two', points: 90, seconds: 6 }), /недоступны/);
  assert.throws(() => exec(g, { type: 'beginAuctionRound', id: 'stale', songId: 'a', bidCommandId: 'lead' }), /ставка изменилась/);
  g = exec(g, { type: 'beginAuctionRound', id: 'play-free', songId: 'a', bidCommandId: null });
  assert.equal(g.status, 'openAnswer');
  g = exec(g, { type: 'playback', id: 'playing', songId: 'a', active: true });
  g = exec(g, { type: 'buzz', id: 'buzz', songId: 'a', playerId: 'one' });
  g = exec(g, { type: 'judge', id: 'correct', correct: true });
  assert.equal(g.players[0].score, 350);
  g = exec(g, { type: 'allowChoice', id: 'allow' });
  const chosen = exec(g, { type: 'choose', id: 'choose-b', songId: 'b', playerId: 'one' });
  const ordered = exec(g, { type: 'next', id: 'next-b' });
  for (const next of [chosen, ordered]) {
    assert.equal(next.status, 'selected');
    assert.equal(next.skipAuction, true);
    assert.equal(next.currentBid, null);
    assert.equal(exec(next, { type: 'setSkipAuction', id: 'reenable', enabled: false }).status, 'bidding');
  }
});

test('the preference can be set in the lobby and does not rewrite an in-progress wager', () => {
  const waiting = exec(auction(), { type: 'cancelBidding', id: 'back', songId: 'a' });
  const free = exec(waiting, { type: 'setSkipAuction', id: 'free', enabled: true });
  assert.equal(free.status, 'lobby');
  assert.equal(exec(free, { type: 'choose', id: 'choose-free', songId: 'b' }).status, 'selected');
  const paid = prepared();
  const changed = exec(paid, { type: 'setSkipAuction', id: 'future', enabled: true });
  assert.equal(changed.status, paid.status);
  assert.deepEqual(changed.currentBid, paid.currentBid);
  assert.deepEqual(changed.bidHistory, paid.bidHistory);
  assert.deepEqual(changed.players, paid.players);
  const closed = exec(exec(auction(), { type: 'bid', id: 'lead', songId: 'a', playerId: 'one', points: 50, seconds: 7 }), { type: 'closeBidding', id: 'close' });
  assert.equal(exec(closed, { type: 'setSkipAuction', id: 'cancel-closed', enabled: true }).currentBid, null);
  const legacy = { ...waiting, auctionEnabled: undefined };
  assert.throws(() => exec(legacy, { type: 'setSkipAuction', id: 'legacy', enabled: true }), /недоступна/);
});

test('playback claims isolate host and TV, retain the wager budget, and reject stale signals', () => {
  let g = auction();
  g = exec(g, { type: 'bid', id: 'wager', songId: 'a', playerId: 'one', points: 50, seconds: 7 });
  g = exec(g, { type: 'beginAuctionRound', id: 'round', songId: 'a', bidCommandId: 'wager' });
  const a = 'host-screen', b = 'tv-screen';
  g = exec(g, { type: 'claimPlayback', id: 'claim-a', songId: 'a', controller: a });
  assert.equal(g.playbackController, a);
  assert.equal(hasActivePlayback(g), false, 'A reservation must not arm STOP or start the clock');
  assert.equal(playbackUsedMs(g), 0);
  assert.throws(() => exec(g, { type: 'claimPlayback', id: 'race', songId: 'a', controller: b }), /другом экране/);
  assert.throws(() => exec(g, { type: 'playback', id: 'unclaimed', songId: 'a', active: true, controller: b, claimId: 'claim-b' }), /другому экрану/);

  g = exec(g, { type: 'playback', id: 'start-a', songId: 'a', active: true, controller: a, claimId: 'claim-a' });
  g.playbackSegmentStartedAt = new Date(Date.now() - 4000).toISOString();
  assert.throws(() => exec(g, { type: 'claimPlayback', id: 'race-while-playing', songId: 'a', controller: b }), /другом экране/);
  assert.equal(exec(g, { type: 'playback', id: 'stale-pause', songId: 'a', active: false, controller: b, claimId: 'claim-b' }), g);
  g = exec(g, { type: 'playback', id: 'pause-a', songId: 'a', active: false, controller: a, claimId: 'claim-a' });
  assert.equal(g.playbackController, a);
  assert.ok(playbackUsedMs(g) >= 4000);

  g = exec(g, { type: 'claimPlayback', id: 'claim-b', songId: 'a', controller: b });
  assert.equal(g.playbackController, b);
  assert.ok((publicGame(g).remainingSeconds ?? 7) <= 3);
  assert.equal(exec(g, { type: 'playback', id: 'late-pause-a', songId: 'a', active: false, controller: a, claimId: 'claim-a' }), g);
  assert.throws(() => exec(g, { type: 'expire', id: 'late-expire-a', songId: 'a', controller: a, claimId: 'claim-a' }), /другому экрану/);
  g = exec(g, { type: 'playback', id: 'start-b', songId: 'a', active: true, controller: b, claimId: 'claim-b' });
  assert.ok(playbackUsedMs(g) >= 4000);
  g = exec(g, { type: 'playback', id: 'pause-b', songId: 'a', active: false, controller: b, claimId: 'claim-b' });
  g = exec(g, { type: 'claimPlayback', id: 'claim-a-again', songId: 'a', controller: a });
  assert.throws(() => exec(g, { type: 'expire', id: 'late-expire-reclaimed', songId: 'a', controller: a, claimId: 'claim-a' }), /другому экрану/);
  assert.equal(exec(g, { type: 'playback', id: 'late-pause-reclaimed', songId: 'a', active: false, controller: a, claimId: 'claim-a' }), g);
  g = exec(g, { type: 'expire', id: 'expire-current', songId: 'a', controller: a, claimId: 'claim-a-again' });
  assert.equal(g.status, 'awaitingJudgment');
  assert.equal(g.playbackController, undefined);
});

test('an abandoned playback reservation can be recovered without starting the clock', () => {
  let g = room();
  g = exec(g, { type: 'choose', id: 'pick', songId: 'a' });
  g = exec(g, { type: 'beginAuctionRound', id: 'round', songId: 'a', bidCommandId: null });
  g = exec(g, { type: 'claimPlayback', id: 'claim', songId: 'a', controller: 'first' });
  g.playbackClaimedAt = new Date(Date.now() - 9000).toISOString();
  g = exec(g, { type: 'claimPlayback', id: 'recover', songId: 'a', controller: 'second' });
  assert.equal(g.playbackController, 'second');
  assert.equal(hasActivePlayback(g), false);
  assert.equal(playbackUsedMs(g), 0);
});
