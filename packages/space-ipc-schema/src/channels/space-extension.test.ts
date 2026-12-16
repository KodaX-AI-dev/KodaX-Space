import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  spaceExtensionManifestSchema,
  spaceExtensionSchema,
  spaceExtensionsUiCatalogChannel,
  spaceExtensionsSkillStatusChannel,
  spaceExtensionsSendSkillChannel,
  spaceExtensionsInspectChannel,
} from './space-extension.js';

test('Skill send accepts only the original scope, draft, exact text and operation', () => {
  const { input, output } = spaceExtensionsSendSkillChannel;
  const request = {
    sessionId: 'one',
    surface: 'code',
    projectRoot: '/repo',
    draftId: crypto.randomUUID(),
    operationId: 'one-2',
    text: '/review\n!expense-query  ',
  };
  assert.deepEqual(input.parse(request), request);
  for (const patch of [
    { target: {} },
    { evidence: 'proof' },
    { leases: {} },
    { prompt: 'more' },
    { policy: {} },
    { artifacts: [] },
    { queueMode: 'interrupt' },
    { draftId: '' },
    { operationId: undefined },
    { operationId: 'a/b' },
    { text: ' \n' },
    { text: 'x'.repeat(1_048_577) },
  ])
    assert.equal(input.safeParse({ ...request, ...patch }).success, false);
  assert.ok(output.safeParse({ state: 'accepted', runId: 'run' }).success);
  assert.equal(output.safeParse({ state: 'accepted' }).success, false);
  assert.equal(output.safeParse({ state: 'unknown', evidence: 'proof' }).success, false);
});

test('skill status accepts only session scope, never target overrides or Host secrets', () => {
  const { input, output } = spaceExtensionsSkillStatusChannel;
  const scope = { sessionId: 'one', projectRoot: '/repo', surface: 'code' };
  const target = { kind: 'skill', key: 'expense-query', provider: 'org.finance' };
  const row = { installationId: 'aa9ce04d-8853-4d7c-974c-65f9f29bd717', commandId: 'expense' };
  assert.deepEqual(input.parse(scope), scope);
  for (const extra of [{ target }, { evidence: 'forged' }, { policy: 'allow' }])
    assert.equal(input.safeParse({ ...scope, ...extra }).success, false);
  const accepts = (status: unknown) => output.safeParse({ bindings: [{ ...row, status }] }).success;
  const ready = { state: 'ready', target, expiresAt: 5000 };
  assert.ok(accepts(ready));
  assert.ok(accepts({ state: 'blocked' }));
  assert.equal(accepts({ state: 'ready' }), false);
  assert.equal(accepts({ ...ready, evidence: 'secret' }), false);
  assert.equal(accepts({ state: 'blocked', target }), false);
});

test('a standalone Partner UI package declares only the supported host contract', () => {
  const manifest = spaceExtensionManifestSchema.parse({
    formatVersion: 1,
    hostApiVersion: 1,
    id: 'kodax.partner-library',
    name: 'Partner 插件库',
    description: '专家和连接器',
    version: '0.1.0',
    ui: { entry: 'ui/index.html', sha256: 'a'.repeat(64) },
  });
  assert.equal(manifest.id, 'kodax.partner-library');
  assert.deepEqual(manifest.experts, []);
  assert.deepEqual(manifest.connectors, []);
  assert.equal(manifest.ui.entry, 'ui/index.html');
});

test('expert identities must be unique within one extension package', () => {
  const expert = { id: 'mentor', revision: 1, name: '导师', description: '', prompt: '帮助写作' };
  const input = {
    formatVersion: 1,
    hostApiVersion: 1,
    id: 'partner-library',
    name: '插件',
    description: '',
    version: '1.0.0',
    ui: { entry: 'ui/index.html', sha256: 'a'.repeat(64) },
    experts: [expert, { ...expert, revision: 2 }],
  };
  assert.equal(spaceExtensionManifestSchema.safeParse(input).success, false);
});

test('a package cannot claim the host-owned user expert namespace', () => {
  const input = {
    formatVersion: 1,
    hostApiVersion: 1,
    id: 'partner-library',
    name: '插件',
    description: '',
    version: '1.0.0',
    ui: { entry: 'ui/index.html', sha256: 'a'.repeat(64) },
    experts: [{ id: 'user.abc', revision: 1, name: '导师', description: '', prompt: '帮助写作' }],
  };
  assert.equal(spaceExtensionManifestSchema.safeParse(input).success, false);
});

