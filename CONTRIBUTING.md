# Contributing to BaroCSS CAD Plugins (`barocss/cad-plugins`)

Thank you for extending the BaroCSS CAD ecosystem! Every plugin submitted to this repository is automatically audited, security-scanned, headlessly executed against `@barocss/cad`, and reviewed by maintainers before publishing to [https://cad-plugins.barocss.com/registry.json](https://cad-plugins.barocss.com/registry.json).

## Two Ways to Submit a Plugin

### Option A — In-Repo Plugin (`plugins/<plugin-id>/`)
Best for lightweight, pure-TypeScript `@barocss/cad/plugin` v2 extensions (parametric features, profile catalogs, sheet-metal bend tables, DFM packs) that you want bundled, `sha384` SRI-signed, and hosted directly on `https://cad-plugins.barocss.com/bundles/<plugin-id>.mjs`.

Required files:
- `plugins/<plugin-id>/barocss-plugin.json` — valid against `registry/registry.schema.json`
- `plugins/<plugin-id>/index.ts` — default-exports a `defineCadPlugin(...)` instance and named-exports `createPreviewBrep()` returning a watertight B-Rep passing `checkBrep(brep, { strict: true })`

### Option B — External Package Manifest (`registry/<your-org>.json`)
Best for plugins published in your own GitHub Release or npm package.

Requirements:
- Add or update `registry/<your-org>.json` (do **not** edit `registry/barocss-official-catalog.json` unless you are a BaroCSS maintainer).
- `repo` and `entryUrl` must use exact `https://` URLs.
- Include a real `sha384-<base64>` Subresource Integrity hash matching the exact downloadable artifact.
- Set `"verified": false` (or omit `verified`) on community submissions — `verified: true` is reserved for maintainer-audited official entries.

## Mandatory Security, License & Quality Rules

All PRs are checked automatically by `.github/workflows/verify-plugin-pr.yml` (fork-safe, `contents: read` only):

1. **Open-Source License**: Must use an approved permissive license (`MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, or `ISC`).
2. **Zero WASM & Zero Node Builtins**: Pure TypeScript/ESM only — no `node:*` imports, no native addons.
3. **Browser/Worker Sandbox**: `window`, `document`, `localStorage`, `sessionStorage`, `eval()`, and `new Function()` are strictly forbidden in both source and bundled output.
4. **Explicit Network Allowlist**: `fetch()` is blocked unless `permissions` declares an exact HTTPS origin (`catalog:fetch:https://api.example.com/...`). Wildcards (`*`), `http://`, `localhost`, and raw IP addresses are rejected.
5. **Bundle Budget**: Bundled ESM output must be **`<= 250 KB`** (`@barocss/*` packages are externalized automatically).
6. **Headless B-Rep & SPI v2 Proof**: `pnpm verify:plugins` registers your plugin via `CadPluginRegistry`, validates `spiVersion: 2`, renders isometric SVG/PNG 3D previews via `@barocss/cad-projection`, asserts strict `checkBrep`, and verifies clean disposer rollback.
7. **Maintainer Review & Governance**: Changes to `registry/`, `.github/`, `scripts/`, `site/`, `package.json`, and `pnpm-lock.yaml` require CODEOWNERS approval.

## Local Verification Before Opening a PR

```bash
pnpm install
pnpm type-check
pnpm verify:plugins
pnpm build:site
```

Every PR automatically publishes a **Plugin Security & B-Rep Audit Summary** in the GitHub Actions job summary so reviewers can inspect permissions, bundle size, `sha384` SRI, and B-Rep verification at a glance.
