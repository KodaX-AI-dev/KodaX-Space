import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

import {
  KODAX_UNDERLYING_CAPABILITY_TOPICS,
  MANUAL_REGISTRY,
  resolveKodaXManual,
} from '@kodax-ai/kodax/coding';
import { buildSpaceManual, SPACE_PRODUCT_NAME } from '../kodax/space-manual-topics.js';

const manifest = createRequire(import.meta.url)('../../../../package.json') as {
  readonly version: string;
};
const installedSdk = createRequire(import.meta.url)('@kodax-ai/kodax/package.json') as {
  version: string;
};
const sdkManual = buildSpaceManual({ KODAX_UNDERLYING_CAPABILITY_TOPICS, MANUAL_REGISTRY });
const SPACE_MANUAL_BASE_TOPICS = sdkManual.baseTopics;
const SPACE_MANUAL_TOPICS = sdkManual.topics;
const INHERITED = '## Inherited KodaX SDK mechanism';

function resolve(topic?: string) {
  return resolveKodaXManual(topic ? { topic } : {}, {
    productName: SPACE_PRODUCT_NAME,
    baseTopics: SPACE_MANUAL_BASE_TOPICS,
    extraTopics: SPACE_MANUAL_TOPICS,
  });
}

/** The Space-authored part of a topic, without the inherited SDK body. */
function own(id: string): string {
  return SPACE_MANUAL_TOPICS.find((topic) => topic.id === id)?.body.split(INHERITED)[0] ?? '';
}

test('Space manual distinguishes workflow launch from external task dispatch', () => {
  const topic = own('external-agents');
  assert.doesNotMatch(topic, /选择默认子 Agent/);
  assert.match(topic, /不支持为整条工作流指定外部 Agent/);
  assert.match(topic, /External tasks/);
});

test('Space manual topics have unique ids and resolvable nextTopics', () => {
  const ids = new Set(SPACE_MANUAL_TOPICS.map((topic) => topic.id));
  assert.equal(ids.size, SPACE_MANUAL_TOPICS.length, 'manual topic ids must be unique');
  for (const topic of SPACE_MANUAL_TOPICS) {
    for (const next of topic.nextTopics ?? []) {
      assert.ok(ids.has(next), `${topic.id} references missing next topic ${next}`);
    }
  }
});

test('Space kodax_manual preserves the installed SDK mechanism manual', () => {
  assert.deepEqual(SPACE_MANUAL_BASE_TOPICS, [...KODAX_UNDERLYING_CAPABILITY_TOPICS]);

  const overlays = new Map(SPACE_MANUAL_TOPICS.map((topic) => [topic.id, topic]));
  for (const id of KODAX_UNDERLYING_CAPABILITY_TOPICS) {
    const overlay = overlays.get(id);
    if (!overlay) continue;
    const sdkTopic = MANUAL_REGISTRY[id];
    assert.ok(overlay.body.includes(sdkTopic.body), `${id} must retain the SDK manual body`);
    for (const source of sdkTopic.sources) {
      assert.ok(
        overlay.sources?.some((c) => c.label === source.label && c.path === source.path),
        `${id} must retain SDK source ${source.path}`,
      );
    }
    for (const alias of sdkTopic.aliases ?? []) {
      assert.ok(overlay.aliases?.includes(alias), `${id} must retain SDK alias ${alias}`);
    }
  }

  const effectiveIds = new Set(resolve().topics.map((topic) => topic.id));
  for (const id of KODAX_UNDERLYING_CAPABILITY_TOPICS) {
    assert.ok(effectiveIds.has(id), `effective manual must retain SDK topic ${id}`);
  }
  for (const topic of SPACE_MANUAL_TOPICS) {
    assert.ok(effectiveIds.has(topic.id), `effective manual must include Space topic ${topic.id}`);
  }

  const config = resolve('config').content;
  assert.match(config, /~\/\.kodax\/integrations\/mcp\.json/);
  assert.match(config, /~\/\.kodax\/integrations\/a2a\.json/);
  assert.match(config, /~\/\.kodax\/integrations\/extensions\.json/);
  assert.match(config, /kodax integrations migrate --apply/);
});

test('the Space-authored manual is a current reference, not release history', () => {
  for (const topic of SPACE_MANUAL_TOPICS) {
    const body = own(topic.id);
    assert.doesNotMatch(
      `${topic.summary}\n${body}`.replace(
        `v${manifest.version} 发行依赖声明 KodaX ${installedSdk.version}`,
        '',
      ),
      /v0\.1\.\d+|\b0\.7\.\d+|beta\.\d+|alpha\.\d+|\bF1\d\d\b|FEATURE_\d+|Issues? \d+/,
      `${topic.id} narrates release history`,
    );
    for (const alias of topic.aliases ?? []) {
      assert.doesNotMatch(alias, /^v\d+\.\d+/, `${topic.id} has a version alias ${alias}`);
    }
  }
});

