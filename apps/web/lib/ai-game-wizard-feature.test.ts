import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wizardEnabled } from './ai-game/wizard-feature.ts';

test('wizard defaults on only in Vercel production', () => {
  assert.equal(wizardEnabled({ VERCEL_ENV: 'production' }), true);
  assert.equal(wizardEnabled({ VERCEL_ENV: 'preview' }), false);
  assert.equal(wizardEnabled({ VERCEL_ENV: 'development' }), false);
  assert.equal(wizardEnabled({}), false);
});

test('explicit flag takes precedence in all environments', () => {
  assert.equal(wizardEnabled({ VERCEL_ENV: 'production', AI_GAME_WIZARD_ENABLED: 'false' }), false);
  assert.equal(wizardEnabled({ VERCEL_ENV: 'preview', AI_GAME_WIZARD_ENABLED: 'true' }), true);
  assert.equal(wizardEnabled({ VERCEL_ENV: 'production', AI_GAME_WIZARD_ENABLED: 'invalid' }), false);
});
