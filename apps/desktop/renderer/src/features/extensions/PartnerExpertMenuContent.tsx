import { ArrowUpRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { requestPartnerExpertManagement, usePartnerExpert } from './PartnerExpertProvider.js';
import { PartnerExpertAvatar } from './PartnerExpertAvatar.js';
import { usePartnerExpertCatalog } from './usePartnerExpertCatalog.js';
import {
  readPartnerExpertRecency,
  recordPartnerExpertUsage,
  visiblePartnerExperts,
  type PartnerExpertMenuItem,
} from './partnerExpertMenu.js';

export function PartnerExpertMenuContent({
  onClose,
}: {
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const partnerExpert = usePartnerExpert();
  const { experts: catalog, loading, error: catalogError } = usePartnerExpertCatalog();
  const [recency, setRecency] = useState<string[]>(() => readPartnerExpertRecency(localStorage));
  const [selecting, setSelecting] = useState<string | null>(null);
  const [failure, setError] = useState<string | null>(null);
  const error = failure ?? catalogError;

  const visible = useMemo(() => visiblePartnerExperts(catalog, recency), [catalog, recency]);
  const selected = partnerExpert?.snapshot.state.expert;

  const select = async (item: PartnerExpertMenuItem): Promise<void> => {
    if (!partnerExpert || partnerExpert.snapshot.context.surface !== 'partner') return;
    const key = `${item.extensionId}:${item.expert.id}`;
    setSelecting(key);
    setError(null);
    try {
      await partnerExpert.binding.select({
        extensionId: item.extensionId,
        expertId: item.expert.id,
        revision: item.expert.revision,
      });
      setRecency(recordPartnerExpertUsage(localStorage, item));
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSelecting(null);
    }
  };

  return (
    <div data-testid="partner-expert-menu-content">
      {loading && (
        <p role="status" className="px-3 py-2 text-xs text-fg-muted">
          {t('attach.loading')}
        </p>
      )}
      {!loading && visible.length === 0 && !error && (
        <p className="px-3 py-2 text-xs text-fg-muted">{t('extensions.noExperts')}</p>
      )}
      {visible.map((item) => {
        const key = `${item.extensionId}:${item.expert.id}`;
        const active =
          selected?.extensionId === item.extensionId && selected.expert.id === item.expert.id;
        return (
          <button
            key={key}
            type="button"
            disabled={selecting !== null || partnerExpert?.snapshot.changing}
            onClick={() => void select(item)}
            aria-current={active ? 'true' : undefined}
            title={item.expert.description}
            className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-hover-bg disabled:opacity-50 ${active ? 'bg-hover-bg text-fg-primary' : 'text-fg-secondary'}`}
          >
            <PartnerExpertAvatar {...item} className="h-5 w-5 text-[10px]" />
            <span className="min-w-0 flex-1 truncate">{item.expert.name}</span>
          </button>
        );
      })}
      {error && (
        <p role="alert" className="px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}
      <div className="mt-1 border-t border-border-default pt-1">
        <button
          type="button"
          onClick={() => {
            if (partnerExpert) requestPartnerExpertManagement(partnerExpert.snapshot.context);
            onClose();
          }}
          className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-fg-secondary hover:bg-hover-bg"
        >
          <ArrowUpRight className="h-4 w-4 shrink-0 text-fg-muted" strokeWidth={1.75} aria-hidden />
          <span>{t('extensions.moreExperts')}</span>
        </button>
      </div>
    </div>
  );
}
