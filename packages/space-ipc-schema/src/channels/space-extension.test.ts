import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SPACE_EXTENSION_BRAND_IMAGE_PATH,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_DIMENSION,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_PIXELS,
  getDeclaredBrandImage,
  serializeExtensionManifest,
  spaceExtensionArchiveInspectionSchema,
  spaceExtensionManifestSchema,
  spaceExtensionSchema,
  spaceExtensionUiCatalogEntrySchema,
  spaceExtensionsUiCatalogChannel,
  spaceExtensionsSkillStatusChannel,
  spaceExtensionsSendSkillChannel,
  spaceExtensionsInspectChannel,
  extensionHomePrefsGetChannel,
  extensionHomePrefsSetChannel,
  extensionHomePrefsResetDefaultChannel,
  extensionHomePrefsUpdateChannel,
  extensionHomePrefsSetMinimalModeChannel,
  extensionHomePrefsChangedChannel,
  spaceExtensionHiddenEntrySchema,
  spaceExtensionSurfaceHomePrefsSchema,
  extensionMenuContextUpdateChannel,
  extensionMenuDispatchChannel,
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

function validV7Manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    formatVersion: 1,
    hostApiVersion: 7,
    id: 'example.sales',
    name: '销售助手',
    version: '1.0.0',
    requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceHomeV1'],
    commands: [
      {
        id: 'follow-up',
        title: '客户跟进',
        description: '从沟通记录提取需求与下一步',
        icon: 'clipboard-list',
        action: {
          type: 'composer.insertText',
          text: '请把以下沟通记录整理成需求、风险和下一步行动。\n',
        },
      },
    ],
    contributes: {
      homeSections: [{ id: 'leads', title: '销售工作', commands: ['follow-up'] }],
    },
    ...overrides,
  };
}

test('host API v7 accepts homeSections packs, optional description, mixed v5/v6 contributions, and serializes strictly', () => {
  const parsed = spaceExtensionManifestSchema.parse(validV7Manifest());
  assert.equal(parsed.hostApiVersion, 7);
  assert.equal(parsed.description, '');
  assert.equal(parsed.contributes.homeSections?.length, 1);
  assert.equal(parsed.contributes.homeSections?.[0]?.id, 'leads');

  const serializedV7 = serializeExtensionManifest(parsed);
  assert.equal('ui' in serializedV7, false);
  assert.equal('experts' in serializedV7, false);
  assert.equal('connectors' in serializedV7, false);
  assert.deepEqual(
    (serializedV7.contributes as { homeSections?: unknown }).homeSections,
    parsed.contributes.homeSections,
  );

  // v5 serialization MUST NOT emit homeSections key
  const parsedV5 = spaceExtensionManifestSchema.parse(validV5Manifest());
  const serializedV5 = serializeExtensionManifest(parsedV5);
  assert.equal('homeSections' in (serializedV5.contributes as Record<string, unknown>), false);

  // v7 may coexist with composerQuickActions, composerMenus, commandPalette, and composer.prepareSkill
  const mixed = spaceExtensionManifestSchema.parse(
    validV7Manifest({
      description: '销售与财务快捷卡片',
      requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceHomeV1', 'spaceSkillDraftV1'],
      commands: [
        {
          id: 'follow-up',
          title: '客户跟进',
          surfaces: ['partner'],
          action: { type: 'composer.insertText', text: '跟进模板\n第二行' },
        },
        {
          id: 'check-quote',
          title: '核对报价',
          surfaces: ['code', 'partner'],
          action: {
            type: 'composer.prepareSkill',
            target: { kind: 'skill', provider: 'org.example.sales', key: 'quote-check' },
            text: '核对当前报价单',
          },
        },
      ],
      contributes: {
        composerQuickActions: [{ command: 'follow-up', surfaces: ['partner'] }],
        composerMenus: [{ id: 'sales-menu', title: '销售菜单', commands: ['check-quote'] }],
        commandPalette: [{ command: 'check-quote' }],
        homeSections: [
          {
            id: 'partner-leads',
            title: '客户跟进',
            surfaces: ['partner'],
            commands: ['follow-up', 'check-quote'],
          },
          {
            id: 'code-tools',
            title: '研发支持',
            surfaces: ['code'],
            commands: ['check-quote'],
          },
        ],
      },
    }),
  );
  assert.equal(mixed.contributes.homeSections?.length, 2);
});

test('host API v7 enforces exact capabilities, unimplemented-declaration rejection, and forbids v5/v6 homeSections', () => {
  const invalidCases: Array<[string, Record<string, unknown>]> = [
    ['missing spaceHomeV1', { requiredHostCapabilities: ['spaceUiQuickActionsV1'] }],
    ['missing spaceUiQuickActionsV1', { requiredHostCapabilities: ['spaceHomeV1'] }],
    [
      'false claim spaceSkillDraftV1 without prepareSkill',
      { requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceHomeV1', 'spaceSkillDraftV1'] },
    ],
    [
      'false claim spaceApplicationMenuV1 without applicationMenus',
      {
        requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceHomeV1', 'spaceApplicationMenuV1'],
      },
    ],
    [
      'partner capability forbidden on v7',
      {
        requiredHostCapabilities: [
          'spaceUiQuickActionsV1',
          'spaceHomeV1',
          'partnerNativeDocumentDeliveryV1',
        ],
      },
    ],
    [
      'duplicate capability',
      { requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceHomeV1', 'spaceHomeV1'] },
    ],
    [
      'missing v7 contribution (only v5 contributes)',
      {
        requiredHostCapabilities: ['spaceUiQuickActionsV1'],
        contributes: { composerQuickActions: [{ command: 'follow-up' }] },
      },
    ],
    [
      'zero-command pack without homeLayouts rejected',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: { homeSections: [] },
      },
    ],
    [
      'applicationMenus without spaceApplicationMenuV1 rejected',
      {
        contributes: {
          homeSections: [{ id: 'leads', title: '销售工作', commands: ['follow-up'] }],
          applicationMenus: [{ id: 'm1', title: 'M1', commands: ['follow-up'] }],
        },
      },
    ],
    ['ui forbidden on v7', { ui: { entry: 'ui/index.html', sha256: 'a'.repeat(64) } }],
    [
      'experts forbidden on v7',
      { experts: [{ id: 'e1', revision: 1, name: 'E', description: '', prompt: 'hi' }] },
    ],
    [
      'connectors forbidden on v7',
      { connectors: [{ id: 'c1', adapter: 'feishu-cli', name: 'C', description: '' }] },
    ],
    ['unknown top-level field rejected', { extraField: true }],
  ];

  for (const [label, patch] of invalidCases) {
    assert.equal(
      spaceExtensionManifestSchema.safeParse(validV7Manifest(patch)).success,
      false,
      `expected rejection for: ${label}`,
    );
  }

  // v5 and v6 MUST reject homeSections (even empty array) and spaceHomeV1
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        contributes: {
          composerQuickActions: [{ command: 'weekly-report' }],
          homeSections: [],
        },
      }),
    ).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceHomeV1'],
      }),
    ).success,
    false,
  );
});

