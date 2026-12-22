export interface ActiveSlashCompletion {
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

export interface SlashCompletionReplacement {
  readonly text: string;
  readonly caret: number;
}

const SLASH_ARG_ALIASES: Readonly<Record<string, string>> = {
  ctx: 'status',
  del: 'delete',
  ext: 'extensions',
  h: 'help',
  info: 'status',
  m: 'model',
  reason: 'reasoning',
  recovery: 'recover',
  resume: 'load',
  ri: 'repointel',
  rm: 'delete',
  t: 'thinking',
  think: 'thinking',
  '?': 'help',
};

const DYNAMIC_ARG_COMPLETION_COMMANDS = new Set([
  'delete',
  'fallback',
  'help',
  'load',
  'model',
  'provider',
]);

const STATIC_ARG_OPTIONS: Readonly<Record<string, readonly string[]>> = {
  extensions: ['status', 'refresh', 'sdk'],
  goal: ['status', 'update', 'pause', 'resume', 'clear', 'help', '--tokens'],
  mcp: ['status', 'refresh'],
  memory: ['list', 'candidates', 'show', 'approve', 'forget', 'open', 'help'],
  mode: ['plan', 'accept-edits', 'auto', 'full-access'],
  paste: ['list', 'show', 'help'],
  reasoning: ['off', 'auto', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  recover: ['seed', 'prompt', 'candidate', 'help'],
  repointel: ['status', 'warm'],
  script: ['on', 'off'],
  'stall-log': ['on', 'off'],
  status: ['workspace', 'worktree', 'runtime', 'peers'],
  thinking: ['on', 'off', 'auto', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  'work-mode': ['agent', 'coding'],
};

export function findCommandSlashIndex(beforeCursor: string): number {
  let idx = beforeCursor.lastIndexOf('/');
  if (idx === -1) return -1;

  while (idx > 0 && !/\s/.test(beforeCursor[idx - 1] ?? '')) {
    idx = beforeCursor.lastIndexOf('/', idx - 1);
    if (idx === -1) return -1;
  }
  return idx;
}

export function getActiveSlashCompletion(
  text: string,
  cursorPos: number,
): ActiveSlashCompletion | null {
  const caret = Math.max(0, Math.min(cursorPos, text.length));
  const beforeCursor = text.slice(0, caret);
  const slashIndex = findCommandSlashIndex(beforeCursor);
  if (slashIndex === -1) return null;

  let end = caret;
  while (end < text.length && !/\s/.test(text[end] ?? '')) {
    end++;
  }

  return {
    start: slashIndex,
    end,
    query: beforeCursor.slice(slashIndex),
  };
}

export function replaceActiveSlashCompletion(
  text: string,
  active: ActiveSlashCompletion,
  insertText: string,
): SlashCompletionReplacement {
  const suffix = text.slice(active.end);
  const reuseExistingSeparator = /\s$/.test(insertText) && /^\s/.test(suffix);
  const effectiveInsertText = reuseExistingSeparator ? insertText.trimEnd() : insertText;
  const nextText = text.slice(0, active.start) + effectiveInsertText + suffix;
  return {
    text: nextText,
    caret: active.start + effectiveInsertText.length + (reuseExistingSeparator ? 1 : 0),
  };
}

/** The composer and the menu use the same argument position, aliases and choices. */
export function slashArgCompletion(query: string) {
  const match = query.trimStart().match(/^\/([^\s:]+)\s+(.*)$/);
  const rawCommand = match?.[1];
  if (!rawCommand) return null;
  const lower = rawCommand.toLowerCase();
  const command = Object.hasOwn(SLASH_ARG_ALIASES, lower) ? SLASH_ARG_ALIASES[lower] : lower;
  if (!command) return null;
  const spans = scanArgSpans(match?.[2] ?? '');
  const endsWithSpace = /\s$/.test(query);
  const first = spans[0]?.value.toLowerCase();
  const prefix = endsWithSpace ? '' : (spans.at(-1)?.value.toLowerCase() ?? '');
  const argIndex = endsWithSpace ? spans.length : Math.max(0, spans.length - 1);

  if (DYNAMIC_ARG_COMPLETION_COMMANDS.has(command)) {
    // Help topics are optional. Offer them only after the user starts typing.
    if (argIndex !== 0 || (command === 'help' && !spans.length)) return null;
    return { command, rawCommand, prefix, options: [] };
  }

  if (!Object.hasOwn(STATIC_ARG_OPTIONS, command)) return null;
  const sdk = command === 'extensions' && first === 'sdk';
  if (argIndex > 1 || (argIndex === 1 && !sdk)) return null;
  const options = argIndex === 0 ? STATIC_ARG_OPTIONS[command] : ['load'];
  if (!options) return null;
  const hasNext = sdk && argIndex === 0;
  if (!hasNext && !options.some((option) => option.startsWith(prefix) && option !== prefix))
    return null;
  return { command, rawCommand, prefix, options };
}

export function shouldOpenWorkflowSlashCompletion(query: string): boolean {
  const trimmedQuery = query.trimStart();
  const match = trimmedQuery.match(/^\/workflow(?:\s+(.*))?$/i);
  if (!match) return false;
  const rest = match[1] ?? '';
  if (rest === '') return true;

  const spans = scanArgSpans(rest);
  const endsWithSpace = /\s$/.test(trimmedQuery);
  const first = spans[0]?.value.toLowerCase();
  if (!first) return true;

  if (spans.length === 1 && !endsWithSpace) return true;
  const valueOwner = endsWithSpace ? spans.at(-1)?.value : spans.at(-2)?.value;
  if (first === 'runs' && valueOwner === '--limit') return false;
  return ['runs', 'show', 'pause', 'resume', 'stop'].includes(first);
}

export function shouldOpenSlashCompletion(query: string): boolean {
  const trimmedQuery = query.trimStart();
  if (!trimmedQuery.startsWith('/')) return false;
  if (!/\s/.test(trimmedQuery)) return true;
  if (shouldOpenWorkflowSlashCompletion(trimmedQuery)) return true;
  return slashArgCompletion(trimmedQuery) !== null;
}

export function scanArgSpans(rest: string): Array<{ value: string; start: number }> {
  const result: Array<{ value: string; start: number }> = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rest)) !== null) {
    result.push({ value: m[1] ?? m[2] ?? '', start: m.index });
  }
  return result;
}
