import assert from 'node:assert/strict';
import type { HostCallParams } from '@kodax-ai/kodax/client';

type Submission = HostCallParams<'input.submit'>;
export type WikiInput = Submission & { text: string };

export function assertWikiInput(input: Submission): asserts input is WikiInput {
  assert.ok(input.text?.trim(), 'Wiki runs require a text prompt');
}