test('expert catalog taxonomy requires host API v2 while legacy v1 packages stay valid', () => {
  const manifest = {
    formatVersion: 1 as const,
    hostApiVersion: 2,
    id: 'partner-library',
    name: '插件',
    description: '',
    version: '0.7.0',
    ui: { entry: 'ui/index.html' as const, sha256: 'a'.repeat(64) },
    experts: [
      {
        id: 'writer',
        revision: 1,
        name: '写作导师',
        description: '',
        prompt: '帮助写作',
        expertType: 'role',
        category: '内容创作',
        listingType: 'expert',
      },
    ],
  };
  assert.equal(spaceExtensionManifestSchema.safeParse(manifest).success, true);
  assert.equal(
    spaceExtensionManifestSchema.safeParse({ ...manifest, hostApiVersion: 1 }).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse({ ...manifest, hostApiVersion: 3 }).success,
    true,
  );
});

test('platform capability guides require host API v3 and reference same-package connectors', () => {
  const manifest = {
    formatVersion: 1 as const,
    hostApiVersion: 3,
    id: 'partner-library',
    name: '插件',
    description: '',
    version: '0.8.0',
    ui: { entry: 'ui/index.html' as const, sha256: 'a'.repeat(64) },
    experts: [
      {
        id: 'feishu-office-suite',
        revision: 1,
        name: '飞书办公套件专家',
        description: '',
        prompt: '协助用户在飞书中工作。',
        expertType: 'platform' as const,
        capabilityGuide: {
          groups: [
            {
              id: 'base',
              label: '多维表格',
              actions: [
                {
                  id: 'create-base',
                  label: '新建多维表格',
                  requiredConnectorIds: ['feishu-docs'],
                  promptTemplate: '请新建一个飞书多维表格。',
                },
              ],
            },
          ],
        },
      },
    ],
    connectors: [
      {
        id: 'feishu-docs',
        adapter: 'feishu-cli' as const,
        name: '飞书',
        description: '飞书官方 CLI 连接器。',
      },
    ],
  };
  assert.equal(spaceExtensionManifestSchema.safeParse(manifest).success, true);
  assert.equal(
    spaceExtensionManifestSchema.safeParse({ ...manifest, hostApiVersion: 2 }).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse({
      ...manifest,
      experts: [
        {
          ...manifest.experts[0],
          capabilityGuide: {
            groups: [
              {
                ...manifest.experts[0].capabilityGuide.groups[0],
                actions: [
                  {
                    ...manifest.experts[0].capabilityGuide.groups[0].actions[0],
                    requiredConnectorIds: ['missing-connector'],
                  },
                ],
              },
            ],
          },
        },
      ],
    }).success,
    false,
  );
});

test('host API v4 admits only the explicit Partner native-document delivery capability', () => {
  const manifest = {
    formatVersion: 1 as const,
    hostApiVersion: 4,
    id: 'partner-library',
    name: '插件',
    description: '',
    version: '0.9.0',
    ui: { entry: 'ui/index.html' as const, sha256: 'a'.repeat(64) },
    requiredHostCapabilities: ['partnerNativeDocumentDeliveryV1'],
  };
  assert.deepEqual(spaceExtensionManifestSchema.parse(manifest).requiredHostCapabilities, [
    'partnerNativeDocumentDeliveryV1',
  ]);
  assert.equal(
    spaceExtensionManifestSchema.safeParse({ ...manifest, hostApiVersion: 3 }).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse({
      ...manifest,
      requiredHostCapabilities: ['unknownCapability'],
    }).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse({
      ...manifest,
      requiredHostCapabilities: [
        'partnerNativeDocumentDeliveryV1',
        'partnerNativeDocumentDeliveryV1',
      ],
    }).success,
    false,
  );
});

test('expert workflows and retired presets require an explicit compatible host capability', () => {
  const manifest = {
    formatVersion: 1,
    hostApiVersion: 4,
    id: 'library',
    name: 'Library',
    description: '',
    version: '1.0.0',
    ui: { entry: 'ui/index.html', sha256: 'a'.repeat(64) },
  };
  const expert = {
    id: 'research',
    revision: 1,
    name: 'Research',
    description: '',
    prompt: 'Research',
  };
  const workflow = {
    inputs: ['Question'],
    deliverables: ['Report'],
    qualityChecks: ['Evidence'],
    connectorNeeds: [],
  };
  for (const fields of [{ retired: true }, { workflow }]) {
    const input = { ...manifest, experts: [{ ...expert, ...fields }] };
    assert.equal(spaceExtensionManifestSchema.safeParse(input).success, false);
    const compatible = { ...input, requiredHostCapabilities: ['partnerExpertWorkflowsV1'] };
    assert.equal(spaceExtensionManifestSchema.safeParse(compatible).success, true);
    assert.equal(
      spaceExtensionManifestSchema.safeParse({ ...compatible, hostApiVersion: 3 }).success,
      false,
    );
  }
});