test('host API v7 validates homeSections capacity, uniqueness, surface intersection, reachability, and control/bidi chars', () => {
  const makeCommands = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      id: `cmd-${i}`,
      title: `命令 ${i}`,
      action: { type: 'composer.insertText', text: `模板 ${i}` },
    }));

  // 5 homeSections rejected (max 4)
  const fiveCmds = makeCommands(5);
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV7Manifest({
        commands: fiveCmds,
        contributes: {
          homeSections: fiveCmds.map((c, i) => ({
            id: `sec-${i}`,
            title: `分组 ${i}`,
            commands: [c.id],
          })),
        },
      }),
    ).success,
    false,
  );

  // 9 commands in one homeSection rejected (max 8)
  const nineCmds = makeCommands(9);
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV7Manifest({
        commands: nineCmds,
        contributes: {
          homeSections: [
            { id: 'too-many', title: '超限分组', commands: nineCmds.map((c) => c.id) },
          ],
        },
      }),
    ).success,
    false,
  );

  // Duplicate homeSection IDs rejected
  const twoCmds = makeCommands(2);
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV7Manifest({
        commands: twoCmds,
        contributes: {
          homeSections: [
            { id: 'dup', title: '分组一', commands: ['cmd-0'] },
            { id: 'dup', title: '分组二', commands: ['cmd-1'] },
          ],
        },
      }),
    ).success,
    false,
  );

  // Duplicate command within same homeSection rejected
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV7Manifest({
        contributes: {
          homeSections: [{ id: 'leads', title: '销售', commands: ['follow-up', 'follow-up'] }],
        },
      }),
    ).success,
    false,
  );

  // Same command referenced twice across homeSections on overlapping surface rejected
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV7Manifest({
        contributes: {
          homeSections: [
            { id: 'sec-a', title: '分组 A', surfaces: ['code', 'partner'], commands: ['follow-up'] },
            { id: 'sec-b', title: '分组 B', surfaces: ['partner'], commands: ['follow-up'] },
          ],
        },
      }),
    ).success,
    false,
  );

  // Same command in two homeSections with DISJOINT surfaces is ALLOWED
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV7Manifest({
        contributes: {
          homeSections: [
            { id: 'sec-code', title: '研发卡片', surfaces: ['code'], commands: ['follow-up'] },
            { id: 'sec-partner', title: '办公卡片', surfaces: ['partner'], commands: ['follow-up'] },
          ],
        },
      }),
    ).success,
    true,
  );

  // Empty surface intersection between command and homeSection rejected
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV7Manifest({
        commands: [
          {
            id: 'partner-only',
            title: '仅 Partner',
            surfaces: ['partner'],
            action: { type: 'composer.insertText', text: 'hello' },
          },
        ],
        contributes: {
          homeSections: [
            { id: 'code-sec', title: '仅 Coder', surfaces: ['code'], commands: ['partner-only'] },
          ],
        },
      }),
    ).success,
    false,
  );

  // Unreachable command rejected
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV7Manifest({
        commands: twoCmds,
        contributes: {
          homeSections: [{ id: 'only-zero', title: '仅引用一个', commands: ['cmd-0'] }],
        },
      }),
    ).success,
    false,
  );

  // Title length > 32 rejected
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV7Manifest({
        contributes: {
          homeSections: [{ id: 'long', title: '字'.repeat(33), commands: ['follow-up'] }],
        },
      }),
    ).success,
    false,
  );

  // Control characters and BiDi override characters rejected in display fields
  for (const badText of ['销售\u0007助手', '销售\n换行', '销售\u202E伪装', '销售\u2066隔离']) {
    assert.equal(
      spaceExtensionManifestSchema.safeParse(
        validV7Manifest({
          contributes: {
            homeSections: [{ id: 'leads', title: badText, commands: ['follow-up'] }],
          },
        }),
      ).success,
      false,
      `expected rejection for homeSection title ${JSON.stringify(badText)}`,
    );
    assert.equal(
      spaceExtensionManifestSchema.safeParse(validV7Manifest({ name: badText })).success,
      false,
      `expected rejection for manifest name ${JSON.stringify(badText)}`,
    );
  }

  // Template text allows newlines, rejects BiDi override and NUL
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV7Manifest({
        commands: [
          {
            id: 'follow-up',
            title: '客户跟进',
            action: { type: 'composer.insertText', text: '第一行\n第二行\u202E' },
          },
        ],
      }),
    ).success,
    false,
  );
});

