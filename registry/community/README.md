# Community Plugin Manifests (`registry/community/<id>.json`)

Each community plugin lives in its own single JSON file named `<plugin-id>.json` so concurrent Pull Requests never conflict.

## Zero-Clone Submission (Recommended)

Use the **[Submit Plugin Issue Form](https://github.com/barocss/cad-plugins/issues/new?template=submit-plugin.yml)** — our automated workflow fetches your `.mjs` bundle, verifies its `sha384` SRI hash and B-Rep validity inside an isolated worker (`env: {}`, `5s` timeout), and opens the PR for you.

## Manual PR Format (`registry/community/<id>.json`)

```json
{
  "spiVersion": 2,
  "id": "acme-bracket-pro",
  "name": "ACME Bracket Pro",
  "version": "1.0.0",
  "description": "Parametric gusseted L-bracket generator for @barocss/cad/plugin v2.",
  "author": "ACME Engineering",
  "license": "MIT",
  "repo": "https://github.com/acme/barocss-plugin-bracket",
  "entryUrl": "https://github.com/acme/barocss-plugin-bracket/releases/download/v1.0.0/plugin.mjs",
  "sha384": "sha384-<64-char-base64-sri>",
  "sdkRange": "^0.3.1",
  "category": "Features",
  "kind": "feature",
  "runtime": "esm",
  "permissions": ["brep:read", "brep:write"],
  "verified": false
}
```
