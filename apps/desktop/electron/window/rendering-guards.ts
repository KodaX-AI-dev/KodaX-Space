export interface ChromiumRenderingGuards {
  readonly switches: readonly string[];
  readonly disabledFeatures: readonly string[];
}

/**
 * Chromium switches/features applied before app ready, per platform.
 *
 * - `disable-backgrounding-occluded-windows`: the boot overlay is an opaque
 *   WebContentsView covering the main webContents. When a slow start shows the
 *   window before the Shell has painted (the boot-timeout path), Chromium marks
 *   the covered page occluded, `requestAnimationFrame` stops, the Shell never
 *   sends `boot.rendererReady`, and the overlay is never removed (Issue 264).
 *   Linux computes no occlusion between native windows, so the switch only
 *   affects that in-window overlay there.
 * - `CalculateNativeWinOcclusion` (Windows): the native occlusion detector can
 *   misclassify frameless/glass windows as hidden after focus loss and stall
 *   painting until a resize.
 * - macOS needs neither: a page under the overlay keeps painting there
 *   (verified on macOS 15 x64 and arm64 runners, Issue 264).
 */
export function chromiumRenderingGuards(platform: NodeJS.Platform): ChromiumRenderingGuards {
  switch (platform) {
    case 'win32':
      return {
        switches: ['disable-backgrounding-occluded-windows'],
        disabledFeatures: ['CalculateNativeWinOcclusion'],
      };
    case 'linux':
      return { switches: ['disable-backgrounding-occluded-windows'], disabledFeatures: [] };
    default:
      return { switches: [], disabledFeatures: [] };
  }
}
