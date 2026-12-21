import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createPackagedShellProbeScript,
  createPackagedShellProbeToolInput,
  getPackagedShellProbeAccountBackend,
  getPackagedShellProbeBackend,
  readPackagedShellProbeOutput,
} from '../packaged-shell-probe.mjs';

const unavailable = [
  'Execution statistics are incomplete because their storage was unavailable. Unknown executions must not be replayed; totals include only recorded facts.',
];

test('packaged shell probe reserves a Windows sandbox lifecycle budget', () => {
  assert.deepEqual(createPackagedShellProbeToolInput('Write-Output ok', 'win32'), {
    command: 'Write-Output ok',
    timeout: 180,
  });
});

test('packaged shell probe keeps the SDK timeout on other platforms', () => {
  assert.deepEqual(createPackagedShellProbeToolInput('printf ok', 'linux'), {
    command: 'printf ok',
  });
});

test('packaged shell proof preserves the native policy identity', () => {
  assert.equal(
    getPackagedShellProbeBackend([
      {
        state: 'applied',
        policyId: 'kodax-workspace-shell-v1',
        backend: 'windows-restricted-user',
      },
    ]),
    'windows-restricted-user',
  );
});

for (const reason of [
  'not_ready',
  'prepare_failed',
  'backend_failed',
  'session_reset_pending',
  'acl_transition_pending',
]) {
  test(`packaged shell proof accepts SDK permission-policy fallback (${reason})`, () => {
    assert.equal(
      getPackagedShellProbeBackend([
        {
          state: 'fallback',
          reason,
          execution: 'normal_permission_policy',
        },
      ]),
      'normal-permission-policy',
    );
  });
}

for (const observation of [
  { state: 'applied', policyId: 'foreign-policy', backend: 'windows-restricted-user' },
  { state: 'fallback', reason: 'unknown', execution: 'normal_permission_policy' },
  { state: 'fallback', reason: 'backend_failed', execution: 'unchecked' },
  { state: 'not_selected' },
]) {
  test(`packaged shell proof rejects unsupported execution evidence ${JSON.stringify(observation)}`, () => {
    assert.equal(getPackagedShellProbeBackend([observation]), undefined);
  });
}

test('packaged shell proof reports the final fallback instead of an earlier native attempt', () => {
  assert.equal(
    getPackagedShellProbeBackend([
      {
        state: 'applied',
        policyId: 'kodax-workspace-shell-v1',
        backend: 'windows-restricted-user',
      },
      {
        state: 'fallback',
        reason: 'backend_failed',
        execution: 'normal_permission_policy',
      },
    ]),
    'normal-permission-policy',
  );
});

test('packaged shell probe names the account that ran a Windows command before the marker', () => {
  const script = createPackagedShellProbeScript('MARKER', 'win32');
  assert.match(script, /exit 41/);
  assert.match(script, /USER=' \+ \[Environment\]::UserName \+ \[char\]10 \+ 'MARKER'/);
});

test('packaged shell probe keeps the POSIX command as it was', () => {
  assert.equal(
    createPackagedShellProbeScript('MARKER', 'linux'),
    'if [ -n "$ELECTRON_RUN_AS_NODE" ]; then exit 41; fi; printf MARKER',
  );
});

test('packaged shell output reports the Windows account, the exit code and the marker', () => {
  assert.deepEqual(
    readPackagedShellProbeOutput(
      ['Command: …', 'Exit: 0', 'USER=srt-sandbox', 'MARKER'],
      'MARKER',
      'win32',
    ),
    { account: 'srt-sandbox' },
  );
  assert.deepEqual(
    readPackagedShellProbeOutput(
      ['Command: …', 'Exit: 0', 'USER=John Doe', 'MARKER'],
      'MARKER',
      'win32',
    ),
    { account: 'John Doe' },
  );
  assert.deepEqual(
    readPackagedShellProbeOutput(['Command: …', 'Exit: 0', 'MARKER'], 'MARKER', 'linux'),
    {
      account: undefined,
    },
  );
});

test('packaged shell output rejects a failed, foreign or account-less Windows result', () => {
  assert.equal(
    readPackagedShellProbeOutput(['Exit: 1', 'USER=srt-sandbox', 'MARKER'], 'MARKER', 'win32'),
    undefined,
  );
  assert.equal(
    readPackagedShellProbeOutput(['Exit: 0', 'USER=srt-sandbox', 'OTHER'], 'MARKER', 'win32'),
    undefined,
  );
  assert.equal(readPackagedShellProbeOutput(['Exit: 0', 'MARKER'], 'MARKER', 'win32'), undefined);
  assert.equal(
    readPackagedShellProbeOutput(['Exit: 0', 'USER=', 'MARKER'], 'MARKER', 'win32'),
    undefined,
  );
  assert.equal(
    readPackagedShellProbeOutput(['Exit: 0', 'USER=   ', 'MARKER'], 'MARKER', 'win32'),
    undefined,
  );
});

test('packaged shell proof takes the restricted-user backend from the account when statistics lost the observation', () => {
  assert.equal(
    getPackagedShellProbeAccountBackend({
      platform: 'win32',
      observations: [],
      issues: unavailable,
      account: 'srt-sandbox',
      user: 'runneradmin',
    }),
    'windows-restricted-user',
  );
});

test('packaged shell proof does not take the account as proof without a lost statistics record', () => {
  const proof = {
    platform: 'win32',
    issues: unavailable,
    account: 'srt-sandbox',
    user: 'runneradmin',
  };
  assert.equal(
    getPackagedShellProbeAccountBackend({ ...proof, observations: undefined }),
    undefined,
  );
  assert.equal(
    getPackagedShellProbeAccountBackend({ ...proof, observations: [{ state: 'not_selected' }] }),
    undefined,
  );
  assert.equal(getPackagedShellProbeAccountBackend({ ...proof, issues: [] }), undefined);
  assert.equal(getPackagedShellProbeAccountBackend({ ...proof, platform: 'linux' }), undefined);
});

test('packaged shell proof does not take the launching account, a missing account or an unknown launcher', () => {
  const proof = { platform: 'win32', observations: [], issues: unavailable, user: 'runneradmin' };
  assert.equal(
    getPackagedShellProbeAccountBackend({ ...proof, account: 'runneradmin' }),
    undefined,
  );
  assert.equal(
    getPackagedShellProbeAccountBackend({ ...proof, account: 'RunnerAdmin' }),
    undefined,
  );
  assert.equal(getPackagedShellProbeAccountBackend({ ...proof, account: undefined }), undefined);
  assert.equal(
    getPackagedShellProbeAccountBackend({ ...proof, account: 'srt-sandbox', user: undefined }),
    undefined,
  );
});