test('host API v7 accepts zero-command homeLayouts packs and combined homeSections + homeLayouts packs, serializing strictly', () => {
  // Zero-command brand/layout pack: commands = [], only spaceHomeV1 required (NOT spaceUiQuickActionsV1)
  const brandOnly = spaceExtensionManifestSchema.parse({
    formatVersion: 1,
    hostApiVersion: 7,
    id: 'example.brand-home',
    name: '办公品牌首页',
    version: '1.0.0',
    requiredHostCapabilities: ['spaceHomeV1'],
    commands: [],
    contributes: {
      homeLayouts: [
        {
          id: 'office-centered',
          title: '办公居中首页',
          layout: 'centered',
          hero: {
            title: '欢迎使用办公工作台',
            description: '专注文档、汇报与协作',
          },
          sections: ['hero', 'composer', 'sharedCards', 'builtIn'],
          surfaces: ['partner'],
        },
        {
          id: 'dev-compact',
          title: '紧凑研发首页',
          layout: 'compact',
          hero: { title: '研发工作台' },
          sections: ['hero', 'composer', 'sharedCards'],
          surfaces: ['code'],
        },
      ],
    },
  });
  assert.equal(brandOnly.commands.length, 0);
  assert.equal(brandOnly.contributes.homeLayouts?.length, 2);

  const serializedBrand = serializeExtensionManifest(brandOnly);
  assert.equal('ui' in serializedBrand, false);
  assert.equal('experts' in serializedBrand, false);
  assert.equal('connectors' in serializedBrand, false);
  assert.deepEqual(
    (serializedBrand.contributes as { homeLayouts?: unknown }).homeLayouts,
    brandOnly.contributes.homeLayouts,
  );
  assert.equal(
    'homeLayouts' in (serializeExtensionManifest(spaceExtensionManifestSchema.parse(validV5Manifest())).contributes as Record<string, unknown>),
    false,
  );

  // Combined homeSections + homeLayouts with featured before and after composer
  const combined = spaceExtensionManifestSchema.parse(
    validV7Manifest({
      contributes: {
        homeSections: [{ id: 'leads', title: '销售工作', commands: ['follow-up'] }],
        homeLayouts: [
          {
            id: 'sales-compact',
            title: '销售工作台',
            layout: 'compact',
            hero: { title: '今天跟进哪位客户？', description: '准备下一次沟通' },
            sections: ['hero', 'featured', 'composer', 'sharedCards', 'builtIn'],
            featured: 'leads',
          },
          {
            id: 'sales-centered',
            title: '销售居中首页',
            layout: 'centered',
            sections: ['composer', 'featured', 'sharedCards'],
            featured: 'leads',
          },
        ],
      },
    }),
  );
  assert.equal(combined.contributes.homeLayouts?.length, 2);
});

test('host API v7 enforces homeLayouts capacity, section ordering, hero/featured pairing, surface coverage, and capability rules', () => {
  const layoutBase = {
    id: 'l1',
    title: '办公首页',
    layout: 'centered' as const,
    sections: ['composer', 'sharedCards'] as const,
  };

  const invalidCases: Array<[string, Record<string, unknown>]> = [
    [
      'zero-command pack falsely claiming spaceUiQuickActionsV1',
      {
        requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceHomeV1'],
        commands: [],
        contributes: { homeLayouts: [layoutBase] },
      },
    ],
    [
      '3 homeLayouts exceeds max 2',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [
            { ...layoutBase, id: 'l1' },
            { ...layoutBase, id: 'l2' },
            { ...layoutBase, id: 'l3' },
          ],
        },
      },
    ],
    [
      'duplicate homeLayout IDs',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [layoutBase, { ...layoutBase, title: '第二个' }],
        },
      },
    ],
    [
      'duplicate section marker',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [{ ...layoutBase, sections: ['composer', 'composer', 'sharedCards'] }],
        },
      },
    ],
    [
      'missing composer',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [{ ...layoutBase, hero: { title: 'Hi' }, sections: ['hero', 'sharedCards'] }],
        },
      },
    ],
    [
      'missing sharedCards',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [{ ...layoutBase, hero: { title: 'Hi' }, sections: ['hero', 'composer'] }],
        },
      },
    ],
    [
      'sharedCards before composer',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [{ ...layoutBase, sections: ['sharedCards', 'composer'] }],
        },
      },
    ],
    [
      'hero not at index 0',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [
            { ...layoutBase, hero: { title: 'Hi' }, sections: ['composer', 'hero', 'sharedCards'] },
          ],
        },
      },
    ],
    [
      'builtIn before composer',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [{ ...layoutBase, sections: ['builtIn', 'composer', 'sharedCards'] }],
        },
      },
    ],
    [
      'hero in sections without hero object',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [{ ...layoutBase, sections: ['hero', 'composer', 'sharedCards'] }],
        },
      },
    ],
    [
      'hero object without hero in sections',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [{ ...layoutBase, hero: { title: 'Hi' }, sections: ['composer', 'sharedCards'] }],
        },
      },
    ],
    [
      'hero title > 64 chars',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [
            { ...layoutBase, hero: { title: 'a'.repeat(65) }, sections: ['hero', 'composer', 'sharedCards'] },
          ],
        },
      },
    ],
    [
      'hero description > 160 chars',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [
            {
              ...layoutBase,
              hero: { title: 'Hi', description: 'b'.repeat(161) },
              sections: ['hero', 'composer', 'sharedCards'],
            },
          ],
        },
      },
    ],
    [
      'hero title contains BiDi override',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [
            { ...layoutBase, hero: { title: 'Hi\u202E' }, sections: ['hero', 'composer', 'sharedCards'] },
          ],
        },
      },
    ],
    [
      'layout title contains control char',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [{ ...layoutBase, title: 'Bad\u0007Title' }],
        },
      },
    ],
    [
      'featured in sections without featured string',
      {
        contributes: {
          homeSections: [{ id: 'leads', title: '销售', commands: ['follow-up'] }],
          homeLayouts: [{ ...layoutBase, sections: ['composer', 'featured', 'sharedCards'] }],
        },
      },
    ],
    [
      'featured string without featured in sections',
      {
        contributes: {
          homeSections: [{ id: 'leads', title: '销售', commands: ['follow-up'] }],
          homeLayouts: [{ ...layoutBase, featured: 'leads', sections: ['composer', 'sharedCards'] }],
        },
      },
    ],
    [
      'featured references nonexistent homeSection',
      {
        contributes: {
          homeSections: [{ id: 'leads', title: '销售', commands: ['follow-up'] }],
          homeLayouts: [
            { ...layoutBase, featured: 'other-pack-section', sections: ['composer', 'featured', 'sharedCards'] },
          ],
        },
      },
    ],
    [
      'featured section only covers partner while layout applies to both surfaces',
      {
        contributes: {
          homeSections: [
            { id: 'leads', title: '销售', surfaces: ['partner'], commands: ['follow-up'] },
          ],
          homeLayouts: [
            {
              ...layoutBase,
              featured: 'leads',
              sections: ['composer', 'featured', 'sharedCards'],
            },
          ],
        },
      },
    ],
    [
      'featured section command only covers partner while section and layout apply to both surfaces',
      {
        commands: [
          {
            id: 'follow-up',
            title: '客户跟进',
            surfaces: ['partner'],
            action: { type: 'composer.insertText', text: '跟进' },
          },
        ],
        contributes: {
          homeSections: [{ id: 'leads', title: '销售', commands: ['follow-up'] }],
          homeLayouts: [
            {
              ...layoutBase,
              featured: 'leads',
              sections: ['composer', 'featured', 'sharedCards'],
            },
          ],
        },
      },
    ],
  ];

  for (const [label, patch] of invalidCases) {
    assert.equal(
      spaceExtensionManifestSchema.safeParse(validV7Manifest(patch)).success,
      false,
      `expected rejection for: ${label}`,
    );
  }

  // v5 MUST reject homeLayouts
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        contributes: {
          composerQuickActions: [{ command: 'weekly-report' }],
          homeLayouts: [layoutBase],
        },
      }),
    ).success,
    false,
  );
});

