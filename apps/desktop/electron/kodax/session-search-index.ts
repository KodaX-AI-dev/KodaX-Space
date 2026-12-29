import { DatabaseSync } from 'node:sqlite';
import { rmSync } from 'node:fs';
import type { SessionConversationHistoryEntry } from '@kodax-ai/kodax/session';

export interface SearchSource {
  id: string;
  stamp: string;
}
export interface SearchText {
  role: 'user' | 'assistant';
  text: string;
}

export function searchableMessages(
  messages: readonly SessionConversationHistoryEntry['message'][],
): SearchText[] {
  const result: SearchText[] = [];
  for (const m of messages) {
    if (m._synthetic || m._source || m._sideReport || m.role === 'system') continue;
    const text =
      typeof m.content === 'string'
        ? m.content
        : m.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
    if (text.trim()) result.push({ role: m.role, text });
  }
  return result;
}

// A contentless candidate index. Adjacent pairs span Latin/CJK transitions.
// SDK text is checked before returning a snippet, including punctuation and spacing.
function terms(text: string, query = false): Set<string> {
  const tokens = new Set<string>();
  for (const match of text.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) {
    let prior = '';
    for (const c of match[0]) {
      if (!query || c === match[0]) tokens.add(c);
      if (prior) tokens.add(prior + c);
      prior = c;
    }
  }
  return tokens;
}

export function matchMessage(texts: SearchText[], query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  for (let i = texts.length - 1; i >= 0; i--) {
    const { text, role } = texts[i]!;
    const lower = text.toLowerCase();
    if (!terms.every((term) => lower.includes(term))) continue;
    const start = lower.indexOf(terms[0]!);
    const snippet = text
      .slice(Math.max(0, start - 36), start + terms[0]!.length + 72)
      .replace(/\s+/g, ' ');
    return { role, snippet };
  }
  return undefined;
}

// Discard message text before reading the next session in a batch.
export function indexRow(source: SearchSource, texts: readonly string[]) {
  const all = new Set<string>();
  for (const text of texts) for (const word of terms(text)) all.add(word);
  return { source, tokens: [...all].join(' ') };
}

export class SessionSearchIndex {
  private readonly db: DatabaseSync;
  constructor(path: string) {
    try {
      this.db = openIndex(path);
    } catch (error) {
      // SQLite primary result codes SQLITE_CORRUPT and SQLITE_NOTADB only.
      const code = (error as { errcode?: number }).errcode;
      if (code === undefined || ![11, 26].includes(code & 255)) throw error;
      console.warn('[search] rebuilding corrupt local index', code);
      for (const suffix of ['-wal', '-shm', '']) rmSync(path + suffix, { force: true });
      this.db = openIndex(path);
    }
  }
  close(): void {
    this.db.close();
  }
  remove(id: string): void {
    this.db.prepare('DELETE FROM sources WHERE id=?').run(id);
  }
  reconcile(sources: readonly SearchSource[], complete: boolean): SearchSource[] {
    const desired = new Map(sources.map((s) => [s.id, s]));
    const stale: string[] = [];
    for (const row of this.db.prepare('SELECT id,stamp FROM sources').all()) {
      const id = String(row.id);
      const source = desired.get(id);
      if (source && row.stamp === JSON.stringify(source.stamp)) desired.delete(id);
      else if (source || complete) stale.push(id);
    }
    if (stale.length)
      this.transaction(() => {
        for (const id of stale) this.remove(id);
      });
    return [...desired.values()];
  }
  replace(source: SearchSource, texts: readonly string[]): void {
    this.replaceMany([indexRow(source, texts)]);
  }
  replaceMany(rows: readonly ReturnType<typeof indexRow>[]): void {
    if (!rows.length) return;
    const insert = this.db.prepare('INSERT INTO sources(id,stamp) VALUES(?,?)');
    const index = this.db.prepare('INSERT INTO terms(rowid,tokens) VALUES(?,?)');
    this.transaction(() => {
      for (const { source, tokens } of rows) {
        this.remove(source.id);
        // Watcher stamps contain NUL separators, which truncate SQLite TEXT on read.
        const result = insert.run(source.id, JSON.stringify(source.stamp));
        index.run(result.lastInsertRowid, tokens);
      }
    });
  }
  match(query: string): string[] {
    const expression = [...terms(query, true)]
      .slice(0, 64)
      .map((t) => '"' + t + '"')
      .join(' AND ');
    if (!expression) return [];
    return this.db
      .prepare('SELECT id FROM sources JOIN terms ON terms.rowid=sources.rowid WHERE terms MATCH ?')
      .all(expression)
      .map((r) => String(r.id));
  }
  private transaction(write: () => void): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      write();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}

function openIndex(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA busy_timeout=1500; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
     CREATE TABLE IF NOT EXISTS sources(rowid INTEGER PRIMARY KEY,id TEXT UNIQUE NOT NULL,stamp TEXT NOT NULL);
     CREATE VIRTUAL TABLE IF NOT EXISTS terms USING fts5(tokens,content='',contentless_delete=1,detail=none,tokenize='unicode61 remove_diacritics 0');
     CREATE TRIGGER IF NOT EXISTS remove_terms AFTER DELETE ON sources BEGIN
       DELETE FROM terms WHERE rowid=old.rowid;
     END;`);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
