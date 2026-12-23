import { useEffect, useState } from 'react';
import { CalendarClock, Clock, FlaskConical, Plus, Trash2 } from 'lucide-react';
import {
  validateAutomationHttpUrl,
  validateSafeJsonPath,
  validateSafeRegexPattern,
  type AutomationTriggerT,
  type ChannelOutput,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import {
  TRIGGER_KIND_LABEL_KEY,
  WEEKDAY_LABEL_KEYS,
  formatEpochTimestamp,
} from './automationLabels.js';
import {
  DataWatchTriggerFields,
  FeedTriggerFields,
  TriggerDryRunResultBox,
} from './NetworkTriggerFields.js';

type ScheduleTrigger = Extract<AutomationTriggerT, { kind: 'schedule' }>;
type TimerTrigger = Extract<AutomationTriggerT, { kind: 'timer' }>;
type OnceTrigger = Extract<AutomationTriggerT, { kind: 'once' }>;
type WatchTrigger = Extract<AutomationTriggerT, { kind: 'watch' }>;
type DryRunResult = ChannelOutput<'automation.dryRunTrigger'>;
type IntervalUnit = 'seconds' | 'minutes' | 'hours';

const MAX_TRIGGERS = 10;
const HHMM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const UNIT_MULTIPLIER: Readonly<Record<IntervalUnit, number>> = {
  seconds: 1,
  minutes: 60,
  hours: 3600,
};

function makeTriggerId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

function normalizeHhmm(raw: string): string | null {
  const trimmed = raw.trim().slice(0, 5);
  return HHMM_RE.test(trimmed) ? trimmed : null;
}

function toDatetimeLocalValue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultOnceIso(): string {
  const target = new Date(Date.now() + 3_600_000);
  target.setSeconds(0, 0);
  return target.toISOString();
}

function initialTimerDisplay(seconds: number): { readonly amount: number; readonly unit: IntervalUnit } {
  if (seconds % 3600 === 0) return { amount: seconds / 3600, unit: 'hours' };
  if (seconds % 60 === 0) return { amount: seconds / 60, unit: 'minutes' };
  return { amount: seconds, unit: 'seconds' };
}

function isPreviewable(triggers: readonly AutomationTriggerT[]): boolean {
  if (triggers.length === 0) return false;
  return triggers.every((trigger) => {
    if (trigger.kind === 'schedule') {
      if (trigger.times.length === 0) return false;
      if (trigger.cadence === 'weekly' && (!trigger.weekdays || trigger.weekdays.length === 0)) {
        return false;
      }
    }
    if (trigger.kind === 'once' && Number.isNaN(Date.parse(trigger.at))) {
      return false;
    }
    if (trigger.kind === 'watch' && !trigger.path.trim()) {
      return false;
    }
    if (trigger.kind === 'feed' && !validateAutomationHttpUrl(trigger.url).ok) {
      return false;
    }
    if (trigger.kind === 'data_watch') {
      if (!validateAutomationHttpUrl(trigger.url).ok) return false;
      if (trigger.extract.kind === 'json_path' && !validateSafeJsonPath(trigger.extract.expr).ok) {
        return false;
      }
      if (trigger.extract.kind === 'regex' && !validateSafeRegexPattern(trigger.extract.expr).ok) {
        return false;
      }
    }
    return true;
  });
}

function WeekdayToggleRow({
  selected,
  testIdPrefix,
  onToggle,
}: {
  readonly selected: readonly number[];
  readonly testIdPrefix: string;
  readonly onToggle: (day: number) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-1">
      {WEEKDAY_LABEL_KEYS.map((labelKey, day) => {
        const active = selected.includes(day);
        return (
          <button
            key={day}
            type="button"
            aria-pressed={active}
            data-testid={`${testIdPrefix}-${day}`}
            onClick={() => onToggle(day)}
            className={`rounded border px-2 py-0.5 text-[11px] ${
              active
                ? 'border-accent bg-accent/15 font-medium text-fg-primary'
                : 'border-border-default bg-surface text-fg-muted hover:text-fg-primary'
            }`}
          >
            {t(labelKey)}
          </button>
        );
      })}
    </div>
  );
}

function ScheduleTriggerFields({
  index,
  trigger,
  onChange,
}: {
  readonly index: number;
  readonly trigger: ScheduleTrigger;
  readonly onChange: (next: ScheduleTrigger) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [timeDraft, setTimeDraft] = useState('14:00');

  const toggleWeekday = (day: number): void => {
    const current = trigger.weekdays ?? [1, 2, 3, 4, 5];
    const next = current.includes(day)
      ? current.filter((d) => d !== day)
      : [...current, day].sort((a, b) => a - b);
    onChange({ ...trigger, weekdays: next.length > 0 ? next : [day] });
  };

  const addTime = (): void => {
    const normalized = normalizeHhmm(timeDraft);
    if (!normalized) return;
    const nextTimes = [...new Set([...trigger.times, normalized])].sort();
    onChange({ ...trigger, times: nextTimes });
  };

  const removeTime = (hhmm: string): void => {
    if (trigger.times.length <= 1) return;
    onChange({ ...trigger, times: trigger.times.filter((item) => item !== hhmm) });
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-xs text-fg-secondary">
          <span>{t('automations.form.cadenceLabel')}</span>
          <select
            data-testid={`automation-trigger-cadence-${index}`}
            value={trigger.cadence}
            onChange={(e) => {
              const cadence = e.target.value as ScheduleTrigger['cadence'];
              onChange({
                ...trigger,
                cadence,
                ...(cadence === 'weekly'
                  ? { weekdays: trigger.weekdays && trigger.weekdays.length > 0 ? trigger.weekdays : [1, 3, 5] }
                  : { weekdays: undefined }),
              });
            }}
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          >
            <option value="daily">{t('automations.form.cadence.daily')}</option>
            <option value="weekdays">{t('automations.form.cadence.weekdays')}</option>
            <option value="weekly">{t('automations.form.cadence.weekly')}</option>
          </select>
        </label>

        <label className="inline-flex items-center gap-1.5 text-xs text-fg-secondary">
          <input
            type="checkbox"
            data-testid={`automation-trigger-exact-${index}`}
            checked={Boolean(trigger.exactTime)}
            onChange={(e) => onChange({ ...trigger, exactTime: e.target.checked })}
          />
          <span>{t('automations.form.exactTimeLabel')}</span>
        </label>
      </div>

      {trigger.cadence === 'weekly' && (
        <WeekdayToggleRow
          selected={trigger.weekdays ?? []}
          testIdPrefix={`automation-trigger-weekday-${index}`}
          onToggle={toggleWeekday}
        />
      )}

      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] text-fg-muted">{t('automations.form.timesLabel')}</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {trigger.times.map((hhmm) => (
            <span
              key={hhmm}
              className="inline-flex items-center gap-1 rounded-full border border-border-default bg-surface-2 px-2 py-0.5 text-xs text-fg-primary"
            >
              <span>{hhmm}</span>
              {trigger.times.length > 1 && (
                <button
                  type="button"
                  data-testid={`automation-trigger-remove-time-${index}-${hhmm}`}
                  onClick={() => removeTime(hhmm)}
                  className="-mr-1 inline-flex h-5 w-5 items-center justify-center rounded-full text-fg-muted hover:bg-hover-bg hover:text-danger"
                  aria-label={`${t('automations.form.removeTrigger')} ${hhmm}`}
                >
                  ×
                </button>
              )}
            </span>
          ))}
          <input
            type="time"
            data-testid={`automation-trigger-time-input-${index}`}
            value={timeDraft}
            onChange={(e) => setTimeDraft(e.target.value)}
            className="rounded border border-border-default bg-surface px-2 py-0.5 text-xs text-fg-primary"
          />
          <button
            type="button"
            data-testid={`automation-trigger-add-time-${index}`}
            onClick={addTime}
            className="inline-flex items-center gap-1 rounded border border-border-default px-2 py-0.5 text-xs text-fg-secondary hover:bg-hover-bg"
          >
            <Plus className="h-3 w-3" aria-hidden />
            {t('automations.form.addTime')}
          </button>
        </div>
      </div>
    </div>
  );
}

