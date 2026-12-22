import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { initWiki } from './init.js';
import {
  DEFAULT_EXTRACTED_CHUNK_CHARS,
  LARGE_PLAIN_TEXT_THRESHOLD_BYTES,
  detectBinaryExtractionFormat,
  extractWikiSourceShadow,
  type BinaryTextExtractor,
} from './binary-extract.js';

async function withWikiTmpdir(run: (rootDir: string) => Promise<void>): Promise<void> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-extract-'));
  const rootDir = path.join(base, 'wiki');
  await initWiki(rootDir, {
    template: 'general',
    name: 'Extract Test Wiki',
    description: 'Testing shadow extraction',
  });
  try {
    await run(rootDir);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
}

test('detectBinaryExtractionFormat identifies PDF, DOCX, XLSX, PPTX case-insensitively', () => {
  assert.equal(detectBinaryExtractionFormat('/tmp/report.pdf'), 'PDF');
  assert.equal(detectBinaryExtractionFormat('/tmp/Spec.DOCX'), 'DOCX');
  assert.equal(detectBinaryExtractionFormat('/tmp/model.xlsx'), 'XLSX');
  assert.equal(detectBinaryExtractionFormat('/tmp/deck.Pptx'), 'PPTX');
  assert.equal(detectBinaryExtractionFormat('/tmp/notes.md'), null);
  assert.equal(detectBinaryExtractionFormat('/tmp/data.txt'), null);
});

test('extractWikiSourceShadow skips shadow generation for small plain text files', async () => {
  await withWikiTmpdir(async (rootDir) => {
    const rawRelPath = 'raw/notes.md';
    await fs.writeFile(path.join(rootDir, rawRelPath), '# Small note\n\nShort body.\n', 'utf8');

    let extractorCalled = false;
    const fakeExtractor: BinaryTextExtractor = async () => {
      extractorCalled = true;
      return { text: 'unexpected' };
    };

    const result = await extractWikiSourceShadow({
      rootDir,
      rawRelPath,
      origin: '/Users/demo/notes.md',
      extractBinary: fakeExtractor,
    });

    assert.equal(extractorCalled, false);
    assert.equal(result.needsShadow, false);
    assert.equal(result.format, 'plain-text');
    assert.deepEqual(result.extractedPaths, []);
  });
});

test('extractWikiSourceShadow invokes isolated extractor for binary docs and writes [SOURCE: ... | part n of N] shadow', async () => {
  await withWikiTmpdir(async (rootDir) => {
    const rawRelPath = 'raw/Q4-Report.pdf';
    const rawBytes = Buffer.from('%PDF-1.7 fake binary content');
    await fs.writeFile(path.join(rootDir, rawRelPath), rawBytes);

    const calls: Array<{ format: string; byteLength: number }> = [];
    const fakeExtractor: BinaryTextExtractor = async (format, bytes) => {
      calls.push({ format, byteLength: bytes.byteLength });
      return {
        text: 'Revenue grew 24% YoY to $12.4M.\nGross margin was 68.5%.',
        warnings: ['page 2 had embedded table'],
      };
    };

    const result = await extractWikiSourceShadow({
      rootDir,
      rawRelPath,
      origin: '/Users/demo/docs/Q4-Report.pdf',
      extractBinary: fakeExtractor,
    });

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], { format: 'PDF', byteLength: rawBytes.byteLength });
    assert.equal(result.needsShadow, true);
    assert.equal(result.format, 'PDF');
    assert.equal(result.extractedPaths.length, 1);
    assert.match(result.extractedPaths[0]!, /^\.wiki\/extracted\/.+\.md$/);
    assert.deepEqual(result.warnings, ['page 2 had embedded table']);

    const written = await fs.readFile(path.join(rootDir, result.extractedPaths[0]!), 'utf8');
    assert.ok(written.startsWith('[SOURCE: /Users/demo/docs/Q4-Report.pdf | part 1 of 1]\n\n'));
    assert.match(written, /Revenue grew 24% YoY/);
  });
});

