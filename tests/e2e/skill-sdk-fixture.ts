import type { ElectronApplication } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { SpaceInstance } from './fixtures.js';
import { readMainProcess } from './helpers/mainProcessRead.js';
import { callSdkPeer } from './sdk-peer.js';

export async function writeSkill(root: string, marker: string) {
  const dir = path.join(root, 'expense-query');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, 'SKILL.md'),
    `---\nname: expense-query\ndescription: Expense query\n---\n${marker}[$ARGUMENTS]\n`,
  );
}

export async function prepareProfile(home: string) {
  const root = path.join(home, 'finance-skills');
  await writeSkill(root, 'FINANCE_EXACT');
  await fs.mkdir(path.join(home, 'extensions'), { recursive: true });
  await fs.writeFile(
    path.join(home, 'extensions', 'finance.mjs'),
    `export const id = 'org.example.finance';
     export default function(api) { api.registerSkillPath(${JSON.stringify(root)}); }`,
  );
}

export async function runs(space: SpaceInstance, sessionId: string) {
  const { items } = await callSdkPeer(space, 'run.list', { sessionId });
  return items.map(({ id, inputId }) => ({ id, inputId }));
}

declare global {
  var dropSkillReply: () => void;
  var skillWire: {
    submits: number;
    resolves: number;
    reads: string[];
    disconnected?: boolean;
    lost?: { runId: string; id: string };
  };
}

// Keep the interceptor inside Electron so socket listeners and callbacks never cross Playwright.
// Creating the handle installs nothing, so it may repeat when the inspector collects it.
function receiptInterceptor(app: ElectronApplication, hold: boolean) {
  return readMainProcess(app, () =>
    app.evaluateHandle(
      (_, hold) => (socket: import('node:net').Socket, requestId: unknown) => {
        const { StringDecoder } = process.getBuiltinModule('string_decoder');
        const decoder = new StringDecoder();
        let buffer = '';
        const listeners = socket.listeners('data');
        socket.removeAllListeners('data');
        socket.on('data', (data: Buffer | string) => {
          buffer += typeof data === 'string' ? data : decoder.write(data);
          const lines = buffer.split('\n');
          buffer = lines.pop()!;
          for (const line of lines) {
            const response = JSON.parse(line);
            if (requestId === response.id && response.result?.input?.state === 'submitted') {
              const { id, runId } = response.result.input;
              globalThis.skillWire.lost = { id, runId };
              // Keep the connection's leases alive until the local provider sees the Run.
              if (hold) globalThis.dropSkillReply = () => socket.destroy();
              else socket.destroy();
            } else if (hold) {
              // Other RPCs (notably provider callbacks) still have to reach Space.
              const frame = line + '\n';
              const payload = typeof data === 'string' ? frame : Buffer.from(frame);
              for (const listener of listeners) listener.call(socket, payload);
            }
          }
        });
      },
      hold,
    ),
  );
}

// Break a read-only check or drop the first accepted reply on the local JSON-RPC
// socket. Count actual writes across reconnects, even if the Host deduplicates.
export async function watchSkillSocket(
  app: ElectronApplication,
  sessionId: string,
  during?: 'check' | 'receipt' | 'hold',
) {
  const intercept = await receiptInterceptor(app, during === 'hold');
  await app
    .evaluate(
      (_, { session, during, intercept }) => {
        const { Socket } = process.getBuiltinModule('net');
        const wire: typeof globalThis.skillWire = { submits: 0, resolves: 0, reads: [] };
        globalThis.skillWire = wire;
        const write = Socket.prototype.write;
        Socket.prototype.write = function (
          this: import('node:net').Socket,
          chunk: string | Uint8Array,
          ...rest: unknown[]
        ) {
          if (
            typeof chunk === 'string' &&
            chunk.includes(session) &&
            (chunk.includes('"input.submit"') ||
              chunk.includes('"input.get"') ||
              chunk.includes('"skill.resolve"'))
          ) {
            const request = JSON.parse(chunk);
            if (request.method === 'input.get') wire.reads.push(request.params.inputId);
            if (request.method === 'skill.resolve') wire.resolves++;
            if (during === 'check' && !wire.disconnected && request.method === 'skill.resolve') {
              wire.disconnected = true;
              this.destroy();
              return false;
            }
            if (
              request.method === 'input.submit' &&
              ++wire.submits === 1 &&
              (during === 'receipt' || during === 'hold')
            ) {
              intercept(this, request.id);
            }
          }
          return Reflect.apply(write, this, [chunk, ...rest]);
        };
      },
      { session: sessionId, during, intercept },
    )
    .finally(() => intercept.dispose());
}
