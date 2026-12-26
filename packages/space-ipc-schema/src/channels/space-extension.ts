import { z } from 'zod';
import { MAX_PROMPT_BYTES } from './session.js';
import { spaceExpertDefinitionSchema } from './partner-expert.js';
import { spaceConnectorDefinitionSchema } from './partner-connector.js';

/** This route is an opaque sandboxed child document, never the trusted app frame. */
export const SPACE_EXTENSION_FRAME_URL = 'app://space/__space-extension-frame';
export const SPACE_EXTENSION_FRAME_MESSAGE_TYPE = 'space-extension.document.v1';
export const SPACE_EXTENSION_MAX_HTML_BYTES = 2 * 1024 * 1024;
/** Raw UTF-8 HTML is bounded above; the host adds a small ASCII policy envelope. */
export const SPACE_EXTENSION_MAX_FRAME_DOCUMENT_CHARACTERS = SPACE_EXTENSION_MAX_HTML_BYTES + 1024;

export const SPACE_EXTENSION_MAX_MANIFEST_BYTES_V4 = 64 * 1024;
export const SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5 = 128 * 1024;
export const SPACE_EXTENSION_MAX_TEMPLATE_CHARS = 2000;
export const SPACE_EXTENSION_MAX_TEMPLATE_UTF8_BYTES = 6144;
export const SPACE_EXTENSION_BRAND_IMAGE_PATH = 'assets/brand.png';
export const SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES = 512 * 1024;
export const SPACE_EXTENSION_MAX_BRAND_IMAGE_DIMENSION = 1024;
export const SPACE_EXTENSION_MAX_BRAND_IMAGE_PIXELS = 1024 * 1024;
export const SPACE_EXTENSION_MAX_BRAND_IMAGE_DATA_URL_CHARS = 6 * 1024 * 1024;

const utf8Encoder = new TextEncoder();

export const spaceExtensionIdSchema = z
  .string()
  .min(1)
  .max(96)
  .regex(/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/);

const spaceExtensionLocalIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/);

export const spaceExtensionHostCapabilitySchema = z.enum([
  'partnerNativeDocumentDeliveryV1',
  'partnerExpertWorkflowsV1',
  'spaceUiQuickActionsV1',
  'spaceSkillDraftV1',
  'spaceHomeV1',
  'spaceApplicationMenuV1',
]);
export type SpaceExtensionHostCapabilityT = z.infer<typeof spaceExtensionHostCapabilitySchema>;

export const spaceExtensionCommandIconSchema = z.enum([
  'sparkles',
  'file-text',
  'languages',
  'clipboard-list',
  'mail',
  'presentation',
  'bar-chart',
  'search',
  'book-open',
  'code',
  'bug',
  'test-tube',
  'git-commit',
  'wrench',
  'wand',
  'message-square',
  'list-checks',
  'folder',
  'table',
  'pen-line',
  'shield-check',
  'terminal',
  'lightbulb',
  'zap',
]);
export type SpaceExtensionCommandIconT = z.infer<typeof spaceExtensionCommandIconSchema>;

const CONTROL_OR_BIDI_RE = /[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;
const TEMPLATE_FORBIDDEN_CHAR_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;
const MENU_URL_RE = /(?:https?:\/\/|file:\/\/|javascript:|data:)/i;
const MENU_MNEMONIC_RE = /(?:^|[^&])(?:&&)*&[A-Za-z0-9]/;

export const spaceExtensionSurfaceScopeSchema = z
  .array(z.enum(['code', 'partner']))
  .min(1)
  .max(2)
  .refine((surfaces) => new Set(surfaces).size === surfaces.length, 'Surfaces must be unique');
export type SpaceExtensionSurfaceScopeT = z.infer<typeof spaceExtensionSurfaceScopeSchema>;

const boundedTextSchema = z
  .string()
  .min(1)
  .max(SPACE_EXTENSION_MAX_TEMPLATE_CHARS)
  .refine(
    (value) => utf8Encoder.encode(value).length <= SPACE_EXTENSION_MAX_TEMPLATE_UTF8_BYTES,
    'Prompt template exceeds 6 KiB UTF-8 byte limit',
  );

const skillTargetSchema = z
  .object({
    kind: z.literal('skill'),
    provider: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/),
    key: z.string().min(1).max(128).regex(/^[^\s\p{Cc}\p{Cf}]+$/u),
  })
  .strict();

export const spaceExtensionCommandActionSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('composer.insertText'),
      text: boundedTextSchema.refine(
        (value) => !/^[/!]/.test(value.trimStart()),
        'composer.insertText templates cannot start with "/" or "!"',
      ),
    })
    .strict(),
  z
    .object({
      type: z.literal('composer.prepareSkill'),
      target: skillTargetSchema,
      text: boundedTextSchema,
    })
    .strict(),
]);
export type SpaceExtensionCommandActionT = z.infer<typeof spaceExtensionCommandActionSchema>;

export const spaceExtensionCommandSchema = z
  .object({
    id: spaceExtensionLocalIdSchema,
    title: z.string().trim().min(1).max(32),
    description: z.string().trim().max(160).optional(),
    icon: spaceExtensionCommandIconSchema.optional(),
    surfaces: spaceExtensionSurfaceScopeSchema.optional(),
    action: spaceExtensionCommandActionSchema,
  })
  .strict();
export type SpaceExtensionCommandT = z.infer<typeof spaceExtensionCommandSchema>;

export const spaceExtensionQuickActionContributionSchema = z
  .object({
    command: spaceExtensionLocalIdSchema,
    surfaces: spaceExtensionSurfaceScopeSchema.optional(),
  })
  .strict();
export type SpaceExtensionQuickActionContributionT = z.infer<
  typeof spaceExtensionQuickActionContributionSchema
>;

export const spaceExtensionMenuContributionSchema = z
  .object({
    id: spaceExtensionLocalIdSchema,
    title: z.string().trim().min(1).max(24),
    surfaces: spaceExtensionSurfaceScopeSchema.optional(),
    commands: z.array(spaceExtensionLocalIdSchema).min(1).max(16),
  })
  .strict();
export type SpaceExtensionMenuContributionT = z.infer<typeof spaceExtensionMenuContributionSchema>;

export const spaceExtensionApplicationMenuContributionSchema = z
  .object({
    id: spaceExtensionLocalIdSchema,
    title: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .refine(
        (value) => !CONTROL_OR_BIDI_RE.test(value),
        'Application menu title cannot contain control or bidirectional override characters',
      )
      .refine(
        (value) => !MENU_URL_RE.test(value),
        'Application menu title cannot contain URLs or URI schemes',
      )
      .refine(
        (value) => !MENU_MNEMONIC_RE.test(value),
        'Application menu title cannot contain mnemonic accelerator syntax',
      ),
    surfaces: spaceExtensionSurfaceScopeSchema.optional(),
    commands: z.array(spaceExtensionLocalIdSchema).min(1).max(16),
  })
  .strict();
export type SpaceExtensionApplicationMenuContributionT = z.infer<
  typeof spaceExtensionApplicationMenuContributionSchema
>;

export const spaceExtensionHomeSectionContributionSchema = z
  .object({
    id: spaceExtensionLocalIdSchema,
    title: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .refine(
        (value) => !CONTROL_OR_BIDI_RE.test(value),
        'Home section title cannot contain control or bidirectional override characters',
      ),
    surfaces: spaceExtensionSurfaceScopeSchema.optional(),
    commands: z.array(spaceExtensionLocalIdSchema).min(1).max(8),
  })
  .strict();
