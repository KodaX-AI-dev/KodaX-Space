import { useState } from 'react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { PartnerFilter, PartnerPage } from './PartnerPage.js';
import { PartnerWorkCard } from './PartnerWorkCard.js';
import {
  usePartnerWorks,
  WORK_GROUP_LABELS,
  WORK_GROUPS,
  type PartnerWork,
  type WorkGroup,
} from './partnerWorks.js';

const PAGE_SIZE = 40;

/** Everything made in any conversation, newest first. */
export function PartnerWorksPage({
  leftSidebarOpen,
  onToggleLeftSidebar,
  onOpen,
}: {
  readonly leftSidebarOpen: boolean;
  readonly onToggleLeftSidebar: () => void;
  readonly onOpen: (work: PartnerWork) => void;
}): JSX.Element {
  const { t } = useI18n();
  const { works, loading, error } = usePartnerWorks(true);
  const [group, setGroup] = useState<WorkGroup | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const present = WORK_GROUPS.filter((id) => works.some((work) => work.group === id));
  // The last work of a type can disappear while its filter is on.
  const active = group !== null && present.includes(group) ? group : null;
  const shown = active === null ? works : works.filter((work) => work.group === active);
  return (
    <PartnerPage
      title={t('partner.works.title')}
      testId="partner-works"
      leftSidebarOpen={leftSidebarOpen}
      onToggleLeftSidebar={onToggleLeftSidebar}
    >
      {present.length > 1 && (
        <PartnerFilter
          label={t('partner.works.filter')}
          options={[
            [null, t('partner.works.all')],
            ...present.map((id) => [id, t(WORK_GROUP_LABELS[id])] as const),
          ]}
          value={active}
          onChange={(id) => {
            setGroup(id);
            setLimit(PAGE_SIZE);
          }}
        />
      )}
      {error && (
        <p role="alert" className="mt-6 text-xs text-danger">
          {error}
        </p>
      )}
      {works.length === 0 && !error && (
        <p role="status" className="mt-10 text-sm text-fg-muted">
          {t(loading ? 'attach.loading' : 'partner.works.empty')}
        </p>
      )}
      <div className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-5 gap-y-7">
        {shown.slice(0, limit).map((work) => (
          <PartnerWorkCard key={work.id} work={work} onOpen={onOpen} />
        ))}
      </div>
      {shown.length > limit && (
        <button
          type="button"
          onClick={() => setLimit(limit + PAGE_SIZE)}
          className="mt-8 rounded-full border border-border-default px-4 py-2 text-xs text-fg-secondary hover:bg-hover-bg"
        >
          {t('partner.works.more')}
        </button>
      )}
    </PartnerPage>
  );
}