test('extension.homePrefs IPC channel schemas validate per-surface selections, optimistic revision, and reject arbitrary layout payloads', () => {
  assert.equal(extensionHomePrefsGetChannel.name, 'extension.homePrefs.get');
  assert.equal(extensionHomePrefsSetChannel.name, 'extension.homePrefs.set');
  assert.equal(extensionHomePrefsResetDefaultChannel.name, 'extension.homePrefs.resetDefault');
  assert.equal(extensionHomePrefsChangedChannel.name, 'extension.homePrefs.changed');

  const ref = {
    installationId: '11111111-1111-4111-8111-111111111111',
    extensionId: 'example.brand-home',
    layoutId: 'office-centered',
    manifestSha256: 'a'.repeat(64),
  };

  assert.equal(extensionHomePrefsGetChannel.input.safeParse({}).success, true);
  assert.equal(extensionHomePrefsGetChannel.input.safeParse({ surface: 'partner' }).success, true);
  assert.equal(
    extensionHomePrefsSetChannel.input.safeParse({
      surface: 'partner',
      expectedRevision: 0,
      selectedHomeLayout: ref,
    }).success,
    true,
  );
  // Renderer cannot pass arbitrary layout payload (hero/sections) over IPC
  assert.equal(
    extensionHomePrefsSetChannel.input.safeParse({
      surface: 'partner',
      expectedRevision: 0,
      selectedHomeLayout: { ...ref, hero: { title: 'forged' } },
    }).success,
    false,
  );
  assert.equal(
    extensionHomePrefsResetDefaultChannel.input.safeParse({
      surface: 'code',
      expectedRevision: 2,
    }).success,
    true,
  );
});

