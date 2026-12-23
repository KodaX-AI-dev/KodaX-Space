import { useState } from 'react';
import { FlaskConical, Globe } from 'lucide-react';
import {
  isLocalOrLanUrl,
  validateAutomationHttpUrl,
  type AutomationTriggerT,
  type ChannelOutput,
  type DataWatchConditionOpT,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';

type FeedTrigger = Extract<AutomationTriggerT, { kind: 'feed' }>;
type DataWatchTrigger = Extract<AutomationTriggerT, { kind: 'data_watch' }>;
type DryRunResult = ChannelOutput<'automation.dryRunTrigger'>;

const NUMERIC_CONDITION_OPS = new Set<DataWatchConditionOpT>(['>', '>=', '<', '<=', 'gt', 'gte', 'lt', 'lte']);
const CONDITION_OP_ALIASES: Readonly<Record<string, DataWatchConditionOpT>> = {
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
  eq: '==',
  neq: '!=',
};

function normalizeConditionOp(op: DataWatchConditionOpT): DataWatchConditionOpT {
  return CONDITION_OP_ALIASES[op] ?? op;
}

function parseKeywordInput(raw: string): string[] | undefined {
  const list = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, 20);
  return list.length > 0 ? list : undefined;
}

function clampBoundedInt(raw: string, min: number, max: number, fallback: number): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

function clampOptionalInt(raw: string, min: number, max: number): number | undefined {
  if (raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

export function TriggerDryRunResultBox({
  index,
  error,
  result,
}: {
  readonly index: number;
  readonly error: string | null;
  readonly result: DryRunResult | null;
}): JSX.Element | null {
  const { t } = useI18n();
  if (!error && !result) return null;
  return (
    <div
      data-testid={`automation-trigger-test-result-${index}`}
      className={`flex flex-col gap-1.5 rounded-lg border p-2.5 text-[11px] ${
        error || result?.errorKind
          ? 'border-red-500/30 bg-red-500/10 text-red-300'
          : result?.matched
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
            : 'border-border-default bg-surface text-fg-secondary'
      }`}
    >
      {error ? (
        <span>{error}</span>
      ) : result ? (
        <>
          <div className="flex flex-wrap items-center gap-2 font-medium">
            {result.errorKind ? (
              <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] uppercase">
                {result.errorKind}
              </span>
            ) : (
              <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] text-fg-primary">
                {t(result.matched ? 'automations.form.testMatched' : 'automations.form.testQuiet')}
              </span>
            )}
            <span>{result.errorMessage ?? result.summary}</span>
          </div>
          {result.deltaPreview && (
            <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded border border-border-default bg-surface p-2 font-mono text-[10px] text-fg-secondary">
              {result.deltaPreview}
            </pre>
          )}
        </>
      ) : null}
    </div>
  );
}

function LocalLanTargetBadge({
  triggerId,
  url,
}: {
  readonly triggerId: string;
  readonly url: string;
}): JSX.Element | null {
  const { t } = useI18n();
  if (!isLocalOrLanUrl(url)) return null;
  return (
    <span
      data-testid={`automation-trigger-lan-badge-${triggerId}`}
      className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300"
    >
      <Globe className="h-3 w-3" aria-hidden />
      {t('automations.form.lanTargetBadge')}
    </span>
  );
}

function useTriggerDryRun(
  projectRoot: string,
  buildTrigger: () => AutomationTriggerT,
): {
  readonly testing: boolean;
  readonly result: DryRunResult | null;
  readonly error: string | null;
  readonly reset: () => void;
  readonly run: () => Promise<void>;
} {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<DryRunResult | null>(null);
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const reset = (): void => {
    setResult(null);
    setCursor(undefined);
    setError(null);
  };

  const run = async (): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge || !projectRoot.trim()) return;
    setTesting(true);
    setError(null);
    try {
      const res = await bridge.invoke('automation.dryRunTrigger', {
        projectRoot: projectRoot.trim(),
        trigger: buildTrigger(),
        ...(cursor ? { previousCursor: cursor } : {}),
      });
      if (!res.ok) {
        setResult(null);
        setError(res.error.message);
        return;
      }
      setResult(res.data);
      if (res.data.nextCursor) setCursor(res.data.nextCursor);
    } finally {
      setTesting(false);
    }
  };

  return { testing, result, error, reset, run };
}

