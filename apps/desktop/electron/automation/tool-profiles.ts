// Maps F097 automation tool profiles to KodaX Host policy.tools and allowBackgroundShell.

import type { AutomationToolProfileT } from '@kodax-space/space-ipc-schema';

export interface ResolvedAutomationToolPolicy {
  readonly tools?: readonly string[];
  readonly allowBackgroundShell: boolean;
}

const MONITOR_READONLY_TOOLS: readonly string[] = [
  'read',
  'glob',
  'grep',
  'code_search',
  'semantic_lookup',
  'web_search',
  'web_fetch',
  'memory',
  'session_history_search',
  'session_history_read',
  'kodax_manual',
  'skill',
  'repo_overview',
  'changed_scope',
  'changed_diff',
  'changed_diff_bundle',
  'module_context',
  'find_symbol',
  'file_outline',
  'symbol_context',
  'process_context',
  'impact_estimate',
  'cyclic_dependencies',
  'todo_list',
  'todo_get',
  'get_goal',
  'list_sessions',
  'list_agents',
  'list_dispatchable_agents',
  'visual_history',
  'visual_inspect',
  'visual_read_pixels',
  'tool_search',
  'tool_describe',
  'mcp_search',
  'mcp_describe',
  'mcp_read_resource',
  'mcp_get_prompt',
  'space_manual',
  'space_automation_mark_quiet',
];

const REPORT_WRITER_EXTRA_TOOLS: readonly string[] = [
  'write',
  'edit',
  'multi_edit',
  'insert_after_anchor',
  'undo',
  'todo_create',
  'todo_update',
  'create_goal',
  'update_goal',
  'create_artifact',
  'create_office_artifact',
];

const REPORT_WRITER_TOOLS: readonly string[] = [
  ...MONITOR_READONLY_TOOLS,
  ...REPORT_WRITER_EXTRA_TOOLS,
];

export function resolveAutomationToolPolicy(
  profile: AutomationToolProfileT,
): ResolvedAutomationToolPolicy {
  if (profile === 'monitor_readonly') {
    return {
      tools: MONITOR_READONLY_TOOLS,
      allowBackgroundShell: false,
    };
  }
  if (profile === 'report_writer') {
    return {
      tools: REPORT_WRITER_TOOLS,
      allowBackgroundShell: false,
    };
  }
  return {
    tools: undefined,
    allowBackgroundShell: true,
  };
}
