import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parse } from 'yaml';
import { SOURCE_JOBS } from '../ci-source-gate.mjs';

const workflow = async (name) =>
  parse(await readFile(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8'));

test('release cannot publish without complete source and packaged acceptance, including Intel', async () => {
  const release = await workflow('release.yml');
  assert.deepEqual(release.jobs.release.needs, ['source', 'build', 'acceptance']);
  assert.match(release.jobs.release.if, /github.event_name == 'push'/);
  assert.match(release.jobs.release.if, /refs\/tags\/v/);
  assert.equal(
    release.jobs.build.needs,
    undefined,
    'packaging must run concurrently with source checks',
  );
  assert.deepEqual(release.jobs.build.strategy.matrix.include.map((item) => item.os).sort(), [
    'macos-15-intel',
    'macos-latest',
    'ubuntu-24.04-arm',
    'ubuntu-latest',
    'windows-latest',
  ]);
  assert.deepEqual(release.jobs.acceptance.strategy.matrix.include.map((item) => item.os).sort(), [
    'macos-15-intel',
    'macos-latest',
    'ubuntu-24.04-arm',
    'ubuntu-latest',
    'windows-latest',
  ]);
  const publishChecks = release.jobs.release.steps.find(
    (step) => step.name === 'Recheck source and accepted installer checksums',
  );
  assert.match(publishChecks.run, /ci-source-gate.mjs verify/);
  assert.match(publishChecks.run, /release-candidate.mjs publish/);
});

test('source gates require every actual matrix job and release does not repeat their unit tests', async () => {
  const ci = await workflow('ci.yml');
  const build = await workflow('build.yml');
  const release = await workflow('release.yml');
  assert.deepEqual(SOURCE_JOBS['ci.yml'], [
    ...ci.jobs.test.strategy.matrix.include.map((item) => `${item.os} / E2E shard ${item.shard}`),
    ci.jobs.gate.name,
  ]);
  assert.deepEqual(SOURCE_JOBS['build.yml'], [
    ...build.jobs.smoke.strategy.matrix.os.map((os) => `Smoke build (${os})`),
    build.jobs.lint.name,
    build.jobs.gate.name,
  ]);
  for (const job of [ci.jobs.test, release.jobs.build]) {
    assert.equal(
      job.steps.some((step) => /npm test|npm run typecheck/.test(step.run || '')),
      false,
    );
  }
  assert.equal(build.jobs.smoke.steps.filter((step) => step.run === 'npm test').length, 1);
  for (const source of [ci, build]) {
    assert.equal(source.jobs.gate.if, 'always()');
    assert.equal(
      source.on.push['paths-ignore'],
      undefined,
      'required workflows must still report a gate on docs changes',
    );
  }
});

test('acceptance receipts require success and retry evidence survives a green run', async () => {
  const release = await workflow('release.yml');
  const ci = await workflow('ci.yml');
  const steps = release.jobs.acceptance.steps;
  const acceptanceIndex = steps.findIndex(
    (step) => step.name === 'Packaged SDK consumer acceptance',
  );
  const windowingIndex = steps.findIndex(
    (step) => step.name === 'Packaged transcript windowing baseline',
  );
  const receiptIndex = steps.findIndex((step) => step.name === 'Record accepted candidate');
  assert.ok(receiptIndex > acceptanceIndex);
  assert.ok(windowingIndex > acceptanceIndex && receiptIndex > windowingIndex);
  assert.match(steps[windowingIndex].run, /perf-baseline\.mjs --grep coder-10k/);
  for (const index of [acceptanceIndex, windowingIndex])
    assert.equal(steps[index]['continue-on-error'], undefined);
  assert.equal(steps[receiptIndex].if, undefined, 'default success condition must guard receipts');
  for (const job of [ci.jobs.test, release.jobs.acceptance]) {
    assert.ok(
      job.steps.some(
        (step) => step.uses === 'actions/upload-artifact@v4' && step.if === 'always()',
      ),
    );
  }
});

test('each isolated Windows E2E runner prepares native artifacts before running the suite', async () => {
  const ci = await workflow('ci.yml');
  const release = await workflow('release.yml');
  for (const job of [ci.jobs.test, release.jobs.acceptance]) {
    const warmup = job.steps.findIndex(
      (step) => step.run === 'node scripts/test/warm-kodax-native-artifacts.mjs',
    );
    const e2e = job.steps.findIndex((step) => (step.run || '').includes('npm run e2e:run'));
    assert.ok(warmup >= 0 && warmup < e2e, 'runner isolation must not remove native readiness');
  }
});

test('source runners install Electron before entering bounded unit or UI tests', async () => {
  const build = await workflow('build.yml');
  const ci = await workflow('ci.yml');
  for (const job of [build.jobs.smoke, ci.jobs.test]) {
    const prepare = job.steps.findIndex(
      (step) => step.run === 'node node_modules/electron/install.js',
    );
    const tests = job.steps.findIndex((step) => /npm test|npm run e2e:run/.test(step.run || ''));
    assert.ok(
      prepare >= 0 && prepare < tests,
      'binary download must finish before a test deadline starts',
    );
    assert.equal(
      job.steps[prepare].env.ELECTRON_MIRROR,
      'https://github.com/electron/electron/releases/download/',
    );
    assert.ok(job.steps[prepare]['timeout-minutes'] > 0);
  }
});

test('Linux release packages glibc 2.28 native modules and gates every shipped ELF', async () => {
  const build = (await workflow('release.yml')).jobs.build;
  const steps = build.steps;
  const at = (name) => steps.findIndex((step) => step.name === name);
  const rebuild = at('Rebuild Linux native modules for glibc 2.28');
  const pack = at('Build installer');
  const gate = at('Verify Linux glibc 2.28 compatibility');
  assert.ok(at('Install dependencies') < rebuild && rebuild < pack && pack < gate);
  assert.match(steps[rebuild].run, /quay\.io\/pypa\/\$\{\{ matrix\.manylinux \}\}/);
  assert.match(steps[rebuild].run, /scripts\/linux-native-glibc228\.sh/);
  assert.match(steps[gate].run, /check-linux-glibc\.mjs "out\/\$\{\{ matrix\.unpacked \}\}"/);
  assert.equal(steps[rebuild].if, "runner.os == 'Linux'");
  assert.equal(steps[gate].if, "runner.os == 'Linux'");
  // F150: each Linux architecture builds natively in its own glibc 2.28 container.
  const linux = build.strategy.matrix.include.filter((item) => item.os.startsWith('ubuntu-'));
  assert.deepEqual(
    linux.map(({ os, build_script, unpacked, manylinux }) => ({
      os,
      build_script,
      unpacked,
      manylinux,
    })),
    [
      {
        os: 'ubuntu-latest',
        build_script: 'build:linux',
        unpacked: 'linux-unpacked',
        manylinux: 'manylinux_2_28_x86_64',
      },
      {
        os: 'ubuntu-24.04-arm',
        build_script: 'build:linux:arm64',
        unpacked: 'linux-arm64-unpacked',
        manylinux: 'manylinux_2_28_aarch64',
      },
    ],
  );
});

test('Windows zip fallbacks follow the system-named installers', async () => {
  const release = await workflow('release.yml');
  const step = release.jobs.build.steps.find(
    (s) => s.name === 'Create Windows zip fallback downloads',
  );
  const filter = /-Filter "([^"]+)"/.exec(step.run)[1];
  const builder = parse(
    await readFile(new URL('../../electron-builder.yml', import.meta.url), 'utf8'),
  );
  for (const kind of ['Setup', 'Portable']) {
    const artifact = builder[kind === 'Setup' ? 'nsis' : 'portable'].artifactName
      .replace('${version}', '1.2.3')
      .replace('${arch}', 'x64')
      .replace('${ext}', 'exe');
    // The filter is a leading wildcard plus a suffix; the artifact name must end with that suffix.
    const suffix = filter.replace('$kind', kind).slice(1);
    assert.ok(
      filter.startsWith('*') && artifact.endsWith(suffix),
      `${artifact} must match ${filter}`,
    );
  }
});
