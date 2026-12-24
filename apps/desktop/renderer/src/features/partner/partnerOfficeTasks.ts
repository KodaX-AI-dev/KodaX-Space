export type PartnerOfficeTaskId = 'slides' | 'document' | 'spreadsheet' | 'whiteboard' | 'review';

export interface PartnerOfficeTask {
  readonly id: PartnerOfficeTaskId;
  /** Omitted when the Partner agent's own Office tools cover the task. */
  readonly expertId?: string;
}

/** Home tasks are named after the result; the expert that does the work stays an internal binding. */
export const PARTNER_OFFICE_TASKS: readonly PartnerOfficeTask[] = [
  { id: 'slides' },
  { id: 'document' },
  { id: 'spreadsheet' },
  { id: 'whiteboard' },
  { id: 'review', expertId: 'knowledge-synthesis' },
];

export type PartnerSmallTaskId = 'research' | 'meeting' | 'report' | 'email' | 'writing';

/** Smaller tasks, each with an expert that knows how to do it. */
export const PARTNER_SMALL_TASKS: readonly {
  readonly id: PartnerSmallTaskId;
  readonly expertId: string;
}[] = [
  { id: 'research', expertId: 'deep-research' },
  { id: 'meeting', expertId: 'meeting-minutes' },
  { id: 'report', expertId: 'status-report' },
  { id: 'email', expertId: 'email-editing' },
  { id: 'writing', expertId: 'writing-mentor' },
];

export type PartnerTaskId = PartnerOfficeTaskId | PartnerSmallTaskId;

export const partnerTaskExpert = (id: PartnerTaskId): string | undefined =>
  [...PARTNER_OFFICE_TASKS, ...PARTNER_SMALL_TASKS].find((task) => task.id === id)?.expertId;