test('host API v7 accepts hero.image on homeLayouts, enforces shared declaration across layouts, and validates sanitized brandImageDataUrl', () => {
  assert.equal(SPACE_EXTENSION_BRAND_IMAGE_PATH, 'assets/brand.png');
  assert.equal(SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES, 512 * 1024);
  assert.equal(SPACE_EXTENSION_MAX_BRAND_IMAGE_DIMENSION, 1024);
  assert.equal(SPACE_EXTENSION_MAX_BRAND_IMAGE_PIXELS, 1024 * 1024);

  const shaA = 'a'.repeat(64);
  const shaB = 'b'.repeat(64);

  // Single layout with hero.image + second layout sharing exact same hero.image -> valid
  const sharedBrand = spaceExtensionManifestSchema.parse({
    formatVersion: 1,
    hostApiVersion: 7,
    id: 'example.brand-home',
    name: '企业品牌首页',
    version: '1.0.0',
    requiredHostCapabilities: ['spaceHomeV1'],
    commands: [],
    contributes: {
      homeLayouts: [
        {
          id: 'office-centered',
          title: '办公居中首页',
          layout: 'centered',
          hero: {
            title: '欢迎使用企业工作台',
            description: '离线可用品牌主视觉',
            image: { path: 'assets/brand.png', sha256: shaA },
          },
          sections: ['hero', 'composer', 'sharedCards'],
        },
        {
          id: 'office-compact',
          title: '办公紧凑首页',
          layout: 'compact',
          hero: {
            title: '企业工作台',
            image: { path: 'assets/brand.png', sha256: shaA },
          },
          sections: ['hero', 'composer', 'sharedCards'],
        },
      ],
    },
  });
  assert.deepEqual(getDeclaredBrandImage(sharedBrand), {
    path: 'assets/brand.png',
    sha256: shaA,
  });
  const serialized = serializeExtensionManifest(sharedBrand);
  const serializedLayouts = (
    serialized.contributes as { homeLayouts?: Array<{ hero?: { image?: unknown } }> }
  ).homeLayouts;
  assert.deepEqual(serializedLayouts?.[0]?.hero?.image, {
    path: 'assets/brand.png',
    sha256: shaA,
  });

  // One layout declares hero.image and another layout omits hero.image -> valid
  const mixedBrand = spaceExtensionManifestSchema.parse({
    formatVersion: 1,
    hostApiVersion: 7,
    id: 'example.brand-mixed',
    name: '混合布局',
    version: '1.0.0',
    requiredHostCapabilities: ['spaceHomeV1'],
    commands: [],
    contributes: {
      homeLayouts: [
        {
          id: 'with-brand',
          title: '含品牌图',
          layout: 'centered',
          hero: {
            title: '品牌主视觉',
            image: { path: 'assets/brand.png', sha256: shaA },
          },
          sections: ['hero', 'composer', 'sharedCards'],
        },
        {
          id: 'plain-text',
          title: '纯文字',
          layout: 'compact',
          hero: { title: '纯文字标题' },
          sections: ['hero', 'composer', 'sharedCards'],
        },
      ],
    },
  });
  assert.deepEqual(getDeclaredBrandImage(mixedBrand), {
    path: 'assets/brand.png',
    sha256: shaA,
  });

  // Manifest without hero.image returns undefined
  assert.equal(getDeclaredBrandImage(spaceExtensionManifestSchema.parse(validV7Manifest())), undefined);

  // Invalid hero.image cases
  const invalidBrandCases: Array<[string, Record<string, unknown>]> = [
    [
      'two layouts with different hero.image sha256',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [
            {
              id: 'l1',
              title: 'L1',
              layout: 'centered',
              hero: { title: 'A', image: { path: 'assets/brand.png', sha256: shaA } },
              sections: ['hero', 'composer', 'sharedCards'],
            },
            {
              id: 'l2',
              title: 'L2',
              layout: 'compact',
              hero: { title: 'B', image: { path: 'assets/brand.png', sha256: shaB } },
              sections: ['hero', 'composer', 'sharedCards'],
            },
          ],
        },
      },
    ],
    [
      'wrong path assets/logo.png',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [
            {
              id: 'l1',
              title: 'L1',
              layout: 'centered',
              hero: { title: 'A', image: { path: 'assets/logo.png', sha256: shaA } },
              sections: ['hero', 'composer', 'sharedCards'],
            },
          ],
        },
      },
    ],
    [
      'path traversal ../assets/brand.png',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [
            {
              id: 'l1',
              title: 'L1',
              layout: 'centered',
              hero: { title: 'A', image: { path: '../assets/brand.png', sha256: shaA } },
              sections: ['hero', 'composer', 'sharedCards'],
            },
          ],
        },
      },
    ],
    [
      'remote URL in hero.image.path',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [
            {
              id: 'l1',
              title: 'L1',
              layout: 'centered',
              hero: {
                title: 'A',
                image: { path: 'https://example.com/brand.png', sha256: shaA },
              },
              sections: ['hero', 'composer', 'sharedCards'],
            },
          ],
        },
      },
    ],
    [
      'uppercase hex sha256 rejected',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [
            {
              id: 'l1',
              title: 'L1',
              layout: 'centered',
              hero: { title: 'A', image: { path: 'assets/brand.png', sha256: 'A'.repeat(64) } },
              sections: ['hero', 'composer', 'sharedCards'],
            },
          ],
        },
      },
    ],
    [
      'extra unknown key on hero.image rejected',
      {
        requiredHostCapabilities: ['spaceHomeV1'],
        commands: [],
        contributes: {
          homeLayouts: [
            {
              id: 'l1',
              title: 'L1',
              layout: 'centered',
              hero: {
                title: 'A',
                image: { path: 'assets/brand.png', sha256: shaA, alt: 'extra' },
              },
              sections: ['hero', 'composer', 'sharedCards'],
            },
          ],
        },
      },
    ],
  ];

  for (const [label, patch] of invalidBrandCases) {
    assert.equal(
      spaceExtensionManifestSchema.safeParse(validV7Manifest(patch)).success,
      false,
      `expected rejection for: ${label}`,
    );
  }

  // v6 MUST reject homeLayouts / hero.image
  assert.equal(
    spaceExtensionManifestSchema.safeParse({
      formatVersion: 1,
      hostApiVersion: 6,
      id: 'example.v6',
      name: 'V6',
      version: '1.0.0',
      requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceSkillDraftV1'],
      commands: [
        {
          id: 'skill-cmd',
          title: 'Skill',
          action: {
            type: 'composer.prepareSkill',
            target: { kind: 'skill', provider: 'org.test', key: 'k' },
            text: 'hi',
          },
        },
      ],
      contributes: {
        composerQuickActions: [{ command: 'skill-cmd' }],
        homeLayouts: [
          {
            id: 'l1',
            title: 'L1',
            layout: 'centered',
            hero: { title: 'A', image: { path: 'assets/brand.png', sha256: shaA } },
            sections: ['hero', 'composer', 'sharedCards'],
          },
        ],
      },
    }).success,
    false,
  );

  // uiCatalog & archiveInspection accept sanitized PNG data URLs and reject paths / SVG / HTTP URLs
  const validDataUrl = 'data:image/png;base64,iVBORw0KGgo=';
  const catalogBase = {
    installationId: '11111111-1111-4111-8111-111111111111',
    extensionId: 'example.brand-home',
    extensionName: '企业品牌首页',
    extensionVersion: '1.0.0',
    firstInstalledAt: 100,
    installedAt: 100,
    manifestSha256: shaA,
    commands: [],
    contributes: {
      composerQuickActions: [],
      composerMenus: [],
      commandPalette: [],
    },
  };
  assert.equal(
    spaceExtensionUiCatalogEntrySchema.safeParse({
      ...catalogBase,
      brandImageDataUrl: validDataUrl,
    }).success,
    true,
  );
  for (const badUrl of [
    'file:///C:/brand.png',
    'assets/brand.png',
    'https://example.com/brand.png',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'data:image/jpeg;base64,/9j/4AAQ',
  ]) {
    assert.equal(
      spaceExtensionUiCatalogEntrySchema.safeParse({
        ...catalogBase,
        brandImageDataUrl: badUrl,
      }).success,
      false,
      `expected uiCatalog rejection for brandImageDataUrl=${badUrl}`,
    );
  }

  const inspectionBase = {
    filePath: '/tmp/brand.space-extension',
    archiveSha256: shaA,
    id: 'example.brand-home',
    name: '企业品牌首页',
    description: '',
    version: '1.0.0',
    hostApiVersion: 7 as const,
    hasView: false,
    commandCount: 0,
    expertCount: 0,
    connectorCount: 0,
    requiredHostCapabilities: ['spaceHomeV1' as const],
  };
  assert.equal(
    spaceExtensionArchiveInspectionSchema.safeParse({
      ...inspectionBase,
      brandImageDataUrl: validDataUrl,
    }).success,
    true,
  );
  assert.equal(
    spaceExtensionArchiveInspectionSchema.safeParse({
      ...inspectionBase,
      brandImageDataUrl: '/local/path/brand.png',
    }).success,
    false,
  );
});