test('the manual states the declared Space and SDK versions and routes usage questions to space_manual', () => {
  assert.ok(
    own('runtime-host').includes(`v${manifest.version} 发行依赖声明 KodaX ${installedSdk.version}`),
  );
  const selfManual = resolve('self-manual').content;
  assert.match(selfManual, /space_manual.*共享 Host/);
  assert.match(selfManual, /kodax_manual.*SDK\/CLI/);
});

test('the manual describes the shared Host, its startup retry and safe exit', () => {
  assert.match(own('runtime-host'), /共享 Host/);
  assert.match(own('runtime-host'), /30 秒、1、2、4 分钟/);
  assert.doesNotMatch(own('runtime-host'), /MCP 面板中的 server 进程/);
  assert.match(own('background-runtime'), /kodax host stop --timeout-ms 10000 --json/);
  assert.match(own('background-runtime'), /只取消当前 Space 自己发起的 Run/);
  assert.match(own('troubleshooting'), /重试启动/);
  assert.match(own('troubleshooting'), /不要删除锁文件/);
});

test('the manual describes current composer, permission and ask_user behavior', () => {
  assert.match(own('composer'), /取回消息/);
  assert.match(own('composer'), /GIF 取首帧/);
  assert.match(own('permissions'), /Auto\[LLM\]/);
  assert.match(own('permissions'), /-LiteralPath/);
  assert.match(own('permissions'), /unanswered/);
  assert.match(own('ui-map'), /1-9 快选/);
  assert.match(own('skills'), /allowed-tools 字段会被忽略/);
});

test('Space help distinguishes tier defaults, overrides and temporary answer cleanup', () => {
  assert.match(own('providers'), /批量.*已有快速档/);
  assert.match(own('custom-providers'), /放弃更改/);
  assert.match(own('quick-ask'), /默认.*快速档.*主模型/);
  assert.match(own('quick-ask'), /点击面板外.*保留/);
  assert.match(own('wiki'), /入库.*默认关闭.*语义.*默认开启/);
  assert.match(own('automations'), /新建.*快速档.*显式指定.*优先/);
});

test('Space help separates Script from work mode and explains Host goal budgets', () => {
  const modes = own('agent-modes');
  assert.match(modes, /\/script on/);
  assert.doesNotMatch(modes, /agent\|coding\|script/);
  const goals = resolve('/goal').content;
  assert.match(goals, /\/goal update --tokens none/);
  assert.match(goals, /\/goal resume --tokens N/);
});

test('the extension manual separates templates, gated Skill confirmation and receipt recovery', () => {
  const extensions = resolve('Skill 绑定').content;
  assert.match(extensions, /v5.*模板.*插入/);
  assert.match(extensions, /v6.*运行时.*核实.*同包模板仍可用/);
  assert.doesNotMatch(extensions, /仅限未打包|打包版不开放/);
  assert.match(extensions, /已核实 Skill.*发送给 Skill/);
  assert.match(extensions, /重新核对 Skill/);
  assert.match(extensions, /核实收据.*勿重复提交/);
  assert.match(extensions, /已受理.*原会话.*进度/);
  assert.match(extensions, /防重记录.*不自动清理/);
  assert.match(extensions, /恢复旧备份.*无法识别.*勿重发/);
});

test('the extension manual covers hostApiVersion 7 homes, brand images, application menus, organization, and Create & Verify', () => {
  const extensions = own('extensions');
  assert.match(extensions, /hostApiVersion: 7/);
  assert.match(extensions, /homeSections/);
  assert.match(extensions, /homeLayouts.*centered.*compact/);
  assert.match(extensions, /assets\/brand\.png.*512 KiB.*1024px/);
  assert.match(extensions, /applicationMenus.*更多扩展/);
  assert.match(extensions, /恢复默认首页.*恢复极简.*显示扩展入口/);
  assert.match(extensions, /新建并核对.*只创建一个空会话|新建并核对.*至多创建一个空会话/);
});

