// MCP IPC handlers — FEATURE_036 + v0.1.x lifecycle (Batch 3 #5 follow-up).
//
//   mcp.discover    读 integrations/mcp.json + project (Space 投影, 不触发连接)
//   mcp.servers     McpManager.listServers — runtime 状态快照 + catalog 大小
//   mcp.start       强制连接 + catalog refresh
//   mcp.stop        断开 + drop pending queue, 保留配置
//   mcp.logs        最近 diagnostic envelope (status + lastError + cachedAt)
//   mcp.tools       拿 tool descriptors (lazy connect if needed)
//   mcp.reload      用户改 config 后调, dispose 现有 Manager + 重建

import { catalogPage } from './catalog-page.js';
import { registerChannel } from './register.js';
import { projectSdkServerEntry } from '../mcp/config-reader.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import type { McpServerStatusT, McpRuntimeStatusT } from '@kodax-space/space-ipc-schema';
import { runWithCoderAdmission, type CoderAdmissionOptions } from '../kodax/coder-admission.js';

/** SDK McpServerStatus → IPC McpServerStatusT 投影。两端 shape 几乎一致,只把 number 字段
 *  clamp 到 IPC schema 上限防御异常值。 */
function projectStatus(s: import('@kodax-ai/kodax/mcp').McpServerStatus): McpServerStatusT {
  return {
    serverId: s.serverId,
    connect: s.connect,
    status: s.status as McpRuntimeStatusT,
    tools: Math.min(s.tools, 10_000),
    resources: Math.min(s.resources, 10_000),
    prompts: Math.min(s.prompts, 10_000),
    dirty: s.dirty,
    ...(s.cachedAt !== undefined ? { cachedAt: s.cachedAt } : {}),
    ...(s.lastError !== undefined ? { lastError: s.lastError } : {}),
  };
}

export async function readMcpServers(cursor?: string) {
  const servers = await runtimeHostAdapter.listRuntimeMcpStatus();
  const { items, ...page } = catalogPage(servers, 128, cursor, (s) => s.serverId);
  return { servers: items.map(projectStatus), canStop: false, ...page };
}

export async function stopMcpServer(): Promise<never> {
  throw new Error(
    'The shared Host does not expose per-server stop. Disable the server configuration instead.',
  );
}

export async function readMcpTools(input: {
  readonly serverId: string;
  readonly projectRoot?: string;
  readonly forceRefresh?: boolean;
  readonly cursor?: string;
}) {
  const list = await runtimeHostAdapter.listRuntimeMcpTools(
    input.serverId,
    input.cursor ? false : input.forceRefresh,
  );
  const { items, ...page } = catalogPage(list.tools, 1024, input.cursor);
  return {
    ...page,
    tools: items.map((tool) => ({
      id: tool.id,
      name: tool.name,
      ...(tool.summary !== undefined ? { description: tool.summary } : {}),
    })),
    ...(list.cachedAt !== undefined ? { cachedAt: list.cachedAt } : {}),
  };
}

export function registerMcpChannels(options: CoderAdmissionOptions = {}): void {
  registerChannel('mcp.discover', (input) =>
    runWithCoderAdmission(options, async () => {
      const config = await runtimeHostAdapter.listRuntimeMcpConfig();
      const servers = Object.entries(config).flatMap(([name, value]) => {
        const server = projectSdkServerEntry(
          name,
          value as unknown as Record<string, unknown>,
          'global',
        );
        return server ? [server] : [];
      });
      const { items, ...page } = catalogPage(servers, 128, input.cursor);
      return { servers: items, ...page, errors: [] };
    }),
  );
  registerChannel('mcp.servers', (input) =>
    runWithCoderAdmission(options, () => readMcpServers(input?.cursor)),
  );
  registerChannel('mcp.stop', () => runWithCoderAdmission(options, () => stopMcpServer()));
  registerChannel('mcp.tools', (input) =>
    runWithCoderAdmission(options, () => readMcpTools(input)),
  );
  registerChannel('mcp.start', (input) =>
    runWithCoderAdmission(options, async () => {
      await runtimeHostAdapter.listRuntimeMcpTools(input.serverId, true);
      const status = (await runtimeHostAdapter.listRuntimeMcpStatus()).find(
        (server) => server.serverId === input.serverId,
      );
      if (!status) throw new Error('MCP server is not registered with the shared Host.');
      return { status: projectStatus(status) };
    }),
  );
  registerChannel('mcp.logs', (input) =>
    runWithCoderAdmission(options, async () => {
      const logs = (await runtimeHostAdapter.listRuntimeMcpStatus()).find(
        (server) => server.serverId === input.serverId,
      );
      if (!logs) throw new Error('MCP server is not registered with the shared Host.');
      return {
        serverId: logs.serverId,
        connect: logs.connect,
        status: logs.status as McpRuntimeStatusT,
        ...(logs.lastError !== undefined ? { lastError: logs.lastError } : {}),
        ...(logs.cachedAt !== undefined ? { cachedAt: logs.cachedAt } : {}),
      };
    }),
  );
  registerChannel('mcp.reload', (input) =>
    runWithCoderAdmission(options, async () => {
      void input;
      return {
        ok: true,
        serverCount: (await runtimeHostAdapter.reloadRuntimeMcp()).servers.length,
      };
    }),
  );
}