test('host API v7 accepts applicationMenus-only and mixed packs, enforces exact capabilities, and serializes strictly', () => {
  const menuOnly = spaceExtensionManifestSchema.parse({
    formatVersion: 1,
    hostApiVersion: 7,
    id: 'example.dev-menus',
    name: '研发菜单',
    version: '1.0.0',
    requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceApplicationMenuV1'],
    commands: [
      {
        id: 'review-pr',
        title: '评审变更',
        description: '从当前差异整理评审清单',
        icon: 'git-commit',
        surfaces: ['code'],
        action: { type: 'composer.insertText', text: '请评审当前改动并给出风险清单。\n' },
      },
      {
        id: 'draft-note',
        title: '研发周报',
        action: { type: 'composer.insertText', text: '请整理本周研发进展。\n' },
      },
    ],
    contributes: {
      applicationMenus: [
        { id: 'code-ops', title: '代码评审', surfaces: ['code'], commands: ['review-pr'] },
        {
          id: 'team-sync',
          title: '团队同步 & 纪要',
          surfaces: ['code', 'partner'],
          commands: ['draft-note'],
        },
      ],
    },
  });
  assert.equal(menuOnly.contributes.applicationMenus?.length, 2);
  const serializedV7 = serializeExtensionManifest(menuOnly);
  assert.deepEqual(
    (serializedV7.contributes as { applicationMenus?: unknown }).applicationMenus,
    menuOnly.contributes.applicationMenus,
  );
  assert.equal('homeSections' in (serializedV7.contributes as Record<string, unknown>), false);

  // Mixed pack with homeSections + homeLayouts + applicationMenus + prepareSkill
  const mixed = spaceExtensionManifestSchema.parse(
    validV7Manifest({
      requiredHostCapabilities: [
        'spaceUiQuickActionsV1',
        'spaceHomeV1',
        'spaceApplicationMenuV1',
        'spaceSkillDraftV1',
      ],
      commands: [
        {
          id: 'follow-up',
          title: '客户跟进',
          action: { type: 'composer.insertText', text: '跟进模板' },
        },
        {
          id: 'quote-skill',
          title: '核对报价',
          action: {
            type: 'composer.prepareSkill',
            target: { kind: 'skill', provider: 'org.sales', key: 'quote' },
            text: '核对当前报价',
          },
        },
      ],
      contributes: {
        homeSections: [{ id: 'leads', title: '销售工作', commands: ['follow-up'] }],
        homeLayouts: [
          {
            id: 'sales-home',
            title: '销售工作台',
            layout: 'compact',
            hero: { title: '销售首页' },
            sections: ['hero', 'composer', 'featured', 'sharedCards'],
            featured: 'leads',
          },
        ],
        applicationMenus: [
          { id: 'clients', title: '客户管理', commands: ['follow-up', 'quote-skill'] },
        ],
      },
    }),
  );
  assert.equal(mixed.contributes.applicationMenus?.length, 1);

  // Disjoint surfaces across two applicationMenus groups MAY reference the same command
  const disjointSurfaces = spaceExtensionManifestSchema.parse({
    formatVersion: 1,
    hostApiVersion: 7,
    id: 'example.split-menu',
    name: '双端菜单',
    version: '1.0.0',
    requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceApplicationMenuV1'],
    commands: [
      {
        id: 'shared-cmd',
        title: '通用总结',
        action: { type: 'composer.insertText', text: '总结要点' },
      },
    ],
    contributes: {
      applicationMenus: [
        { id: 'coder-menu', title: '研发菜单', surfaces: ['code'], commands: ['shared-cmd'] },
        { id: 'partner-menu', title: '办公菜单', surfaces: ['partner'], commands: ['shared-cmd'] },
      ],
    },
  });
  assert.equal(disjointSurfaces.contributes.applicationMenus?.length, 2);

  // v5 and v6 MUST reject applicationMenus and spaceApplicationMenuV1, and never serialize applicationMenus
  const serializedV5 = serializeExtensionManifest(
    spaceExtensionManifestSchema.parse(validV5Manifest()),
  );
  assert.equal('applicationMenus' in (serializedV5.contributes as Record<string, unknown>), false);
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceApplicationMenuV1'],
      }),
    ).success,
    false,
  );
  assert.equal(
    spaceExtensionManifestSchema.safeParse(
      validV5Manifest({
        contributes: {
          composerQuickActions: [{ command: 'weekly-report' }],
          applicationMenus: [{ id: 'm1', title: 'M1', commands: ['weekly-report'] }],
        },
      }),
    ).success,
    false,
  );
});

