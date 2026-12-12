# BaroCSS CAD Plugins (`barocss/cad-plugins`)

Official Plugin Marketplace, Hybrid Registry, and Verified Community Plugins for **BaroCSS CAD** — powering **[https://cad-plugins.barocss.com/](https://cad-plugins.barocss.com/)** and CORS-enabled **[`/registry.json`](https://cad-plugins.barocss.com/registry.json)** consumed directly by **[BaroCSS CAD Studio](https://cad.barocss.com/)**.

## Included First-Party Plugins (`plugins/`)

| Plugin | Kind | Category | Description |
| --- | --- | --- | --- |
| [`barocss-gears-pro`](plugins/barocss-gears-pro/) | `defineCadPlugin` feature | Features | Parametric involute spur, helical & planetary gear solid generator (`gears-pro-spur` + MCP `gears_pro_create`) |
| [`aluminum-8020-profiles`](plugins/aluminum-8020-profiles/) | `ProfileCatalogProvider` | Frames | Metric 2020 / 2040 / 3030 / 4040 T-slot aluminum extrusion cross-sections with exact 2D loops & beam extrusion |
| [`sheet-bend-tables-kr`](plugins/sheet-bend-tables-kr/) | `SheetBendTableProvider` | Sheet Metal | KS/JIS press-brake air-bending K-factor, bend allowance, bend deduction & V-die tables for SPCC, SUS304 & AL5052 |

External npm / GitHub plugins register under [`registry/`](registry/) conforming to [`registry/registry.schema.json`](registry/registry.schema.json).

## Local Development & Verification

```bash
pnpm install
pnpm type-check
pnpm build        # runs verify:plugins (schema + security scan + bundle + sha384 + headless B-Rep + 3D previews) + Vite build
pnpm preview
```

## Security & Verification Gates (Every PR)

Every PR runs `.github/workflows/verify-plugin-pr.yml` → `scripts/verify-and-build-registry.mjs`:
1. **Manifest Schema Validation** against `registry/registry.schema.json`.
2. **Static Security Scan** blocking `window`, `document`, `localStorage`, `sessionStorage`, `eval`, `new Function`, `node:*` imports, and undeclared `fetch()`.
3. **Self-Contained ESM Bundling + `sha384` SRI Hashing** into `site/public/bundles/<id>.mjs`.
4. **Headless B-Rep Execution & Strict `checkBrep`** against real `@barocss/cad` (0 crashes, 0 invalid B-Reps).
5. **Deterministic 3D Preview Rendering** into `site/public/previews/<id>.{svg,png}` via `@barocss/cad-projection`.

## License

MIT — see [`LICENSE`](LICENSE).
