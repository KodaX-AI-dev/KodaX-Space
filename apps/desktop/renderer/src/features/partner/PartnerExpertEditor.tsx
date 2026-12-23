// Writing an expert of one's own, from nothing or from one that is there.

import { useState, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import type { SpaceExpertDefinitionT } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { invokeExtensionHost } from '../extensions/SpaceExtensionsProvider.js';
import {
  expertDraft,
  expertForm,
  MAX_EXPERT_TASKS,
  type ExpertForm,
} from './partnerExpertDraft.js';
import { PartnerDialog } from './PartnerDialog.js';
import { skillText } from './partnerSkillText.js';
import { usePartnerSkills } from './usePartnerSkills.js';

const FIELD =
  'w-full rounded-lg border border-border-default bg-surface px-3 py-2 text-[13px] leading-6 text-fg-primary outline-none placeholder:text-fg-faint focus:border-accent-ink';

function Field({
  label,
  hint,
  children,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <label className="block">
      <span className="text-[13px] font-medium text-fg-primary">{label}</span>
      {hint && <span className="ml-2 text-xs text-fg-muted">{hint}</span>}
      <span className="mt-1.5 block">{children}</span>
    </label>
  );
}

export function PartnerExpertEditor({
  extensionId,
  from,
  copy,
  categories,
  onSaved,
  onClose,
}: {
  readonly extensionId: string;
  readonly from?: SpaceExpertDefinitionT;
  /** A new one that starts out like `from`, instead of a change to it. */
  readonly copy: boolean;
  readonly categories: readonly string[];
  readonly onSaved: (expert: SpaceExpertDefinitionT) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const { skills } = usePartnerSkills();
  const [form, setForm] = useState<ExpertForm>(() =>
    expertForm(from, copy && from ? t('partner.experts.copyName', { name: from.name }) : undefined),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<ExpertForm>): void => setForm({ ...form, ...change });
  const save = async (): Promise<void> => {
    const values = expertDraft(form, from);
    if (typeof values === 'string') return setError(t(`partner.experts.problem.${values}`));
    setBusy(true);
    setError(null);
    try {
      const { expert } = await invokeExtensionHost('space.extensions.expert.save', {
        extensionId,
        ...(from && !copy ? { expertId: from.id, expectedRevision: from.revision } : {}),
        values,
      });
      onSaved(expert);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  };
  const title = t(from && !copy ? 'partner.experts.edit' : 'partner.experts.create');
  // A skill that is not there any more stays chosen, so that saving does not quietly drop it.
  const names = [
    ...new Set([...(form.skillRef ? [form.skillRef] : []), ...skills.map((s) => s.name)]),
  ];
  const lines = (key: 'inputs' | 'deliverables' | 'qualityChecks', label: string): JSX.Element => (
    <Field label={label} hint={t('partner.experts.perLine')}>
      <textarea
        value={form[key]}
        rows={3}
        maxLength={4096}
        onChange={(event) => set({ [key]: event.target.value })}
        className={FIELD}
      />
    </Field>
  );
  return (
    <PartnerDialog
      label={title}
      testId="partner-expert-editor"
      className="max-w-[640px]"
      onClose={onClose}
    >
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-8">
          <h2 className="text-xl font-semibold tracking-tight text-fg-primary">{title}</h2>
          <Field label={t('partner.experts.field.name')}>
            <input
              value={form.name}
              maxLength={80}
              autoFocus
              placeholder={t('partner.experts.field.nameHint')}
              onChange={(event) => set({ name: event.target.value })}
              className={FIELD}
            />
          </Field>
          <Field label={t('partner.experts.field.about')}>
            <input
              value={form.description}
              maxLength={280}
              placeholder={t('partner.experts.field.aboutHint')}
              onChange={(event) => set({ description: event.target.value })}
              className={FIELD}
            />
          </Field>
          <Field label={t('partner.experts.field.how')}>
            <textarea
              value={form.prompt}
              rows={7}
              maxLength={8000}
              placeholder={t('partner.experts.field.howHint')}
              onChange={(event) => set({ prompt: event.target.value })}
              className={FIELD}
            />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label={t('partner.experts.field.skill')} hint={t('partner.experts.optional')}>
              <select
                value={form.skillRef}
                onChange={(event) => set({ skillRef: event.target.value })}
                className={`${FIELD} h-[42px]`}
              >
                <option value="">{t('partner.experts.field.noSkill')}</option>
                {names.map((name) => (
                  <option key={name} value={name}>
                    {skillText(name, effectiveLocale)?.name ?? name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('partner.experts.field.category')} hint={t('partner.experts.optional')}>
              <input
                value={form.category}
                maxLength={40}
                list="partner-expert-categories"
                onChange={(event) => set({ category: event.target.value })}
                className={`${FIELD} h-[42px]`}
              />
              <datalist id="partner-expert-categories">
                {categories.map((category) => (
                  <option key={category} value={category} />
                ))}
              </datalist>
            </Field>
          </div>
          <div className="space-y-2">
            <p className="text-[13px] font-medium text-fg-primary">
              {t('partner.experts.field.tasks')}
              <span className="ml-2 text-xs font-normal text-fg-muted">
                {t('partner.experts.field.tasksHint')}
              </span>
            </p>
            {form.tasks.map((task, at) => (
              <textarea
                key={at}
                value={task}
                rows={2}
                maxLength={512}
                aria-label={t('partner.experts.field.task', { number: at + 1 })}
                onChange={(event) =>
                  set({
                    tasks: form.tasks.map((old, place) =>
                      place === at ? event.target.value : old,
                    ),
                  })
                }
                className={FIELD}
              />
            ))}
            {form.tasks.length < MAX_EXPERT_TASKS && (
              <button
                type="button"
                onClick={() => set({ tasks: [...form.tasks, ''] })}
                className="inline-flex items-center gap-1 text-[13px] text-accent-ink hover:underline"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
                {t('partner.experts.field.addTask')}
              </button>
            )}
          </div>
          <details open={form.inputs !== ''} className="space-y-4">
            <summary className="cursor-pointer text-[13px] text-fg-muted hover:text-fg-primary">
              {t('partner.experts.field.more')}
            </summary>
            {lines('inputs', t('partner.experts.needs'))}
            {lines('deliverables', t('partner.experts.gives'))}
            {lines('qualityChecks', t('partner.experts.checks'))}
          </details>
        </div>
        <div className="flex items-center gap-3 border-t border-border-default px-8 py-4">
          {error && (
            <p role="alert" className="min-w-0 flex-1 text-xs leading-5 text-danger">
              {error}
            </p>
          )}
          <button
            type="button"
            onClick={onClose}
            className="ml-auto h-10 shrink-0 rounded-full px-4 text-[13px] text-fg-secondary hover:bg-hover-bg"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            disabled={busy}
            className="btn-accent h-10 shrink-0 rounded-full px-6 text-sm font-medium disabled:opacity-60"
          >
            {t('common.save')}
          </button>
        </div>
      </form>
    </PartnerDialog>
  );
}
