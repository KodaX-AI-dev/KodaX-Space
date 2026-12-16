// Shared Playwright fixtures — OC-12 / OC-44 e2e infra
//
// 每个 spec 直接 import `launchSpace(testId)` 起一个 Space 进程 +
// 隔离 data dir。spec 退出时 cleanup 关进程并删 tmp 目录。

import { _electron, test, type ElectronApplication, type Page } from '@playwright/test';
import path from 'node:path';
import { existsSync, promises as fs, readFileSync, realpathSync } from 'node:fs';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { forceCloseLaunch, stopOwnedTestDaemon } from './fixture-daemon-cleanup.js';
import { captureWithEvidenceBudget } from '../../scripts/e2e-evidence-budget.mjs';
import { cleanupRuntimeClientCredentialForTestProfile } from '../../scripts/runtime-test-credential-cleanup.mjs';

// ESM-compatible __dirname derivation (Playwright transpiles to ESM)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const ELECTRON_APP = path.join(REPO_ROOT, 'dist-electron');
const SPACE_VERSION = (
  JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    readonly version: string;
  }
).version;
const ELECTRON_CLOSE_TIMEOUT_MS = 10_000;
const ELECTRON_FORCE_CLOSE_GRACE_MS = 5_000;
const DAEMON_POST_CLOSE_RETRY_DELAYS_MS = [0, 100, 300] as const;
const DAEMON_SWEEP_INTERVAL_MS = 100;

// Windows CI images export TEMP as the 8.3 alias (C:\Users\RUNNER~1\...), and
// the isolated-desktop launcher does not carry the driver's env normalization
// across its PowerShell boundary. Path-derived identifiers (SDK workflow run
// directories, the test data roots themselves) mangle on the tilde form, so
// normalize this process's temp env once before anything computes a path.
// Only fs.realpathSync.native resolves 8.3 aliases; the JS realpath returns
// the short form unchanged.
if (process.platform === 'win32') {
  for (const key of ['TMP', 'TEMP']) {
    const value = process.env[key];
    if (value && value.includes('~') && existsSync(value)) {
      process.env[key] = realpathSync.native(value);
    }
  }
}
// macOS CI exports TMPDIR through the /var -> /private/var alias. The SDK
// derives workflow run directories from project paths through more than one
// canonicalization, and the symlink form makes those derivations disagree on
// the run directory, so hand every consumer the physical path from the start.
if (process.platform === 'darwin') {
  process.env.TMPDIR = realpathSync.native(os.tmpdir());
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function attachRootFailure(app: ElectronApplication, page: Page): Promise<void> {
  const evidence = Promise.allSettled([
    page.evaluate(() => ({
      rootAttached: document.getElementById('root') !== null,
      readyState: document.readyState,
      appDocument: location.href === 'app://space/index.html',
    })),
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .slice(0, 8)
        .map((win) => ({
          appDocument: win.webContents.getURL() === 'app://space/index.html',
          visible: win.isVisible(),
          backgroundThrottling: win.webContents.getBackgroundThrottling(),
        })),
    ),
  ]).then(([document, windows]) => ({
    document: document.status === 'fulfilled' ? document : { status: 'query_failed' },
    windows: windows.status === 'fulfilled' ? windows : { status: 'query_failed' },
  }));
  try {
    // Never retain profile contents, page text, credentials, or arbitrary URLs.
    const snapshot = await captureWithEvidenceBudget(evidence);
    await test.info().attach('startup-root-failure', {
      body: JSON.stringify(snapshot),
      contentType: 'application/json',
    });
  } catch {
    test.info().annotations.push({
      type: 'startup-root-failure',
      description: 'Evidence attachment unavailable',
    });
  }
}

/** Wait for DOM ownership, independently of whether Electron is painting. */
export async function waitForRendererRoot(app: ElectronApplication, page: Page): Promise<void> {
  // Windows can suspend painting while the renderer is hidden or covered.
  try {
    await page.locator('#root').waitFor({ state: 'attached' });
  } catch (error) {
    await attachRootFailure(app, page);
    throw error;
  }
}

