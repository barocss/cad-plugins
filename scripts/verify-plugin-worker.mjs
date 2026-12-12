#!/usr/bin/env node
/**
 * Isolated child-process plugin verifier for barocss/cad-plugins.
 *
 * Spawned with `env: {}` and a strict 5s timeout by `verify-and-build-registry.mjs`
 * so untrusted PR/external plugin code NEVER runs inside the main CI process.
 *
 * Reads JSON `{ id, bundlePath }` on stdin and writes JSON audit + SVG/PNG preview to stdout.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { checkBrep, evaluateCadPart, outputOf } from '@barocss/cad';
import {
  CadPluginRegistry,
  PLUGIN_SPI_VERSION,
  getDfmRulePack,
  getPartCatalogProvider,
  getProfileCatalogProvider,
  getSheetBendTableProvider,
} from '@barocss/cad/plugin';
import { projectBreps, renderPng, renderSvg } from '@barocss/cad-projection';

function defaultValueForParam(schema) {
  if (!schema || typeof schema !== 'object') return undefined;
  switch (schema.kind) {
    case 'length':
      return schema.defaultMm;
    case 'angle':
      return schema.defaultDeg;
    case 'integer':
    case 'number':
    case 'boolean':
    case 'enum':
    case 'string':
      return schema.default;
    default:
      return undefined;
  }
}

function buildDefaultOperationParams(paramsRecord) {
  const out = {};
  let hasRequiredSelection = false;
  if (!paramsRecord || typeof paramsRecord !== 'object') {
    return { values: out, hasRequiredSelection };
  }
  for (const [key, spec] of Object.entries(paramsRecord)) {
    if (spec?.kind === 'selection') {
      if (spec.required !== false && (spec.minCount ?? 1) > 0) {
        hasRequiredSelection = true;
      }
      continue;
    }
    const val = defaultValueForParam(spec);
    if (val !== undefined) out[key] = val;
  }
  return { values: out, hasRequiredSelection };
}

async function run() {
  const rawInput = readFileSync(0, 'utf8');
  const { id, bundlePath } = JSON.parse(rawInput);
  assert.equal(typeof id, 'string', 'worker input missing plugin id');
  assert.equal(typeof bundlePath, 'string', 'worker input missing bundlePath');

  const mod = await import(`${pathToFileURL(bundlePath).href}?t=${Date.now()}`);
  const plugin = mod.default;
  assert.ok(plugin && typeof plugin === 'object', `${id}: default export plugin missing`);
  assert.equal(
    plugin.manifest?.spiVersion,
    PLUGIN_SPI_VERSION,
    `${id}: must use native defineCadPlugin SPI v${PLUGIN_SPI_VERSION}`,
  );
  assert.equal(plugin.manifest?.id, id, `${id}: manifest.id mismatch ("${plugin.manifest?.id}")`);
  assert.equal(typeof plugin.register, 'function', `${id}: plugin.register() must be a function`);
  assert.equal(typeof plugin.toMcpToolSchemas, 'function', `${id}: plugin.toMcpToolSchemas() missing`);

  const dispose = plugin.register();
  assert.equal(typeof dispose, 'function', `${id}: plugin.register() must return a disposer`);
  assert.equal(CadPluginRegistry.has(id), true, `${id}: not registered in CadPluginRegistry`);

  const verifiedOperations = [];
  const verifiedCatalogs = [];

  try {
    // 1. Generic operation verification (run every declared operation with schema defaults + strict checkBrep)
    const operations = Array.isArray(plugin.operations) ? plugin.operations : [];
    const mcpSchemas = plugin.toMcpToolSchemas();
    for (const op of operations) {
      if (op.mcp) {
        const match = mcpSchemas.find(t => t.operationKind === op.kind && t.name === op.mcp.toolName);
        assert.ok(match, `${id}: operation "${op.kind}" missing MCP tool schema "${op.mcp.toolName}"`);
      }
      const { values, hasRequiredSelection } = buildDefaultOperationParams(op.params);
      if (typeof plugin.validateParams === 'function') {
        const validated = plugin.validateParams(op.kind, values);
        if (!hasRequiredSelection) {
          assert.equal(
            validated.ok,
            true,
            `${id}: default params failed validateParams for "${op.kind}": ${validated.ok ? '' : validated.errors.join('; ')}`,
          );
        }
      }
      if (!hasRequiredSelection) {
        const snap = evaluateCadPart({
          format: 'barocss-cad-part',
          version: 1,
          units: 'mm',
          parameters: {},
          features: [{ id: 'smoke_op', kind: op.kind, ...values }],
        });
        const out = outputOf(snap, 'smoke_op');
        assert.ok(out?.brep, `${id}: operation "${op.kind}" produced no B-Rep output`);
        const audit = checkBrep(out.brep, { strict: true });
        assert.equal(audit.valid, true, `${id}: operation "${op.kind}" failed strict checkBrep`);
      }
      verifiedOperations.push(op.kind);
    }

    // 2. Generic External Catalog Provider & DFM Rule Pack verification
    for (const catalog of Array.isArray(plugin.profileCatalogs) ? plugin.profileCatalogs : []) {
      const provider = getProfileCatalogProvider(catalog.id);
      assert.ok(provider, `${id}: profileCatalog "${catalog.id}" not registered`);
      const profiles = await provider.listProfiles();
      assert.ok(Array.isArray(profiles) && profiles.length >= 1, `${id}: profileCatalog "${catalog.id}" returned 0 profiles`);
      const first = await provider.getProfile(profiles[0].id);
      assert.ok(first, `${id}: profileCatalog "${catalog.id}" getProfile("${profiles[0].id}") returned null`);
      verifiedCatalogs.push(`profile:${catalog.id}(${profiles.length})`);
    }

    for (const table of Array.isArray(plugin.sheetBendTables) ? plugin.sheetBendTables : []) {
      const provider = getSheetBendTableProvider(table.id);
      assert.ok(provider, `${id}: sheetBendTable "${table.id}" not registered`);
      const materials = Array.isArray(provider.materials) && provider.materials.length ? provider.materials : ['SPCC'];
      for (const material of materials.slice(0, 3)) {
        const res = await provider.lookupBendAllowance({
          material,
          thicknessMm: 2.0,
          innerRadiusMm: 2.0,
          bendAngleDeg: 90,
        });
        assert.ok(
          res && typeof res.kFactor === 'number' && res.kFactor > 0 && res.bendDeductionMm > 0,
          `${id}: sheetBendTable "${table.id}" invalid bend lookup for "${material}"`,
        );
      }
      verifiedCatalogs.push(`sheet-bend:${table.id}(${materials.length})`);
    }

    for (const partCatalog of Array.isArray(plugin.partCatalogs) ? plugin.partCatalogs : []) {
      const provider = getPartCatalogProvider(partCatalog.id);
      assert.ok(provider, `${id}: partCatalog "${partCatalog.id}" not registered`);
      const items = await provider.search('');
      assert.ok(Array.isArray(items), `${id}: partCatalog "${partCatalog.id}" search() must return an array`);
      verifiedCatalogs.push(`part:${partCatalog.id}(${items.length})`);
    }

    for (const pack of Array.isArray(plugin.dfmRulePacks) ? plugin.dfmRulePacks : []) {
      const registered = getDfmRulePack(pack.id);
      assert.ok(registered, `${id}: dfmRulePack "${pack.id}" not registered`);
      verifiedCatalogs.push(`dfm:${pack.id}`);
    }

    // 3. Preview B-Rep strict validation & isometric SVG/PNG rendering
    assert.equal(typeof mod.createPreviewBrep, 'function', `${id}: createPreviewBrep() export is required`);
    const previewBrep = mod.createPreviewBrep();
    const previewAudit = checkBrep(previewBrep, { strict: true });
    assert.equal(previewAudit.valid, true, `${id}: preview B-Rep failed strict checkBrep`);

    const doc = projectBreps([previewBrep], ['iso'], { hidden: true });
    const rawSvg = renderSvg(doc, { width: 640, height: 420, hidden: true });
    // Transparent canvas + thickened 2.2px primary visible edges so 64x64 thumbnails stay razor-sharp
    const svg = rawSvg
      .replace(/<rect width="100%" height="100%" fill="white"\s*\/>/, '')
      .replace(/stroke-width="1\.6"/g, 'stroke-width="2.2"');
    const png = await renderPng(doc, { width: 640, height: 420, hidden: true });
    assert.match(svg, /<svg[\s>]/, `${id}: invalid SVG preview`);
    assert.ok(png.byteLength > 500, `${id}: PNG preview unexpectedly small`);

    process.stdout.write(
      JSON.stringify({
        ok: true,
        id,
        spiVersion: plugin.manifest.spiVersion,
        verifiedOperations,
        verifiedCatalogs,
        mcpTools: mcpSchemas.map(t => t.name),
        svg,
        pngBase64: Buffer.from(png).toString('base64'),
      }),
    );
  } finally {
    dispose();
    assert.equal(CadPluginRegistry.has(id), false, `${id}: disposer failed to unregister plugin`);
  }
}

run().catch(err => {
  process.stderr.write(`${err instanceof Error ? err.stack || err.message : String(err)}\n`);
  process.exit(1);
});
