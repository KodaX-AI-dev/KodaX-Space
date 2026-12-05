// Binary & Large-File Shadow Extractor for LLM Wiki raw/ sources (F154 T6).
//
// Reuses Space's existing isolated V8 Worker (partner-source-extraction-runner)
// for PDF/DOCX/XLSX/PPTX extraction — never parses Office/PDF in the main process.
// Chunks binary text output and oversized plain text (>120 KB) into
// `.wiki/extracted/<source-key>.md` or `.part1.md`..`.partN.md` with
// `[SOURCE: <origin> | part n of N]` headers.

import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { PartnerSourceExtractionFormat } from '../kodax/partner-source-extraction-protocol.js';
import { runPartnerSourceStructuredExtractionWorker } from '../kodax/partner-source-extraction-runner.js';
import {
  WIKI_EXTRACTED_REL,
  atomicWriteFile,
  normalizeWikiRelPath,
  resolveSafeWikiPath,
} from './fs-utils.js';

export const LARGE_PLAIN_TEXT_THRESHOLD_BYTES = 120 * 1024;
export const DEFAULT_EXTRACTED_CHUNK_CHARS = 48_000;

const BINARY_PROBE_BYTES = 8192;
const MAX_SOURCE_KEY_STEM = 48;

export type BinaryTextExtractor = (
  format: PartnerSourceExtractionFormat,
  bytes: Buffer,
  options?: { readonly signal?: AbortSignal },
) => Promise<{ readonly text: string; readonly warnings?: readonly string[] }>;

export interface ExtractWikiSourceShadowInput {
  readonly rootDir: string;
  readonly rawRelPath: string;
  readonly origin: string;
  readonly maxChunkChars?: number;
  readonly signal?: AbortSignal;
  /** Injectable extractor for deterministic tests; defaults to isolated Worker runner. */
  readonly extractBinary?: BinaryTextExtractor;
}

export interface ExtractWikiSourceShadowResult {
  readonly needsShadow: boolean;
  readonly format: PartnerSourceExtractionFormat | 'large-text' | 'plain-text';
  readonly extractedPaths: readonly string[];
  readonly extractedChars: number;
  readonly warnings: readonly string[];
}

export function detectBinaryExtractionFormat(
  filePath: string,
): PartnerSourceExtractionFormat | null {
  switch (path.extname(filePath).toLowerCase()) {
    case '.pdf':
      return 'PDF';
    case '.docx':
      return 'DOCX';
    case '.xlsx':
      return 'XLSX';
    case '.pptx':
      return 'PPTX';
    default:
      return null;
  }
}