async function installNativeDialogCancellation(app: ElectronApplication): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    let version: string;
    try {
      version = await app.evaluate(({ app, dialog }) => {
        dialog.showMessageBox = async (...args: unknown[]) => {
          const options = args.at(-1) as Electron.MessageBoxOptions;
          return { response: options.cancelId ?? 0, checkboxChecked: false };
        };
        return app.getVersion();
      });
    } catch (error: unknown) {
      // Playwright #33737: inspector handles can be collected independently of
      // the app. Only this idempotent test hook may repeat, never SDK operations.
      if (
        attempt >= 2 ||
        app.process().exitCode !== null ||
        !(error instanceof Error) ||
        !/Execution context was destroyed|Promise was collected/.test(error.message)
      )
        throw error;
      await delay(25);
      continue;
    }
    if (version !== SPACE_VERSION) {
      throw new Error(`Electron version ${version} does not match Space ${SPACE_VERSION}`);
    }
    return;
  }
}

async function stopOwnedTestDaemonQuietly(testDataDir: string): Promise<boolean> {
  return stopOwnedTestDaemon(testDataDir).catch(() => false);
}

function launchedProcess(app: ElectronApplication): ChildProcess | undefined {
  try {
    return app.process();
  } catch {
    // Playwright disposes the handle once it has seen the launch close, so nothing is left to bound.
    return undefined;
  }
}

export async function closeElectronBounded(app: ElectronApplication, testDataDir: string): Promise<void> {
  const child = launchedProcess(app);
  const closed = app.close().then(
    () => 'closed' as const,
    () => 'failed' as const,
  );
  if (child === undefined) {
    await settleWithin(closed, ELECTRON_CLOSE_TIMEOUT_MS);
    return;
  }
  const exited =
    child.exitCode !== null || child.signalCode !== null
      ? Promise.resolve('exited' as const)
      : once(child, 'exit').then(() => 'exited' as const);
  const deadline = Date.now() + ELECTRON_CLOSE_TIMEOUT_MS;
  let outcome = await settleWithin(Promise.race([closed, exited]), ELECTRON_CLOSE_TIMEOUT_MS);
  // Stop the owned daemon only once Electron has exited: a live Space respawns a stopped daemon,
  // and that replacement inherits Playwright's launch pipes and outlives this profile's cleanup.
  // Keep sweeping until the pipes close, because a late daemon may still be writing its descriptor.
  while (outcome === 'exited' && Date.now() < deadline) {
    await stopOwnedTestDaemonQuietly(testDataDir);
    const settled = await settleWithin(closed, DAEMON_SWEEP_INTERVAL_MS);
    if (settled !== 'timeout') outcome = settled;
  }
  if (outcome === 'closed') return;
  const release = await forceCloseLaunch(child, ELECTRON_FORCE_CLOSE_GRACE_MS);
  test
    .info()
    .annotations.push({ type: 'electron-force-close', description: `${outcome}: ${release}` });
}

async function settleWithin<T>(work: Promise<T>, ms: number): Promise<T | 'timeout'> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<'timeout'>((resolve) => {
    timeout = setTimeout(() => resolve('timeout'), ms);
    timeout.unref?.();
  });
  const outcome = await Promise.race([work, timedOut]);
  clearTimeout(timeout);
  return outcome;
}

export async function waitForMainRendererPage(app: ElectronApplication): Promise<Page> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const page = app
      .windows()
      .find((candidate) => !candidate.isClosed() && candidate.url().startsWith('app://space/'));
    if (page) return page;
    if (app.process().exitCode !== null) {
      throw new Error('Electron exited before the app://space renderer opened');
    }
    await delay(25);
  }
  const urls = app
    .windows()
    .filter((candidate) => !candidate.isClosed())
    .map((candidate) => candidate.url());
  throw new Error(`Timed out waiting for app://space renderer (open pages: ${urls.join(', ')})`);
}