function TimerTriggerFields({
  index,
  trigger,
  onChange,
}: {
  readonly index: number;
  readonly trigger: TimerTrigger;
  readonly onChange: (next: TimerTrigger) => void;
}): JSX.Element {
  const { t } = useI18n();
  const initial = initialTimerDisplay(trigger.seconds);
  const [amount, setAmount] = useState(String(initial.amount));
  const [unit, setUnit] = useState<IntervalUnit>(initial.unit);

  const commitInterval = (nextAmountStr: string, nextUnit: IntervalUnit): void => {
    setAmount(nextAmountStr);
    setUnit(nextUnit);
    const parsed = Number(nextAmountStr);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    const seconds = Math.max(60, Math.min(31_536_000, Math.round(parsed * UNIT_MULTIPLIER[nextUnit])));
    onChange({ ...trigger, seconds });
  };

  const toggleWindow = (enabled: boolean): void => {
    onChange({
      ...trigger,
      window: enabled ? { start: '09:00', end: '18:00' } : undefined,
    });
  };

  const toggleWindowWeekday = (day: number): void => {
    if (!trigger.window) return;
    const current = trigger.window.weekdays ?? [];
    const next = current.includes(day)
      ? current.filter((d) => d !== day)
      : [...current, day].sort((a, b) => a - b);
    onChange({
      ...trigger,
      window: {
        ...trigger.window,
        ...(next.length > 0 ? { weekdays: next } : { weekdays: undefined }),
      },
    });
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2 text-xs text-fg-secondary">
        <span>{t('automations.form.intervalLabel')}</span>
        <input
          type="number"
          min={1}
          data-testid={`automation-trigger-interval-value-${index}`}
          value={amount}
          onChange={(e) => commitInterval(e.target.value, unit)}
          className="w-20 rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
        />
        <select
          data-testid={`automation-trigger-interval-unit-${index}`}
          value={unit}
          onChange={(e) => commitInterval(amount, e.target.value as IntervalUnit)}
          className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
        >
          <option value="seconds">{t('automations.form.intervalUnit.seconds')}</option>
          <option value="minutes">{t('automations.form.intervalUnit.minutes')}</option>
          <option value="hours">{t('automations.form.intervalUnit.hours')}</option>
        </select>

        <label className="ml-2 inline-flex items-center gap-1.5 text-xs text-fg-secondary">
          <input
            type="checkbox"
            data-testid={`automation-trigger-window-toggle-${index}`}
            checked={Boolean(trigger.window)}
            onChange={(e) => toggleWindow(e.target.checked)}
          />
          <span>{t('automations.form.windowToggle')}</span>
        </label>
      </div>

      {trigger.window && (
        <div className="flex flex-col gap-2 rounded-lg border border-border-default bg-surface-2/60 p-2.5">
          <div className="flex flex-wrap items-center gap-3 text-xs text-fg-secondary">
            <label className="flex items-center gap-1.5">
              <span>{t('automations.form.windowStart')}</span>
              <input
                type="time"
                data-testid={`automation-trigger-window-start-${index}`}
                value={trigger.window.start}
                onChange={(e) => {
                  const start = normalizeHhmm(e.target.value);
                  if (start && trigger.window) {
                    onChange({ ...trigger, window: { ...trigger.window, start } });
                  }
                }}
                className="rounded border border-border-default bg-surface px-2 py-0.5 text-xs text-fg-primary"
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span>{t('automations.form.windowEnd')}</span>
              <input
                type="time"
                data-testid={`automation-trigger-window-end-${index}`}
                value={trigger.window.end}
                onChange={(e) => {
                  const end = normalizeHhmm(e.target.value);
                  if (end && trigger.window) {
                    onChange({ ...trigger, window: { ...trigger.window, end } });
                  }
                }}
                className="rounded border border-border-default bg-surface px-2 py-0.5 text-xs text-fg-primary"
              />
            </label>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[11px] text-fg-muted">{t('automations.form.windowWeekdays')}</span>
            <WeekdayToggleRow
              selected={trigger.window.weekdays ?? []}
              testIdPrefix={`automation-trigger-window-weekday-${index}`}
              onToggle={toggleWindowWeekday}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function OnceTriggerFields({
  index,
  trigger,
  onChange,
}: {
  readonly index: number;
  readonly trigger: OnceTrigger;
  readonly onChange: (next: OnceTrigger) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <label className="flex flex-wrap items-center gap-2 text-xs text-fg-secondary">
      <span>{t('automations.form.onceAtLabel')}</span>
      <input
        type="datetime-local"
        data-testid={`automation-trigger-once-at-${index}`}
        value={toDatetimeLocalValue(trigger.at)}
        onChange={(e) => {
          const parsed = new Date(e.target.value);
          if (!Number.isNaN(parsed.getTime())) {
            onChange({ ...trigger, at: parsed.toISOString(), firedAt: undefined });
          }
        }}
        className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
      />
    </label>
  );
}

function WatchTriggerFields({
  index,
  projectRoot,
  trigger,
  onChange,
}: {
  readonly index: number;
  readonly projectRoot: string;
  readonly trigger: WatchTrigger;
  readonly onChange: (next: WatchTrigger) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [testing, setTesting] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<DryRunResult | null>(null);
  const [dryRunCursor, setDryRunCursor] = useState<string | undefined>(undefined);
  const [dryRunError, setDryRunError] = useState<string | null>(null);

  const resetDryRun = (): void => {
    setDryRunResult(null);
    setDryRunCursor(undefined);
    setDryRunError(null);
  };

  const handleTestTrigger = async (): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge || !projectRoot.trim() || !trigger.path.trim()) return;
    setTesting(true);
    setDryRunError(null);
    try {
      const res = await bridge.invoke('automation.dryRunTrigger', {
        projectRoot: projectRoot.trim(),
        trigger: { ...trigger, path: trigger.path.trim() },
        ...(dryRunCursor ? { previousCursor: dryRunCursor } : {}),
      });
      if (!res.ok) {
        setDryRunResult(null);
        setDryRunError(res.error.message);
        return;
      }
      setDryRunResult(res.data);
      if (res.data.nextCursor) {
        setDryRunCursor(res.data.nextCursor);
      }
    } finally {
      setTesting(false);
    }
  };

  const clampInt = (raw: string, max: number): number | undefined => {
    if (raw.trim() === '') return undefined;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) return 0;
    return Math.min(max, Math.round(parsed));
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]">
        <label className="flex flex-col gap-1 text-xs text-fg-secondary">
          <span>{t('automations.form.watchPathLabel')}</span>
          <input
            type="text"
            data-testid={`automation-trigger-watch-path-${index}`}
            value={trigger.path}
            onChange={(e) => {
              resetDryRun();
              onChange({ ...trigger, path: e.target.value });
            }}
            placeholder={t('automations.form.watchPathPlaceholder')}
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs text-fg-secondary">
          <span>{t('automations.form.watchStreamLabel')}</span>
          <select
            data-testid={`automation-trigger-watch-stream-${index}`}
            value={trigger.stream ?? 'directory'}
            onChange={(e) => {
              resetDryRun();
              onChange({
                ...trigger,
                stream: e.target.value as NonNullable<WatchTrigger['stream']>,
              });
            }}
            className="rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
          >
            <option value="directory">{t('automations.form.watchStream.directory')}</option>
            <option value="file_tail">{t('automations.form.watchStream.file_tail')}</option>
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-xs text-fg-secondary">
          <label className="flex items-center gap-1.5">
            <span>{t('automations.form.debounceLabel')}</span>
            <input
              type="number"
              min={0}
              max={3600}
              data-testid={`automation-trigger-watch-debounce-${index}`}
              value={trigger.debounceSeconds ?? 0}
              onChange={(e) =>
                onChange({ ...trigger, debounceSeconds: clampInt(e.target.value, 3600) })
              }
              className="w-20 rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span>{t('automations.form.cooldownLabel')}</span>
            <input
              type="number"
              min={0}
              max={86400}
              data-testid={`automation-trigger-watch-cooldown-${index}`}
              value={trigger.cooldownSeconds ?? 0}
              onChange={(e) =>
                onChange({ ...trigger, cooldownSeconds: clampInt(e.target.value, 86_400) })
              }
              className="w-20 rounded border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary"
            />
          </label>
        </div>

        <button
          type="button"
          data-testid={`automation-trigger-test-${index}`}
          disabled={testing || !projectRoot.trim() || !trigger.path.trim()}
          onClick={() => void handleTestTrigger()}
          className="inline-flex items-center gap-1 rounded border border-border-default bg-surface px-2.5 py-1 text-[11px] font-medium text-fg-primary hover:bg-hover-bg disabled:opacity-40"
        >
          <FlaskConical className="h-3 w-3 text-accent" aria-hidden />
          {t(testing ? 'automations.form.testingTrigger' : 'automations.form.testTrigger')}
        </button>
      </div>

      <TriggerDryRunResultBox index={index} error={dryRunError} result={dryRunResult} />
    </div>
  );
}

export interface AutomationTriggersEditorProps {
  readonly definitionId?: string;
  readonly projectRoot: string;
  readonly triggers: readonly AutomationTriggerT[];
  readonly onChange: (next: readonly AutomationTriggerT[]) => void;
}

export function AutomationTriggersEditor({
  definitionId,
  projectRoot,
  triggers,
  onChange,
}: AutomationTriggersEditorProps): JSX.Element {
  const { t } = useI18n();
  const [preview, setPreview] = useState<{
    readonly nextRuns: readonly number[];
    readonly summary: string;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  useEffect(() => {
    const bridge = window.kodaxSpace;
    if (!bridge || !isPreviewable(triggers)) {
      setPreview(null);
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    void bridge
      .invoke('automation.previewSchedule', {
        triggers: [...triggers],
        count: 3,
        ...(definitionId ? { definitionId } : {}),
      })
      .then((res) => {
        if (cancelled) return;
        setPreview(res.ok ? res.data : null);
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [definitionId, triggers]);

  const canAdd = triggers.length < MAX_TRIGGERS;

  const appendTrigger = (trigger: AutomationTriggerT): void => {
    if (!canAdd) return;
    onChange([...triggers, trigger]);
  };

  const updateTrigger = (index: number, next: AutomationTriggerT): void => {
    onChange(triggers.map((item, idx) => (idx === index ? next : item)));
  };

  const removeTrigger = (index: number): void => {
    onChange(triggers.filter((_, idx) => idx !== index));
  };

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-border-default bg-surface p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-fg-primary">
          <CalendarClock className="h-3.5 w-3.5 text-accent" aria-hidden />
          <span>{t('automations.form.triggersHeading', { count: triggers.length })}</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="automation-add-trigger-schedule"
            disabled={!canAdd}
            onClick={() =>
              appendTrigger({
                id: makeTriggerId('sched'),
                kind: 'schedule',
                cadence: 'daily',
                times: ['09:00'],
              })
            }
            className="rounded border border-border-default px-2 py-1 text-[11px] text-fg-primary hover:bg-hover-bg disabled:opacity-40"
          >
            {t('automations.form.addSchedule')}
          </button>
          <button
            type="button"
            data-testid="automation-add-trigger-timer"
            disabled={!canAdd}
            onClick={() =>
              appendTrigger({
                id: makeTriggerId('timer'),
                kind: 'timer',
                seconds: 1800,
              })
            }
            className="rounded border border-border-default px-2 py-1 text-[11px] text-fg-primary hover:bg-hover-bg disabled:opacity-40"
          >
            {t('automations.form.addTimer')}
          </button>
          <button
            type="button"
            data-testid="automation-add-trigger-once"
            disabled={!canAdd}
            onClick={() =>
              appendTrigger({
                id: makeTriggerId('once'),
                kind: 'once',
                at: defaultOnceIso(),
              })
            }
            className="rounded border border-border-default px-2 py-1 text-[11px] text-fg-primary hover:bg-hover-bg disabled:opacity-40"
          >
            {t('automations.form.addOnce')}
          </button>
          <button
            type="button"
            data-testid="automation-add-trigger-watch"
            disabled={!canAdd}
            onClick={() =>
              appendTrigger({
                id: makeTriggerId('watch'),
                kind: 'watch',
                path: '',
                stream: 'directory',
                debounceSeconds: 0,
                cooldownSeconds: 0,
              })
            }
            className="rounded border border-border-default px-2 py-1 text-[11px] text-fg-primary hover:bg-hover-bg disabled:opacity-40"
          >
            {t('automations.form.addWatch')}
          </button>
          <button
            type="button"
            data-testid="automation-add-trigger-feed"
            disabled={!canAdd}
            onClick={() =>
              appendTrigger({
                id: makeTriggerId('feed'),
                kind: 'feed',
                url: '',
                intervalSeconds: 300,
                gateMode: 'change_gated',
              })
            }
            className="rounded border border-border-default px-2 py-1 text-[11px] text-fg-primary hover:bg-hover-bg disabled:opacity-40"
          >
            {t('automations.form.addFeed')}
          </button>
          <button
            type="button"
            data-testid="automation-add-trigger-data-watch"
            disabled={!canAdd}
            onClick={() =>
              appendTrigger({
                id: makeTriggerId('data'),
                kind: 'data_watch',
                url: '',
                intervalSeconds: 300,
                gateMode: 'change_gated',
                extract: { kind: 'json_path', expr: '' },
                condition: { op: 'changed' },
              })
            }
            className="rounded border border-border-default px-2 py-1 text-[11px] text-fg-primary hover:bg-hover-bg disabled:opacity-40"
          >
            {t('automations.form.addDataWatch')}
          </button>
        </div>
      </div>

      {triggers.length === 0 ? (
        <p className="text-xs text-fg-muted">{t('automations.form.noTriggersHint')}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {triggers.map((trigger, index) => (
            <div
              key={trigger.id}
              data-testid={`automation-trigger-row-${index}`}
              className="flex flex-col gap-2 rounded-lg border border-border-default bg-surface-2/50 p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="rounded bg-surface-3 px-2 py-0.5 text-[11px] font-medium text-fg-primary">
                  {t(TRIGGER_KIND_LABEL_KEY[trigger.kind])}
                </span>
                <button
                  type="button"
                  data-testid={`automation-remove-trigger-${index}`}
                  onClick={() => removeTrigger(index)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-red-400 hover:bg-red-500/10"
                >
                  <Trash2 className="h-3 w-3" aria-hidden />
                  {t('automations.form.removeTrigger')}
                </button>
              </div>

              {trigger.kind === 'schedule' && (
                <ScheduleTriggerFields
                  index={index}
                  trigger={trigger}
                  onChange={(next) => updateTrigger(index, next)}
                />
              )}
              {trigger.kind === 'timer' && (
                <TimerTriggerFields
                  index={index}
                  trigger={trigger}
                  onChange={(next) => updateTrigger(index, next)}
                />
              )}
              {trigger.kind === 'once' && (
                <OnceTriggerFields
                  index={index}
                  trigger={trigger}
                  onChange={(next) => updateTrigger(index, next)}
                />
              )}
              {trigger.kind === 'watch' && (
                <WatchTriggerFields
                  index={index}
                  projectRoot={projectRoot}
                  trigger={trigger}
                  onChange={(next) => updateTrigger(index, next)}
                />
              )}
              {trigger.kind === 'feed' && (
                <FeedTriggerFields
                  index={index}
                  projectRoot={projectRoot}
                  trigger={trigger}
                  onChange={(next) => updateTrigger(index, next)}
                />
              )}
              {trigger.kind === 'data_watch' && (
                <DataWatchTriggerFields
                  index={index}
                  projectRoot={projectRoot}
                  trigger={trigger}
                  onChange={(next) => updateTrigger(index, next)}
                />
              )}
            </div>
          ))}
        </div>
      )}

      {triggers.length > 0 && (
        <div
          data-testid="automation-schedule-preview"
          className="flex flex-col gap-1.5 rounded-lg border border-accent/25 bg-accent/5 p-2.5 text-xs"
        >
          <div className="flex items-center gap-1.5 font-medium text-fg-primary">
            <Clock className="h-3.5 w-3.5 text-accent" aria-hidden />
            <span>{t('automations.form.previewHeading')}</span>
          </div>
          {previewLoading ? (
            <p className="text-[11px] text-fg-muted">{t('automations.form.previewLoading')}</p>
          ) : preview ? (
            <>
              <p data-testid="automation-preview-summary" className="text-[11px] text-fg-secondary">
                {preview.summary}
              </p>
              {preview.nextRuns.length > 0 ? (
                <div className="flex flex-col gap-1">
                  <span className="text-[10px] uppercase tracking-wide text-fg-muted">
                    {t('automations.form.previewNextRuns')}
                  </span>
                  <ol
                    data-testid="automation-preview-next-runs"
                    className="flex flex-col gap-0.5 pl-4 text-[11px] text-fg-primary list-decimal"
                  >
                    {preview.nextRuns.map((epochMs, idx) => (
                      <li key={`${epochMs}-${idx}`} data-testid={`automation-preview-run-${idx}`}>
                        {formatEpochTimestamp(epochMs)}
                      </li>
                    ))}
                  </ol>
                </div>
              ) : (
                <p className="text-[11px] text-fg-muted">{t('automations.form.previewEmpty')}</p>
              )}
            </>
          ) : (
            <p className="text-[11px] text-fg-muted">{t('automations.form.previewEmpty')}</p>
          )}
        </div>
      )}
    </div>
  );
}
