# Office Home Sample · Space UI Extension (`hostApiVersion: 7`)

Standalone declarative v7 sample pack for office workflows. Provides a centered selectable home layout (`office-centered`) with a validated offline `assets/brand.png`, a featured task group (`office-featured`), additional home cards (`office-more`), and an application menu (`office-actions`). Uses template commands only — zero Skill runtime dependency and not bundled by default.

## Build

```sh
npm run build -w @kodax-space/space-ipc-schema
node scripts/build-declarative-extension.mjs extensions/office-home-sample
```
