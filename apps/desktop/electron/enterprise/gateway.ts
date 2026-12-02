// The enterprise's model gateway as a Space custom provider (F154).

import { z } from 'zod';
import type { CustomProvider } from '../providers/config.js';

/** Also how Space recognises the enterprise's provider among the custom ones. */
export const ENTERPRISE_API_KEY_ENV = 'KODAX_SPACE_ENTERPRISE_API_KEY';

const MAX_MODELS = 64;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Passwords and keys go there: https, or http on this computer. */
export function isSafeWebUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))
  );
}

export const gatewaySchema = z.object({
  /** The OpenAI address, /v1 included. */
  openaiBaseUrl: z.string().max(512).refine(isSafeWebUrl),
  // Printable ASCII: the key becomes a header.
  apiKey: z
    .string()
    .max(4096)
    .regex(/^[\x21-\x7e]+$/),
  models: z
    .array(z.object({ name: z.string().min(1).max(128) }))
    .min(1)
    .max(1000),
  defaultModel: z.string(),
});
export type EnterpriseGateway = z.infer<typeof gatewaySchema>;

/** Always what the server says: nobody can change this provider in Space. */
export function gatewayProvider(
  gateway: EnterpriseGateway,
  enterpriseName: string,
): Omit<CustomProvider, 'id' | 'createdAt'> {
  const names = gateway.models.map((model) => model.name);
  const defaultModel = names.includes(gateway.defaultModel) ? gateway.defaultModel : names[0];
  const models =
    names.length <= MAX_MODELS
      ? names
      : [defaultModel, ...names.filter((name) => name !== defaultModel)].slice(0, MAX_MODELS);
  return {
    displayName: `企业-${enterpriseName}`.slice(0, 128),
    protocol: 'openai',
    baseUrl: gateway.openaiBaseUrl.replace(/\/+$/, ''),
    // A private deployment may use an internal host or port. The address comes with
    // its own key from the signed-in server, and isSafeWebUrl still applies.
    skipBaseUrlValidation: true,
    apiKeyEnv: ENTERPRISE_API_KEY_ENV,
    defaultModel,
    models,
  };
}
