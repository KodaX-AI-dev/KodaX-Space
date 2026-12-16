export async function visualReviewEnv(
  provider: string,
  env: NodeJS.ProcessEnv,
): Promise<Record<string, string>> {
  if (env.SPACE_LIVE_VISUAL_REVIEW_E2E !== '1') return {};
  const { KODAX_PROVIDER_SNAPSHOTS } = await import('@kodax-ai/kodax/llm');
  const key = Object.entries(KODAX_PROVIDER_SNAPSHOTS).find(([id]) => id === provider)?.[1]
    .apiKeyEnv;
  const value = key && env[key];
  return key && value ? { [key]: value } : {};
}

export interface TranscriptImage {
  toolId: string;
  path: string;
  mediaType?: string;
  sourceKey?: string;
  readId?: string;
  sha256?: string;
}

// A script's result belongs to the cell, but its visual observation belongs to the read leaf.
export function findReportRead(
  images: TranscriptImage[],
  tools: readonly { toolId: string; name: string; result?: string }[],
  reportPath: string,
  sha256: string,
) {
  const succeeded = (id: string | undefined, name: string) =>
    tools.some((tool) => tool.toolId === id && tool.name === name && tool.result === 'succeeded');
  return images.findLast(
    (image) =>
      image.mediaType === 'image/png' &&
      image.sourceKey === 'read:' + reportPath &&
      image.sha256 === sha256 &&
      succeeded(image.readId, 'read') &&
      (image.toolId === image.readId || succeeded(image.toolId, 'script_exec')),
  );
}
