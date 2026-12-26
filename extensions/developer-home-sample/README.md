# Developer Home Sample · Space UI Extension (`hostApiVersion: 7`)

Standalone declarative v7 sample pack for software engineering workflows. Provides a compact selectable home layout (`dev-compact`) with featured cards above the persistent composer, shared quality cards, and an application menu (`dev-actions`). Uses template commands only — zero Skill runtime dependency and not bundled by default.

## Build

```sh
npm run build -w @kodax-space/space-ipc-schema
node scripts/build-declarative-extension.mjs extensions/developer-home-sample
```
