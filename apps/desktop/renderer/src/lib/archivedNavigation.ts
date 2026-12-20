// F152: 已归档内容在设置的「已归档」页。侧栏底部入口与归档成功提示的「查看」都派发
// 同一个事件，由 Shell 打开设置并定位到该页。

import { translateMessage } from '../i18n/I18nProvider.js';
import { pushToast } from '../store/toastStore.js';

export const OPEN_ARCHIVED_SETTINGS_EVENT = 'kodax-space.open-archived-settings';
export const CLOSE_WORKSPACE_OVERLAYS_EVENT = 'kodax-space.close-workspace-overlays';

export function openArchivedSettings(): void {
  window.dispatchEvent(new Event(OPEN_ARCHIVED_SETTINGS_EVENT));
}

export function closeWorkspaceOverlays(): void {
  window.dispatchEvent(new Event(CLOSE_WORKSPACE_OVERLAYS_EVENT));
}

/** 归档成功提示，带「查看」直达已归档页。 */
export function pushArchivedToast(message: string): void {
  pushToast(message, 'success', 5000, {
    label: translateMessage('archived.view'),
    run: openArchivedSettings,
  });
}