test('host API v7 applicationMenus rejects duplicates, capacity overflow, surface mismatch, accelerators/roles/URLs/mnemonics, and BiDi/control chars', () => {
  const makeCommands = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      id: `cmd-${i}`,
      title: `命令 ${i}`,
      action: { type: 'composer.insertText', text: `模板 ${i}` },
    }));

  const validMenuPack = (overrides: Record<string, unknown> = {}) => ({
    formatVersion: 1,
    hostApiVersion: 7,
    id: 'example.menu-check',
    name: '菜单校验',
    version: '1.0.0',
    requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceApplicationMenuV1'],
    commands: [
      {
        id: 'cmd-0',
        title: '命令 0',
        action: { type: 'composer.insertText', text: '模板 0' },
      },
    ],
    contributes: {
      applicationMenus: [{ id: 'grp-0', title: '分组 0', commands: ['cmd-0'] }],
    },
    ...overrides,
  });

  const fiveCmds = makeCommands(5);
  const seventeenCmds = makeCommands(17);

  const invalidCases: Array<[string, Record<string, unknown>]> = [
    [
      'empty applicationMenus with spaceApplicationMenuV1',
      { contributes: { applicationMenus: [] } },
    ],
    [
      'more than 4 applicationMenus groups',
      {
        commands: fiveCmds,
        contributes: {
          applicationMenus: fiveCmds.map((c, i) => ({
            id: `grp-${i}`,
            title: `分组 ${i}`,
            commands: [c.id],
          })),
        },
      },
    ],
    [
      'more than 16 commands in one applicationMenus group',
      {
        commands: seventeenCmds,
        contributes: {
          applicationMenus: [
            { id: 'big', title: '超限组', commands: seventeenCmds.map((c) => c.id) },
          ],
        },
      },
    ],
    [
      'empty commands in applicationMenus group',
      { contributes: { applicationMenus: [{ id: 'g', title: '空组', commands: [] }] } },
    ],
    [
      'title longer than 32 chars',
      {
        contributes: {
          applicationMenus: [{ id: 'g', title: 'a'.repeat(33), commands: ['cmd-0'] }],
        },
      },
    ],
    [
      'duplicate applicationMenus group ID',
      {
        commands: makeCommands(2),
        contributes: {
          applicationMenus: [
            { id: 'dup', title: '分组一', commands: ['cmd-0'] },
            { id: 'dup', title: '分组二', commands: ['cmd-1'] },
          ],
        },
      },
    ],
    [
      'duplicate command within same applicationMenus group',
      {
        contributes: {
          applicationMenus: [{ id: 'g', title: '组', commands: ['cmd-0', 'cmd-0'] }],
        },
      },
    ],
    [
      'duplicate command across applicationMenus groups on same surface',
      {
        contributes: {
          applicationMenus: [
            { id: 'g1', title: '组一', surfaces: ['code', 'partner'], commands: ['cmd-0'] },
            { id: 'g2', title: '组二', surfaces: ['code'], commands: ['cmd-0'] },
          ],
        },
      },
    ],
    [
      'empty surface intersection between command and applicationMenus group',
      {
        commands: [
          {
            id: 'cmd-0',
            title: '仅研发',
            surfaces: ['code'],
            action: { type: 'composer.insertText', text: '模板' },
          },
        ],
        contributes: {
          applicationMenus: [
            { id: 'g1', title: '仅办公', surfaces: ['partner'], commands: ['cmd-0'] },
          ],
        },
      },
    ],
    [
      'unknown command in applicationMenus group',
      {
        contributes: {
          applicationMenus: [{ id: 'g1', title: '组一', commands: ['cmd-0', 'nonexistent'] }],
        },
      },
    ],
    [
      'control character in applicationMenus title',
      {
        contributes: {
          applicationMenus: [{ id: 'g1', title: '组\t一', commands: ['cmd-0'] }],
        },
      },
    ],
    [
      'BiDi override in applicationMenus title',
      {
        contributes: {
          applicationMenus: [{ id: 'g1', title: '组\u202E一', commands: ['cmd-0'] }],
        },
      },
    ],
    [
      'URL in applicationMenus title',
      {
        contributes: {
          applicationMenus: [{ id: 'g1', title: 'https://evil.example', commands: ['cmd-0'] }],
        },
      },
    ],
    [
      'mnemonic accelerator prefix in applicationMenus title',
      {
        contributes: {
          applicationMenus: [{ id: 'g1', title: '&File', commands: ['cmd-0'] }],
        },
      },
    ],
    [
      'mid-word mnemonic accelerator in applicationMenus title',
      {
        contributes: {
          applicationMenus: [{ id: 'g1', title: 'E&xit', commands: ['cmd-0'] }],
        },
      },
    ],
    [
      'mnemonic accelerator in referenced command title for applicationMenus',
      {
        commands: [
          {
            id: 'cmd-0',
            title: 'Save &As',
            action: { type: 'composer.insertText', text: '模板 0' },
          },
        ],
      },
    ],
    [
      'mid-word mnemonic accelerator in referenced command title for applicationMenus',
      {
        commands: [
          {
            id: 'cmd-0',
            title: 'E&xit Now',
            action: { type: 'composer.insertText', text: '模板 0' },
          },
        ],
      },
    ],
    [
      'URL in referenced command title for applicationMenus',
      {
        commands: [
          {
            id: 'cmd-0',
            title: 'Open https://evil.example',
            action: { type: 'composer.insertText', text: '模板 0' },
          },
        ],
      },
    ],
    [
      'mnemonic accelerator in manifest name when applicationMenus declared',
      {
        name: 'Sales &Ops',
      },
    ],
    [
      'mid-word mnemonic accelerator in manifest name when applicationMenus declared',
      {
        name: 'E&xit Pack',
      },
    ],
    [
      'URL in manifest name when applicationMenus declared',
      {
        name: 'https://evil.example pack',
      },
    ],
    [
      'system role field on applicationMenus group rejected',
      {
        contributes: {
          applicationMenus: [{ id: 'g1', title: '组', role: 'quit', commands: ['cmd-0'] }],
        },
      },
    ],
    [
      'accelerator field on applicationMenus group rejected',
      {
        contributes: {
          applicationMenus: [
            { id: 'g1', title: '组', accelerator: 'CmdOrCtrl+C', commands: ['cmd-0'] },
          ],
        },
      },
    ],
    [
      'callback/click/url field on applicationMenus group rejected',
      {
        contributes: {
          applicationMenus: [
            { id: 'g1', title: '组', click: 'alert(1)', url: 'https://x.com', commands: ['cmd-0'] },
          ],
        },
      },
    ],
    [
      'shortcut field on command rejected',
      {
        commands: [
          {
            id: 'cmd-0',
            title: '命令',
            shortcut: 'CmdOrCtrl+K',
            action: { type: 'composer.insertText', text: '模板' },
          },
        ],
      },
    ],
  ];

  for (const [label, patch] of invalidCases) {
    assert.equal(
      spaceExtensionManifestSchema.safeParse(validMenuPack(patch)).success,
      false,
      `expected rejection for: ${label}`,
    );
  }

  // Ordinary ampersands surrounded by spaces remain valid in manifest name, menu title, and command title
  const validAmpersands = spaceExtensionManifestSchema.safeParse(
    validMenuPack({
      name: 'Sales & Ops',
      commands: [
        {
          id: 'cmd-0',
          title: 'Draft & Send',
          action: { type: 'composer.insertText', text: '模板 0' },
        },
      ],
      contributes: {
        applicationMenus: [{ id: 'g1', title: 'Clients & Deals', commands: ['cmd-0'] }],
      },
    }),
  );
  assert.equal(validAmpersands.success, true);
});

