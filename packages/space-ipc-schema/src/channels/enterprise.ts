import { z } from 'zod';

// Joining an enterprise and signing in to it. Tokens never cross this boundary:
// main keeps them, the renderer only sees who and what state.

export const enterpriseStateSchema = z
  .object({
    /** Host of the enterprise server, shown before anything is sent to it. */
    serverHost: z.string().min(1).max(256),
    /** Null until an invitation code was accepted. */
    enterpriseName: z.string().min(1).max(200).nullable(),
    user: z
      .object({
        name: z.string().min(1).max(200),
        department: z.string().max(1000).nullable(),
      })
      .strict()
      .nullable(),
    /** The enterprise's models are set up as a custom provider, with their key. */
    providerConfigured: z.boolean(),
    /** A sign-in opened in the browser has not finished yet. */
    awaitingBrowser: z.boolean(),
  })
  .strict();
export type EnterpriseStateT = z.infer<typeof enterpriseStateSchema>;

/** NETWORK, BAD_RESPONSE, STORAGE, PROVIDER and the like are Space's own; other codes come with the server's message. */
export const enterpriseErrorSchema = z
  .object({ code: z.string().min(1).max(64), message: z.string().max(512) })
  .strict();
export type EnterpriseErrorT = z.infer<typeof enterpriseErrorSchema>;

const enterpriseResultSchema = z
  .object({ state: enterpriseStateSchema, error: enterpriseErrorSchema.nullable() })
  .strict();
export type EnterpriseResultT = z.infer<typeof enterpriseResultSchema>;

export const enterpriseMethodCodeSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/);

export const enterpriseLoginMethodSchema = z.object({
  code: enterpriseMethodCodeSchema,
  label: z.string().min(1).max(64),
  kind: z.enum(['form', 'redirect']),
  accountLabel: z.string().max(64).optional(),
});
export type EnterpriseLoginMethodT = z.infer<typeof enterpriseLoginMethodSchema>;

const noInput = z.object({}).strict();

export const enterpriseGetStateChannel = {
  name: 'enterprise.getState',
  direction: 'invoke',
  /** refresh asks the server; otherwise only what is saved. */
  input: z.object({ refresh: z.boolean() }).strict(),
  output: enterpriseResultSchema,
} as const;

export const enterpriseJoinChannel = {
  name: 'enterprise.join',
  direction: 'invoke',
  /** The employee's own code: 16 letters and digits. */
  input: z.object({ code: z.string().regex(/^[A-Z0-9]{16}$/) }).strict(),
  output: enterpriseResultSchema,
} as const;

/** Signs out first when signed in. */
export const enterpriseLeaveChannel = {
  name: 'enterprise.leave',
  direction: 'invoke',
  input: noInput,
  output: enterpriseResultSchema,
} as const;

export const enterpriseLoginMethodsChannel = {
  name: 'enterprise.loginMethods',
  direction: 'invoke',
  input: noInput,
  output: z
    .object({
      methods: z.array(enterpriseLoginMethodSchema).max(16),
      error: enterpriseErrorSchema.nullable(),
    })
    .strict(),
} as const;

export const enterpriseLoginChannel = {
  name: 'enterprise.login',
  direction: 'invoke',
  /** method 'password' is the phone number and password sign-in. */
  input: z
    .object({
      method: enterpriseMethodCodeSchema,
      account: z.string().trim().min(1).max(200),
      password: z.string().min(1).max(128),
    })
    .strict(),
  output: enterpriseResultSchema,
} as const;

/** Opens a redirect method (scan to sign in) in the browser; then poll. */
export const enterpriseLoginStartChannel = {
  name: 'enterprise.loginStart',
  direction: 'invoke',
  input: z.object({ method: enterpriseMethodCodeSchema }).strict(),
  output: enterpriseResultSchema,
} as const;

export const enterpriseLoginPollChannel = {
  name: 'enterprise.loginPoll',
  direction: 'invoke',
  input: noInput,
  output: enterpriseResultSchema,
} as const;

export const enterpriseLoginCancelChannel = {
  name: 'enterprise.loginCancel',
  direction: 'invoke',
  input: noInput,
  output: enterpriseResultSchema,
} as const;

export const enterpriseLogoutChannel = {
  name: 'enterprise.logout',
  direction: 'invoke',
  input: noInput,
  output: enterpriseResultSchema,
} as const;

/** Signs the embedded console in; console is null when that failed (see error and state). */
export const enterpriseOpenConsoleChannel = {
  name: 'enterprise.openConsole',
  direction: 'invoke',
  input: noInput,
  output: enterpriseResultSchema.extend({
    console: z
      .object({ url: z.string().url(), partition: z.string().min(1) })
      .strict()
      .nullable(),
  }),
} as const;
