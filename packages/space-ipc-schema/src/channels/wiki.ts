// Wiki Knowledge Base management, project mount, browsing & wikilink IPC channels (F154 T3/T4).

import { z } from 'zod';

const safePathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => !/[\x00\r\n]/.test(value), { message: 'path contains control chars' });

const safeWikiRelPathSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine((value) => !/[\x00\r\n]/.test(value), { message: 'path contains control chars' })
  .refine((value) => !value.startsWith('/') && !value.startsWith('\\') && !/^[a-zA-Z]:/.test(value), {
    message: 'path must be relative',
  })
  .refine(
    (value) =>
      !value
        .replace(/\\/g, '/')
        .split('/')
        .some((segment) => segment === '..'),
    { message: 'path traversal is not allowed' },
  )
  .refine(
    (value) => {
      const normalized = value.replace(/\\/g, '/').toLowerCase();
      return normalized !== '.wiki' && !normalized.startsWith('.wiki/');
    },
    { message: 'access to .wiki internal directory is not allowed' },
  );

export const wikiIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/, { message: 'invalid wikiId' });

export const wikiTemplateIdSchema = z.enum(['general', 'project', 'research', 'dossier']);
export type WikiTemplateIdT = z.infer<typeof wikiTemplateIdSchema>;

export const wikiScopeSchema = z.enum(['user', 'project', 'external']);
export type WikiScopeT = z.infer<typeof wikiScopeSchema>;

export const wikiReservedNameWarningSchema = z.object({
  relPath: z.string().min(1).max(2048),
  absolutePath: z.string().min(1).max(4096),
  message: z.string().min(1).max(1024),
});
export type WikiReservedNameWarningT = z.infer<typeof wikiReservedNameWarningSchema>;

export const wikiSummarySchema = z.object({
  id: wikiIdSchema,
  rootDir: safePathSchema,
  scope: wikiScopeSchema,
  projectRoot: safePathSchema.optional(),
  name: z.string().min(1).max(256),
  description: z.string().max(1000),
  template: wikiTemplateIdSchema,
  allowedProviders: z.array(z.string().min(1).max(128)).max(64).optional(),
  exists: z.boolean(),
  policyMissing: z.boolean(),
  reservedNameWarnings: z.array(wikiReservedNameWarningSchema).max(256),
  registeredAt: z.string().min(1).max(64),
  createdAt: z.string().min(1).max(64).optional(),
  updatedAt: z.string().min(1).max(64).optional(),
});
export type WikiSummaryT = z.infer<typeof wikiSummarySchema>;

export const wikiProjectMountSchema = z.object({
  wikiId: wikiIdSchema,
  readOnly: z.boolean(),
});
export type WikiProjectMountT = z.infer<typeof wikiProjectMountSchema>;

// ---- wiki.list ----
export const wikiListChannel = {
  name: 'wiki.list',
  direction: 'invoke',
  input: z.undefined(),
  output: z.object({
    wikis: z.array(wikiSummarySchema).max(512),
  }),
} as const;

// ---- wiki.create ----
export const wikiCreateChannel = {
  name: 'wiki.create',
  direction: 'invoke',
  input: z
    .object({
      name: z.string().trim().min(1).max(120),
      description: z.string().max(1000).default(''),
      template: wikiTemplateIdSchema,
      scope: z.enum(['user', 'project']),
      projectRoot: safePathSchema.optional(),
      customDir: safePathSchema.optional(),
    })
    .refine((value) => value.scope !== 'project' || Boolean(value.projectRoot), {
      message: 'projectRoot is required when scope is project',
      path: ['projectRoot'],
    }),
  output: z.object({
    wiki: wikiSummarySchema,
    createdFiles: z.array(z.string().max(1024)).max(256),
    existingFiles: z.array(z.string().max(1024)).max(256),
  }),
} as const;

// ---- wiki.registerExternal ----
export const wikiRegisterExternalChannel = {
  name: 'wiki.registerExternal',
  direction: 'invoke',
  input: z.object({
    rootDir: safePathSchema,
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().max(1000).optional(),
  }),
  output: z.object({
    wiki: wikiSummarySchema,
    createdFiles: z.array(z.string().max(1024)).max(256),
    existingFiles: z.array(z.string().max(1024)).max(256),
    alreadyRegistered: z.boolean(),
  }),
} as const;

// ---- wiki.unregister ----
export const wikiUnregisterChannel = {
  name: 'wiki.unregister',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
  }),
  output: z.object({
    removed: z.boolean(),
  }),
} as const;

// ---- wiki.policy.update ----
export const wikiPolicyUpdateChannel = {
  name: 'wiki.policy.update',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().max(1000).optional(),
    /** null or [] clears provider restrictions (unrestricted). */
    allowedProviders: z.array(z.string().trim().min(1).max(128)).max(64).nullable().optional(),
  }),
  output: z.object({
    wiki: wikiSummarySchema,
  }),
} as const;

