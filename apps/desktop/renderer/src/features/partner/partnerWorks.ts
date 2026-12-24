// Finished work across every Partner conversation. Two stores hold it today: artifacts (decks,
// Office files, pages) and deliveries (files the agent wrote to an output folder). The home page,
// the works page and a reopened conversation all read this one list.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  File,
  FileText,
  Globe,
  Image as ImageIcon,
  Presentation,
  Table2,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import type {
  ArtifactRefT,
  PartnerDeliveryRefT,
  PartnerRemoteRecordsT,
  SessionMeta,
} from '@kodax-space/space-ipc-schema';
import {
  collectPartnerRemoteResultEntries,
  partnerDetailTargetForRemoteResult,
} from '../extensions/partnerRemoteResults.js';
import { revealPath } from '../../lib/openPath.js';
import { pushToast } from '../../store/toastStore.js';
import type { MessageKey } from '../../i18n/messages.js';
import { useAppStore } from '../../store/appStore.js';
import {
  partnerDetailTargetForDelivery,
  type PartnerDetailOpenTarget,
} from './partnerDetailWorkspace.js';

export const WORK_GROUPS = [
  ...(['slides', 'document', 'spreadsheet', 'whiteboard', 'image', 'web', 'other'] as const),
] as const;
export type WorkGroup = (typeof WORK_GROUPS)[number];

export const WORK_GROUP_LABELS: Readonly<Record<WorkGroup, MessageKey>> = {
  slides: 'partner.works.slides',
  document: 'partner.works.document',
  spreadsheet: 'partner.works.spreadsheet',
  whiteboard: 'partner.works.whiteboard',
  image: 'partner.works.image',
  web: 'partner.works.web',
  other: 'partner.works.other',
};

/** The same sign for a kind of work wherever it is listed. */
export const WORK_GROUP_ICONS: Readonly<Record<WorkGroup, LucideIcon>> = {
  slides: Presentation,
  document: FileText,
  spreadsheet: Table2,
  whiteboard: Workflow,
  image: ImageIcon,
  web: Globe,
  other: File,
};

export interface PartnerWork {
  readonly id: string;
  readonly group: WorkGroup;
  readonly title: string;
  readonly updatedAt: number;
  readonly sessionId: string;
  readonly target: PartnerDetailOpenTarget;
  /** Present when the content can be read for a preview. */
  readonly artifact?: ArtifactRefT;
  /** Where a delivered file is on disk. */
  readonly path?: string;
  /** Lives in another service: offered beside the conversation, but never opened by itself. */
  readonly remote?: true;
}

const GROUP_BY_TYPE: Readonly<Record<string, WorkGroup>> = {
  slides: 'slides',
  pptx: 'slides',
  ppt: 'slides',
  markdown: 'document',
  md: 'document',
  docx: 'document',
  doc: 'document',
  pdf: 'document',
  txt: 'document',
  sheet: 'spreadsheet',
  xlsx: 'spreadsheet',
  xls: 'spreadsheet',
  csv: 'spreadsheet',
  board: 'whiteboard',
  image: 'image',
  svg: 'image',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  html: 'web',
  'interactive-html': 'web',
  htm: 'web',
};

export function workGroupOf(type: string | undefined): WorkGroup {
  const key = (type ?? '').replace(/^\./, '').toLowerCase();
  return Object.hasOwn(GROUP_BY_TYPE, key) ? GROUP_BY_TYPE[key]! : 'other';
}

function newestFirst(a: PartnerWork, b: PartnerWork): number {
  return b.updatedAt - a.updatedAt;
}

export function collectPartnerWorks(
  artifacts: readonly ArtifactRefT[],
  deliveries: readonly PartnerDeliveryRefT[],
): readonly PartnerWork[] {
  return [
    ...artifacts.map(
      (artifact): PartnerWork => ({
        id: `artifact:${artifact.id}`,
        group: workGroupOf(
          artifact.kind === 'file' ? /\.[^.]+$/.exec(artifact.title)?.[0] : artifact.kind,
        ),
        title: artifact.title,
        updatedAt: artifact.updatedAt,
        sessionId: artifact.sessionId,
        target: { kind: 'artifact', artifactId: artifact.id, title: artifact.title },
        artifact,
      }),
    ),
    ...deliveries.flatMap((delivery): PartnerWork[] => {
      const target = partnerDetailTargetForDelivery(delivery);
      return target
        ? [
            {
              id: `delivery:${delivery.id}`,
              group: workGroupOf(delivery.extension ?? /\.[^.]+$/.exec(delivery.title)?.[0]),
              title: delivery.title,
              updatedAt: delivery.updatedAt,
              sessionId: delivery.sessionId,
              target,
              path: delivery.absolutePath,
            },
          ]
        : [];
    }),
  ].sort(newestFirst);
}