async function cleanupIsolatedSpace(
  app: ElectronApplication | undefined,
  testDataDir: string,
): Promise<void> {
  // Production keeps its shared daemon alive across Space restarts. This fixture owns an
  // isolated daemon, so stop only the PID whose descriptor is rooted in this testDataDir.
  // Sweep again after Electron shutdown: deleting the profile while a late daemon child is
  // still starting would otherwise orphan it together with its inherited launch pipes.
  if (app !== undefined) await closeElectronBounded(app, testDataDir);
  for (const retryDelayMs of DAEMON_POST_CLOSE_RETRY_DELAYS_MS) {
    if (retryDelayMs > 0) await delay(retryDelayMs);
    if (await stopOwnedTestDaemonQuietly(testDataDir)) break;
  }
  // Retire any legacy test keychain accounts while their owner evidence is
  // present, then remove the profile including its current auth.json secrets.
  await cleanupRuntimeClientCredentialForTestProfile(testDataDir);
  await fs.rm(testDataDir, { recursive: true, force: true }).catch(() => {});
}

export interface SpaceInstance {
  readonly app: ElectronApplication;
  readonly executablePath: string;
  readonly page: Page;
  readonly testDataDir: string;
  /**
   * Inject a project path into the store (localStorage hydrate + project.recent.add),
   * reload renderer, return when DOM ready. Without this textarea stays disabled
   * because currentProjectPath is null on first launch in isolated mode.
   */
  seedProject(projectDir: string): Promise<void>;
  close(): Promise<void>;
}

export interface LaunchSpaceOptions {
  /** Restart the same isolated profile after its previous Electron process exits. */
  readonly reuseProfile?: boolean;
  /** Opt-in recording of the actual Electron renderer for visual acceptance. */
  readonly recordVideo?: { dir: string; size: { width: number; height: number } };
  /** Seed a real isolated storage owner before the desktop starts. */
  readonly prepareProfile?: (testDataDir: string) => Promise<void>;
  /** Run the same isolated acceptance fixture against a built desktop executable. */
  readonly executablePath?: string;
  /**
   * Subscribe to renderer console events BEFORE the fixture waits for
   * domcontentloaded. Required for catching synchronous first-render errors
   * (e.g. React reconciliation errors fire before any post-launch listener).
   */
  readonly onConsole?: (msg: { type: string; text: string }) => void;
  /** Subscribe to renderer pageerror events; same early-attach guarantee. */
  readonly onPageError?: (err: Error) => void;
  /** Additional deterministic environment values for the isolated Electron process. */
  readonly env?: Readonly<Record<string, string>>;
  /** Source-Electron switches placed before the app path (e.g. `-r <preload>`); Playwright drops NODE_OPTIONS. */
  readonly electronArgs?: readonly string[];
  readonly appDirectory?: string;
  /** Test-only hook that runs immediately after Electron connects, before renderer waits. */
  readonly onLaunched?: (app: ElectronApplication) => Promise<void>;
}

/**
 * Launch a Space process with KODAX_TEST_ONBOARDING set to `testId`.
 * data-paths.ts redirects ~/.kodax to $TMPDIR/kodax-test-<testId>.
 *
 * Pass `onConsole` / `onPageError` to capture errors that fire synchronously
 * during the first render pass — listeners attached after this function
 * returns would miss them.
 * Set SPACE_E2E_EXECUTABLE to run the same isolated tests against a packaged binary.
 */
