export type MultimodalSupport = 'none' | 'image-input' | 'full';
export interface ModelVideoSupport {
  readonly supported: boolean;
  readonly maxVideoBytes?: number;
}
/** The selected model descriptor overrides the provider default, including explicit none. */
export function modelImageSupport(
  model: { readonly multimodalSupport?: MultimodalSupport } | null | undefined,
  provider: { readonly multimodalSupport?: MultimodalSupport } | undefined,
): MultimodalSupport | undefined {
  return model?.multimodalSupport ?? provider?.multimodalSupport;
}
export async function readModelImageSupport(
  providerId: string,
  model?: string,
): Promise<MultimodalSupport | undefined> {
  const { resolveModelCapabilities, resolveProvider } = await import('@kodax-ai/kodax/llm');
  const provider = resolveProvider(providerId);
  return modelImageSupport(
    resolveModelCapabilities(providerId, model ?? provider.getModel()),
    provider.getCapabilityProfile(model),
  );
}
export async function readModelVideoSupport(
  providerId: string,
  model?: string,
): Promise<ModelVideoSupport> {
  if (providerId === 'mock' || process.env.KODAX_FORCE_MOCK === '1') {
    return { supported: true };
  }
  const [{ resolveProvider }, { getModelInputCapabilities }] = await Promise.all([
    import('@kodax-ai/kodax/llm'),
    import('@kodax-ai/kodax/media'),
  ]);
  const provider = resolveProvider(providerId);
  const resolvedModel = model ?? provider.getModel();
  const { video } = getModelInputCapabilities({
    provider: providerId,
    ...(resolvedModel ? { model: resolvedModel } : {}),
  });
  const supported = video.nativeSupported && video.sdkSupported;
  const maxVideoBytes =
    typeof (provider as { getMaxVideoBytes?: (model?: string) => number }).getMaxVideoBytes ===
    'function'
      ? (provider as { getMaxVideoBytes: (model?: string) => number }).getMaxVideoBytes(
          resolvedModel,
        )
      : undefined;
  return {
    supported,
    ...(maxVideoBytes !== undefined && Number.isInteger(maxVideoBytes) && maxVideoBytes > 0
      ? { maxVideoBytes }
      : {}),
  };
}
/**
 * True when the selected route cannot read the attached images. session.send then rejects the
 * prompt as a business outcome, so the renderer drops its bubble and restores the draft.
 */
export async function modelRejectsImageInput(
  artifacts: readonly { readonly kind: string }[] | undefined,
  providerId: string,
  model?: string,
): Promise<boolean> {
  if (!artifacts?.some((artifact) => artifact.kind === 'image')) return false;
  // Mock routing never reaches the selected provider, so its SDK capability does not apply.
  if (providerId === 'mock' || process.env.KODAX_FORCE_MOCK === '1') return false;
  if ((await readModelImageSupport(providerId, model)) === 'none') return true;
  const { getModelInputCapabilities } = await import('@kodax-ai/kodax/media');
  const { image } = getModelInputCapabilities({
    provider: providerId,
    ...(model ? { model } : {}),
  });
  return !image.nativeSupported || !image.sdkSupported;
}
/**
 * True when the selected route cannot read attached native video inputs (FEATURE_338).
 * Mirrors modelRejectsImageInput so session.send rejects cleanly and restores the draft.
 */
export async function modelRejectsVideoInput(
  artifacts: readonly { readonly kind: string }[] | undefined,
  providerId: string,
  model?: string,
): Promise<boolean> {
  if (!artifacts?.some((artifact) => artifact.kind === 'video')) return false;
  if (providerId === 'mock' || process.env.KODAX_FORCE_MOCK === '1') return false;
  const { supported } = await readModelVideoSupport(providerId, model);
  return !supported;
}
