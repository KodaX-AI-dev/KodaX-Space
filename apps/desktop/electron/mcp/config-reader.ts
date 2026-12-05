// MCP config projection.
//
// Projects one SDK MCP server config entry into the IPC-safe McpServerMeta shape:
// env values never cross IPC, only their count.
import type { McpServerMeta } from '@kodax-space/space-ipc-schema';

export function projectSdkServerEntry(
  name: string,
  cfg: Record<string, unknown>,
  source: 'global' | 'project',
): McpServerMeta | null {
  const envCount =
    cfg.env && typeof cfg.env === 'object' && !Array.isArray(cfg.env)
      ? Object.keys(cfg.env as Record<string, unknown>).length
      : 0;
  if (typeof cfg.url === 'string' && cfg.url.length > 0) {
    return { name, transport: 'http', url: cfg.url, envCount, source };
  }
  if (typeof cfg.command === 'string' && cfg.command.length > 0) {
    const args = Array.isArray(cfg.args)
      ? (cfg.args.filter((a) => typeof a === 'string') as string[])
      : undefined;
    return { name, transport: 'stdio', command: cfg.command, args, envCount, source };
  }
  return null;
}