function BoundedIntInput({
  value,
  min,
  max,
  fallback,
  optional = false,
  onCommit,
  ...rest
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'min' | 'max'> & {
  readonly value: number | undefined;
  readonly min: number;
  readonly max: number;
  readonly fallback?: number;
  readonly optional?: boolean;
  readonly onCommit: (next: number | undefined) => void;
}): JSX.Element {
  const [draft, setDraft] = useState<string>(value === undefined ? '' : String(value));
  const [focused, setFocused] = useState(false);

  const displayed = focused ? draft : value === undefined ? '' : String(value);

  return (
    <input
      {...rest}
      type="number"
      min={min}
      max={max}
      value={displayed}
      onFocus={(e) => {
        setDraft(value === undefined ? '' : String(value));
        setFocused(true);
        rest.onFocus?.(e);
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (raw.trim() === '') {
          if (optional) onCommit(undefined);
          return;
        }
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
          onCommit(Math.trunc(parsed));
        }
      }}
      onBlur={(e) => {
        setFocused(false);
        const normalized = optional
          ? clampOptionalInt(draft, min, max)
          : clampBoundedInt(draft, min, max, fallback ?? min);
        onCommit(normalized);
        setDraft(normalized === undefined ? '' : String(normalized));
        rest.onBlur?.(e);
      }}
    />
  );
}