function validV5Manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    formatVersion: 1,
    hostApiVersion: 5,
    id: 'kodax.office-essentials',
    name: 'Office Essentials',
    description: '办公快捷操作',
    version: '0.1.0',
    requiredHostCapabilities: ['spaceUiQuickActionsV1'],
    commands: [
      {
        id: 'weekly-report',
        title: '生成周报',
        description: '整理本周工作成果与下周计划',
        icon: 'clipboard-list',
        action: {
          type: 'composer.insertText',
          text: '请帮我整理本周周报：\n',
        },
      },
      {
        id: 'translate-en',
        title: '翻译成英文',
        icon: 'languages',
        surfaces: ['code', 'partner'],
        action: {
          type: 'composer.insertText',
          text: '请翻译成自然英文：\n',
        },
      },
    ],
    contributes: {
      composerQuickActions: [{ command: 'weekly-report' }, { command: 'translate-en' }],
      composerMenus: [
        {
          id: 'office-writing',
          title: '办公助手',
          commands: ['weekly-report', 'translate-en'],
        },
      ],
      commandPalette: [{ command: 'weekly-report' }],
    },
    ...overrides,
  };
}

test('host API v5 accepts pure declarative quick-action manifests without UI or Partner fields', () => {
  const parsed = spaceExtensionManifestSchema.parse(validV5Manifest());
  assert.equal(parsed.hostApiVersion, 5);
  assert.equal(parsed.ui, undefined);
  assert.equal(parsed.commands.length, 2);
  assert.equal(parsed.contributes.composerQuickActions.length, 2);
  assert.equal(parsed.contributes.composerMenus.length, 1);
  assert.equal(parsed.contributes.commandPalette.length, 1);
  assert.deepEqual(parsed.experts, []);
  assert.deepEqual(parsed.connectors, []);
});

test('host API v5 forbids ui, experts, connectors, empty commands, and missing capability', () => {
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({ ui: { entry: 'ui/index.html', sha256: 'a'.repeat(64) } }),
    ).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        experts: [{ id: 'mentor', revision: 1, name: '导师', description: '', prompt: '写文案' }],
      }),
    ).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        connectors: [{ id: 'feishu-docs', adapter: 'feishu-cli', name: '飞书', description: '' }],
      }),
    ).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        commands: [],
        contributes: { composerQuickActions: [], composerMenus: [], commandPalette: [] },
      }),
    ).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse(validV5Manifest({ requiredHostCapabilities: [] }))
      .success,
    false,
  );
});

test('legacy v1-v4 manifests reject commands, contributes, spaceUiQuickActionsV1, and missing ui', () => {
  const baseV4 = {
    formatVersion: 1,
    hostApiVersion: 4,
    id: 'partner-library',
    name: 'Partner',
    description: '',
    version: '1.0.0',
    ui: { entry: 'ui/index.html', sha256: 'a'.repeat(64) },
  };
  assert.equal(
    spaceExtensionManifestSchema.safeParse({
      ...baseV4,
      ui: undefined,
    }).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse({
      ...baseV4,
      requiredHostCapabilities: ['spaceUiQuickActionsV1'],
    }).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse({
      ...baseV4,
      commands: [
        {
          id: 'sum',
          title: '总结',
          action: { type: 'composer.insertText', text: '总结一下' },
        },
      ],
    }).success,
    false,
  );
});

test('v5 manifests reject duplicate command/menu IDs, duplicate refs, unknown refs, bad icons, and slash/bang prefixes', () => {
  const cmdA = {
    id: 'dup',
    title: 'A',
    action: { type: 'composer.insertText', text: 'hello' },
  };
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        commands: [cmdA, { ...cmdA, title: 'B' }],
        contributes: { composerQuickActions: [{ command: 'dup' }] },
      }),
    ).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        contributes: {
          composerMenus: [
            { id: 'same-menu', title: 'M1', commands: ['weekly-report'] },
            { id: 'same-menu', title: 'M2', commands: ['translate-en'] },
          ],
        },
      }),
    ).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        contributes: {
          composerQuickActions: [{ command: 'weekly-report' }, { command: 'weekly-report' }],
        },
      }),
    ).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        contributes: {
          composerMenus: [
            { id: 'm1', title: 'M1', commands: ['weekly-report', 'weekly-report'] },
          ],
        },
      }),
    ).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        contributes: { commandPalette: [{ command: 'missing-cmd' }] },
      }),
    ).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        commands: [
          {
            id: 'bad-icon',
            title: 'Bad',
            icon: '<svg></svg>',
            action: { type: 'composer.insertText', text: 'ok' },
          },
        ],
        contributes: {},
      }),
    ).success,
    false,
  );
  for (const forbidden of ['/compact', '  /review now', '!rm -rf /', '\n!ls']) {
    assert.equal(
      spaceExtensionManifestSchema.safeParse(
        validV5Manifest({
          commands: [
            {
              id: 'bad-prefix',
              title: 'Bad',
              action: { type: 'composer.insertText', text: forbidden },
            },
          ],
          contributes: {},
        }),
      ).success,
      false,
      `expected prefix rejection for ${JSON.stringify(forbidden)}`,
    );
  }
  // > 2000 chars rejected
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        commands: [
          {
            id: 'too-long',
            title: 'Long',
            action: { type: 'composer.insertText', text: 'a'.repeat(2001) },
          },
        ],
        contributes: {},
      }),
    ).success,
    false,
  );
  // <= 2000 chars but > 6144 UTF-8 bytes (4-byte emoji × 1537 = 6148 bytes) rejected
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        commands: [
          {
            id: 'too-many-bytes',
            title: 'Bytes',
            action: { type: 'composer.insertText', text: '😀'.repeat(1537) },
          },
        ],
        contributes: {},
      }),
    ).success,
    false,
  );
});

