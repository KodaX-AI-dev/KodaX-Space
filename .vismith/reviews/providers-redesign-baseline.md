# Providers UI Redesign Baseline (`Settings -> 模型与服务商`)

- **Date**: 2026-12-21
- **Mode**: `redesign` (user-authorized layout & density redesign inspired by `C:\Works\GitProj\KodaX-AI\KBot`, preserving KodaX Space F054 Warm Paper & Graphite tokens)
- **Pre-redesign captures**:
  - Light desktop: `captures-light/preview-light-1280x800-s1.png`, `s3.png`
  - Dark desktop: `captures-dark/preview-dark-1280x800-s1.png`, `s3.png`
  - Mobile: `captures-light/preview-light-390x844-s1.png`

## Functional Regression Checklist (Must Remain 100% Intact)
- [x] Provider search by displayName / id / apiKeyEnv / protocol / defaultModel / baseUrl / models
- [x] Built-in providers list & Custom providers list with accurate counts
- [x] Recessed 4-metric summary (configured count, default provider, custom count, credential storage)
- [x] Built-in provider operations: save/update API key (never echoed), reveal draft key, remove key, test connection (latency/error), set default, CLI credential sharing (publish / replace / adopt / retry / use environment), per-provider `fastModel` / `deepModel` (`provider.setModelTiers` + reset to default)
- [x] Custom provider operations: add custom, edit custom, delete custom (via `requestConfirm`), test connection, set default after add
- [x] All custom provider fields preserved with existing `custom-provider-*` IDs: displayName, protocol (`openai`/`anthropic`), OpenAI API mode (`chat-completions`/`responses`), `baseProvider`, `baseUrl`, `skipBaseUrlValidation`, credential mode (`apiKey`/`env`), `apiKeyEnv`, `defaultModel`, `contextWindow`, `models`, `fastModel`, `deepModel` (+ `<datalist>`), `imageInput`, `videoInput`, `maxVideoBytes`, `imagePixelCap`, `promptCacheAffinity`, `modelCapabilityPresets`, `reasoning`
- [x] Local `Escape` handling inside expanded drawers and custom sub-view without closing `SettingsModal` (`INV-002`)
- [x] Light (`#FCFBF8`) and Dark (`#181817`) F054 semantic token support (`INV-003`)

## Post-Redesign Verification Summary
- `vismith checks.mjs --strict`: 0 error / 0 warning (`ProviderCard.tsx`, `CustomProviderForm.tsx`)
- Round 1 -> Round 2 visual polish:
  - Rebalanced row 3-column grid (`1.05fr / 0.6fr / 2.35fr / auto`) to eliminate `claude-sonnet-5-5` truncation in expanded/collapsed rows.
  - Replaced `divide-y` over `rounded-xl` with flat hairline rows (`border-b`) and rounded elevation exclusively on expanded drawers.
  - Upgraded `surface-2` secondary labels from `text-fg-muted` (4.46:1) to `text-fg-secondary` (5.48:1) and form control borders to `border-border-strong` for WCAG AA & `V-07` compliance.
  - Result: `0` errors on List Light & Dark, `0px` horizontal overflow across `1280x800` & `390x844`, `0` hover layout shift, `0` missing focus rings (`disposition: ship`).
