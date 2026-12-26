# Team Cards Sample · Space UI Extension (`hostApiVersion: 7`)

Standalone declarative v7 third-party cards-and-menu sample pack (declares zero `homeLayouts`). Includes a deliberately shared command title (`每日同步`) alongside `kodax.office-home-sample` to verify source disambiguation without title merging across multi-pack composition. Uses template commands only — not bundled by default.

## Build

```sh
npm run build -w @kodax-space/space-ipc-schema
node scripts/build-declarative-extension.mjs extensions/team-cards-sample
```
