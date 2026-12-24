import assert from 'node:assert/strict';
import test from 'node:test';
import { indexSongUsage } from './song-usage';

test('indexes a catalog video once per owned game and never includes other titles', () => {
  const hit = { youtubeId: 'video_id_01' };
  const blank = { youtubeId: '' };
  const games = [
    { id: 'one', title: 'Хиты', owner_id: 'me', songs: [hit, hit, blank] },
    { id: 'two', title: 'Рок', owner_id: 'me', songs: [hit] },
    { id: 'shared', title: 'Общая подборка', owner_id: null, songs: [hit] },
    { id: 'private', title: 'Чужая игра', owner_id: 'other', songs: [hit] },
  ];

  assert.deepEqual([...indexSongUsage(games, 'me')], [[hit.youtubeId, [
    { id: 'one', title: 'Хиты' }, { id: 'two', title: 'Рок' },
  ]]]);
  assert.equal(indexSongUsage(games).size, 0);
});
