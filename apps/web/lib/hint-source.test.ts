import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discardGeneratedHint, safeHintSourceUrl } from './hint-source.ts';
import { organizerSongInput, songInput } from './song-input.ts';

test('only allow HTTPS links; strip organizer evidence from room input', () => {
  for (const unsafe of ['javascript:alert(1)', 'http://example.test/a', 'https://user:pass@example.test/a', 'https://example.test:444/a']) {
    assert.equal(safeHintSourceUrl(unsafe), undefined);
  }
  const hintSourceUrl = 'https://www.theguardian.com/music/2024/01/01/example';
  const song = {title:'Song',artist:'Band',youtubeId:'abcdefghijk',points:20,hints:['hint'],introHint:'hint',hintSourceUrl};
  assert.equal(organizerSongInput.parse(song).hintSourceUrl,hintSourceUrl);
  assert.equal(Object.hasOwn(songInput.parse(song),'hintSourceUrl'),false);
});

test('invalidating generated provenance leaves different manual text intact', () => {
  const generated = { hints:['Готовый факт'], introHint:'Готовый факт' };
  const blank = discardGeneratedHint(generated);
  assert.deepEqual(blank,{ hints:[], introHint:'', hintSourceUrl:undefined });
  assert.equal(discardGeneratedHint({...generated,introHint:'Мой текст'}).introHint,'Мой текст');
});
