# Contributing to BaroCSS CAD Plugins (`barocss/cad-plugins`)

Thank you for extending the BaroCSS CAD ecosystem! Every plugin submitted to this repository is audited, statically security-scanned, executed inside an **isolated child process (`env: {}`, `5s` timeout)** against `@barocss/cad`, and reviewed by maintainers before publishing to [https://cad-plugins.barocss.com/registry.json](https://cad-plugins.barocss.com/registry.json).

## Recommended: Zero-Clone Community Plugin Flow (3 Steps)

You never need to fork or clone `barocss/cad` or `barocss/cad-plugins` to build, test, and ship a plugin:

1. **Scaffold & Live-Test Locally** using `@barocss/cad-cli`:
   ```bash
   npx @barocss/cad-cli plugin init acme-bracket-pro
   cd acme-bracket-pro
   npx @barocss/cad-cli plugin dev --port 4173
   # Live-test directly in Studio: https://cad.barocss.com/?devPlugin=http://127.0.0.1:4173/plugin.mjs
   ```
2. **Verify & Compute `sha384` SRI**:
   ```bash
   npx @barocss/cad-cli plugin verify
   ```
   Publish your bundled `plugin.mjs` as a GitHub Release asset on your own repository.
3. **Submit via 1-Click Issue Form**:
   Open **[Submit a Community Plugin](https://github.com/barocss/cad-plugins/issues/new?template=submit-plugin.yml)**.
   `.github/workflows/onboard-plugin.yml` automatically fetches your remote `.mjs`, verifies exact `sha384` bytes, runs isolated SPI v2 & strict `checkBrep` verification, and opens a conflict-free PR adding **`registry/community/<id>.json`**.

## Alternative Manual PR Formats

- **Community External Manifest (`registry/community/<id>.json`)**: 1 plugin per file (zero merge conflicts across concurrent PRs). Must use exact `https://` URLs, a real `sha384-...` SRI hash, `runtime: "esm"`, and `verified: false`.
- **In-Repo First-Party / Contributed Plugin (`plugins/<id>/`)**: Commit `barocss-plugin.json` + `index.ts` (default-exporting `defineCadPlugin(...)` and named-exporting `createPreviewBrep()`). CI bundles to `site/public/bundles/<id>.mjs` and computes `sha384`.

> **Trust Separation**: Only plugins in the maintainer-curated `OFFICIAL_PLUGIN_IDS` allowlist receive `verified: true, trust: "official"`. All community submissions receive `verified: false, trust: "community"` while still passing the full security, SRI, and B-Rep verification suite.

## Mandatory Security, License & Quality Rules

All PRs are verified automatically by fork-safe `.github/workflows/verify-plugin-pr.yml` (`permissions: contents: read` only):

1. **Open-Source License**: `MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, or `ISC`.
2. **Isolated Execution**: Every ESM plugin executes in a clean child process (`env: {}`, `5s` timeout) — never inside the parent CI process.
3. **Browser/Worker Sandbox**: `window`, `document`, `localStorage`, `sessionStorage`, `process`, `eval()`, `new Function()`, and `node:*` imports are strictly forbidden.
4. **Explicit Network Allowlist**: `fetch()` is blocked unless `permissions` declares an exact HTTPS domain (`catalog:fetch:https://api.example.com/...`). Wildcards (`*`), `http://`, `localhost`, and bare IPs are rejected.
5. **Bundle Budget**: Bundled/remote ESM must be **`<= 250 KB`**.
6. **Generic SPI v2 & B-Rep Proof**: Every declared operation is executed with its schema defaults and checked with `checkBrep(brep, { strict: true })`; catalog providers and `createPreviewBrep()` are verified; disposer cleanup is asserted.
7. **CODEOWNERS Governance**: `registry/`, `.github/`, `scripts/`, `site/`, `package.json`, and `pnpm-lock.yaml` require maintainer approval.