export function FeedTriggerFields({
  index,
  projectRoot,
  trigger,
  onChange,
}: {
  readonly index: number;
  readonly projectRoot: string;
  readonly trigger: FeedTrigger;
  readonly onChange: (next: FeedTrigger) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [includeDraft, setIncludeDraft] = useState(
    (trigger.filter?.includeKeywords ?? []).join(', '),
  );
  const [excludeDraft, setExcludeDraft] = useState(
    (trigger.filter?.excludeKeywords ?? []).join(', '),
  );
  const dryRun = useTriggerDryRun(projectRoot, () => ({ ...trigger, url: trigger.url.trim() }));
  const urlValid = validateAutomationHttpUrl(trigger.url).ok;

  const updateKeywords = (nextInclude: string, nextExclude: string): void => {
    setIncludeDraft(nextInclude);
    setExcludeDraft(nextExclude);
    const includeKeywords = parseKeywordInput(nextInclude);
    const excludeKeywords = parseKeywordInput(nextExclude);
    onChange({
      ...trigger,
      filter:
        includeKeywords || excludeKeywords
          ? {
              ...(includeKeywords ? { includeKeywords } : {}),
              ...(excludeKeywords ? { excludeKeywords } : {}),
            }
          : undefined,
    });
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-1 text-xs text-fg-secondary">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{t('automations.form.feedUrlLabel')}</span>
          <LocalLanTargetBadge triggerId={trigger.id} url={trigger.url} />
        </div>
        <input
          type="url"
          data-testid={`automation-trigger-feed-url-${index}`}
          value={trigger.url}
          onChange={(e) => {
            dryRun.reset();
            onChange({ ...trigger, url: e.target.value });
          }}
          placeholder={t('automations.form.feedUrlPlaceholder')}
          className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
        />
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs text-fg-secondary sm:grid-cols-4">
        <label className="flex flex-col gap-1">
          <span>{t('automations.form.pollIntervalLabel')}</span>
          <BoundedIntInput
            min={60}
            max={86400}
            fallback={300}
            data-testid={`automation-trigger-feed-interval-${index}`}
            value={trigger.intervalSeconds}
            onCommit={(next) => onChange({ ...trigger, intervalSeconds: next ?? 300 })}
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span>{t('automations.form.maxIntervalLabel')}</span>
          <BoundedIntInput
            min={trigger.intervalSeconds}
            max={86400}
            optional
            data-testid={`automation-trigger-feed-max-interval-${index}`}
            value={trigger.maxIntervalSeconds}
            onCommit={(next) => onChange({ ...trigger, maxIntervalSeconds: next })}
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span>{t('automations.form.debounceLabel')}</span>
          <BoundedIntInput
            min={0}
            max={3600}
            optional
            data-testid={`automation-trigger-feed-debounce-${index}`}
            value={trigger.debounceSeconds ?? 0}
            onCommit={(next) => onChange({ ...trigger, debounceSeconds: next })}
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span>{t('automations.form.cooldownLabel')}</span>
          <BoundedIntInput
            min={0}
            max={86400}
            optional
            data-testid={`automation-trigger-feed-cooldown-${index}`}
            value={trigger.cooldownSeconds ?? 0}
            onCommit={(next) => onChange({ ...trigger, cooldownSeconds: next })}
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          />
        </label>
      </div>

      <div className="grid grid-cols-1 gap-2 text-xs text-fg-secondary sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span>{t('automations.form.includeKeywordsLabel')}</span>
          <input
            type="text"
            data-testid={`automation-trigger-feed-include-${index}`}
            value={includeDraft}
            onChange={(e) => updateKeywords(e.target.value, excludeDraft)}
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span>{t('automations.form.excludeKeywordsLabel')}</span>
          <input
            type="text"
            data-testid={`automation-trigger-feed-exclude-${index}`}
            value={excludeDraft}
            onChange={(e) => updateKeywords(includeDraft, e.target.value)}
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-2">
        <label className="flex items-center gap-1.5 text-xs text-fg-secondary">
          <span>{t('automations.form.gateModeLabel')}</span>
          <select
            data-testid={`automation-trigger-feed-gate-${index}`}
            value={trigger.gateMode === 'always' ? 'always_wake' : (trigger.gateMode ?? 'change_gated')}
            onChange={(e) =>
              onChange({
                ...trigger,
                gateMode: e.target.value as 'change_gated' | 'always_wake',
              })
            }
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          >
            <option value="change_gated">{t('automations.form.gateMode.change_gated')}</option>
            <option value="always_wake">{t('automations.form.gateMode.always_wake')}</option>
          </select>
        </label>

        <button
          type="button"
          data-testid={`automation-trigger-test-${index}`}
          disabled={dryRun.testing || !projectRoot.trim() || !urlValid}
          onClick={() => void dryRun.run()}
          className="inline-flex items-center gap-1 rounded border border-border-default bg-surface px-2.5 py-1 text-[11px] font-medium text-fg-primary hover:bg-hover-bg disabled:opacity-40"
        >
          <FlaskConical className="h-3 w-3 text-accent" aria-hidden />
          {t(dryRun.testing ? 'automations.form.testingTrigger' : 'automations.form.testTrigger')}
        </button>
      </div>

      <TriggerDryRunResultBox index={index} error={dryRun.error} result={dryRun.result} />
    </div>
  );
}

export function DataWatchTriggerFields({
  index,
  projectRoot,
  trigger,
  onChange,
}: {
  readonly index: number;
  readonly projectRoot: string;
  readonly trigger: DataWatchTrigger;
  readonly onChange: (next: DataWatchTrigger) => void;
}): JSX.Element {
  const { t } = useI18n();
  const dryRun = useTriggerDryRun(projectRoot, () => ({ ...trigger, url: trigger.url.trim() }));
  const urlValid = validateAutomationHttpUrl(trigger.url).ok;
  const normalizedOp = normalizeConditionOp(trigger.condition.op);
  const needsValue = normalizedOp !== 'changed';
  const numericCondition = NUMERIC_CONDITION_OPS.has(normalizedOp);

  const exprPlaceholderKey =
    trigger.extract.kind === 'json_path'
      ? 'automations.form.extractExprPlaceholder.json_path'
      : trigger.extract.kind === 'regex'
        ? 'automations.form.extractExprPlaceholder.regex'
        : 'automations.form.extractExprPlaceholder.text_lines';

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-1 text-xs text-fg-secondary">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{t('automations.form.dataWatchUrlLabel')}</span>
          <LocalLanTargetBadge triggerId={trigger.id} url={trigger.url} />
        </div>
        <input
          type="url"
          data-testid={`automation-trigger-data-url-${index}`}
          value={trigger.url}
          onChange={(e) => {
            dryRun.reset();
            onChange({ ...trigger, url: e.target.value });
          }}
          placeholder={t('automations.form.dataWatchUrlPlaceholder')}
          className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
        />
      </div>

      <div className="grid grid-cols-1 gap-2 text-xs text-fg-secondary sm:grid-cols-[auto_1fr_auto]">
        <label className="flex flex-col gap-1">
          <span>{t('automations.form.extractKindLabel')}</span>
          <select
            data-testid={`automation-trigger-data-extract-kind-${index}`}
            value={trigger.extract.kind}
            onChange={(e) => {
              dryRun.reset();
              onChange({
                ...trigger,
                extract: {
                  ...trigger.extract,
                  kind: e.target.value as DataWatchTrigger['extract']['kind'],
                },
              });
            }}
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          >
            <option value="json_path">{t('automations.form.extractKind.json_path')}</option>
            <option value="regex">{t('automations.form.extractKind.regex')}</option>
            <option value="text_lines">{t('automations.form.extractKind.text_lines')}</option>
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span>{t('automations.form.extractExprLabel')}</span>
          <input
            type="text"
            data-testid={`automation-trigger-data-extract-expr-${index}`}
            value={trigger.extract.expr}
            onChange={(e) => {
              dryRun.reset();
              onChange({ ...trigger, extract: { ...trigger.extract, expr: e.target.value } });
            }}
            placeholder={t(exprPlaceholderKey)}
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span>{t('automations.form.pollIntervalLabel')}</span>
          <BoundedIntInput
            min={60}
            max={86400}
            fallback={300}
            data-testid={`automation-trigger-data-interval-${index}`}
            value={trigger.intervalSeconds}
            onCommit={(next) => onChange({ ...trigger, intervalSeconds: next ?? 300 })}
            className="w-24 rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          />
        </label>
      </div>

      <div className="grid grid-cols-1 gap-2 text-xs text-fg-secondary sm:grid-cols-3">
        <label className="flex flex-col gap-1">
          <span>{t('automations.form.conditionOpLabel')}</span>
          <select
            data-testid={`automation-trigger-data-condition-op-${index}`}
            value={normalizedOp}
            onChange={(e) => {
              dryRun.reset();
              const nextOp = e.target.value as DataWatchConditionOpT;
              const isNum = NUMERIC_CONDITION_OPS.has(nextOp);
              onChange({
                ...trigger,
                condition:
                  nextOp === 'changed'
                    ? { op: 'changed' }
                    : {
                        op: nextOp,
                        value: isNum
                          ? typeof trigger.condition.value === 'number'
                            ? trigger.condition.value
                            : 0
                          : String(trigger.condition.value ?? ''),
                      },
              });
            }}
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          >
            <option value="changed">{t('automations.form.conditionOp.changed')}</option>
            <option value=">">&gt;</option>
            <option value=">=">&gt;=</option>
            <option value="<">&lt;</option>
            <option value="<=">&lt;=</option>
            <option value="==">==</option>
            <option value="!=">!=</option>
            <option value="contains">{t('automations.form.conditionOp.contains')}</option>
            <option value="not_contains">{t('automations.form.conditionOp.not_contains')}</option>
          </select>
        </label>

        {needsValue && (
          <label className="flex flex-col gap-1">
            <span>{t('automations.form.conditionValueLabel')}</span>
            <input
              type={numericCondition ? 'number' : 'text'}
              data-testid={`automation-trigger-data-condition-value-${index}`}
              value={trigger.condition.value ?? ''}
              onChange={(e) => {
                dryRun.reset();
                const raw = e.target.value;
                onChange({
                  ...trigger,
                  condition: {
                    ...trigger.condition,
                    value: numericCondition ? Number(raw) : raw,
                  },
                });
              }}
              className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
            />
          </label>
        )}

        <label className="flex flex-col gap-1">
          <span>{t('automations.form.livenessExpectLabel')}</span>
          <input
            type="text"
            data-testid={`automation-trigger-data-liveness-expect-${index}`}
            value={trigger.liveness?.expectContains ?? ''}
            onChange={(e) => {
              const raw = e.target.value;
              onChange({
                ...trigger,
                liveness: raw.trim()
                  ? { ...trigger.liveness, expectContains: raw }
                  : raw.length > 0
                    ? { ...trigger.liveness, expectContains: raw }
                    : trigger.liveness?.rejectPatterns?.length
                      ? { rejectPatterns: trigger.liveness.rejectPatterns }
                      : undefined,
              });
            }}
            onBlur={(e) => {
              const trimmed = e.target.value.trim();
              if (trimmed === (trigger.liveness?.expectContains ?? '')) return;
              onChange({
                ...trigger,
                liveness: trimmed
                  ? { ...trigger.liveness, expectContains: trimmed }
                  : trigger.liveness?.rejectPatterns?.length
                    ? { rejectPatterns: trigger.liveness.rejectPatterns }
                    : undefined,
              });
            }}
            placeholder={t('automations.form.livenessExpectPlaceholder')}
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-2">
        <label className="flex items-center gap-1.5 text-xs text-fg-secondary">
          <span>{t('automations.form.gateModeLabel')}</span>
          <select
            data-testid={`automation-trigger-data-gate-${index}`}
            value={trigger.gateMode === 'always' ? 'always_wake' : (trigger.gateMode ?? 'change_gated')}
            onChange={(e) =>
              onChange({
                ...trigger,
                gateMode: e.target.value as 'change_gated' | 'always_wake',
              })
            }
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          >
            <option value="change_gated">{t('automations.form.gateMode.change_gated')}</option>
            <option value="always_wake">{t('automations.form.gateMode.always_wake')}</option>
          </select>
        </label>

        <button
          type="button"
          data-testid={`automation-trigger-test-${index}`}
          disabled={dryRun.testing || !projectRoot.trim() || !urlValid}
          onClick={() => void dryRun.run()}
          className="inline-flex items-center gap-1 rounded border border-border-default bg-surface px-2.5 py-1 text-[11px] font-medium text-fg-primary hover:bg-hover-bg disabled:opacity-40"
        >
          <FlaskConical className="h-3 w-3 text-accent" aria-hidden />
          {t(dryRun.testing ? 'automations.form.testingTrigger' : 'automations.form.testTrigger')}
        </button>
      </div>

      <TriggerDryRunResultBox index={index} error={dryRun.error} result={dryRun.result} />
    </div>
  );
}
