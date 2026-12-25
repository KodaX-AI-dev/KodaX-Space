// In the line on the home page: what was chosen to be made, as the same small thing it was in the
// row above. It goes with the request, and can be taken out again.

import { X } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { DockObject } from './DockObjects.js';
import { dropHomeTemplate } from './homeTemplate.js';
import { usePartnerRequest } from './partnerRequest.js';

const WORKS = ['slides', 'document', 'spreadsheet', 'whiteboard'] as const;

/** A template is one of its kind, and would choose the kind again. */
function giveUp(): void {
  dropHomeTemplate();
  usePartnerRequest.setState({ task: null });
}

/** The other tasks bring an expert along, who stands in the line instead. */
export function PartnerTaskChip(): JSX.Element | null {
  const { t } = useI18n();
  const task = usePartnerRequest((state) => state.task);
  const work = WORKS.find((id) => id === task);
  if (!work) return null;
  const label = t(`partner.works.${work}`);
  return (
    <span key={work} className="partner-task-chip" data-testid="partner-task-chip">
      <DockObject id={work} />
      {label}
      <button
        type="button"
        onClick={giveUp}
        aria-label={t('partner.home.unchoose', { kind: label })}
      >
        <X className="h-3 w-3" aria-hidden />
      </button>
    </span>
  );
}