test('the manual describes the Full access ask, the Auto reviewer model and MiniMax models', () => {
  assert.match(own('permissions'), /Full access 下删除重要文件夹/);
  assert.match(own('permissions'), /Full access 下这两个目录直接写入/);
  assert.match(own('permissions'), /状态目录名只匹配 KodaX 数据目录顶层/);
  assert.match(own('permissions'), /mcp-tokens\/ 与 mcp-clients\//);
  assert.match(own('permissions'), /notes\/、projects\/<key>\/notes\//);
  assert.match(own('permissions'), /autoMode\.classifierModel/);
  assert.match(own('providers'), /MiniMax-M4/);
  assert.match(
    own('providers'),
    /MiniMax-M3、MiniMax-M2\.7 和 MiniMax-M2\.7-highspeed 已不在目录中/,
  );
  assert.match(own('custom-providers'), /继承内置服务商（baseProvider/);
  assert.match(own('custom-providers'), /模型能力预设（models\[\]\.capabilityPreset/);
  assert.match(own('custom-providers'), /即使连接级推理设为 none/);
  assert.match(own('troubleshooting'), /RUNAWAY_STREAM/);
  assert.match(own('troubleshooting'), /输出长度上限（output_limit）.*自动续写最多三次/);
  assert.match(own('troubleshooting'), /stall_circuit_breaker \/ stall_wrapped_up/);
});

test('the manual describes RepoIntel auto as git tools with an opt-in semantic index', () => {
  const repo = own('repo-intelligence');
  assert.match(repo, /Git：默认 auto 模式.*repo_overview、changed_scope、changed_diff/);
  assert.match(repo, /repoIntelligenceMode 设为 full 或 light/);
  assert.match(own('tools'), /repoIntelligenceMode 设为 full 或 light/);
});

test('the manual locates providers, data roots and the terminal environment correctly', () => {
  assert.match(
    SPACE_MANUAL_TOPICS.find((t) => t.id === 'providers')?.summary ?? '',
    /模型与服务商/,
  );
  assert.match(own('context-window-and-session-tokens'), /自动压缩阈值/);
  assert.match(own('config'), /\.kodax-copy-incomplete/);
  assert.match(own('config'), /内置终端不传入 KODAX_HOME/);
  assert.match(own('preview-terminal'), /KODAX_HOME）都不会传入/);
  assert.match(own('artifacts'), /host:<leaseId>:create_artifact/);
});

test('the manual describes the Linux arm64 packages and the file viewer toolbar actions', () => {
  const install = own('install');
  assert.match(install, /Linux arm64/);
  assert.match(install, /-linux-arm64\.AppImage/);
  assert.match(install, /-linux-arm64\.deb/);
  assert.match(install, /-windows-x64-Setup\.exe/);
  assert.match(install, /-macos-arm64/);
  assert.match(own('preview-terminal'), /在文件管理器中显示/);
});

test('the manual describes the Archived settings page and the live Run mark on the timeline rail', () => {
  const sessions = own('sessions');
  assert.doesNotMatch(sessions, /已归档 \(N\)：默认折叠/);
  assert.match(sessions, /Settings 的“已归档”页/);
  assert.match(own('settings'), /Archived（已归档）/);
  const uiMap = own('ui-map');
  assert.match(uiMap, /Run 标记放在左侧时间线的最后一个节点上/);
  assert.match(uiMap, /只显示图标/);
  assert.match(uiMap, /不含置顶任务/);
  assert.match(uiMap, /展开显示 \/ 展示全部/);
  assert.match(sessions, /筛选项目或会话/);
  assert.match(sessions, /当前会话发送.*恢复跟随/);
  assert.match(sessions, /消息正文.*本地索引/);
  assert.match(sessions, /全局搜索.*Ctrl\/Cmd\+P/);
});

test('the manual describes files pasted from the file manager as references', () => {
  const composer = own('composer');
  assert.match(composer, /在文件管理器里复制文件.*粘贴/);
  assert.match(composer, /图片文件成为图片标签/);
  assert.match(own('image-paste'), /粘贴的非图片文件/);
});

test('the manual describes the text-only model image warning and undelivered/withdrawn ordering', () => {
  const composer = own('composer');
  assert.match(composer, /当前所选模型不支持图片输入.*附加上图片后输入框会立即提示/);
  assert.match(composer, /不会在对话中留下未发送气泡/);
  assert.match(composer, /按发送时间留在原位/);
  assert.match(own('image-paste'), /当前所选模型不支持图片输入.*附加上图片后输入框会立即提示/);
});

test('the SDK sandbox topic is served as shipped, without a Space overlay', () => {
  assert.equal(
    SPACE_MANUAL_TOPICS.some((topic) => topic.id === 'sandbox'),
    false,
  );
  assert.equal(resolve('sandbox').content.includes(MANUAL_REGISTRY.sandbox.body), true);
});

test('the manual teaches space_extension_propose authoring rules and icon allowlist', () => {
  const authoring = own('space-ui-extensions');
  assert.match(authoring, /space_extension_propose/);
  assert.match(authoring, /hostApiVersion: 5/);
  assert.match(authoring, /绝不会静默安装或自动启用/);
  assert.match(authoring, /sparkles, file-text, languages/);
  assert.match(own('self-manual'), /space_extension_propose/);
});

test('the manual covers LLM Wiki, native video, Responses API, live background status, and inline editors', () => {
  const wiki = own('wiki');
  assert.match(wiki, /全覆盖工作面/);
  assert.match(wiki, /隐藏对话输入框/);
  assert.match(wiki, /未挂载/);
  assert.match(wiki, /readOnlyRoots/);
  assert.match(wiki, /原始源文件/);
  assert.match(wiki, /未变化.*零 Token 消耗/);
  assert.match(wiki, /\[\[wikilink\]\]/);
  assert.match(wiki, /双层 Lint/);
  assert.match(wiki, /一键撤销/);

  assert.match(own('runtime-host'), /正在重试模型请求/);

  assert.match(own('image-paste'), /原生视频输入/);
  assert.match(own('image-paste'), /\.ts \/ \.mts \/ \.cts/);
  assert.match(own('providers'), /原地展开详情抽屉/);
  assert.match(own('custom-providers'), /Responses API/);
  assert.match(own('custom-providers'), /双栏配置视图/);
  assert.match(own('external-agents'), /卡片下方展开编辑框/);
  assert.match(own('task-dock'), /后台与定时/);
  assert.match(own('task-dock'), /最近三项已完成事项/);
  assert.match(own('task-dock'), /停留在末尾会跟随输出/);
  assert.match(own('runtime-host'), /后台命令运行中/);
  assert.match(own('slash-commands'), /\/clear（开始新对话/);
  assert.doesNotMatch(own('command-system'), /清空当前对话视图/);
  assert.match(own('skills'), /内置 Skill 有 18 个/);
});

test('the manual teaches persistent Automations apart from in-session Task Dock schedules', () => {
  const automations = own('automations');
  assert.match(automations, /跨会话持久/);
  assert.match(automations, /0-Token 静默探针/);
  assert.match(automations, /1–10 条/);
  for (const kind of ['Schedule', 'Timer', 'Once', 'Watch', 'Feed', 'Data Watch'])
    assert.match(automations, new RegExp(`- ${kind}：`));
  assert.match(automations, /Isolated session/);
  assert.match(automations, /自动归档/);
  assert.match(automations, /不会自动批准/);
  assert.match(automations, /Needs Review/);
  assert.match(automations, /space_automation_propose/);
  assert.match(automations, /Local \/ LAN target/);
  assert.match(automations, /草案在确认前不会写入/);
  assert.match(own('task-dock'), /跨会话、长期重复执行的自动化在左侧栏“自动化”工作区/);
  assert.match(own('ui-map'), /“自动化”（跨会话持久化自动化/);
  assert.match(own('overview'), /自动化以全覆盖工作面打开/);
});

test('the manual documents rev 11 serialScope, typed Script leaves, warm Worker and inherits SDK rev 13 docs', () => {
  const toolsOwn = own('tools');
  assert.match(toolsOwn, /outputSchema/);
  assert.match(toolsOwn, /Promise<Leaf<T>>/);
  assert.match(toolsOwn, /serialScope/);
  assert.match(toolsOwn, /haltSerialScope/);
  assert.match(toolsOwn, /QuickJS Worker/);

  const sdkContent = resolve('sdk').content;
  assert.match(sdkContent, /revision 13/);
  assert.match(sdkContent, /serialScope/);
  assert.match(sdkContent, /haltSerialScope/);
  assert.match(sdkContent, /run-status-index/);
  assert.match(sdkContent, /maxProviderAttempts/);
  assert.match(sdkContent, /providerRetry/);

  const toolsFull = resolve('tools').content;
  assert.match(toolsFull, /SERIAL_SCOPE_HALTED/);
  assert.match(toolsFull, /QuickJS/);
});

test('the manual retains the model catalog and inherits the beta.1 SDK guidance', () => {
  assert.match(own('providers'), /DeepSeek-Flash/);

  const providersFull = resolve('providers').content;
  assert.match(providersFull, /claude-opus-5-6/);
  assert.match(providersFull, /gpt-6\.3-astra/);
  assert.match(providersFull, /kimi-k3\.2-flash/);
  assert.match(providersFull, /k3\.2-flash/);
  assert.match(providersFull, /qwen4-max/);

  const repoFull = resolve('repo-intelligence').content;
  assert.match(repoFull, /porcelain=v2/);

  const sdkFull = resolve('sdk').content;
  assert.match(sdkFull, /v0\.8\.0-beta\.1 \(dist-tag beta\)/);
  assert.match(sdkFull, /loadMetadataRequired/);
  assert.match(sdkFull, /StableFileIdentity/);
  assert.match(sdkFull, /blob\.begin\(\{ ephemeral: true \}\)/);
  assert.match(resolve('sandbox').content, /inherited ACLs are cleared/);
  assert.match(resolve('compaction').content, /effective auto-compaction trigger/);
});