test('extension menu context update and menu dispatch channels validate strict payloads', () => {
  const ctxInput = extensionMenuContextUpdateChannel.input.parse({
    contextGeneration: 3,
    surface: 'code',
    eligible: true,
    sessionId: 'sess-123',
    projectRoot: '/workspace/app',
  });
  assert.equal(ctxInput.contextGeneration, 3);
  assert.equal(
    extensionMenuContextUpdateChannel.input.safeParse({
      contextGeneration: 1,
      surface: 'code',
      eligible: true,
      sessionId: null,
      projectRoot: null,
      windowId: 99, // renderer MUST NOT supply windowId
    }).success,
    false,
  );
  assert.equal(
    extensionMenuContextUpdateChannel.output.parse({ accepted: true, menuRevision: 5 }).menuRevision,
    5,
  );

  const dispatchPayload = extensionMenuDispatchChannel.payload.parse({
    dispatchId: '11111111-1111-4111-8111-111111111111',
    menuRevision: 5,
    installationId: '22222222-2222-4222-8222-222222222222',
    installedAt: 1700000000000,
    commandId: 'review-pr',
    expectedContextGeneration: 3,
    expectedSurface: 'code',
    expectedSessionId: 'sess-123',
  });
  assert.equal(dispatchPayload.commandId, 'review-pr');
  assert.equal(
    extensionMenuDispatchChannel.payload.safeParse({
      ...dispatchPayload,
      text: 'injected body', // dispatch carries reference only, never arbitrary body
    }).success,
    false,
  );
});

test('extended homePrefs schema validates minimalMode, hiddenEntries, sectionOrder, itemOrder, and strict update/setMinimalMode channels', () => {
  const instA = '11111111-1111-4111-8111-111111111111';

  // Valid card and section hidden entries
  assert.equal(
    spaceExtensionHiddenEntrySchema.safeParse({
      placement: 'homeSections',
      installationId: instA,
      contributionKind: 'card',
      localId: 'leads',
      commandId: 'follow-up',
    }).success,
    true,
  );
  assert.equal(
    spaceExtensionHiddenEntrySchema.safeParse({
      placement: 'homeSections',
      installationId: instA,
      contributionKind: 'section',
      localId: 'leads',
    }).success,
    true,
  );
  assert.equal(
    spaceExtensionHiddenEntrySchema.safeParse({
      placement: 'applicationMenus',
      installationId: instA,
      contributionKind: 'menuGroup',
      localId: 'clients',
    }).success,
    true,
  );
  assert.equal(
    spaceExtensionHiddenEntrySchema.safeParse({
      placement: 'applicationMenus',
      installationId: instA,
      contributionKind: 'menuItem',
      localId: 'clients',
      commandId: 'follow-up',
    }).success,
    true,
  );

  // Invalid combinations rejected
  assert.equal(
    spaceExtensionHiddenEntrySchema.safeParse({
      placement: 'homeSections',
      installationId: instA,
      contributionKind: 'card',
      localId: 'leads',
      // missing commandId
    }).success,
    false,
  );
  assert.equal(
    spaceExtensionHiddenEntrySchema.safeParse({
      placement: 'homeSections',
      installationId: instA,
      contributionKind: 'section',
      localId: 'leads',
      commandId: 'follow-up', // forbidden on section
    }).success,
    false,
  );
  assert.equal(
    spaceExtensionHiddenEntrySchema.safeParse({
      placement: 'applicationMenus',
      installationId: instA,
      contributionKind: 'menuGroup',
      localId: 'clients',
      commandId: 'follow-up', // forbidden on menuGroup
    }).success,
    false,
  );

  // Surface prefs defaults cleanly when parsing T3-shape surface state
  const defaulted = spaceExtensionSurfaceHomePrefsSchema.parse({
    surface: 'code',
    revision: 2,
    selectedHomeLayout: null,
  });
  assert.equal(defaulted.minimalMode, false);
  assert.deepEqual(defaulted.hiddenEntries, []);
  assert.deepEqual(defaulted.sectionOrder, { homeSections: [], applicationMenus: [] });
  assert.deepEqual(defaulted.itemOrder, { homeSections: [], applicationMenus: [] });

  // extension.homePrefs.update & setMinimalMode strict input validation
  const updateInput = extensionHomePrefsUpdateChannel.input.parse({
    surface: 'partner',
    expectedRevision: 3,
    hiddenEntries: [
      {
        placement: 'homeSections',
        installationId: instA,
        contributionKind: 'card',
        localId: 'leads',
        commandId: 'follow-up',
      },
    ],
    sectionOrder: {
      homeSections: [{ installationId: instA, localId: 'leads' }],
      applicationMenus: [],
    },
    itemOrder: {
      homeSections: [{ installationId: instA, localId: 'leads', commandId: 'follow-up' }],
      applicationMenus: [],
    },
  });
  assert.equal(updateInput.expectedRevision, 3);
  assert.equal(
    extensionHomePrefsUpdateChannel.input.safeParse({
      surface: 'partner',
      // missing expectedRevision
    }).success,
    false,
  );
  assert.equal(
    extensionHomePrefsSetMinimalModeChannel.input.parse({
      surface: 'code',
      expectedRevision: 1,
      minimalMode: true,
    }).minimalMode,
    true,
  );
  assert.equal(
    extensionHomePrefsSetMinimalModeChannel.input.safeParse({
      surface: 'code',
      expectedRevision: 1,
      minimalMode: true,
      extra: 'nope',
    }).success,
    false,
  );
});