export async function launchSpace(
  testId: string,
  opts?: LaunchSpaceOptions,
): Promise<SpaceInstance> {
  // Keep the parent fixture and child Host on the same physical macOS profile.
  const tempRoot = process.platform === 'darwin' ? await fs.realpath(os.tmpdir()) : os.tmpdir();
  const testDataDir = path.join(tempRoot, `kodax-test-${testId}`);
  // 清掉可能上一次跑的同名残留 (testId 来自 spec 名 + timestamp，正常情况不冲突)
  if (!opts?.reuseProfile) {
    await cleanupRuntimeClientCredentialForTestProfile(testDataDir);
    await fs.rm(testDataDir, { recursive: true, force: true }).catch(() => {});
  }
  const testWorkspaceDir = path.join(testDataDir, 'workspace');
  const testSpaceDir = path.join(testDataDir, 'space');
  await fs.mkdir(testSpaceDir, { recursive: true });
  if (!opts?.reuseProfile) await fs.writeFile(
    path.join(testSpaceDir, 'settings.json'),
    JSON.stringify(
      {
        version: 1,
        defaultWorkspace: testWorkspaceDir,
        languageMode: 'en-US',
      },
      null,
      2,
    ),
    'utf-8',
  );

  // memory note: 用户 shell 有时 export ELECTRON_RUN_AS_NODE=1 让 electron.exe 退化成 Node
  // 跑。Node 不识别 Playwright 注入的 --remote-debugging-port=0 等 Chromium flag，
  // 启动期立刻报 "bad option" 失败。这里显式剥掉。
  const baseEnv = { ...process.env } as Record<string, string | undefined>;
  delete baseEnv.ELECTRON_RUN_AS_NODE;
  // The developer's shell credentials would make built-in providers live; specs pass keys via opts.env.
  for (const key of Object.keys(baseEnv)) {
    // Removing GIT_CONFIG_KEY_n alone leaves Git unable to parse the inherited config.
    const gitConfig = /^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/i.test(key);
    if (gitConfig || /API_KEY|_KEY(_\d+)?$|_TOKEN$/i.test(key)) delete baseEnv[key];
  }

  let app: ElectronApplication;
  const executablePath = opts?.executablePath ?? process.env.SPACE_E2E_EXECUTABLE;
  try {
    await opts?.prepareProfile?.(testDataDir);
    app = await _electron.launch({
      ...(executablePath ? { executablePath } : {}),
      ...(opts?.recordVideo ? { recordVideo: opts.recordVideo } : {}),
      // Electron reads metadata only from an application directory. Launching
      // main.js directly bypasses package.json and reports 0.0 on Linux.
      args: executablePath ? [] : [...(opts?.electronArgs ?? []), opts?.appDirectory ?? ELECTRON_APP],
      env: {
        ...baseEnv,
        KODAX_TEST_ONBOARDING: testId,
        // Test cleanup owns its isolated daemon explicitly. Do not let
        // Playwright's app.close() schedule a production recovery relaunch,
        // which would escape the harness and display dialogs on the desktop.
        SPACE_TEST_BYPASS_COMPLETE_EXIT: '1',
        // Existing renderer E2E owns the whole Electron lifecycle. Keep the
        // Windows-only background tray out of these fixtures; dedicated main-
        // process coverage verifies the tray model and package wiring.
        SPACE_DISABLE_TRAY: '1',
        NODE_ENV: 'production',
        ...opts?.env,
      } as Record<string, string>,
    });
  } catch (error) {
    await cleanupIsolatedSpace(undefined, testDataDir).catch((cleanupError: unknown) => {
      throw new AggregateError([error, cleanupError], 'Space launch and isolated cleanup failed', {
        cause: error,
      });
    });
    throw error;
  }

  try {
    // 调试 hook：把 main process console + renderer console 都打到 test stdout，
    // 方便 30s 超时时定位卡在哪一步。CI 上可以静默掉。
    if (process.env.E2E_DEBUG === '1') {
      app.process().stdout?.on('data', (d: Buffer) => process.stdout.write(`[main] ${d}`));
      app.process().stderr?.on('data', (d: Buffer) => process.stderr.write(`[main:err] ${d}`));
    }

    // A WebContentsView is an independent Playwright Page. Instrument every
    // early page before React can render, then select the BrowserWindow page by
    // its privileged app URL. firstWindow() may be the short-lived boot overlay.
    const instrumentedPages = new Set<Page>();
    const instrumentPage = (candidate: Page): void => {
      if (instrumentedPages.has(candidate)) return;
      instrumentedPages.add(candidate);
      if (opts?.onConsole) {
        const { onConsole } = opts;
        candidate.on('console', (msg) => onConsole({ type: msg.type(), text: msg.text() }));
      }
      if (opts?.onPageError) {
        const { onPageError } = opts;
        candidate.on('pageerror', (err) => onPageError(err));
      }
      if (process.env.E2E_DEBUG === '1') {
        candidate.on('console', (msg) => console.log(`[renderer:${msg.type()}]`, msg.text()));
        candidate.on('pageerror', (err) => console.error('[renderer:pageerror]', err.message));
      }
    };
    app.on('window', instrumentPage);
    for (const candidate of app.windows()) instrumentPage(candidate);
    // Startup observers must run before firstWindow/inspector stabilization can
    // consume the very first paint interval they are intended to observe.
    await opts?.onLaunched?.(app);
    // Electron's bootstrap context may be replaced before its first window.
    // General Main setup waits for that window; the early startup observer above
    // owns its retry policy while the first-paint state is still observable.
    await app.firstWindow();
    // Cancel native confirmations; never force success or replace the real
    // Runtime shutdown checks. The boot overlay may still cover the renderer.
    await installNativeDialogCancellation(app);
    const page = await waitForMainRendererPage(app);
    app.off('window', instrumentPage);
    // 关键顺序：先挂 spec 传入的 listeners，再等 domcontentloaded。
    // React #310 等同步 reconcile 错误在首屏 render pass 里就 fire，
    // domcontentloaded 之后才挂等于错过 v0.1.7 那一类回归的现场。
    if (!instrumentedPages.has(page) && opts?.onConsole) {
      const { onConsole } = opts;
      page.on('console', (msg) => onConsole({ type: msg.type(), text: msg.text() }));
    }
    if (!instrumentedPages.has(page) && opts?.onPageError) {
      const { onPageError } = opts;
      page.on('pageerror', (err) => onPageError(err));
    }
    if (!instrumentedPages.has(page) && process.env.E2E_DEBUG === '1') {
      page.on('console', (msg) => console.log(`[renderer:${msg.type()}]`, msg.text()));
      page.on('pageerror', (err) => console.error('[renderer:pageerror]', err.message));
    }
    // The main process may show a boot splash first; wait for the real renderer
    // document before tests touch app localStorage or query app controls.
    await page.waitForLoadState('domcontentloaded');
    await waitForRendererRoot(app, page);
    // Windows hosts without a set-up sandbox get a setup offer card a few seconds after
    // launch; unrelated specs must not have it float over their controls.
    await page.evaluate(() => {
      localStorage.setItem('kodax-space.sandbox-setup-offer.dismissed', '1');
    });

    // hook：把 project dir 注入 store + recent list + reload，让 textarea / ModeSelector 都活
    // 抽到这里避免 3 个 spec 都拷一份相同 4 行代码 (review LOW: dedup)
    const seedProject = async (projectDir: string): Promise<void> => {
      await page.evaluate((p) => {
        return (
          window as unknown as {
            kodaxSpace: { invoke: (n: string, i: unknown) => Promise<unknown> };
          }
        ).kodaxSpace.invoke('project.recent.add', { path: p });
      }, projectDir);
      // project.recent.add can push the still-hydrated default workspace back
      // through renderer state. Persist the selected test project only after
      // that main-process mutation has completed so reload cannot race it.
      await page.evaluate((p) => {
        localStorage.setItem('kodax-space.currentProjectPath', p);
      }, projectDir);
      await page.reload();
      await page.waitForLoadState('domcontentloaded');
      await page.waitForFunction(
        (p) => localStorage.getItem('kodax-space.currentProjectPath') === p,
        projectDir,
      );
    };

    return {
      app,
      executablePath: app.process().spawnfile,
      page,
      testDataDir,
      seedProject,
      close: () => cleanupIsolatedSpace(app, testDataDir),
    };
  } catch (error) {
    await cleanupIsolatedSpace(app, testDataDir).catch((cleanupError: unknown) => {
      throw new AggregateError(
        [error, cleanupError],
        'Space renderer and isolated cleanup failed',
        {
          cause: error,
        },
      );
    });
    throw error;
  }
}