export type SpaceExtensionHomeSectionContributionT = z.infer<
  typeof spaceExtensionHomeSectionContributionSchema
>;

export const spaceExtensionHomeLayoutKindSchema = z.enum(['centered', 'compact']);
export type SpaceExtensionHomeLayoutKindT = z.infer<typeof spaceExtensionHomeLayoutKindSchema>;

export const spaceExtensionHomeLayoutSectionKindSchema = z.enum([
  'hero',
  'composer',
  'featured',
  'sharedCards',
  'builtIn',
]);
export type SpaceExtensionHomeLayoutSectionKindT = z.infer<
  typeof spaceExtensionHomeLayoutSectionKindSchema
>;

export const spaceExtensionHomeLayoutHeroImageSchema = z
  .object({
    path: z.literal(SPACE_EXTENSION_BRAND_IMAGE_PATH),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type SpaceExtensionHomeLayoutHeroImageT = z.infer<
  typeof spaceExtensionHomeLayoutHeroImageSchema
>;

export const spaceExtensionBrandImageDataUrlSchema = z
  .string()
  .min(22)
  .max(SPACE_EXTENSION_MAX_BRAND_IMAGE_DATA_URL_CHARS)
  .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/);

export const spaceExtensionHomeLayoutHeroSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .refine(
        (value) => !CONTROL_OR_BIDI_RE.test(value),
        'Hero title cannot contain control or bidirectional override characters',
      ),
    description: z
      .string()
      .trim()
      .max(160)
      .refine(
        (value) => !CONTROL_OR_BIDI_RE.test(value),
        'Hero description cannot contain control or bidirectional override characters',
      )
      .optional(),
    image: spaceExtensionHomeLayoutHeroImageSchema.optional(),
  })
  .strict();
export type SpaceExtensionHomeLayoutHeroT = z.infer<typeof spaceExtensionHomeLayoutHeroSchema>;

export const spaceExtensionHomeLayoutContributionSchema = z
  .object({
    id: spaceExtensionLocalIdSchema,
    title: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .refine(
        (value) => !CONTROL_OR_BIDI_RE.test(value),
        'Home layout title cannot contain control or bidirectional override characters',
      ),
    layout: spaceExtensionHomeLayoutKindSchema,
    sections: z.array(spaceExtensionHomeLayoutSectionKindSchema).min(2).max(5),
    surfaces: spaceExtensionSurfaceScopeSchema.optional(),
    hero: spaceExtensionHomeLayoutHeroSchema.optional(),
    featured: spaceExtensionLocalIdSchema.optional(),
  })
  .strict();
export type SpaceExtensionHomeLayoutContributionT = z.infer<
  typeof spaceExtensionHomeLayoutContributionSchema
>;

const emptyContributes = {
  composerQuickActions: [] as SpaceExtensionQuickActionContributionT[],
  composerMenus: [] as SpaceExtensionMenuContributionT[],
  commandPalette: [] as SpaceExtensionQuickActionContributionT[],
};

export const spaceExtensionContributesSchema = z
  .object({
    composerQuickActions: z.array(spaceExtensionQuickActionContributionSchema).max(16).default([]),
    composerMenus: z.array(spaceExtensionMenuContributionSchema).max(4).default([]),
    commandPalette: z.array(spaceExtensionQuickActionContributionSchema).max(32).default([]),
    homeSections: z.array(spaceExtensionHomeSectionContributionSchema).max(4).optional(),
    homeLayouts: z.array(spaceExtensionHomeLayoutContributionSchema).max(2).optional(),
    applicationMenus: z.array(spaceExtensionApplicationMenuContributionSchema).max(4).optional(),
  })
  .strict();
export type SpaceExtensionContributesT = z.infer<typeof spaceExtensionContributesSchema>;

const hostApiVersionSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
  z.literal(7),
]);

const ALL_SURFACES: readonly ('code' | 'partner')[] = ['code', 'partner'];

function intersectSurfaces(
  a: SpaceExtensionSurfaceScopeT | undefined,
  b: SpaceExtensionSurfaceScopeT | undefined,
): readonly ('code' | 'partner')[] {
  const left = a ?? ALL_SURFACES;
  const right = b ?? ALL_SURFACES;
  return left.filter((surface) => right.includes(surface));
}

function validateV7DisplayText(
  manifest: {
    readonly name: string;
    readonly description?: string;
    readonly commands: readonly SpaceExtensionCommandT[];
    readonly contributes: SpaceExtensionContributesT;
  },
  ctx: z.RefinementCtx,
): void {
  const checkDisplay = (value: string | undefined, path: (string | number)[]): void => {
    if (value !== undefined && CONTROL_OR_BIDI_RE.test(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Display text cannot contain control or bidirectional override characters',
        path,
      });
    }
  };
  checkDisplay(manifest.name, ['name']);
  checkDisplay(manifest.description, ['description']);
  manifest.commands.forEach((cmd, i) => {
    checkDisplay(cmd.title, ['commands', i, 'title']);
    checkDisplay(cmd.description, ['commands', i, 'description']);
    if (TEMPLATE_FORBIDDEN_CHAR_RE.test(cmd.action.text)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Command text cannot contain forbidden control or bidirectional characters',
        path: ['commands', i, 'action', 'text'],
      });
    }
  });
  manifest.contributes.composerMenus.forEach((menu, i) =>
    checkDisplay(menu.title, ['contributes', 'composerMenus', i, 'title']),
  );
}

