import { useEffect, useState } from 'react';
import type { SkillMeta, SlashCommandMeta } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../i18n/I18nProvider.js';
import { readCatalog } from './readCatalog.js';
import { slashCommandDescription } from './slashCommandDescriptions.js';

type Menu = 'skills' | 'slash' | null;
interface Catalog {
  projectRoot: string | null;
  menu: Menu;
  commands: readonly SlashCommandMeta[];
  skills: readonly SkillMeta[] | null;
  error: string | null;
}

// Both plus menus use the same project catalog and discard late replies on close or switch.
export function useAttachCatalog(menu: Menu, projectRoot: string | null) {
  const { t } = useI18n();
  const [snapshot, setSnapshot] = useState<Catalog>();
  useEffect(() => {
    setSnapshot(undefined);
    if (!menu) return;
    let active = true;
    void Promise.all([
      readCatalog('slash.discover', projectRoot ? { projectRoot } : undefined),
      menu === 'skills' && projectRoot ? readCatalog('skill.discover', { projectRoot }) : null,
    ]).then(([commands, skills]) => {
      if (!active) return;
      const commandError = commands.ok ? null : t('catalog.slashFailed');
      const skillError = !skills
        ? t('attach.openProjectForSkills')
        : skills.ok
          ? null
          : skills.error.message;
      setSnapshot({
        projectRoot,
        menu,
        commands: commands.ok ? commands.data.commands : [],
        skills: skills?.ok ? skills.data.skills : null,
        error: menu === 'skills' ? (skillError ?? commandError) : commandError,
      });
    });
    return () => {
      active = false;
    };
  }, [menu, projectRoot, t]);
  const current =
    snapshot?.projectRoot === projectRoot && snapshot.menu === menu ? snapshot : undefined;
  const slashCommands = current?.commands ?? [];
  const entries =
    menu === 'slash'
      ? slashCommands.map((c) => ({
          cmd: '/' + c.name,
          description: slashCommandDescription(c, t),
        }))
      : [];
  return {
    entries,
    slashCommands,
    skills: current?.skills ?? null,
    error: current?.error ?? null,
    loading: !current,
  };
}