export function hasBinaryNullByte(bytes: Buffer): boolean {
  const limit = Math.min(bytes.byteLength, BINARY_PROBE_BYTES);
  for (let i = 0; i < limit; i += 1) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

function decodeStrictUtf8(bytes: Buffer, ext: string): string {
  if (hasBinaryNullByte(bytes)) {
    throw new Error(`Unsupported binary file format (${ext || 'unknown'}): cannot extract plain text.`);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    throw new Error(
      `Unsupported binary file format (${ext || 'unknown'}): file is not valid UTF-8 text.`,
      { cause: error },
    );
  }
}

function deriveSourceKey(rawRelPath: string): string {
  const baseName = path.posix.basename(rawRelPath);
  const ext = path.posix.extname(baseName);
  const rawStem = ext ? baseName.slice(0, -ext.length) : baseName;
  const safeStem = rawStem
    .replace(/[^A-Za-z0-9\u4e00-\u9fff._-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, MAX_SOURCE_KEY_STEM)
    .replace(/-+$/g, '');
  const hash = createHash('sha256').update(rawRelPath).digest('hex').slice(0, 8);
  return `${safeStem || 'source'}-${hash}`;
}

export function chunkExtractedText(text: string, maxChunkChars: number): string[] {
  const limit = Math.max(200, Math.trunc(maxChunkChars));
  if (text.length <= limit) return [text];

  const chunks: string[] = [];
  let offset = 0;
  const minBreakOffset = Math.floor(limit * 0.6);

  while (offset < text.length) {
    if (text.length - offset <= limit) {
      chunks.push(text.slice(offset));
      break;
    }

    const windowEnd = offset + limit;
    const paraBreak = text.lastIndexOf('\n\n', windowEnd);
    let splitAt: number;
    if (paraBreak >= offset + minBreakOffset) {
      splitAt = paraBreak + 2;
    } else {
      const lineBreak = text.lastIndexOf('\n', windowEnd);
      splitAt = lineBreak >= offset + minBreakOffset ? lineBreak + 1 : windowEnd;
    }

    chunks.push(text.slice(offset, splitAt));
    offset = splitAt;
  }

  return chunks;
}

function sanitizeHeaderOrigin(origin: string): string {
  return origin.replace(/[\r\n]+/g, ' ').trim() || 'unknown';
}

const defaultBinaryExtractor: BinaryTextExtractor = async (format, bytes, options) => {
  const extracted = await runPartnerSourceStructuredExtractionWorker(format, bytes, {
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  return {
    text: extracted.text,
    warnings: extracted.warnings,
  };
};

async function writeShadowChunks(
  resolvedRoot: string,
  rawRelPath: string,
  origin: string,
  chunks: readonly string[],
): Promise<string[]> {
  const sourceKey = deriveSourceKey(rawRelPath);
  const safeOrigin = sanitizeHeaderOrigin(origin);
  const totalParts = chunks.length;
  const extractedPaths: string[] = [];

  for (let i = 0; i < totalParts; i += 1) {
    const partName =
      totalParts === 1 ? `${sourceKey}.md` : `${sourceKey}.part${i + 1}.md`;
    const relPath = `${WIKI_EXTRACTED_REL}/${partName}`;
    const absPath = resolveSafeWikiPath(resolvedRoot, relPath);
    const header = `[SOURCE: ${safeOrigin} | part ${i + 1} of ${totalParts}]\n\n`;
    await atomicWriteFile(absPath, `${header}${chunks[i] ?? ''}`);
    extractedPaths.push(relPath);
  }

  return extractedPaths;
}

export async function extractWikiSourceShadow(
  input: ExtractWikiSourceShadowInput,
): Promise<ExtractWikiSourceShadowResult> {
  const resolvedRoot = path.resolve(input.rootDir);
  const normalizedRawRel = normalizeWikiRelPath(input.rawRelPath);
  if (!normalizedRawRel.startsWith('raw/') || normalizedRawRel === 'raw/') {
    throw new Error(`rawRelPath must reside under raw/: ${input.rawRelPath}`);
  }

  const absRawPath = resolveSafeWikiPath(resolvedRoot, normalizedRawRel);
  const bytes = await fs.readFile(absRawPath);
  const maxChunkChars = input.maxChunkChars ?? DEFAULT_EXTRACTED_CHUNK_CHARS;
  const binaryFormat = detectBinaryExtractionFormat(normalizedRawRel);

  if (binaryFormat) {
    const extractor = input.extractBinary ?? defaultBinaryExtractor;
    const extracted = await extractor(binaryFormat, bytes, {
      ...(input.signal ? { signal: input.signal } : {}),
    });
    const chunks = chunkExtractedText(extracted.text, maxChunkChars);
    const extractedPaths = await writeShadowChunks(
      resolvedRoot,
      normalizedRawRel,
      input.origin,
      chunks,
    );
    return {
      needsShadow: true,
      format: binaryFormat,
      extractedPaths,
      extractedChars: extracted.text.length,
      warnings: [...(extracted.warnings ?? [])],
    };
  }

  const text = decodeStrictUtf8(bytes, path.posix.extname(normalizedRawRel));
  if (bytes.byteLength <= LARGE_PLAIN_TEXT_THRESHOLD_BYTES) {
    return {
      needsShadow: false,
      format: 'plain-text',
      extractedPaths: [],
      extractedChars: text.length,
      warnings: [],
    };
  }

  const chunks = chunkExtractedText(text, maxChunkChars);
  const extractedPaths = await writeShadowChunks(
    resolvedRoot,
    normalizedRawRel,
    input.origin,
    chunks,
  );
  return {
    needsShadow: true,
    format: 'large-text',
    extractedPaths,
    extractedChars: text.length,
    warnings: [],
  };
}
