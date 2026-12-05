import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isSpaceControlToolExposureEnabled,
  makeSpaceControlInspectHandler,
  SPACE_CONTROL_APPLY_TOOL,
  SPACE_CONTROL_INSPECT_TOOL,
} from '../space-control/tools.js';
import { kodaxHost } from '../kodax/host.js';
import type { ManagedSession } from '../kodax/session-adapter.js';
import { withSessionRunContext } from '../kodax/session-run-context.js';
import {
  getSpaceActionDescriptor,
  listSpaceActionDescriptors,
  validateSpaceActionArgs,
  type SpaceActionDescriptor,
} from '../space-control/catalog.js';
import { SPACE_CONTROL_INVENTORY } from '../space-control/classification.js';

test('space action catalog filters by product surface and validates bounded values', () => {
  const partnerIds = listSpaceActionDescriptors(undefined, 'partner').map((item) => item.id);
  assert.ok(partnerIds.includes('ui.theme.set'));
  assert.ok(!partnerIds.includes('ui.taskDock.setOpen'));
  assert.equal(
    validateSpaceActionArgs(getSpaceActionDescriptor('ui.theme.set'), { value: 'dark' }),
    true,
  );
  assert.equal(
    validateSpaceActionArgs(getSpaceActionDescriptor('ui.theme.set'), { value: 'neon' }),
    false,
  );
  assert.equal(
    validateSpaceActionArgs(getSpaceActionDescriptor('ui.leftSidebar.setOpen'), { value: true }),
    true,
  );
  assert.equal(
    validateSpaceActionArgs(getSpaceActionDescriptor('settings.reasoningMode.setDefault'), {
      value: 'xhigh',
    }),
    true,
  );
  assert.equal(
    validateSpaceActionArgs(getSpaceActionDescriptor('settings.reasoningMode.setDefault'), {
      value: 'deep',
    }),
    true,
  );
  assert.equal(
    validateSpaceActionArgs(getSpaceActionDescriptor('settings.reasoningMode.setDefault'), {
      value: 'ultra',
    }),
    true,
  );
  assert.equal(
    validateSpaceActionArgs(getSpaceActionDescriptor('settings.reasoningMode.setDefault'), {
      value: '../unsafe',
    }),
    false,
  );
});

test('string action validation is owned by its descriptor instead of the catalog dispatcher', () => {
  const descriptor: SpaceActionDescriptor = {
    ...getSpaceActionDescriptor('settings.reasoningMode.setDefault'),
    validateValue: (value) => value === 'provider-native',
  };

  assert.equal(validateSpaceActionArgs(descriptor, { value: 'provider-native' }), true);
  assert.equal(validateSpaceActionArgs(descriptor, { value: 'xhigh' }), false);
});

test('space control rollout gate is explicit and defaults on', () => {
  assert.equal(isSpaceControlToolExposureEnabled({}), true);
  assert.equal(isSpaceControlToolExposureEnabled({ SPACE_DISABLE_SPACE_CONTROL: '0' }), true);
  assert.equal(isSpaceControlToolExposureEnabled({ SPACE_DISABLE_SPACE_CONTROL: '1' }), false);
});

test('space control tools declare SDK safety metadata', () => {
  assert.equal(SPACE_CONTROL_INSPECT_TOOL.name, 'space_control_inspect');
  assert.equal(SPACE_CONTROL_APPLY_TOOL.name, 'space_control_apply');
  assert.equal(SPACE_CONTROL_INSPECT_TOOL.sideEffect, 'readonly');
  assert.equal(SPACE_CONTROL_INSPECT_TOOL.toClassifierInput(), '');
  assert.equal(SPACE_CONTROL_APPLY_TOOL.sideEffect, 'mutates-state');
  assert.equal(
    SPACE_CONTROL_APPLY_TOOL.toClassifierInput({
      actionId: 'ui.theme.set',
      args: { value: 'dark' },
    }),
    'SpaceControl ui.theme.set=dark',
  );
});

test('space control keeps the run-owned permission mode after the Session setting changes', async () => {
  kodaxHost.setFactory(
    (opts): ManagedSession => ({
      sessionId: opts.sessionId,
      projectRoot: opts.projectRoot,
      provider: opts.provider,
      reasoningMode: opts.reasoningMode,
      permissionMode: opts.permissionMode,
      agentMode: opts.agentMode ?? 'ama',
      surface: opts.surface ?? 'code',
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      title: undefined,
      isRunning: () => false,
      send: async () => ({ accepted: true, queued: false }),
      cancel: async () => {},
      dispose: async () => {},
    }),
  );
  try {
    const { sessionId } = kodaxHost.createSession({
      projectRoot: '/space-control-run',
      provider: 'anthropic',
      permissionMode: 'plan',
    });
    assert.equal(kodaxHost.setPermissionMode(sessionId, 'accept-edits'), true);

    const response = await withSessionRunContext(
      {
        sessionId,
        surface: 'code',
        projectRoot: '/space-control-run',
        permissionMode: 'plan',
      },
      () =>
        makeSpaceControlInspectHandler()({
          actionId: 'settings.reasoningMode.setDefault',
          args: { value: 'deep' },
        }),
    );
    const parsed = JSON.parse(response) as {
      actions: Array<{ id: string; reasonCode?: string }>;
    };
    assert.equal(parsed.actions[0]?.id, 'settings.reasoningMode.setDefault');
    assert.equal(parsed.actions[0]?.reasonCode, 'plan-mode-denied');
  } finally {
    await kodaxHost.disposeAll();
    kodaxHost.setFactory(null);
  }
});

test('control inventory is unique, fully classified, and maps every visible action', () => {
  const ids = SPACE_CONTROL_INVENTORY.map((entry) => entry.controlId);
  assert.equal(new Set(ids).size, ids.length);
  for (const entry of SPACE_CONTROL_INVENTORY) {
    const prefix =
      entry.area === 'command-palette'
        ? 'commandPalette'
        : entry.area === 'local-slash'
          ? 'slash'
          : entry.area;
    assert.ok(entry.controlId.startsWith(`${prefix}.`));
    if (entry.classification === 'llm-visible') assert.ok(entry.actionId);
    else assert.ok(entry.reasonCode);
  }
  const visibleActions = new Set(
    SPACE_CONTROL_INVENTORY.flatMap((entry) =>
      entry.classification === 'llm-visible' && entry.actionId ? [entry.actionId] : [],
    ),
  );
  assert.deepEqual(
    [...visibleActions].sort(),
    [
      'settings.reasoningMode.setDefault',
      'ui.language.set',
      'ui.leftSidebar.setOpen',
      'ui.settings.open',
      'ui.surface.set',
      'ui.taskDock.setOpen',
      'ui.taskDock.widthMode.set',
      'ui.theme.set',
    ].sort(),
  );
});