test('v6 accepts mixed actions only with both capabilities and an exact Skill target', () => {
  const target = { kind: 'skill', provider: 'org.example.finance', key: 'Expense-query' };
  const action = { type: 'composer.prepareSkill', target, text: '查询本月报销进度' };
  const expense = { id: 'expense', title: '用报销助手查询', action };
  const template = {
    id: 'checklist',
    title: '填入报销清单模板',
    action: { type: 'composer.insertText', text: '请整理报销所需材料。' },
  };
  const manifest = {
    formatVersion: 1,
    hostApiVersion: 6,
    id: 'org.example.finance-actions',
    name: '财务助手',
    version: '1.0.0',
    requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceSkillDraftV1'],
    commands: [template, expense],
    contributes: { composerQuickActions: [{ command: 'expense' }] },
  };
  assert.deepEqual(spaceExtensionManifestSchema.parse(manifest).commands, manifest.commands);
  const invalid = [
    { requiredHostCapabilities: ['spaceUiQuickActionsV1'] },
    { requiredHostCapabilities: ['spaceSkillDraftV1'] },
    { commands: [template], contributes: {} },
    { contributes: { commandPalette: [{ command: 'expense' }, { command: 'expense' }] } },
    { contributes: { commandPalette: [{ command: 'missing' }] } },
    { commands: [expense, expense] },
    { ui: { entry: 'ui/index.html', sha256: 'a'.repeat(64) } },
    { commands: [{ ...expense, action: { ...action, text: 'a'.repeat(2001) } }] },
    { commands: [{ ...expense, action: { ...action, autoRun: true } }] },
  ];
  for (const fields of invalid) {
    assert.equal(spaceExtensionManifestSchema.safeParse({ ...manifest, ...fields }).success, false);
  }
  for (const fields of [
    { kind: 'tool' },
    { provider: '' },
    { provider: 'A' },
    { provider: 'a'.repeat(129) },
    { key: '' },
    { key: 'space key' },
    { key: 'bad\u0000' },
    { key: 'a'.repeat(129) },
    { url: 'https://example.com' },
  ]) {
    const commands = [{ ...expense, action: { ...action, target: { ...target, ...fields } } }];
    assert.equal(spaceExtensionManifestSchema.safeParse({ ...manifest, commands }).success, false);
  }
  for (const fields of [
    { commands: [expense], contributes: {} },
    { requiredHostCapabilities: manifest.requiredHostCapabilities },
    { description: undefined },
  ]) {
    assert.equal(spaceExtensionManifestSchema.safeParse(validV5Manifest(fields)).success, false);
  }
});

test('spaceExtensionSchema carries installationId, status, source, hasView, commandCount, and firstInstalledAt', () => {
  const parsed = spaceExtensionSchema.parse({
    installationId: '11111111-1111-4111-8111-111111111111',
    id: 'kodax.office-essentials',
    name: 'Office Essentials',
    description: '办公快捷操作',
    version: '0.1.0',
    enabled: true,
    status: 'active',
    source: 'user',
    firstInstalledAt: 1000,
    installedAt: 2000,
    hasView: false,
    commandCount: 7,
    expertCount: 0,
    connectorCount: 0,
  });
  assert.equal(parsed.status, 'active');
  assert.equal(parsed.installationId, '11111111-1111-4111-8111-111111111111');
  assert.equal(spaceExtensionsUiCatalogChannel.name, 'space.extensions.uiCatalog');
  assert.equal(spaceExtensionsInspectChannel.name, 'space.extensions.inspect');
});
