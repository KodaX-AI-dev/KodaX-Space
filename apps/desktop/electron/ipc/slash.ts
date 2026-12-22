import { randomUUID } from 'node:crypto';
// Slash command IPC handler — FEATURE_031.
//
// 启动时 main.ts 调 registerSlashChannels()，注册表的填充 (registerSlash) 由
// registerBuiltinSlashCommands 在同 init 阶段完成。

import { catalogPage } from './catalog-page.js';
import { registerChannel } from './register.js';
import { getSlashHandler, listSlashCommands, registerSlash } from '../slash/registry.js';
import { BUILTIN_SLASH_COMMANDS } from '../slash/builtin.js';
import { kodaxHost } from '../kodax/host.js';
import { assertSessionSendScope } from './session.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import { runWithCoderAdmission, type CoderAdmissionOptions } from '../kodax/coder-admission.js';
import {
  slashCommandTokenSchema,
  type ChannelInput,
  type ChannelOutput,
} from '@kodax-space/space-ipc-schema';

/**
 * 启动 main 时调一次：把所有 builtin 命令塞进 registry。
 * Test 也可以调（先 _resetSlashRegistryForTesting 再重新填）。
 */
export function registerBuiltinSlashCommands(): void {
  for (const cmd of BUILTIN_SLASH_COMMANDS) {
    registerSlash(cmd);
  }
}

type SlashExecInput = ChannelInput<'slash.exec'>;
type SlashExecOutput = ChannelOutput<'slash.exec'>;

async function ensureSessionAvailableForSlash(sessionId: string): Promise<void> {
  if (kodaxHost.get(sessionId)) return;
  try {
    await kodaxHost.tryResume(sessionId);
  } catch (err) {
    console.warn('[slash.exec] lazy resume failed:', err instanceof Error ? err.message : err);
  }
}

export async function executeSlashCommand(input: SlashExecInput): Promise<SlashExecOutput> {
  const handler = getSlashHandler(input.name);
  if (handler || input.expectedSurface !== undefined)
    await ensureSessionAvailableForSlash(input.sessionId);
  const session = kodaxHost.get(input.sessionId);
  if (session)
    assertSessionSendScope(session, {
      expectedProjectRoot: input.expectedProjectRoot,
      expectedSurface: input.expectedSurface,
    });
  if (session !== undefined && (!handler || input.name === 'review')) {
    const command =
      input.name === 'review'
        ? undefined
        : await runtimeHostAdapter.resolveRuntimeCommandInfo(input.name, session.projectRoot);
    // v2 `command.list` lists exactly the commands `command.execute` runs.
    if (input.name === 'review' || command) {
      if ((await kodaxHost.commitRuntimeMutation(session.sessionId, () => true)) !== 'ok')
        return { ok: false, message: 'Session execution settings could not be persisted.' };
      const result = await runtimeHostAdapter.executeProductCommand({
        sessionId: session.sessionId,
        projectRoot: session.projectRoot,
        name: input.name === 'review' ? 'review' : command!.name,
        args: input.args,
        inputId: input.operationId ?? `space-command-${randomUUID()}`,
      });
      return result.kind === 'started'
        ? { ok: true, echo: false }
        : {
            ok: result.success,
            ...(result.message ? { message: result.message.slice(0, 2048) } : {}),
            echo: false,
          };
    }
  }
  if (!handler)
    return { ok: false, message: `unknown command: /${input.name}`, unknownCommand: true };
  return handler.handler({
    sessionId: input.sessionId,
    args: input.args,
  });
}

async function listHostCommands(projectRoot?: string) {
  return (await runtimeHostAdapter.listRuntimeCommands(projectRoot))
    .map((command) => ({
      name: command.name,
      ...(command.aliases
        ? {
            aliases: command.aliases
              .filter((alias) => slashCommandTokenSchema.safeParse(alias).success)
              .slice(0, 8),
          }
        : {}),
      description: command.description.slice(0, 512),
      ...(command.argumentHint || command.usage
        ? { argsHint: (command.argumentHint ?? command.usage)!.slice(0, 2_048) }
        : {}),
      source: command.source === 'builtin' ? ('builtin' as const) : ('user' as const),
    }))
    .filter((command) => slashCommandTokenSchema.safeParse(command.name).success)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function registerSlashChannels(options: CoderAdmissionOptions = {}): void {
  // Space commands retain priority over matching Host names and aliases.
  registerChannel('slash.discover', (input) =>
    runWithCoderAdmission(options, async () => {
      const local = [...listSlashCommands()];
      try {
        const runtime = await listHostCommands(input?.projectRoot);
        const localNames = new Set(
          local.flatMap((command) =>
            [command.name, ...(command.aliases ?? [])].map((name) => name.toLowerCase()),
          ),
        );
        const { items, ...page } = catalogPage(
          [...local, ...runtime.filter((command) => !localNames.has(command.name.toLowerCase()))],
          200,
          input?.cursor,
        );
        return { commands: items, ...page };
      } catch (error) {
        if (input?.cursor) throw error;
        console.warn(
          '[slash.discover] Coder daemon catalog unavailable; using Space commands:',
          error instanceof Error ? error.message : error,
        );
        return { commands: local };
      }
    }),
  );

  // slash.exec — 执行命令。handler 内部自己做参数校验 + 返回 ok/message/echo。
  //
  // 不在这里加 try/catch：handler 异常会冒泡到 registerChannel 的统一捕获，
  // 走 IpcResult fail('HANDLER_ERROR', ...)（见 ipc/register.ts:44）。重复包一层
  // 既绕过统一 sanitisation，又会把内部错误对象的 message 字段直送 renderer。
  registerChannel('slash.exec', (input) =>
    runWithCoderAdmission(options, () => executeSlashCommand(input)),
  );
}
