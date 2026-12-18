import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerExtraEngines } from '../../src/extensions/engines.js';
import type { ExtraEngineConfig } from '../../src/extensions/engines.js';

describe('extra engines extension', () => {
  it('registers agy with headless text flags and puts it first in preference order', () => {
    const known: Record<string, ExtraEngineConfig> = {};
    const order = ['claude', 'codex'];

    registerExtraEngines(known, order);

    assert.equal(order[0], 'agy');
    assert.equal(known.agy.bin, 'agy');
    assert.deepEqual(known.agy.args('hello', { model: 'gemini-4-neon', effort: 'medium' }), [
      '-p',
      'hello',
      '--output-format',
      'text',
      '--disable-slash-commands',
      '--model',
      'gemini-4-neon',
      '--effort',
      'medium',
    ]);
  });
});