// ---- wiki.openFolder ----
export const wikiOpenFolderChannel = {
  name: 'wiki.openFolder',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
  }),
  output: z.object({
    opened: z.boolean(),
    reason: z.enum(['not-found', 'failed']).optional(),
  }),
} as const;

// ---- wiki.mounts.list ----
export const wikiMountsListChannel = {
  name: 'wiki.mounts.list',
  direction: 'invoke',
  input: z.object({
    projectRoot: safePathSchema,
  }),
  output: z.object({
    mounts: z.array(wikiProjectMountSchema).max(64),
  }),
} as const;

// ---- wiki.mounts.set ----
export const wikiMountsSetChannel = {
  name: 'wiki.mounts.set',
  direction: 'invoke',
  input: z.object({
    projectRoot: safePathSchema,
    mounts: z.array(wikiProjectMountSchema).max(64),
  }),
  output: z.object({
    mounts: z.array(wikiProjectMountSchema).max(64),
  }),
} as const;

export const wikiPageEntrySchema = z.object({
  relPath: z.string().min(1).max(2048),
  title: z.string().min(1).max(512),
  sizeBytes: z.number().int().nonnegative(),
  updatedAt: z.string().min(1).max(64),
  group: z.string().min(1).max(512),
});
export type WikiPageEntryT = z.infer<typeof wikiPageEntrySchema>;

export const wikiPageContentSchema = z.object({
  wikiId: wikiIdSchema,
  relPath: z.string().min(1).max(2048),
  title: z.string().min(1).max(512),
  content: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  updatedAt: z.string().min(1).max(64),
});
export type WikiPageContentT = z.infer<typeof wikiPageContentSchema>;

export const wikiLinkResolutionSchema = z.discriminatedUnion('resolved', [
  z.object({
    resolved: z.literal(true),
    wikiId: wikiIdSchema,
    relPath: z.string().min(1).max(2048),
    heading: z.string().min(1).max(512).optional(),
  }),
  z.object({
    resolved: z.literal(false),
    target: z.string().min(1).max(512),
  }),
]);
export type WikiLinkResolutionT = z.infer<typeof wikiLinkResolutionSchema>;

export const wikiLogContentSchema = z.object({
  wikiId: wikiIdSchema,
  exists: z.boolean(),
  content: z.string(),
  totalBytes: z.number().int().nonnegative(),
  truncated: z.boolean(),
  entryCount: z.number().int().nonnegative(),
  updatedAt: z.string().min(1).max(64).optional(),
});
export type WikiLogContentT = z.infer<typeof wikiLogContentSchema>;

// ---- wiki.pages.list ----
export const wikiPagesListChannel = {
  name: 'wiki.pages.list',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
  }),
  output: z.object({
    wikiId: wikiIdSchema,
    pages: z.array(wikiPageEntrySchema).max(5000),
  }),
} as const;

// ---- wiki.page.read ----
export const wikiPageReadChannel = {
  name: 'wiki.page.read',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
    relPath: safeWikiRelPathSchema,
  }),
  output: wikiPageContentSchema,
} as const;

// ---- wiki.resolveLink ----
export const wikiResolveLinkChannel = {
  name: 'wiki.resolveLink',
  direction: 'invoke',
  input: z.object({
    target: z
      .string()
      .trim()
      .min(1)
      .max(512)
      .refine((value) => !/[\x00\r\n]/.test(value), { message: 'target contains control chars' }),
    wikiId: wikiIdSchema.optional(),
    projectRoot: safePathSchema.optional(),
  }),
  output: wikiLinkResolutionSchema,
} as const;

// ---- wiki.log.read ----
export const wikiLogReadChannel = {
  name: 'wiki.log.read',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
    limit: z.number().int().min(1).max(500).optional(),
  }),
  output: wikiLogContentSchema,
} as const;

export const wikiInvokeChannels = {
  [wikiListChannel.name]: wikiListChannel,
  [wikiCreateChannel.name]: wikiCreateChannel,
  [wikiRegisterExternalChannel.name]: wikiRegisterExternalChannel,
  [wikiUnregisterChannel.name]: wikiUnregisterChannel,
  [wikiPolicyUpdateChannel.name]: wikiPolicyUpdateChannel,
  [wikiOpenFolderChannel.name]: wikiOpenFolderChannel,
  [wikiMountsListChannel.name]: wikiMountsListChannel,
  [wikiMountsSetChannel.name]: wikiMountsSetChannel,
  [wikiPagesListChannel.name]: wikiPagesListChannel,
  [wikiPageReadChannel.name]: wikiPageReadChannel,
  [wikiResolveLinkChannel.name]: wikiResolveLinkChannel,
  [wikiLogReadChannel.name]: wikiLogReadChannel,
} as const;
