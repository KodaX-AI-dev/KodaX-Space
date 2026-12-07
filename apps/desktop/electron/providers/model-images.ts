export type MultimodalSupport = 'none' | 'image-input' | 'full';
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
  if (providerId === 'mock') return undefined;
  const { resolveModelCapabilities, resolveProvider } = await import('@kodax-ai/kodax/llm');
  const provider = resolveProvider(providerId);
  return modelImageSupport(
    resolveModelCapabilities(providerId, model ?? provider.getModel()),
    provider.getCapabilityProfile(model),
  );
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
  if ((await readModelImageSupport(providerId, model)) === 'none') return true;
  // Mock routing never reaches the selected provider, so its SDK capability does not apply.
  if (providerId === 'mock' || process.env.KODAX_FORCE_MOCK === '1') return false;
  const { getModelInputCapabilities } = await import('@kodax-ai/kodax/media');
  const { image } = getModelInputCapabilities({
    provider: providerId,
    ...(model ? { model } : {}),
  });
  return !image.nativeSupported || !image.sdkSupported;
}
