import { useI18n } from '../../i18n/I18nProvider.js';
import { readCatalog } from '../../shell/readCatalog.js';
import { useEffect, useMemo, useState } from 'react';
import type {
  PartnerExpertSnapshotT,
  SkillMeta,
  SlashCommandMeta,
} from '@kodax-space/space-ipc-schema';
import { useAppStore, type UserMessage } from '../../store/appStore.js';
import { usePartnerExpert } from '../extensions/PartnerExpertProvider.js';
import { useProductToolCalls } from '../session/productTools.js';
import {
  collectPartnerTaskSkillNames,
  PARTNER_SKILL_TOOLS,
  partnerTaskCollaborationScopeKey,
  selectPartnerTaskSkillsForScope,
} from './partnerTaskCollaboration.js';

const EMPTY_MESSAGES: readonly UserMessage[] = [];

interface SkillDiscoveryState {
  readonly commands?: readonly SlashCommandMeta[];
  readonly scopeKey: string;
  readonly skills: readonly SkillMeta[];
  readonly loading: boolean;
  readonly error: string | null;
}

export function usePartnerTaskCollaboration(): {
  readonly expert: PartnerExpertSnapshotT | null;
  readonly skills: readonly SkillMeta[];
  readonly loading: boolean;
  readonly error: string | null;
} {
  const { t } = useI18n();
  const projectRoot = useAppStore((state) => state.currentProjectPath);
  const sessionId = useAppStore((state) => state.currentSessionId);
  const messages = useAppStore((state) =>
    state.currentSessionId
      ? (state.userMessagesBySession[state.currentSessionId] ?? EMPTY_MESSAGES)
      : EMPTY_MESSAGES,
  );
  const toolCalls = useProductToolCalls(sessionId, 'session', PARTNER_SKILL_TOOLS);
  const partnerExpert = usePartnerExpert();
  const expert = partnerExpert?.snapshot.state.expert ?? null;
  const scopeKey = partnerTaskCollaborationScopeKey(projectRoot, sessionId);
  const [discovery, setDiscovery] = useState<SkillDiscoveryState>({
    scopeKey: partnerTaskCollaborationScopeKey(null, null),
    skills: [],
    loading: false,
    error: null,
  });
  const installedSkills = selectPartnerTaskSkillsForScope(discovery, scopeKey);
  const scopedDiscovery =
    discovery.scopeKey === scopeKey
      ? discovery
      : { scopeKey, skills: installedSkills, loading: projectRoot !== null, error: null };

  useEffect(() => {
    const bridge = window.kodaxSpace;
    if (!bridge || !projectRoot) {
      setDiscovery({ scopeKey, skills: [], loading: false, error: null });
      return;
    }
    let alive = true;
    setDiscovery({ scopeKey, skills: [], loading: true, error: null });
    void Promise.all([
      readCatalog('skill.discover', { projectRoot }),
      readCatalog('slash.discover', { projectRoot }),
    ])
      .then(([result, commands]) => {
        if (!alive) return;
        if (result.ok) {
          setDiscovery({
            scopeKey,
            skills: result.data.skills,
            loading: false,
            commands: commands.ok ? commands.data.commands : undefined,
            error: commands.ok ? null : t('catalog.slashFailed'),
          });
        } else {
          setDiscovery({ scopeKey, skills: [], loading: false, error: result.error.message });
        }
      })
      .catch((reason: unknown) => {
        if (!alive) return;
        setDiscovery({
          scopeKey,
          skills: [],
          loading: false,
          error: reason instanceof Error ? reason.message : String(reason),
        });
      });
    return () => {
      alive = false;
    };
  }, [projectRoot, scopeKey, t]);

  const skills = useMemo(() => {
    const names = collectPartnerTaskSkillNames({
      skills: installedSkills,
      commands: scopedDiscovery.commands ?? null,
      messageTexts: messages.map((message) => message.content),
      toolCalls,
      ...(expert?.expert.skillRef && expert.useSkill !== false
        ? { expertSkillName: expert.expert.skillRef }
        : {}),
    });
    const byName = new Map(installedSkills.map((skill) => [skill.name, skill]));
    return names.flatMap((name) => {
      const skill = byName.get(name);
      return skill ? [skill] : [];
    });
  }, [toolCalls, expert, installedSkills, messages, scopedDiscovery.commands]);

  return {
    expert,
    skills,
    loading: scopedDiscovery.loading,
    error: scopedDiscovery.error,
  };
}
