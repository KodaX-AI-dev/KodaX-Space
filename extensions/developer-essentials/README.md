# Developer Essentials · Space UI Extension (`hostApiVersion: 5`)

Pure declarative quick-action package for engineering workflows (code review, test generation, code explanation, error diagnosis, refactoring guidance, and commit message drafting). Contains only `manifest.json` — no HTML, no scripts, and no default bundling into KodaX Space.

## Build

```sh
npm run build -w @kodax-space/space-ipc-schema
node scripts/build-declarative-extension.mjs extensions/developer-essentials
```