function validateV7HomeLayouts(
  homeLayouts: readonly SpaceExtensionHomeLayoutContributionT[],
  homeSectionById: ReadonlyMap<string, SpaceExtensionHomeSectionContributionT>,
  commandById: ReadonlyMap<string, SpaceExtensionCommandT>,
  ctx: z.RefinementCtx,
): void {
  const layoutIds = new Set<string>();
  let declaredBrandSha256: string | undefined;
  homeLayouts.forEach((layout, index) => {
    const basePath: (string | number)[] = ['contributes', 'homeLayouts', index];
    if (layoutIds.has(layout.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Duplicate homeLayout ID "${layout.id}" within extension`,
        path: [...basePath, 'id'],
      });
    }
    layoutIds.add(layout.id);

    if (layout.hero?.image) {
      if (declaredBrandSha256 === undefined) {
        declaredBrandSha256 = layout.hero.image.sha256;
      } else if (declaredBrandSha256 !== layout.hero.image.sha256) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'Multiple homeLayouts declaring hero.image in the same extension must share the exact same declaration',
          path: [...basePath, 'hero', 'image', 'sha256'],
        });
      }
    }

    const seenSections = new Set<SpaceExtensionHomeLayoutSectionKindT>();
    for (const sec of layout.sections) {
      if (seenSections.has(sec)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `homeLayouts[${index}] contains duplicate section "${sec}"`,
          path: [...basePath, 'sections'],
        });
      }
      seenSections.add(sec);
    }

    const composerIdx = layout.sections.indexOf('composer');
    const sharedIdx = layout.sections.indexOf('sharedCards');
    const heroIdx = layout.sections.indexOf('hero');
    const builtInIdx = layout.sections.indexOf('builtIn');
    const hasFeaturedSection = seenSections.has('featured');

    if (composerIdx < 0 || sharedIdx < 0 || sharedIdx <= composerIdx) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `homeLayouts[${index}] sections must contain "composer" followed by "sharedCards"`,
        path: [...basePath, 'sections'],
      });
    }
    if (heroIdx > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `homeLayouts[${index}] "hero" section must be at index 0 when present`,
        path: [...basePath, 'sections'],
      });
    }
    if (builtInIdx >= 0 && (composerIdx < 0 || builtInIdx <= composerIdx)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `homeLayouts[${index}] "builtIn" section must appear after "composer"`,
        path: [...basePath, 'sections'],
      });
    }
    if ((layout.hero !== undefined) !== (heroIdx >= 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `homeLayouts[${index}] "hero" object must appear if and only if "hero" is in sections`,
        path: [...basePath, 'hero'],
      });
    }
    if ((layout.featured !== undefined) !== hasFeaturedSection) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `homeLayouts[${index}] "featured" must appear if and only if "featured" is in sections`,
        path: [...basePath, 'featured'],
      });
    }

    if (layout.featured !== undefined) {
      const targetSection = homeSectionById.get(layout.featured);
      if (!targetSection) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `homeLayouts[${index}] featured section "${layout.featured}" must exist in the same pack`,
          path: [...basePath, 'featured'],
        });
      } else {
        const layoutSurfaces = layout.surfaces ?? ALL_SURFACES;
        const sectionSurfaces = targetSection.surfaces ?? ALL_SURFACES;
        for (const surface of layoutSurfaces) {
          const sectionCoversSurface = sectionSurfaces.includes(surface);
          const hasCommandForSurface =
            sectionCoversSurface &&
            targetSection.commands.some((cmdId) => {
              const cmd = commandById.get(cmdId);
              return (
                cmd !== undefined &&
                intersectSurfaces(cmd.surfaces, targetSection.surfaces).includes(surface)
              );
            });
          if (!hasCommandForSurface) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `homeLayouts[${index}] featured section "${layout.featured}" must have at least one command on surface "${surface}"`,
              path: [...basePath, 'featured'],
            });
          }
        }
      }
    }
  });
}

function validateApplicationMenuLabel(
  value: string,
  path: (string | number)[],
  ctx: z.RefinementCtx,
): void {
  if (CONTROL_OR_BIDI_RE.test(value)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Application menu label cannot contain control or bidirectional override characters',
      path,
    });
  }
  if (MENU_URL_RE.test(value)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Application menu label cannot contain URLs or URI schemes',
      path,
    });
  }
  if (MENU_MNEMONIC_RE.test(value)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Application menu label cannot contain mnemonic accelerator syntax',
      path,
    });
  }
}

function validateV7ApplicationMenus(
  manifestName: string,
  commands: readonly SpaceExtensionCommandT[],
  applicationMenus: readonly SpaceExtensionApplicationMenuContributionT[],
  commandById: ReadonlyMap<string, SpaceExtensionCommandT>,
  recordRef: (
    cmdId: string,
    entrySurfaces: SpaceExtensionSurfaceScopeT | undefined,
    path: (string | number)[],
  ) => readonly ('code' | 'partner')[],
  ctx: z.RefinementCtx,
): void {
  if (applicationMenus.length > 0) {
    validateApplicationMenuLabel(manifestName, ['name'], ctx);
  }
  const commandIndexById = new Map(commands.map((cmd, idx) => [cmd.id, idx] as const));
  const validatedCommandIds = new Set<string>();
  const seenGroupIds = new Set<string>();
  const seenBySurface: Record<'code' | 'partner', Set<string>> = {
    code: new Set(),
    partner: new Set(),
  };
  applicationMenus.forEach((group, index) => {
    const basePath: (string | number)[] = ['contributes', 'applicationMenus', index];
    validateApplicationMenuLabel(group.title, [...basePath, 'title'], ctx);
    if (seenGroupIds.has(group.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Duplicate applicationMenu ID "${group.id}" within extension`,
        path: [...basePath, 'id'],
      });
    }
    seenGroupIds.add(group.id);
    const seenInGroup = new Set<string>();
    for (const cmdId of group.commands) {
      const cmd = commandById.get(cmdId);
      if (!cmd) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `applicationMenus[${index}] references unknown command "${cmdId}"`,
          path: [...basePath, 'commands'],
        });
        continue;
      }
      if (!validatedCommandIds.has(cmdId)) {
        validatedCommandIds.add(cmdId);
        const cmdIdx = commandIndexById.get(cmdId) ?? 0;
        validateApplicationMenuLabel(cmd.title, ['commands', cmdIdx, 'title'], ctx);
      }
      if (seenInGroup.has(cmdId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `applicationMenus[${index}] contains duplicate command reference "${cmdId}"`,
          path: [...basePath, 'commands'],
        });
        continue;
      }
      seenInGroup.add(cmdId);
      const overlap = recordRef(cmdId, group.surfaces, [...basePath, 'commands']);
      for (const surface of overlap) {
        if (seenBySurface[surface].has(cmdId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `applicationMenus references command "${cmdId}" more than once on surface "${surface}"`,
            path: [...basePath, 'commands'],
          });
        }
        seenBySurface[surface].add(cmdId);
      }
    }
  });
}

