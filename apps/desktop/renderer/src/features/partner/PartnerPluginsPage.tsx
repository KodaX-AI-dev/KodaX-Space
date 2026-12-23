// What Partner can be given to work with: experts, skills, and services to connect.

import type { SpaceExtensionT } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { PartnerConnectionsPage } from './PartnerConnectionsPage.js';
import { BUNDLED_LIBRARY, PartnerExpertsPage } from './PartnerExpertsPage.js';
import { PartnerPageTabs } from './PartnerPage.js';
import { PartnerSkillsPage } from './PartnerSkillsPage.js';

export type PartnerPluginTab = 'experts' | 'skills' | 'connectors';

export function PartnerPluginsPage({
  tab,
  onTab,
  libraries,
  onOpenLibrary,
  leftSidebarOpen,
  onToggleLeftSidebar,
  onUsed,
  onManageMcp,
  onManageLibrary,
}: {
  readonly tab: PartnerPluginTab;
  readonly onTab: (tab: PartnerPluginTab) => void;
  /** Enabled libraries with a page of their own. */
  readonly libraries: readonly SpaceExtensionT[];
  readonly onOpenLibrary: (library: SpaceExtensionT) => void;
  readonly leftSidebarOpen: boolean;
  readonly onToggleLeftSidebar: () => void;
  /** Something is in the composer; the page steps aside. */
  readonly onUsed: () => void;
  readonly onManageMcp: () => void;
  readonly onManageLibrary: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const title = (
    <PartnerPageTabs
      label={t('extensions.plugins')}
      tabs={[
        ['experts', t('attach.experts')],
        ['skills', t('attach.skills')],
        ['connectors', t('attach.connectors')],
      ]}
      tab={tab}
      onTab={onTab}
    />
  );
  const frame = { title, leftSidebarOpen, onToggleLeftSidebar };
  if (tab === 'experts')
    return (
      <PartnerExpertsPage
        {...frame}
        onManageLibrary={onManageLibrary}
        libraries={libraries.filter(({ id }) => id !== BUNDLED_LIBRARY)}
        onOpenLibrary={onOpenLibrary}
      />
    );
  if (tab === 'skills') return <PartnerSkillsPage {...frame} onUsed={onUsed} />;
  return (
    <PartnerConnectionsPage
      {...frame}
      onManageMcp={onManageMcp}
      onManageLibrary={onManageLibrary}
    />
  );
}
