import { useI18n } from '../../i18n/I18nProvider.js';
import { useAppStore } from '../../store/appStore.js';
import { PartnerBackdrop } from './PartnerBackdrop.js';
import { PartnerDock } from './PartnerDock.js';
import { PartnerHeadline } from './PartnerHeadline.js';
import type { PartnerStarter } from './usePartnerStarter.js';

/** What stands above the line to write in; `partner.css` places it. */
export function PartnerHomeTop({ starter }: { readonly starter: PartnerStarter }): JSX.Element {
  const { t } = useI18n();
  return (
    <>
      <PartnerBackdrop />
      {/* For those who do not see the large letters, which show an example most of the time. */}
      <h1 className="sr-only" data-testid="partner-welcome">
        {t('partner.home.title')}
      </h1>
      <PartnerHeadline task={starter.task} />
      <PartnerDock starter={starter} />
    </>
  );
}

/** What there is to say about it all, below the line. */
export function PartnerHomeNotes({ starter }: { readonly starter: PartnerStarter }): JSX.Element {
  const { t } = useI18n();
  const project = useAppStore((state) => state.currentProjectPath);
  return (
    <div className="partner-home-notes" data-testid="partner-home-notes">
      {starter.error && (
        <p role="alert" className="text-danger">
          {starter.error}
        </p>
      )}
      {starter.status === 'preparing' && (
        <p role="status" className="sr-only">
          {t('partner.welcome.preparing')}
        </p>
      )}
      {!project && <p>{t('partner.welcome.openFolderFirst')}</p>}
    </div>
  );
}