test('extractWikiSourceShadow chunks oversized plain text (>120 KB) into .part1.md..partN.md with headers', async () => {
  await withWikiTmpdir(async (rootDir) => {
    const rawRelPath = 'raw/large-transcript.txt';
    const line = 'Line with factual content and metrics 1234567890.\n';
    const repeatCount = Math.ceil((LARGE_PLAIN_TEXT_THRESHOLD_BYTES + 20_000) / line.length);
    const fullText = Array.from({ length: repeatCount }, (_, i) => `[${i}] ${line}`).join('');
    assert.ok(Buffer.byteLength(fullText, 'utf8') > LARGE_PLAIN_TEXT_THRESHOLD_BYTES);
    await fs.writeFile(path.join(rootDir, rawRelPath), fullText, 'utf8');

    const result = await extractWikiSourceShadow({
      rootDir,
      rawRelPath,
      origin: '/Users/demo/large-transcript.txt',
      maxChunkChars: DEFAULT_EXTRACTED_CHUNK_CHARS,
    });

    assert.equal(result.needsShadow, true);
    assert.equal(result.format, 'large-text');
    assert.ok(result.extractedPaths.length >= 3, `expected >= 3 parts, got ${result.extractedPaths.length}`);

    const totalParts = result.extractedPaths.length;
    const reconstructed: string[] = [];
    for (let i = 0; i < totalParts; i += 1) {
      const rel = result.extractedPaths[i]!;
      assert.match(rel, new RegExp(`^\\.wiki/extracted/.+\\.part${i + 1}\\.md$`));
      const content = await fs.readFile(path.join(rootDir, rel), 'utf8');
      const expectedHeader = `[SOURCE: /Users/demo/large-transcript.txt | part ${i + 1} of ${totalParts}]\n\n`;
      assert.ok(content.startsWith(expectedHeader), `part ${i + 1} header mismatch`);
      reconstructed.push(content.slice(expectedHeader.length));
    }

    assert.equal(reconstructed.join(''), fullText);
  });
});

test('extractWikiSourceShadow chunks large binary extraction output into multiple part files and propagates worker errors', async () => {
  await withWikiTmpdir(async (rootDir) => {
    const rawRelPath = 'raw/manual.docx';
    await fs.writeFile(path.join(rootDir, rawRelPath), Buffer.from('PK\x03\x04fake-docx'));

    const bigText = `${'Paragraph A\n\n'.repeat(40)}${'Paragraph B\n\n'.repeat(40)}`;
    const result = await extractWikiSourceShadow({
      rootDir,
      rawRelPath,
      origin: '/docs/manual.docx',
      maxChunkChars: 300,
      extractBinary: async () => ({ text: bigText }),
    });

    assert.equal(result.needsShadow, true);
    assert.equal(result.format, 'DOCX');
    assert.ok(result.extractedPaths.length > 2);
    const first = await fs.readFile(path.join(rootDir, result.extractedPaths[0]!), 'utf8');
    assert.ok(first.startsWith(`[SOURCE: /docs/manual.docx | part 1 of ${result.extractedPaths.length}]\n\n`));

    const brokenRelPath = 'raw/corrupt.pptx';
    await fs.writeFile(path.join(rootDir, brokenRelPath), Buffer.from('not-a-zip'));
    await assert.rejects(
      () =>
        extractWikiSourceShadow({
          rootDir,
          rawRelPath: brokenRelPath,
          origin: '/docs/corrupt.pptx',
          extractBinary: async () => {
            throw new Error('corrupt PPTX archive');
          },
        }),
      /corrupt PPTX archive/,
    );
  });
});

test('extractWikiSourceShadow rejects unsupported binary files cleanly', async () => {
  await withWikiTmpdir(async (rootDir) => {
    const rawRelPath = 'raw/archive.bin';
    await fs.writeFile(path.join(rootDir, rawRelPath), Buffer.from([0x00, 0x01, 0xff, 0xfe, 0x00]));

    await assert.rejects(
      () =>
        extractWikiSourceShadow({
          rootDir,
          rawRelPath,
          origin: '/Users/demo/archive.bin',
        }),
      /unsupported binary/i,
    );
  });
});
