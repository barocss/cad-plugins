## Plugin Submission Summary

- **Plugin ID**: `your-plugin-id`
- **Submission Type**:
  - [ ] In-repo plugin (`plugins/<id>/`)
  - [ ] External manifest (`registry/<catalog>.json`)
- **Category**: `Features` | `Parts` | `Frames` | `Sheet Metal` | `DFM` | `Drawings`
- **License**: `MIT` | `Apache-2.0` | `BSD-2-Clause` | `BSD-3-Clause` | `ISC`
- **Declared Permissions**: (e.g. `brep:read`, `brep:write`, `catalog:read`)

## Security & Quality Checklist

- [ ] Pure TypeScript/ESM (zero WASM, zero `node:*` imports)
- [ ] No forbidden globals (`window`, `document`, `localStorage`, `sessionStorage`, `eval`, `new Function`)
- [ ] Any `fetch()` call declares an exact `catalog:fetch:https://<domain>` permission (no `*` wildcards)
- [ ] In-repo bundle is `<= 250 KB` and passes `createPreviewBrep()` strict `checkBrep`
- [ ] External manifests include exact `https://` URLs and a verified `sha384-...` SRI hash
- [ ] Community submissions do **not** self-assign `"verified": true` (maintainer-only)
- [ ] Ran `pnpm type-check && pnpm verify:plugins && pnpm build:site` locally with 0 errors
