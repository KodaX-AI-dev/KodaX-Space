// What the user writes about an expert, and what is kept of it.

import type { SpaceExpertDefinitionT, SpaceExpertDraftT } from '@kodax-space/space-ipc-schema';

export const MAX_EXPERT_TASKS = 4;
const MOST_POINTS = 8;

export interface ExpertForm {
  readonly name: string;
  readonly description: string;
  readonly category: string;
  readonly prompt: string;
  readonly skillRef: string;
  readonly tasks: readonly string[];
  /** One point on each line. */
  readonly inputs: string;
  readonly deliverables: string;
  readonly qualityChecks: string;
}

export function expertForm(expert?: SpaceExpertDefinitionT, name = expert?.name ?? ''): ExpertForm {
  const lines = (items: readonly string[] | undefined): string => (items ?? []).join('\n');
  return {
    name,
    description: expert?.description ?? '',
    category: expert?.category ?? '',
    prompt: expert?.prompt ?? '',
    skillRef: expert?.skillRef ?? '',
    tasks: expert && expert.starterTasks.length > 0 ? expert.starterTasks : [''],
    inputs: lines(expert?.workflow?.inputs),
    deliverables: lines(expert?.workflow?.deliverables),
    qualityChecks: lines(expert?.workflow?.qualityChecks),
  };
}

export type ExpertFormProblem = 'name' | 'prompt' | 'workflow' | 'points';

const points = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** The three lists only make sense together, so either all of them are there or none is. */
export function expertDraft(
  form: ExpertForm,
  from?: SpaceExpertDefinitionT,
): SpaceExpertDraftT | ExpertFormProblem {
  const [name, prompt, category] = [form.name.trim(), form.prompt.trim(), form.category.trim()];
  if (name === '') return 'name';
  if (prompt === '') return 'prompt';
  const inputs = points(form.inputs);
  const deliverables = points(form.deliverables);
  const qualityChecks = points(form.qualityChecks);
  const lists = [inputs, deliverables, qualityChecks];
  const filled = lists.filter((list) => list.length > 0).length;
  if (filled > 0 && filled < lists.length) return 'workflow';
  if (lists.some((list) => list.length > MOST_POINTS)) return 'points';
  return {
    name,
    prompt,
    description: form.description.trim(),
    category: category === '' ? null : category,
    starterTasks: form.tasks.map((task) => task.trim()).filter(Boolean),
    ...(form.skillRef === '' ? {} : { skillRef: form.skillRef }),
    workflow:
      filled === 0
        ? null
        : {
            ...{ inputs, deliverables, qualityChecks },
            connectorNeeds: from?.workflow?.connectorNeeds ?? [],
          },
    expertType: from?.expertType ?? 'task',
    listingType: from?.listingType ?? 'expert',
  };
}
