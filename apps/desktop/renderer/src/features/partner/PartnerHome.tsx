import { useI18n } from '../../i18n/I18nProvider.js';
import { useAppStore } from '../../store/appStore.js';
import { PartnerDock } from './PartnerDock.js';
import { PartnerOrbit } from './partnerParts.js';
import type { PartnerStarter } from './usePartnerStarter.js';

/** For those who do not see the large letters, which show an example most of the time. */
export function PartnerHomeTitle(): JSX.Element {
  const { t } = useI18n();
  return (
    <h1 className="sr-only" data-testid="partner-welcome">
      {t('partner.home.title')}
    </h1>
  );
}

/** What is around the composer and below it; `partner.css` places them. */
export function PartnerHomeSections({
  starter,
}: {
  readonly starter: PartnerStarter;
}): JSX.Element {
  const { t } = useI18n();
  const project = useAppStore((state) => state.currentProjectPath);
  return (
    <>
      <PartnerOrbit task={starter.task} />
      <div className="partner-home-more" data-testid="partner-home-more">
        <PartnerDock starter={starter} />
        {starter.error && (
          <p role="alert" className="mt-3 text-center text-xs text-danger">
            {starter.error}
          </p>
        )}
        {starter.status === 'preparing' && (
          <p role="status" className="sr-only">
            {t('partner.welcome.preparing')}
          </p>
        )}
        {!project && (
          <p className="mt-3 text-center text-xs text-fg-muted">
            {t('partner.welcome.openFolderFirst')}
          </p>
        )}
      </div>
    </>
  );
}
