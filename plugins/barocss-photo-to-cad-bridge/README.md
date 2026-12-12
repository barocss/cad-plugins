# BaroCSS Photo-to-CAD Bridge (`barocss-photo-to-cad-bridge`)

Native `@barocss/cad/plugin` v2 (`spiVersion: 2`) plugin bridging real product photographs and external Image-to-3D meshes into watertight parametric `@barocss/cad` B-Rep solids.

## Built-in 100% Offline Mode (`local-profile-reconstruct`)

Works immediately in BaroCSS CAD Studio (`https://cad.barocss.com/?installPlugin=barocss-photo-to-cad-bridge`), Node, and Cloudflare Workers with **zero network calls** and **zero WASM**:

- Reconstructs calibrated engineering solids (`espresso-mug`, `bottle-vessel`, `stepped-housing`, or custom normalized contour arrays) via analytic B-Rep revolve + boolean union.
- Enforces `checkBrep(brep, { strict: true })` before returning geometry.
- Exposes MCP tool **`photo_to_cad_reconstruct`** and unit-free R7.7b parameters (`preset`, `diameter`, `height`, `wallThickness`, `chamferBase`, `addHandle`).

## External Image-to-3D Adapter Configuration

Implement `ImageTo3DAdapter` to connect external Image-to-3D providers and pipe `.glb`/`.stl` output into `@barocss/cad` Mesh-to-CAD conversion. When bundling a custom fork that calls remote APIs directly from the plugin, declare the exact HTTPS origin in `barocss-plugin.json`:

| Provider | Required Exact Permission | Endpoint |
| --- | --- | --- |
| Tripo3D | `catalog:fetch:https://api.tripo3d.ai` | `https://api.tripo3d.ai/v2/openapi/task` |
| Meshy | `catalog:fetch:https://api.meshy.ai` | `https://api.meshy.ai/openapi/v1/image-to-3d` |
| BaroCSS Cloud | `catalog:fetch:https://api.barocss.com` | `https://api.barocss.com/v1/photo-to-cad` |
| Self-Hosted TRELLIS | `catalog:fetch:https://<your-domain>` | `https://<your-domain>/v1/image-to-3d` |
