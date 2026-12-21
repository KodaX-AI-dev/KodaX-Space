import { useProductSessionTranscript } from '../store/productSessionView.js';
import { useAppStore } from '../store/appStore.js';
import { useI18n } from '../i18n/I18nProvider.js';
import type { MessageKey } from '../i18n/messages.js';

const EFFORT_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  off: 'modelPicker.effort.off',
  auto: 'modelPicker.effort.auto',
  minimal: 'modelPicker.effort.minimal',
  low: 'modelPicker.effort.low',
  medium: 'modelPicker.effort.medium',
  high: 'modelPicker.effort.high',
  xhigh: 'modelPicker.effort.xhigh',
  max: 'modelPicker.effort.max',
  quick: 'modelPicker.effort.quick',
  balanced: 'modelPicker.effort.balanced',
  deep: 'modelPicker.effort.deep',
};

const WORK_MODE_LABELS: Readonly<Record<'agent' | 'coding', string>> = {
  agent: 'Agent',
  coding: 'Coding',
};

/**
 * Surfaces active-run execution deviations (a work-mode mismatch or a reasoning fallback/omission).
 * Stays silent during normal runs so the composer never flashes "unknown" or redundant "max → max".
 */
export function ExecutionFactsIndicator(): JSX.Element | null {
  const { t, effectiveLocale: locale } = useI18n();
  const id = useAppStore((s) => s.currentSessionId);
  const live = useAppStore((s) => (id ? s.liveProjectionBySession[id] : undefined));
  const view = useProductSessionTranscript(id ?? '')?.view;
  const run = live?.activeRun;
  if (!run) return null;

  const actualWorkMode = run.effectiveConfig?.workMode ?? run.workMode;
  const sessionWorkMode = live?.settings?.value.workMode;
  const workModeDiffers =
    actualWorkMode !== undefined &&
    sessionWorkMode !== undefined &&
    actualWorkMode !== sessionWorkMode;

  const reasoning = view?.activity?.runId === run.runId ? view.activity.reasoning : undefined;
  const reasoningAdjusted =
    reasoning !== undefined &&
    (reasoning.fallbacks.length > 0 ||
      reasoning.sentEffort === undefined ||
      reasoning.sentEffort !== reasoning.requestedEffort);

  if (!workModeDiffers && !reasoningAdjusted) return null;

  const effortLabel = (effort: string | undefined): string => {
    if (!effort) return t('modelPicker.reasoning.omitted');
    const key = EFFORT_LABEL_KEYS[effort];
    return key ? t(key) : effort;
  };

  const parts: string[] = [];
  if (workModeDiffers && actualWorkMode) {
    parts.push(WORK_MODE_LABELS[actualWorkMode]);
  }
  if (reasoningAdjusted && reasoning) {
    parts.push(`${effortLabel(reasoning.requestedEffort)} → ${effortLabel(reasoning.sentEffort)}`);
  }

  const verificationNote = reasoning?.verified
    ? locale === 'zh-CN'
      ? '服务端已确认'
      : 'server verified'
    : locale === 'zh-CN'
      ? '发送参数，服务端未验证'
      : 'wire parameter; server unverified';
  const details = [
    ...(actualWorkMode
      ? [
          `${locale === 'zh-CN' ? '本次执行' : 'Current execution'}: ${WORK_MODE_LABELS[actualWorkMode]}`,
        ]
      : []),
    ...(run.effectiveConfig?.toolScope.length
      ? [`${locale === 'zh-CN' ? '工具' : 'Tools'}: ${run.effectiveConfig.toolScope.join(', ')}`]
      : []),
    ...(reasoning
      ? [
          `${reasoning.provider}/${reasoning.model}: ${effortLabel(reasoning.requestedEffort)} → ${effortLabel(reasoning.sentEffort)} (${verificationNote})`,
          ...reasoning.fallbacks.map((value) => t(`modelPicker.reasoning.reason.${value.reason}`)),
        ]
      : []),
  ];

  return (
    <span
      data-testid="execution-facts"
      className="max-w-48 truncate text-xs text-fg-secondary"
      title={details.join('\n')}
    >
      {parts.join(' · ')}
    </span>
  );
}