/** What each conversation made; the newest work speaks for one that made several. */
export function workGroupBySession(works: readonly PartnerWork[]): ReadonlyMap<string, WorkGroup> {
  const groups = new Map<string, WorkGroup>();
  for (const { sessionId, group } of works)
    if (!groups.has(sessionId)) groups.set(sessionId, group);
  return groups;
}

/** Documents and tables created through a connection, which stay in that service. */
function collectRemoteWorks(
  records: PartnerRemoteRecordsT,
  sessionId: string,
): readonly PartnerWork[] {
  return [
    ...collectPartnerRemoteResultEntries(records).map(
      (entry): PartnerWork => ({
        id: `remote:${entry.kind}:${entry.id}`,
        group: 'document',
        title: entry.title,
        updatedAt: Date.parse(entry.completedAt),
        sessionId,
        target: partnerDetailTargetForRemoteResult(entry),
        remote: true,
      }),
    ),
    ...records.baseTasks.flatMap((task): PartnerWork[] =>
      task.status === 'succeeded'
        ? [
            {
              id: `base:${task.id}`,
              group: 'spreadsheet',
              title: task.baseName,
              updatedAt: Date.parse(task.updatedAt),
              sessionId,
              target: { kind: 'baseTask', task },
              remote: true,
            },
          ]
        : [],
    ),
  ];
}

type Bridge = NonNullable<Window['kodaxSpace']>;

/**
 * Deliveries are kept per project folder, so every open project is asked once. Works in other
 * services are only recorded per conversation, so they are listed for one conversation only.
 */
export async function loadPartnerWorks(
  bridge: Bridge,
  projectRoots: readonly string[],
  sessionId?: string,
): Promise<readonly PartnerWork[]> {
  const scope = sessionId === undefined ? {} : { sessionId };
  const [artifacts, remote, ...deliveries] = await Promise.all([
    bridge.invoke('artifact.list', { surface: 'partner', ...scope }),
    sessionId !== undefined && projectRoots[0] !== undefined
      ? bridge.invoke('partner.connectors.records', { sessionId, projectRoot: projectRoots[0] })
      : null,
    ...projectRoots.map((projectRoot) =>
      bridge.invoke('partner.deliveries.list', { projectRoot, ...scope }),
    ),
  ]);
  if (!artifacts.ok) throw new Error(artifacts.error.message);
  const local = collectPartnerWorks(
    artifacts.data.artifacts,
    // One unreadable folder must not hide the work in the others.
    deliveries.flatMap((result) => (result.ok ? result.data.deliveries : [])),
  );
  return remote?.ok && sessionId !== undefined
    ? [...local, ...collectRemoteWorks(remote.data, sessionId)].sort(newestFirst)
    : local;
}

export interface PartnerWorksState {
  readonly works: readonly PartnerWork[];
  readonly loading: boolean;
  readonly error: string | null;
}

/** Live list of all works while `enabled`. */
export function usePartnerWorks(enabled: boolean): PartnerWorksState {
  const roots = useAppStore((state) => state.projects.map((project) => project.path).join('\n'));
  const [state, setState] = useState<PartnerWorksState>({ works: [], loading: true, error: null });
  const revision = useRef(0);
  const load = useCallback(async (): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    const current = ++revision.current;
    try {
      const works = await loadPartnerWorks(bridge, roots === '' ? [] : roots.split('\n'));
      if (current === revision.current) setState({ works, loading: false, error: null });
    } catch (reason) {
      const error = reason instanceof Error ? reason.message : String(reason);
      if (current === revision.current) setState((old) => ({ ...old, loading: false, error }));
    }
  }, [roots]);
  useEffect(() => {
    const bridge = window.kodaxSpace;
    if (!enabled || !bridge) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = (): void => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), 200);
    };
    void load();
    const offArtifacts = bridge.on('artifact.changed', soon);
    const offDeliveries = bridge.on('partner.deliveries.changed', soon);
    return () => {
      revision.current += 1;
      if (timer) clearTimeout(timer);
      offArtifacts();
      offDeliveries();
    };
  }, [enabled, load]);
  return state;
}

/** The sidebar only lists recent conversations, so an older one is looked up by id. */
export async function findPartnerWorkSession(sessionId: string): Promise<SessionMeta | null> {
  const known = useAppStore.getState().sessions.find((item) => item.sessionId === sessionId);
  if (known) return known;
  const result = await window.kodaxSpace?.invoke('session.list', {
    surface: 'partner',
    sessionIds: [sessionId],
  });
  return result?.ok ? (result.data.sessions[0] ?? null) : null;
}

/** The conversation was deleted but its work was kept: show it on its own. */
export function openOrphanPartnerWork(work: PartnerWork, t: (key: MessageKey) => string): void {
  if (work.path !== undefined) void revealPath(work.path);
  if (!work.artifact) return;
  void window.kodaxSpace
    ?.invoke('artifact.openWindow', {
      id: work.artifact.id,
      version: work.artifact.currentVersion,
      title: work.title,
    })
    .then((result) => {
      if (!result.ok) pushToast(t('artifact.openWindowFailed'), 'error');
    });
}
