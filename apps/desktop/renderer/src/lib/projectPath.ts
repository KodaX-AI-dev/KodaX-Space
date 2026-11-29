// v0.1.5: renderer 侧项目路径比较走 schema 包共享的 canonProjectRoot（与 main 同一算法，
// 避免 Windows 大小写 / trailing slash / 分隔符差异）。

import { canonProjectRoot } from '@kodax-space/space-ipc-schema';

const IS_WIN = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);

export function canonProjectRootBrowser(p: string): string {
  return canonProjectRoot(p, IS_WIN);
}
