import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveConfiguredFastModel,
  resolveConfiguredTierModel,
  suggestFastModel,
} from './fastModelSuggestion.js';

test('suggestFastModel identifies fast-tier models across built-in SDK catalogs without hardcoding', () => {
  assert.equal(
    suggestFastModel(
      ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-haiku-4-5'],
      'claude-sonnet-5-5',
    ),
    'claude-haiku-5-5',
  );
  assert.equal(
    suggestFastModel(
      ['gpt-6.2-sol', 'gpt-5.3-codex-spark', 'gpt-5.4-mini', 'gpt-5.4-nano'],
      'gpt-6.2-sol',
    ),
    'gpt-5.3-codex-spark',
  );
  assert.equal(
    suggestFastModel(['deepseek-flash', 'deepseek-v4-pro'], 'deepseek-flash'),
    'deepseek-flash',
  );
  assert.equal(
    suggestFastModel(['kimi-k3.2-flash', 'kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed'], 'kimi-k2.7-code'),
    'kimi-k3.2-flash',
  );
  assert.equal(
    suggestFastModel(['qwen4-max', 'qwen3.8-max', 'qwen3.8-flash'], 'qwen3.8-max'),
    'qwen3.8-flash',
  );
  assert.equal(
    suggestFastModel(['glm-5.4', 'glm-5.3', 'glm-5.3-highspeed', 'glm-5.3-flash'], 'glm-5.3'),
    'glm-5.3-flash',
  );
  assert.equal(
    suggestFastModel(['MiniMax-M4', 'DeepSeek-Flash'], 'MiniMax-M3.1-Flash'),
    'DeepSeek-Flash',
  );
  assert.equal(
    suggestFastModel(['mimo-v2.6-pro-ultraspeed', 'mimo-v2.6-flash'], 'mimo-v2.6-pro'),
    'mimo-v2.6-flash',
  );
  assert.equal(suggestFastModel(['custom-only-model'], 'custom-only-model'), undefined);
  assert.equal(suggestFastModel([], 'm'), undefined);
});

test('resolveConfiguredFastModel and resolveConfiguredTierModel only use explicitly configured tiers', () => {
  assert.equal(resolveConfiguredFastModel(undefined), null);
  assert.equal(resolveConfiguredFastModel({ fastModel: '  ' }), null);
  assert.equal(resolveConfiguredFastModel({ fastModel: 'glm-5.3-flash' }), 'glm-5.3-flash');
  assert.equal(resolveConfiguredTierModel({ fastModel: 'f', deepModel: 'd' }, 'default'), null);
  assert.equal(resolveConfiguredTierModel({ fastModel: 'f', deepModel: 'd' }, 'fast'), 'f');
  assert.equal(resolveConfiguredTierModel({ fastModel: 'f', deepModel: 'd' }, 'deep'), 'd');
});
