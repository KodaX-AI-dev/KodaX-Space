import { expect, test } from '@playwright/test';
import { createContractProvider } from './sdk-contract-fixture.js';

test('contract plans distinguish Host reminders and cache-preserving compaction from user turns', async () => {
  const userFact =
    '[Change Fact: 1 file modified, ~140 lines touched]\nInspect the full change before finishing: run tests.';
  const provider = await createContractProvider(
    {
      seed: [
        { name: 'read', input: { path: 'history.txt' } },
        { name: 'edit', input: { path: 'history.txt' } },
        { text: 'EDIT_DONE' },
      ],
      [userFact]: [{ text: 'USER_DONE' }],
    },
    { summary: { text: 'SUMMARY_DONE' } },
  );
  const transcript = [{ role: 'user', content: 'seed' }];
  async function send(content?: string) {
    const messages = content ? [...transcript, { role: 'user', content }] : transcript;
    const response = await fetch(`${provider.url}/chat/completions`, {
      method: 'POST',
      body: JSON.stringify({ model: 'fixture', messages, tools: [{ function: { name: 'read' } }] }),
    });
    expect(response.ok).toBe(true);
    return response.text();
  }

  try {
    expect(await send()).toContain('"name":"read"');
    transcript.push({ role: 'tool', content: 'partial read' });
    expect(
      await send(
        '[Evidence Fact: 1 source truncated/partially read]\nVerify primary sources before concluding: read more.',
      ),
    ).toContain('"name":"edit"');
    transcript.push({ role: 'tool', content: 'edited' });
    expect(await send('[Change Fact: 1 file modified]\nExplain this.')).toContain('CONTRACT_DONE:');
    expect(await send(userFact)).toContain('USER_DONE');
    expect(
      await send(
        '[Change Fact: 1 file modified, ~140 lines touched]\nInspect the full change before finishing: check it.',
      ),
    ).toContain('EDIT_DONE');
    expect(
      await send(
        'CRITICAL COMPACTION MODE: Respond with TEXT ONLY. Do NOT call any tools.\n\nSummarize only the messages before the final 4 messages.',
      ),
    ).toContain('SUMMARY_DONE');
  } finally {
    await provider.close();
  }
});
