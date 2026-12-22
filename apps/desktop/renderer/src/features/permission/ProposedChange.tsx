import type { PermissionRequestPayload } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';

type Diff = NonNullable<PermissionRequestPayload['diff']>;
type LineKind = 'added' | 'removed' | 'hunk' | 'context';

const LINE_CLASS: Record<LineKind, string> = {
  added: 'text-ok bg-ok/10',
  removed: 'text-danger bg-danger/10',
  hunk: 'text-fg-muted',
  context: 'text-fg-secondary',
};

function lineKind(line: string): LineKind {
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+')) return 'added';
  if (line.startsWith('-')) return 'removed';
  return 'context';
}

/** The change a file tool would make, as the Runtime worked it out before asking. */
export function ProposedChange({ diff }: { readonly diff: Diff }): JSX.Element {
  const { t } = useI18n();
  const lines = diff.unified.replace(/\n$/, '').split('\n');
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2 text-[11px] font-mono uppercase text-fg-muted">
        {t('permission.proposedChange')}
        <span className="normal-case text-ok">+{diff.added}</span>
        <span className="normal-case text-danger">−{diff.removed}</span>
      </div>
      <pre className="text-xs font-mono bg-surface border border-border-default rounded py-1 overflow-auto max-h-64">
        {lines.map((line, index) => {
          const kind = lineKind(line);
          return (
            <div key={index} data-line={kind} className={`px-2 ${LINE_CLASS[kind]}`}>
              {line || ' '}
            </div>
          );
        })}
      </pre>
      {diff.truncated && (
        <div data-truncated className="text-[11px] text-warn">
          {t('permission.proposedChangeTruncated')}
        </div>
      )}
    </div>
  );
}
