// Choosing what to make on the Partner home: binds whatever expert does that work. The composer
// stays the user's own; what could be asked for is only shown in it (see `PartnerHeadline.tsx`).

import { useEffect, useRef, useState } from 'react';
import type { SpaceExpertDefinitionT } from '@kodax-space/space-ipc-schema';
import { NEW_CONVERSATION_EVENT } from '../../store/newConversation.js';
import { invokeExtensionHost, useSpaceExtensions } from '../extensions/SpaceExtensionsProvider.js';
import { isExtensionActive } from '../extensions/extensionViewPolicy.js';
import { usePartnerExpert } from '../extensions/PartnerExpertProvider.js';
import { expertContextMatches } from '../extensions/partnerExpertBinding.js';
import { useBoardTemplate } from '../boards/boardTemplateChoice.js';
import { useDocTemplate } from '../docs/docTemplateChoice.js';
import { useSheetTemplate } from '../sheets/sheetTemplateChoice.js';
import { useSlideTemplate } from '../slides/slideTemplateChoice.js';
import { partnerTaskExpert, type PartnerTaskId } from './partnerOfficeTasks.js';
import { usePartnerRequest } from './partnerRequest.js';

const extensionId = 'kodax.partner-library';

function useStarterCatalog() {
  const { snapshot } = useSpaceExtensions();
  const [catalog, setCatalog] = useState<readonly SpaceExpertDefinitionT[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const enabled = snapshot.extensions.some(
    (entry) => entry.id === extensionId && isExtensionActive(entry),
  );
  useEffect(() => {
    let current = true;
    setCatalog([]);
    setError(null);
    setLoading(snapshot.loading || enabled);
    if (!snapshot.loading && enabled) {
      void invokeExtensionHost('space.extensions.catalog', { extensionId })
        .then(({ experts }) => {
          if (current) setCatalog(experts.filter((item) => !item.retired));
        })
        .catch((reason: unknown) => {
          if (current) setError(reason instanceof Error ? reason.message : String(reason));
        })
        .finally(() => {
          if (current) setLoading(false);
        });
    }
    return () => {
      current = false;
    };
  }, [snapshot.extensions, snapshot.loading, enabled]);
  return { catalog: enabled ? catalog : [], loading, error: error ?? snapshot.error };
}

export interface PartnerStarter {
  /** What the request being written is for. */
  readonly task: PartnerTaskId | null;
  readonly blocked: boolean;
  readonly status: 'loading' | 'preparing' | null;
  readonly error: string | null;
  /** False when the expert this task needs is not offered, such as with the library disabled. */
  readonly can: (id: PartnerTaskId) => boolean;
  /** Choosing the chosen one again undoes it. */
  readonly choose: (id: PartnerTaskId) => void;
}

const setTask = (task: PartnerTaskId | null): void => usePartnerRequest.setState({ task });

export function usePartnerStarter(sessionId: string | null): PartnerStarter {
  const { catalog, loading, error: catalogError } = useStarterCatalog();
  const context = usePartnerExpert();
  const task = usePartnerRequest((state) => state.task);
  const template = useSlideTemplate((state) => state.chosen);
  const chooseTemplate = useSlideTemplate((state) => state.choose);
  const paper = useDocTemplate((state) => state.chosen);
  const choosePaper = useDocTemplate((state) => state.choose);
  const table = useSheetTemplate((state) => state.chosen);
  const chooseTable = useSheetTemplate((state) => state.choose);
  const board = useBoardTemplate((state) => state.chosen);
  const chooseBoard = useBoardTemplate((state) => state.choose);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(true);
  const selecting = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  // A choice belongs to the request being written; once it is sent the next one starts clean.
  useEffect(() => {
    if (sessionId !== null) setTask(null);
  }, [sessionId]);
  useEffect(() => {
    const clear = (): void => setTask(null);
    window.addEventListener(NEW_CONVERSATION_EVENT, clear);
    return () => window.removeEventListener(NEW_CONVERSATION_EVENT, clear);
  }, []);

  const find = (id: PartnerTaskId): SpaceExpertDefinitionT | undefined => {
    const expertId = partnerTaskExpert(id);
    return catalog.find((item) => item.id === expertId);
  };
  const can = (id: PartnerTaskId): boolean =>
    partnerTaskExpert(id) === undefined || find(id) !== undefined;
  const start = async (next: PartnerTaskId | null): Promise<void> => {
    if ((next && !can(next)) || !context || selecting.current) return;
    const expert = next ? find(next) : undefined;
    selecting.current = true;
    setBusy(true);
    setError(null);
    const scope = context.binding.getSnapshot().context;
    try {
      if (expert)
        await context.binding.select({
          extensionId,
          expertId: expert.id,
          revision: expert.revision,
          useSkill: Boolean(expert.skillRef),
        });
      else await context.binding.remove();
      const current = context.binding.getSnapshot();
      if (
        active.current &&
        expertContextMatches(scope, current.context) &&
        current.state.available &&
        current.state.expert?.expert.id === expert?.id
      ) {
        setTask(next);
        if (next !== 'slides') chooseTemplate(null);
        if (next !== 'document') choosePaper(null);
        if (next !== 'spreadsheet') chooseTable(null);
        if (next !== 'whiteboard') chooseBoard(null);
      }
    } catch (reason) {
      if (active.current && expertContextMatches(scope, context.binding.getSnapshot().context))
        setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      selecting.current = false;
      if (active.current) setBusy(false);
    }
  };

  const changing = !context || context.snapshot.loading || context.snapshot.changing;
  const blocked = loading || busy || changing;
  // Taking the expert away in the composer gives up the task that brought it.
  const expertId = task ? partnerTaskExpert(task) : undefined;
  const lost =
    !blocked && expertId !== undefined && context.snapshot.state.expert?.expert.id !== expertId;
  useEffect(() => {
    if (lost) setTask(null);
  }, [lost]);
  // A template is picked on a page of its own; the request it is for is one for such a work.
  const picked = template
    ? 'slides'
    : paper
      ? 'document'
      : table
        ? 'spreadsheet'
        : board
          ? 'whiteboard'
          : null;
  const wanted =
    sessionId === null && picked !== task && !blocked && error === null ? picked : null;
  useEffect(() => {
    if (wanted) void start(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per time it becomes wanted
  }, [wanted]);

  return {
    task,
    blocked,
    status: busy ? 'preparing' : loading ? 'loading' : null,
    error: error ?? catalogError,
    can,
    choose: (id) => void start(task === id ? null : id),
  };
}
