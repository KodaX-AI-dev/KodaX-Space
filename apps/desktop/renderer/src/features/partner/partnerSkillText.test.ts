import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import { skillText } from './partnerSkillText.js';

const bundled = new URL('../../../../../../resources/builtin-skills/', import.meta.url);

test('every skill that comes with Space for office work has a name in both languages', () => {
  const names = readdirSync(bundled, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  assert.ok(names.length > 10);
  for (const name of names)
    for (const locale of ['zh-CN', 'en-US'])
      assert.ok(skillText(name, locale), `${name} ${locale}`);
  assert.equal(skillText('git-workflow', 'zh-CN'), undefined);
});
