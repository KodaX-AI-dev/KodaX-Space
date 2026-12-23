// Everything Partner can reach outside this computer, in one place: the services Space connects
// for the user, and the MCP servers they added to Space themselves. How each one is wired (an
// official CLI, OAuth, a mailbox, MCP) stays an implementation detail of its own dialog.

import { useEffect, useState, type ReactNode } from 'react';
import { Server } from 'lucide-react';
import type { ChannelOutput } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { useAppStore } from '../../store/appStore.js';
import { readCatalog } from '../../shell/readCatalog.js';
import { PartnerConnectorIcon } from '../extensions/PartnerConnectorIcon.js';
import {
  requestPartnerConnectorDialog,
  usePartnerConnectors,
  type PartnerConnectorCatalogEntry,
} from '../extensions/PartnerConnectorProvider.js';
import { PartnerPage } from './PartnerPage.js';

type McpServer = ChannelOutput<'mcp.servers'>['servers'][number];

const MCP_STATUS: Readonly<Record<McpServer['status'], MessageKey>> = {
  ready: 'partner.connections.ready',
  connecting: 'partner.connections.connecting',
  idle: 'partner.connections.onDemand',
  error: 'partner.connections.failed',
  disabled: 'partner.connections.off',
};

function useMcpServers(projectRoot: string | null): {
  readonly servers: readonly McpServer[] | null;
  readonly error: string | null;
} {
  const [state, setState] = useState<{
    servers: readonly McpServer[] | null;
    error: string | null;
  }>({ servers: null, error: null });
  useEffect(() => {
    let active = true;
    void readCatalog('mcp.servers', projectRoot ? { projectRoot } : undefined).then((result) => {
      if (!active) return;
      setState(
        result.ok
          ? { servers: result.data.servers, error: null }
          : { servers: [], error: result.error.message },
      );
    });
    return () => {
      active = false;
    };
  }, [projectRoot]);
  return state;
}

function ServiceCard({
  entry,
  onOpen,
}: {
  readonly entry: PartnerConnectorCatalogEntry;
  readonly onOpen: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const connected = entry.connections.some((connection) => connection.connected);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-w-0 items-start gap-3 rounded-xl border border-border-default bg-surface-4 p-4 text-left transition-colors hover:border-accent-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border"
      data-testid="partner-connection"
    >
      <PartnerConnectorIcon adapter={entry.connector.adapter} className="mt-0.5 h-6 w-6 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-medium text-fg-primary">
            {entry.connector.name}
          </span>
          <span className={`shrink-0 text-xs ${connected ? 'text-ok' : 'text-accent-ink'}`}>
            {t(connected ? 'partner.connections.ready' : 'connectors.connect')}
          </span>
        </span>
        <span className="mt-1 line-clamp-2 text-xs leading-5 text-fg-muted">
          {t(`partner.connections.about.${entry.connector.adapter}`)}
        </span>
      </span>
    </button>
  );
}

function SectionTitle({ children }: { readonly children: string }): JSX.Element {
  return <h2 className="mb-3 mt-9 text-base font-semibold text-fg-primary">{children}</h2>;
}

export function PartnerConnectionsPage({
  title,
  leftSidebarOpen,
  onToggleLeftSidebar,
  onManageMcp,
  onManageLibrary,
}: {
  readonly title: ReactNode;
  readonly leftSidebarOpen: boolean;
  readonly onToggleLeftSidebar: () => void;
  readonly onManageMcp: () => void;
  readonly onManageLibrary: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const connectors = usePartnerConnectors();
  const projectRoot = useAppStore((state) => state.currentProjectPath);
  const mcp = useMcpServers(projectRoot);
  const catalog = connectors?.connectorCatalog;
  const entries = catalog?.entries ?? [];
  const isConnected = (entry: PartnerConnectorCatalogEntry): boolean =>
    entry.connections.some((connection) => connection.connected);
  const groups = [
    { title: 'partner.connections.connected' as const, items: entries.filter(isConnected) },
    {
      title: 'partner.connections.available' as const,
      items: entries.filter((entry) => !isConnected(entry)),
    },
  ].filter((group) => group.items.length > 0);
  const link = 'text-[13px] text-accent-ink hover:underline';
  return (
    <PartnerPage
      title={title}
      description={t('partner.connections.description')}
      testId="partner-connections"
      leftSidebarOpen={leftSidebarOpen}
      onToggleLeftSidebar={onToggleLeftSidebar}
    >
      {catalog?.error && (
        <p role="alert" className="mt-6 text-xs text-danger">
          {catalog.error}
        </p>
      )}
      {entries.length === 0 && !catalog?.error && (
        <p role="status" className="mt-6 text-sm text-fg-muted">
          {t(catalog?.loading === false ? 'partner.connections.libraryOff' : 'attach.loading')}{' '}
          {catalog?.loading === false && (
            <button type="button" onClick={onManageLibrary} className={link}>
              {t('extensions.manage')}
            </button>
          )}
        </p>
      )}
      {groups.map((group) => (
        <section key={group.title}>
          <SectionTitle>{t(group.title)}</SectionTitle>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
            {group.items.map((entry) => (
              <ServiceCard
                key={`${entry.extensionId}:${entry.connector.id}`}
                entry={entry}
                onOpen={() =>
                  connectors &&
                  requestPartnerConnectorDialog({
                    context: connectors.snapshot.context,
                    extensionId: entry.extensionId,
                    connector: entry.connector,
                    connectionId: entry.connections.find((item) => item.connected)?.id,
                  })
                }
              />
            ))}
          </div>
        </section>
      ))}
      <section data-testid="partner-mcp-servers">
        <div className="flex items-baseline justify-between">
          <SectionTitle>{t('partner.connections.mcp')}</SectionTitle>
          <button type="button" onClick={onManageMcp} className={link}>
            {t('partner.connections.manageMcp')}
          </button>
        </div>
        {mcp.error && (
          <p role="alert" className="text-xs text-danger">
            {mcp.error}
          </p>
        )}
        {mcp.servers?.length === 0 && !mcp.error && (
          <p className="text-[13px] leading-6 text-fg-muted">{t('partner.connections.mcpEmpty')}</p>
        )}
        <ul className="divide-y divide-border-default">
          {mcp.servers?.map((server) => (
            <li key={server.serverId} className="flex items-center gap-3 py-3 text-[13px]">
              <Server className="h-4 w-4 shrink-0 text-fg-muted" strokeWidth={1.6} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-fg-primary">{server.serverId}</span>
              <span
                className={`shrink-0 text-xs ${server.status === 'error' ? 'text-danger' : 'text-fg-muted'}`}
                title={server.lastError}
              >
                {t(MCP_STATUS[server.status])}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </PartnerPage>
  );
}