function validateV7HomeAndReachability(
  manifest: {
    readonly name: string;
    readonly commands: readonly SpaceExtensionCommandT[];
    readonly contributes: SpaceExtensionContributesT;
    readonly requiredHostCapabilities: readonly SpaceExtensionHostCapabilityT[];
  },
  commandById: ReadonlyMap<string, SpaceExtensionCommandT>,
  ctx: z.RefinementCtx,
): void {
  const homeSections = manifest.contributes.homeSections ?? [];
  const homeLayouts = manifest.contributes.homeLayouts ?? [];
  const applicationMenus = manifest.contributes.applicationMenus ?? [];
  if (homeSections.length === 0 && homeLayouts.length === 0 && applicationMenus.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'Host API v7 extensions must declare at least one v7 contribution (homeSections, homeLayouts, or applicationMenus)',
      path: ['contributes'],
    });
  }

  const hasSkill = manifest.commands.some((cmd) => cmd.action.type === 'composer.prepareSkill');
  const expectedCaps = new Set<SpaceExtensionHostCapabilityT>();
  if (manifest.commands.length > 0) expectedCaps.add('spaceUiQuickActionsV1');
  if (homeSections.length > 0 || homeLayouts.length > 0) expectedCaps.add('spaceHomeV1');
  if (applicationMenus.length > 0) expectedCaps.add('spaceApplicationMenuV1');
  if (hasSkill) expectedCaps.add('spaceSkillDraftV1');
  const declaredCaps = new Set(manifest.requiredHostCapabilities);
  const capsMatch =
    declaredCaps.size === expectedCaps.size &&
    [...expectedCaps].every((cap) => declaredCaps.has(cap));
  if (!capsMatch) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Host API v7 requiredHostCapabilities must match declared contributions exactly',
      path: ['requiredHostCapabilities'],
    });
  }

  const reachable = new Set<string>();
  const recordRef = (
    cmdId: string,
    entrySurfaces: SpaceExtensionSurfaceScopeT | undefined,
    path: (string | number)[],
  ): readonly ('code' | 'partner')[] => {
    const cmd = commandById.get(cmdId);
    if (!cmd) return [];
    const overlap = intersectSurfaces(cmd.surfaces, entrySurfaces);
    if (overlap.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Command "${cmdId}" has empty surface intersection with contribution`,
        path,
      });
    } else {
      reachable.add(cmdId);
    }
    return overlap;
  };

  manifest.contributes.composerQuickActions.forEach((item, i) => {
    recordRef(item.command, item.surfaces, ['contributes', 'composerQuickActions', i]);
  });
  manifest.contributes.commandPalette.forEach((item, i) => {
    recordRef(item.command, item.surfaces, ['contributes', 'commandPalette', i]);
  });
  manifest.contributes.composerMenus.forEach((menu, i) => {
    menu.commands.forEach((cmdId) => {
      recordRef(cmdId, menu.surfaces, ['contributes', 'composerMenus', i, 'commands']);
    });
  });

  const sectionById = new Map<string, SpaceExtensionHomeSectionContributionT>();
  const seenBySurface: Record<'code' | 'partner', Set<string>> = {
    code: new Set(),
    partner: new Set(),
  };
  homeSections.forEach((section, index) => {
    if (sectionById.has(section.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Duplicate homeSection ID "${section.id}" within extension`,
        path: ['contributes', 'homeSections', index, 'id'],
      });
    }
    sectionById.set(section.id, section);
    const seenInGroup = new Set<string>();
    for (const cmdId of section.commands) {
      if (!commandById.has(cmdId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `homeSections[${index}] references unknown command "${cmdId}"`,
          path: ['contributes', 'homeSections', index, 'commands'],
        });
        continue;
      }
      if (seenInGroup.has(cmdId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `homeSections[${index}] contains duplicate command reference "${cmdId}"`,
          path: ['contributes', 'homeSections', index, 'commands'],
        });
        continue;
      }
      seenInGroup.add(cmdId);
      const overlap = recordRef(cmdId, section.surfaces, [
        'contributes',
        'homeSections',
        index,
        'commands',
      ]);
      for (const surface of overlap) {
        if (seenBySurface[surface].has(cmdId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `homeSections references command "${cmdId}" more than once on surface "${surface}"`,
            path: ['contributes', 'homeSections', index, 'commands'],
          });
        }
        seenBySurface[surface].add(cmdId);
      }
    }
  });

  validateV7HomeLayouts(homeLayouts, sectionById, commandById, ctx);
  validateV7ApplicationMenus(
    manifest.name,
    manifest.commands,
    applicationMenus,
    commandById,
    recordRef,
    ctx,
  );

  for (const cmd of manifest.commands) {
    if (!reachable.has(cmd.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Command "${cmd.id}" must have at least one reachable contribution`,
        path: ['commands'],
      });
    }
  }
}

export const spaceExtensionManifestSchema = z
  .object({
    formatVersion: z.literal(1),
    hostApiVersion: hostApiVersionSchema,
    id: spaceExtensionIdSchema,
    name: z.string().trim().min(1).max(80),
    description: z.string().max(280).optional(),
    version: z
      .string()
      .max(64)
      .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/),
    ui: z
      .object({
        entry: z.literal('ui/index.html'),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict()
      .optional(),
    // Capability entries are admitted as each implemented host contract is added.
    // Never accept arbitrary executable declarations or a second Skill installer.
    requiredHostCapabilities: z.array(spaceExtensionHostCapabilitySchema).max(16).default([]),
    experts: z.array(spaceExpertDefinitionSchema).max(128).default([]),
    connectors: z.array(spaceConnectorDefinitionSchema).max(64).default([]),
    commands: z.array(spaceExtensionCommandSchema).max(32).default([]),
    contributes: spaceExtensionContributesSchema.default(emptyContributes),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const isV6 = manifest.hostApiVersion === 6;
    const isV7 = manifest.hostApiVersion === 7;
    const isDeclarative = manifest.hostApiVersion === 5 || isV6 || isV7;
    if (!isV6 && !isV7 && manifest.description === undefined) {
      ctx.addIssue({ code: 'custom', message: 'Missing description', path: ['description'] });
    }
    const hasBinding = manifest.commands.some((cmd) => cmd.action.type === 'composer.prepareSkill');
    const hasBindingCap = manifest.requiredHostCapabilities.includes('spaceSkillDraftV1');
    const hasHomeCap = manifest.requiredHostCapabilities.includes('spaceHomeV1');
    const hasAppMenuCap = manifest.requiredHostCapabilities.includes('spaceApplicationMenuV1');
    if (!isV7) {
      if (hasBinding !== isV6 || hasBindingCap !== isV6) {
        ctx.addIssue({
          code: 'custom',
          message: 'Only host API v6 accepts and requires spaceSkillDraftV1 and a Skill binding',
          path: ['commands'],
        });
      }
      if (hasHomeCap) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'spaceHomeV1 requires host API version 7',
          path: ['requiredHostCapabilities'],
        });
      }
      if (hasAppMenuCap) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'spaceApplicationMenuV1 requires host API version 7',
          path: ['requiredHostCapabilities'],
        });
      }
      if (manifest.contributes.homeSections !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'homeSections requires host API version 7',
          path: ['contributes', 'homeSections'],
        });
      }
      if (manifest.contributes.homeLayouts !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'homeLayouts requires host API version 7',
          path: ['contributes', 'homeLayouts'],
        });
      }
      if (manifest.contributes.applicationMenus !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'applicationMenus requires host API version 7',
          path: ['contributes', 'applicationMenus'],
        });
      }
    }
    const hasQuickActionsCap = manifest.requiredHostCapabilities.includes('spaceUiQuickActionsV1');
    const hasAnyContributes =
      manifest.contributes.composerQuickActions.length > 0 ||
      manifest.contributes.composerMenus.length > 0 ||
      manifest.contributes.commandPalette.length > 0 ||
      (manifest.contributes.homeSections?.length ?? 0) > 0 ||
      (manifest.contributes.homeLayouts?.length ?? 0) > 0 ||
      (manifest.contributes.applicationMenus?.length ?? 0) > 0;

    if (isDeclarative) {
      if (manifest.ui !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Declarative quick-action extensions must not declare ui',
          path: ['ui'],
        });
      }
      if (manifest.experts.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Declarative quick-action extensions must not declare experts',
          path: ['experts'],
        });
      }
      if (manifest.connectors.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Declarative quick-action extensions must not declare connectors',
          path: ['connectors'],
        });
      }
      if (!isV7 && manifest.commands.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Declarative quick-action extensions must declare at least one command',
          path: ['commands'],
        });
      }
      if (!isV7 && !hasQuickActionsCap) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Declarative quick-action extensions require spaceUiQuickActionsV1',
          path: ['requiredHostCapabilities'],
        });
      }
    } else {
      if (manifest.ui === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Host API v1-v4 extensions require ui/index.html',
          path: ['ui'],
        });
      }
      if (manifest.commands.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Declarative commands require host API version 5, 6, or 7',
          path: ['commands'],
        });
      }
      if (hasAnyContributes) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Declarative contributes require host API version 5, 6, or 7',
          path: ['contributes'],
        });
      }
      if (hasQuickActionsCap) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'spaceUiQuickActionsV1 requires host API version 5, 6, or 7',
          path: ['requiredHostCapabilities'],
        });
      }
    }

    const commandById = new Map<string, SpaceExtensionCommandT>();
    for (const cmd of manifest.commands) {
      if (commandById.has(cmd.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate command ID "${cmd.id}" within extension`,
          path: ['commands'],
        });
      }
      commandById.set(cmd.id, cmd);
    }

    const checkUniqueRefs = (
      refs: readonly string[],
      path: (string | number)[],
      label: string,
    ): void => {
      const seen = new Set<string>();
      for (const ref of refs) {
        if (!commandById.has(ref)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${label} references unknown command "${ref}"`,
            path,
          });
        }
        if (seen.has(ref)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${label} contains duplicate command reference "${ref}"`,
            path,
          });
        }
        seen.add(ref);
      }
    };

    checkUniqueRefs(
      manifest.contributes.composerQuickActions.map((item) => item.command),
      ['contributes', 'composerQuickActions'],
      'composerQuickActions',
    );
    checkUniqueRefs(
      manifest.contributes.commandPalette.map((item) => item.command),
      ['contributes', 'commandPalette'],
      'commandPalette',
    );

    const menuIds = new Set<string>();
    manifest.contributes.composerMenus.forEach((menu, index) => {
      if (menuIds.has(menu.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate menu ID "${menu.id}" within extension`,
          path: ['contributes', 'composerMenus', index, 'id'],
        });
      }
      menuIds.add(menu.id);
      checkUniqueRefs(
        menu.commands,
        ['contributes', 'composerMenus', index, 'commands'],
        `composerMenus[${index}]`,
      );
    });

    if (isV7) {
      validateV7DisplayText(manifest, ctx);
      validateV7HomeAndReachability(manifest, commandById, ctx);
    }
  })
  .refine(
    (manifest) =>
      manifest.experts.every(
        (expert) => expert.workflow === undefined && expert.retired === undefined,
      ) || manifest.requiredHostCapabilities.includes('partnerExpertWorkflowsV1'),
    {
      message: 'Expert workflows and retirement require partnerExpertWorkflowsV1',
      path: ['requiredHostCapabilities'],
    },
  )
  .refine(
    (manifest) =>
      manifest.hostApiVersion >= 2 ||
      manifest.experts.every(
        (expert) =>
          expert.expertType === undefined &&
          expert.category === undefined &&
          expert.listingType === undefined,
      ),
    {
      message: 'Expert catalog taxonomy requires host API version 2',
      path: ['hostApiVersion'],
    },
  )
  .refine(
    (manifest) =>
      manifest.hostApiVersion >= 3 ||
      manifest.experts.every((expert) => expert.capabilityGuide === undefined),
    {
      message: 'Expert capability guides require host API version 3',
      path: ['hostApiVersion'],
    },
  )
  .refine(
    (manifest) => manifest.requiredHostCapabilities.length === 0 || manifest.hostApiVersion >= 4,
    {
      message: 'Host capabilities require host API version 4',
      path: ['requiredHostCapabilities'],
    },
  )
  .refine(
    (manifest) =>
      new Set(manifest.requiredHostCapabilities).size === manifest.requiredHostCapabilities.length,
    {
      message: 'Host capabilities must be unique',
      path: ['requiredHostCapabilities'],
    },
  )
  .refine(
    (manifest) =>
      new Set(manifest.experts.map((expert) => expert.id)).size === manifest.experts.length,
    {
      message: 'Expert IDs must be unique within a Space Extension',
      path: ['experts'],
    },
  )
  .refine(
    (manifest) => {
      const connectorIds = new Set(manifest.connectors.map((connector) => connector.id));
      return manifest.experts.every(
        (expert) =>
          expert.capabilityGuide?.groups.every((group) =>
            group.actions.every((action) =>
              action.requiredConnectorIds.every((connectorId) => connectorIds.has(connectorId)),
            ),
          ) ?? true,
      );
    },
    {
      message: 'Expert capability guides can only reference connectors in the same extension',
      path: ['experts'],
    },
  )
  .refine(
    (manifest) =>
      new Set(manifest.connectors.map((connector) => connector.id)).size ===
      manifest.connectors.length,
    {
      message: 'Connector IDs must be unique within a Space Extension',
      path: ['connectors'],
    },
  )
  .refine((manifest) => manifest.experts.every((expert) => !expert.id.startsWith('user.')), {
    message: 'The user. expert namespace is reserved for host-managed expert copies',
    path: ['experts'],
  })
  .transform((manifest) => ({ ...manifest, description: manifest.description ?? '' }));

export type SpaceExtensionManifestT = z.infer<typeof spaceExtensionManifestSchema>;

/** Returns the shared v7 brand image declaration if any homeLayout declares hero.image. */
export function getDeclaredBrandImage(
  manifest: SpaceExtensionManifestT,
): SpaceExtensionHomeLayoutHeroImageT | undefined {
  if (manifest.hostApiVersion !== 7) return undefined;
  for (const layout of manifest.contributes.homeLayouts ?? []) {
    if (layout.hero?.image) return layout.hero.image;
  }
  return undefined;
}

/**
 * Serializes a validated manifest using ONLY the fields permitted by its exact hostApiVersion:
 * - v1–v4 omits `commands` and `contributes` so shipped v0.1.47 strict schemas accept registry.json.
 * - v5 and v6 omit `ui`, `experts`, and `connectors` for declarative packages.
 */
export function serializeExtensionManifest(
  manifest: SpaceExtensionManifestT,
): Record<string, unknown> {
  if (manifest.hostApiVersion === 5 || manifest.hostApiVersion === 6) {
    return {
      formatVersion: manifest.formatVersion,
      hostApiVersion: manifest.hostApiVersion,
      id: manifest.id,
      name: manifest.name,
      description: manifest.description,
      version: manifest.version,
      requiredHostCapabilities: manifest.requiredHostCapabilities,
      commands: manifest.commands,
      contributes: {
        composerQuickActions: manifest.contributes.composerQuickActions,
        composerMenus: manifest.contributes.composerMenus,
        commandPalette: manifest.contributes.commandPalette,
      },
    };
  }
  if (manifest.hostApiVersion === 7) {
    return {
      formatVersion: manifest.formatVersion,
      hostApiVersion: manifest.hostApiVersion,
      id: manifest.id,
      name: manifest.name,
      description: manifest.description,
      version: manifest.version,
      requiredHostCapabilities: manifest.requiredHostCapabilities,
      commands: manifest.commands,
      contributes: {
        composerQuickActions: manifest.contributes.composerQuickActions,
        composerMenus: manifest.contributes.composerMenus,
        commandPalette: manifest.contributes.commandPalette,
        ...(manifest.contributes.homeSections !== undefined
          ? { homeSections: manifest.contributes.homeSections }
          : {}),
        ...(manifest.contributes.homeLayouts !== undefined
          ? { homeLayouts: manifest.contributes.homeLayouts }
          : {}),
        ...(manifest.contributes.applicationMenus !== undefined
          ? { applicationMenus: manifest.contributes.applicationMenus }
          : {}),
      },
    };
  }
  return {
    formatVersion: manifest.formatVersion,
    hostApiVersion: manifest.hostApiVersion,
    id: manifest.id,
    name: manifest.name,
    description: manifest.description,
    version: manifest.version,
    ui: manifest.ui,
    requiredHostCapabilities: manifest.requiredHostCapabilities,
    experts: manifest.experts,
    connectors: manifest.connectors,
  };
}

export const spaceExtensionHealthStatusSchema = z.enum([
  'active',
  'disabled',
  'incompatible',
  'invalid',
]);
export type SpaceExtensionHealthStatusT = z.infer<typeof spaceExtensionHealthStatusSchema>;

export const spaceExtensionSourceSchema = z.enum(['bundled', 'user']);
export type SpaceExtensionSourceT = z.infer<typeof spaceExtensionSourceSchema>;

export const spaceExtensionRegistryKindSchema = z.enum(['legacy-v1', 'v2']);
export type SpaceExtensionRegistryKindT = z.infer<typeof spaceExtensionRegistryKindSchema>;

const declaredSkillsSchema = z
  .array(
    z
      .object({
        target: skillTargetSchema,
        commandIds: z.array(spaceExtensionLocalIdSchema).min(1).max(32),
      })
      .strict(),
  )
  .min(1)
  .max(32);

export const spaceExtensionSchema = z
  .object({
    installationId: z.string().uuid(),
    id: spaceExtensionIdSchema,
    name: z.string().min(1).max(80),
    description: z.string().max(280),
    version: z.string().min(1).max(64),
    enabled: z.boolean(),
    status: spaceExtensionHealthStatusSchema,
    statusReason: z.string().max(280).optional(),
    source: spaceExtensionSourceSchema,
    firstInstalledAt: z.number().int().nonnegative(),
    installedAt: z.number().int().nonnegative(),
    hasView: z.boolean(),
    commandCount: z.number().int().min(0).max(32),
    homeLayoutCount: z.number().int().min(0).max(2).optional(),
    applicationMenuCount: z.number().int().min(0).max(4).optional(),
    manifestSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    skillBindings: declaredSkillsSchema.optional(),
    expertCount: z.number().int().min(0).max(128),
    connectorCount: z.number().int().min(0).max(64),
  })
  .strict();

export type SpaceExtensionT = z.infer<typeof spaceExtensionSchema>;

export const spaceExtensionUiCatalogEntrySchema = z
  .object({
    installationId: z.string().uuid(),
    extensionId: spaceExtensionIdSchema,
    extensionName: z.string().min(1).max(80),
    extensionVersion: z.string().min(1).max(64),
    firstInstalledAt: z.number().int().nonnegative(),
    installedAt: z.number().int().nonnegative(),
    manifestSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    brandImageDataUrl: spaceExtensionBrandImageDataUrlSchema.optional(),
    commands: z.array(spaceExtensionCommandSchema).max(32),
    contributes: spaceExtensionContributesSchema,
  })
  .strict();
export type SpaceExtensionUiCatalogEntryT = z.infer<typeof spaceExtensionUiCatalogEntrySchema>;

export const spaceExtensionInstallReplaceInfoSchema = z
  .object({
    existingInstallationId: z.string().uuid(),
    existingVersion: z.string().min(1).max(64),
    existingSource: spaceExtensionSourceSchema,
    existingRegistry: spaceExtensionRegistryKindSchema,
    existingInstalledAt: z.number().int().nonnegative(),
    incomingRegistry: spaceExtensionRegistryKindSchema,
    crossRegistryMigration: z.boolean(),
    isDowngrade: z.boolean(),
    addedCapabilities: z.array(spaceExtensionHostCapabilitySchema).max(16),
    existingSkillBindings: declaredSkillsSchema.optional(),
  })
  .strict();
export type SpaceExtensionInstallReplaceInfoT = z.infer<
  typeof spaceExtensionInstallReplaceInfoSchema
>;

export const spaceExtensionArchiveInspectionSchema = z
  .object({
    filePath: z.string().min(1).max(4096),
    archiveSha256: z.string().regex(/^[a-f0-9]{64}$/),
    id: spaceExtensionIdSchema,
    name: z.string().min(1).max(80),
    description: z.string().max(280),
    version: z.string().min(1).max(64),
    hostApiVersion: hostApiVersionSchema,
    hasView: z.boolean(),
    commandCount: z.number().int().min(0).max(32),
    skillBindings: declaredSkillsSchema.optional(),
    expertCount: z.number().int().min(0).max(128),
    connectorCount: z.number().int().min(0).max(64),
    requiredHostCapabilities: z.array(spaceExtensionHostCapabilitySchema).max(16),
    brandImageDataUrl: spaceExtensionBrandImageDataUrlSchema.optional(),
    replace: spaceExtensionInstallReplaceInfoSchema.optional(),
  })
  .strict();
export type SpaceExtensionArchiveInspectionT = z.infer<
  typeof spaceExtensionArchiveInspectionSchema
>;

export const spaceExtensionReplaceConfirmationSchema = z
  .object({
    expectedArchiveSha256: z.string().regex(/^[a-f0-9]{64}$/),
    expectedInstallationId: z.string().uuid(),
    expectedVersion: z.string().min(1).max(64),
    expectedInstalledAt: z.number().int().nonnegative(),
  })
  .strict();
export type SpaceExtensionReplaceConfirmationT = z.infer<
  typeof spaceExtensionReplaceConfirmationSchema
>;

const extensionsPayload = z.object({ extensions: z.array(spaceExtensionSchema).max(128) }).strict();
const extensionInput = z
  .object({
    extensionId: spaceExtensionIdSchema,
    installationId: z.string().uuid().optional(),
  })
  .strict();

export const spaceExtensionsListChannel = {
  name: 'space.extensions.list',
  direction: 'invoke',
  input: z.object({}).strict(),
  output: extensionsPayload,
} as const;

export const spaceExtensionsInspectChannel = {
  name: 'space.extensions.inspect',
  direction: 'invoke',
  input: z.object({ filePath: z.string().min(1).max(4096).optional() }).strict(),
  output: z.union([
    z.object({ cancelled: z.literal(true) }).strict(),
    z.object({ inspection: spaceExtensionArchiveInspectionSchema }).strict(),
  ]),
} as const;

export const spaceExtensionsInstallChannel = {
  name: 'space.extensions.install',
  direction: 'invoke',
  input: z
    .object({
      filePath: z.string().min(1).max(4096).optional(),
      expectedArchiveSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      replaceConfirmation: spaceExtensionReplaceConfirmationSchema.optional(),
    })
    .strict(),
  output: z.union([
    z.object({ cancelled: z.literal(true) }).strict(),
    z
      .object({
        replaceConfirmationRequired: z.literal(true),
        inspection: spaceExtensionArchiveInspectionSchema,
      })
      .strict(),
    z.object({ extension: spaceExtensionSchema }).strict(),
  ]),
} as const;

export const spaceExtensionsSetEnabledChannel = {
  name: 'space.extensions.setEnabled',
  direction: 'invoke',
  input: extensionInput.extend({ enabled: z.boolean() }),
  output: z.object({ extension: spaceExtensionSchema }).strict(),
} as const;

export const spaceExtensionsUninstallChannel = {
  name: 'space.extensions.uninstall',
  direction: 'invoke',
  input: extensionInput,
  output: z.object({ ok: z.literal(true) }).strict(),
} as const;

export const spaceExtensionsViewChannel = {
  name: 'space.extensions.view',
  direction: 'invoke',
  input: extensionInput,
  output: z
    .object({
      extension: spaceExtensionSchema,
      html: z.string().max(SPACE_EXTENSION_MAX_HTML_BYTES),
    })
    .strict(),
} as const;

export const spaceExtensionsUiCatalogChannel = {
  name: 'space.extensions.uiCatalog',
  direction: 'invoke',
  input: z.object({}).strict(),
  output: z.object({ entries: z.array(spaceExtensionUiCatalogEntrySchema).max(64) }).strict(),
} as const;

const readySkill = z
  .object({
    state: z.literal('ready'),
    target: skillTargetSchema,
    expiresAt: z.number().int().positive(),
  })
  .strict();
const unavailableSkill = z
  .object({
    state: z.enum([
      'needs-context',
      'unsupported',
      'missing',
      'ambiguous',
      'unverified',
      'blocked',
      'unavailable',
    ]),
  })
  .strict();
const skillStatus = z.discriminatedUnion('state', [readySkill, unavailableSkill]);

export const spaceExtensionsSkillStatusChannel = {
  name: 'space.extensions.skillStatus',
  direction: 'invoke',
  input: z
    .object({
      sessionId: z.string().min(1).max(128),
      projectRoot: z.string().min(1).max(4096),
      surface: z.enum(['code', 'partner']),
    })
    .strict(),
  output: z
    .object({
      bindings: z
        .array(
          z
            .object({
              installationId: z.string().uuid(),
              commandId: spaceExtensionLocalIdSchema,
              status: skillStatus,
            })
            .strict(),
        )
        .max(64 * 32),
    })
    .strict(),
} as const;

export const spaceExtensionsPrepareSkillChannel = {
  name: 'space.extensions.prepareSkill',
  direction: 'invoke',
  input: spaceExtensionsSkillStatusChannel.input.extend({
    installationId: z.string().uuid(),
    commandId: spaceExtensionLocalIdSchema,
  }),
  output: z.discriminatedUnion('state', [
    readySkill.extend({
      draftId: z.string().uuid(),
      unsavedSession: z.boolean(),
      extensionId: spaceExtensionIdSchema,
      extensionName: z.string().min(1).max(80),
      text: boundedTextSchema,
    }),
    unavailableSkill,
  ]),
} as const;

export const spaceExtensionsDiscardSkillChannel = {
  name: 'space.extensions.discardSkill',
  direction: 'invoke',
  input: spaceExtensionsSkillStatusChannel.input.extend({ draftId: z.string().uuid() }),
  output: z.object({ discarded: z.boolean() }).strict(),
} as const;

export const spaceExtensionsSendSkillChannel = {
  name: 'space.extensions.sendSkill',
  direction: 'invoke',
  input: spaceExtensionsDiscardSkillChannel.input.extend({
    operationId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
    text: z.string().max(MAX_PROMPT_BYTES).regex(/\S/),
  }),
  output: z.discriminatedUnion('state', [
    z.object({ state: z.literal('accepted'), runId: z.string().max(128).regex(/^\S+$/) }).strict(),
    z
      .object({
        state: z.literal('rejected'),
        reason: z.enum(['stale', 'busy', 'denied', 'unsupported', 'unavailable']),
      })
      .strict(),
    z.object({ state: z.literal('unknown') }).strict(),
  ]),
} as const;

export const spaceExtensionsRecoverSkillChannel = {
  name: 'space.extensions.recoverSkill',
  direction: 'invoke',
  input: spaceExtensionsSendSkillChannel.input.omit({ draftId: true, text: true }),
  output: spaceExtensionsSendSkillChannel.output,
} as const;

export const spaceExtensionsRecoverSkillTextChannel = {
  name: 'space.extensions.recoverSkillText',
  direction: 'invoke',
  input: z.object({ sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) }).strict(),
  output: z.object({ allowed: z.boolean() }).strict(),
} as const;

export const spaceExtensionsChangedChannel = {
  name: 'space.extensions.changed',
  direction: 'push',
  payload: extensionsPayload,
} as const;

export const spaceExtensionProposalSchema = z
  .object({
    proposalId: z.string().uuid(),
    sessionId: z.string().min(1).max(128),
    createdAt: z.number().int().nonnegative(),
    expiresAt: z.number().int().positive(),
    summary: z.string().trim().max(280).optional(),
    manifest: spaceExtensionManifestSchema,
    inspection: spaceExtensionArchiveInspectionSchema,
  })
  .strict();
export type SpaceExtensionProposalT = z.infer<typeof spaceExtensionProposalSchema>;

const proposalsPayload = z
  .object({ proposals: z.array(spaceExtensionProposalSchema).max(16) })
  .strict();

export const spaceExtensionsProposalListChannel = {
  name: 'space.extensions.proposal.list',
  direction: 'invoke',
  input: z.object({}).strict(),
  output: proposalsPayload,
} as const;

export const spaceExtensionsProposalApplyChannel = {
  name: 'space.extensions.proposal.apply',
  direction: 'invoke',
  input: z
    .object({
      proposalId: z.string().uuid(),
      enable: z.boolean(),
      expectedArchiveSha256: z.string().regex(/^[a-f0-9]{64}$/),
      replaceConfirmation: spaceExtensionReplaceConfirmationSchema.optional(),
    })
    .strict(),
  output: z.object({ extension: spaceExtensionSchema }).strict(),
} as const;

export const spaceExtensionsProposalDismissChannel = {
  name: 'space.extensions.proposal.dismiss',
  direction: 'invoke',
  input: z.object({ proposalId: z.string().uuid() }).strict(),
  output: z.object({ dismissed: z.boolean() }).strict(),
} as const;

export const spaceExtensionsProposalUpdatedChannel = {
  name: 'space.extensions.proposal.updated',
  direction: 'push',
  payload: proposalsPayload,
} as const;

export const spaceExtensionPlacementSchema = z.enum([
  'homeSections',
  'applicationMenus',
  'composerQuickActions',
  'composerMenus',
  'commandPalette',
]);
export type SpaceExtensionPlacementT = z.infer<typeof spaceExtensionPlacementSchema>;

export const spaceExtensionContributionKindSchema = z.enum([
  'section',
  'card',
  'menuGroup',
  'menuItem',
]);
export type SpaceExtensionContributionKindT = z.infer<typeof spaceExtensionContributionKindSchema>;

export const spaceExtensionHiddenEntrySchema = z
  .object({
    placement: spaceExtensionPlacementSchema,
    installationId: z.string().uuid(),
    contributionKind: spaceExtensionContributionKindSchema,
    localId: spaceExtensionLocalIdSchema,
    commandId: spaceExtensionLocalIdSchema.optional(),
  })
  .strict()
  .superRefine((entry, ctx) => {
    const needsCommand = entry.contributionKind === 'card' || entry.contributionKind === 'menuItem';
    if (needsCommand && !entry.commandId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${entry.contributionKind} hidden entry requires commandId`,
        path: ['commandId'],
      });
    }
    if (!needsCommand && entry.commandId !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${entry.contributionKind} hidden entry must not include commandId`,
        path: ['commandId'],
      });
    }
  });
export type SpaceExtensionHiddenEntryT = z.infer<typeof spaceExtensionHiddenEntrySchema>;

export const spaceExtensionSectionOrderEntrySchema = z
  .object({
    installationId: z.string().uuid(),
    localId: spaceExtensionLocalIdSchema,
  })
  .strict();
export type SpaceExtensionSectionOrderEntryT = z.infer<
  typeof spaceExtensionSectionOrderEntrySchema
>;

export const spaceExtensionItemOrderEntrySchema = z
  .object({
    installationId: z.string().uuid(),
    localId: spaceExtensionLocalIdSchema,
    commandId: spaceExtensionLocalIdSchema,
  })
  .strict();
export type SpaceExtensionItemOrderEntryT = z.infer<typeof spaceExtensionItemOrderEntrySchema>;

export const spaceExtensionSectionOrderSchema = z
  .object({
    homeSections: z.array(spaceExtensionSectionOrderEntrySchema).max(128).default([]),
    applicationMenus: z.array(spaceExtensionSectionOrderEntrySchema).max(128).default([]),
  })
  .strict();
export type SpaceExtensionSectionOrderT = z.infer<typeof spaceExtensionSectionOrderSchema>;

export const spaceExtensionItemOrderSchema = z
  .object({
    homeSections: z.array(spaceExtensionItemOrderEntrySchema).max(512).default([]),
    applicationMenus: z.array(spaceExtensionItemOrderEntrySchema).max(512).default([]),
  })
  .strict();
export type SpaceExtensionItemOrderT = z.infer<typeof spaceExtensionItemOrderSchema>;

export const spaceExtensionSelectedHomeLayoutSchema = z
  .object({
    installationId: z.string().uuid(),
    extensionId: spaceExtensionIdSchema,
    layoutId: spaceExtensionLocalIdSchema,
    manifestSha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type SpaceExtensionSelectedHomeLayoutT = z.infer<
  typeof spaceExtensionSelectedHomeLayoutSchema
>;

const emptySectionOrder = (): SpaceExtensionSectionOrderT => ({
  homeSections: [],
  applicationMenus: [],
});

const emptyItemOrder = (): SpaceExtensionItemOrderT => ({
  homeSections: [],
  applicationMenus: [],
});

export const spaceExtensionSurfaceHomePrefsSchema = z
  .object({
    surface: z.enum(['code', 'partner']),
    revision: z.number().int().nonnegative(),
    selectedHomeLayout: spaceExtensionSelectedHomeLayoutSchema.nullable(),
    minimalMode: z.boolean().default(false),
    hiddenEntries: z.array(spaceExtensionHiddenEntrySchema).max(256).default([]),
    sectionOrder: spaceExtensionSectionOrderSchema.default(emptySectionOrder),
    itemOrder: spaceExtensionItemOrderSchema.default(emptyItemOrder),
  })
  .strict();
export type SpaceExtensionSurfaceHomePrefsT = z.infer<
  typeof spaceExtensionSurfaceHomePrefsSchema
>;

export const spaceExtensionHomePrefsSnapshotSchema = z
  .object({
    code: spaceExtensionSurfaceHomePrefsSchema,
    partner: spaceExtensionSurfaceHomePrefsSchema,
  })
  .strict();
export type SpaceExtensionHomePrefsSnapshotT = z.infer<
  typeof spaceExtensionHomePrefsSnapshotSchema
>;

export function createEmptySurfaceHomePrefs(
  surface: 'code' | 'partner',
): SpaceExtensionSurfaceHomePrefsT {
  return {
    surface,
    revision: 0,
    selectedHomeLayout: null,
    minimalMode: false,
    hiddenEntries: [],
    sectionOrder: emptySectionOrder(),
    itemOrder: emptyItemOrder(),
  };
}

export function createEmptyHomePrefsSnapshot(): SpaceExtensionHomePrefsSnapshotT {
  return {
    code: createEmptySurfaceHomePrefs('code'),
    partner: createEmptySurfaceHomePrefs('partner'),
  };
}

export const extensionHomePrefsGetChannel = {
  name: 'extension.homePrefs.get',
  direction: 'invoke',
  input: z.object({ surface: z.enum(['code', 'partner']).optional() }).strict(),
  output: z.object({ prefs: spaceExtensionHomePrefsSnapshotSchema }).strict(),
} as const;

export const extensionHomePrefsSetChannel = {
  name: 'extension.homePrefs.set',
  direction: 'invoke',
  input: z
    .object({
      surface: z.enum(['code', 'partner']),
      expectedRevision: z.number().int().nonnegative(),
      selectedHomeLayout: spaceExtensionSelectedHomeLayoutSchema.nullable(),
    })
    .strict(),
  output: z
    .object({
      surfacePrefs: spaceExtensionSurfaceHomePrefsSchema,
      prefs: spaceExtensionHomePrefsSnapshotSchema,
    })
    .strict(),
} as const;

export const extensionHomePrefsUpdateInputSchema = z
  .object({
    surface: z.enum(['code', 'partner']),
    expectedRevision: z.number().int().nonnegative(),
    selectedHomeLayout: spaceExtensionSelectedHomeLayoutSchema.nullable().optional(),
    minimalMode: z.boolean().optional(),
    hiddenEntries: z.array(spaceExtensionHiddenEntrySchema).max(256).optional(),
    sectionOrder: spaceExtensionSectionOrderSchema.optional(),
    itemOrder: spaceExtensionItemOrderSchema.optional(),
  })
  .strict();
export type ExtensionHomePrefsUpdateInputT = z.infer<typeof extensionHomePrefsUpdateInputSchema>;

export const extensionHomePrefsUpdateChannel = {
  name: 'extension.homePrefs.update',
  direction: 'invoke',
  input: extensionHomePrefsUpdateInputSchema,
  output: z
    .object({
      surfacePrefs: spaceExtensionSurfaceHomePrefsSchema,
      prefs: spaceExtensionHomePrefsSnapshotSchema,
    })
    .strict(),
} as const;

export const extensionHomePrefsSetMinimalModeChannel = {
  name: 'extension.homePrefs.setMinimalMode',
  direction: 'invoke',
  input: z
    .object({
      surface: z.enum(['code', 'partner']),
      expectedRevision: z.number().int().nonnegative(),
      minimalMode: z.boolean(),
    })
    .strict(),
  output: z
    .object({
      surfacePrefs: spaceExtensionSurfaceHomePrefsSchema,
      prefs: spaceExtensionHomePrefsSnapshotSchema,
    })
    .strict(),
} as const;

export const extensionHomePrefsResetDefaultChannel = {
  name: 'extension.homePrefs.resetDefault',
  direction: 'invoke',
  input: z
    .object({
      surface: z.enum(['code', 'partner']),
      expectedRevision: z.number().int().nonnegative(),
    })
    .strict(),
  output: z
    .object({
      surfacePrefs: spaceExtensionSurfaceHomePrefsSchema,
      prefs: spaceExtensionHomePrefsSnapshotSchema,
    })
    .strict(),
} as const;

export const extensionHomePrefsChangedChannel = {
  name: 'extension.homePrefs.changed',
  direction: 'push',
  payload: z
    .object({
      surface: z.enum(['code', 'partner']),
      revision: z.number().int().nonnegative(),
      prefs: spaceExtensionHomePrefsSnapshotSchema,
    })
    .strict(),
} as const;

export const extensionMenuContextUpdateInputSchema = z
  .object({
    contextGeneration: z.number().int().nonnegative(),
    surface: z.enum(['code', 'partner']),
    eligible: z.boolean(),
    sessionId: z.string().min(1).max(128).nullable(),
    projectRoot: z.string().min(1).max(4096).nullable(),
  })
  .strict();
export type ExtensionMenuContextUpdateInputT = z.infer<
  typeof extensionMenuContextUpdateInputSchema
>;

export const extensionMenuContextUpdateChannel = {
  name: 'extension.menuContext.update',
  direction: 'invoke',
  input: extensionMenuContextUpdateInputSchema,
  output: z
    .object({
      accepted: z.boolean(),
      menuRevision: z.number().int().nonnegative(),
    })
    .strict(),
} as const;

export const extensionMenuDispatchPayloadSchema = z
  .object({
    dispatchId: z.string().uuid(),
    menuRevision: z.number().int().nonnegative(),
    installationId: z.string().uuid(),
    installedAt: z.number().int().nonnegative(),
    commandId: spaceExtensionLocalIdSchema,
    expectedContextGeneration: z.number().int().nonnegative(),
    expectedSurface: z.enum(['code', 'partner']),
    expectedSessionId: z.string().min(1).max(128).nullable(),
  })
  .strict();
export type ExtensionMenuDispatchPayloadT = z.infer<typeof extensionMenuDispatchPayloadSchema>;

export const extensionMenuDispatchChannel = {
  name: 'extension.menuDispatch',
  direction: 'push',
  payload: extensionMenuDispatchPayloadSchema,
} as const;
