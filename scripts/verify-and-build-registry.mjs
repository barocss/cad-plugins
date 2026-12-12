#!/usr/bin/env node
/**
 * Automated Verification, Security Audit, Bundling, Preview Rendering & Registry Builder
 * for barocss/cad-plugins (https://cad-plugins.barocss.com/registry.json).
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build as esbuild } from 'esbuild';
import { checkBrep, evaluateCadPart, outputOf } from '@barocss/cad';
import {
  CadPluginRegistry,
  PLUGIN_SPI_VERSION,
  getProfileCatalogProvider,
  getSheetBendTableProvider,
} from '@barocss/cad/plugin';
import { projectBreps, renderPng, renderSvg } from '@barocss/cad-projection';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const PLUGINS_DIR = join(REPO_ROOT, 'plugins');
const REGISTRY_DIR = join(REPO_ROOT, 'registry');
const SCHEMA_PATH = join(REGISTRY_DIR, 'registry.schema.json');
const SITE_PUBLIC_DIR = join(REPO_ROOT, 'site/public');
const BUNDLES_DIR = join(SITE_PUBLIC_DIR, 'bundles');
const PREVIEWS_DIR = join(SITE_PUBLIC_DIR, 'previews');

const ALLOWED_CATEGORIES = Object.freeze(new Set(['Features', 'Parts', 'Frames', 'Sheet Metal', 'DFM', 'Drawings']));
const ALLOWED_KINDS = Object.freeze(
  new Set(['feature', 'part-catalog', 'profile-catalog', 'sheet-bend-table', 'dfm-rule-pack', 'drawing-template']),
);
const ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA384_RE = /^sha384-[A-Za-z0-9+/=]{64}$/;
const PERMISSION_RE = /^(brep:read|brep:write|catalog:read|dfm:evaluate|drawing:template|catalog:fetch:https:\/\/[A-Za-z0-9.-]+(?:\/.*)?)$/;

const FORBIDDEN_SECURITY_PATTERNS = Object.freeze([
  Object.freeze({ name: 'window global', re: /\bwindow\b/ }),
  Object.freeze({ name: 'document global', re: /\bdocument\b/ }),
  Object.freeze({ name: 'localStorage', re: /\blocalStorage\b/ }),
  Object.freeze({ name: 'sessionStorage', re: /\bsessionStorage\b/ }),
  Object.freeze({ name: 'eval()', re: /\beval\s*\(/ }),
  Object.freeze({ name: 'new Function()', re: /\bnew\s+Function\s*\(/ }),
  Object.freeze({ name: 'node:* import', re: /['"]node:[a-z0-9_-]+['"]/ }),
]);
const FETCH_CALL_RE = /\bfetch\s*\(/;

function stripCommentsAndStringsForScan(code) {
  // Preserve quotes for node:* import detection while stripping single/multi-line comments
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function scanPluginSecurity(fileLabel, code, permissions) {
  const cleaned = stripCommentsAndStringsForScan(code);
  const violations = [];
  for (const rule of FORBIDDEN_SECURITY_PATTERNS) {
    if (rule.re.test(cleaned)) {
      violations.push(`${fileLabel}: forbidden ${rule.name}`);
    }
  }
  const hasFetchPermission = permissions.some(p => p.startsWith('catalog:fetch:https://'));
  if (FETCH_CALL_RE.test(cleaned) && !hasFetchPermission) {
    violations.push(`${fileLabel}: undeclared fetch() call without catalog:fetch:https://... permission`);
  }
  return violations;
}

function validateManifest(entry, label, schema) {
  const errors = [];
  if (!entry || typeof entry !== 'object') {
    return [`${label}: manifest must be a JSON object`];
  }
  for (const field of schema.required) {
    if (entry[field] === undefined || entry[field] === null || entry[field] === '') {
      errors.push(`${label}: missing required field "${field}"`);
    }
  }
  if (typeof entry.id !== 'string' || !ID_RE.test(entry.id)) {
    errors.push(`${label}: invalid id "${entry.id}"`);
  }
  if (typeof entry.version !== 'string' || !SEMVER_RE.test(entry.version)) {
    errors.push(`${label}: invalid SemVer version "${entry.version}"`);
  }
  if (!ALLOWED_CATEGORIES.has(entry.category)) {
    errors.push(`${label}: invalid category "${entry.category}"`);
  }
  if (entry.kind !== undefined && !ALLOWED_KINDS.has(entry.kind)) {
    errors.push(`${label}: invalid kind "${entry.kind}"`);
  }
  if (!Array.isArray(entry.permissions)) {
    errors.push(`${label}: permissions must be an array`);
  } else {
    for (const perm of entry.permissions) {
      if (typeof perm !== 'string' || !PERMISSION_RE.test(perm)) {
        errors.push(`${label}: invalid permission "${perm}"`);
      }
    }
  }
  if (entry.sha384 !== undefined && (typeof entry.sha384 !== 'string' || !SHA384_RE.test(entry.sha384))) {
    errors.push(`${label}: invalid sha384 SRI hash "${entry.sha384}"`);
  }
  return errors;
}

function computeSha384(bytes) {
  return `sha384-${createHash('sha384').update(bytes).digest('base64')}`;
}

async function verifyAndRenderInRepoPlugin(pluginDir, schema) {
  const manifestPath = join(pluginDir, 'barocss-plugin.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const manifestErrors = validateManifest(manifest, manifestPath, schema);
  if (manifestErrors.length) {
    throw new Error(manifestErrors.join('\n'));
  }

  const entryPath = resolve(pluginDir, manifest.entry || './index.ts');
  if (!existsSync(entryPath)) {
    throw new Error(`${manifest.id}: missing entry file ${entryPath}`);
  }

  // Static security scan on source files
  const sourceText = readFileSync(entryPath, 'utf8');
  const srcViolations = scanPluginSecurity(`${manifest.id}/index.ts`, sourceText, manifest.permissions);
  if (srcViolations.length) {
    throw new Error(`Security scan failed:\n${srcViolations.join('\n')}`);
  }

  // Bundle self-contained ESM into site/public/bundles/<id>.mjs (externalizing @barocss/*)
  const bundlePath = join(BUNDLES_DIR, `${manifest.id}.mjs`);
  await esbuild({
    entryPoints: [entryPath],
    outfile: bundlePath,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2023',
    external: ['@barocss/*'],
    logLevel: 'warning',
  });

  const bundleBytes = readFileSync(bundlePath);
  const bundleText = bundleBytes.toString('utf8');
  const bundleViolations = scanPluginSecurity(`bundles/${manifest.id}.mjs`, bundleText, manifest.permissions);
  if (bundleViolations.length) {
    throw new Error(`Bundle security scan failed:\n${bundleViolations.join('\n')}`);
  }
  const sha384 = computeSha384(bundleBytes);

  // Execute bundled ESM headlessly against real @barocss/cad v0.3.1 SPI v2
  const mod = await import(`${pathToFileURL(bundlePath).href}?t=${Date.now()}`);
  const plugin = mod.default;
  assert.ok(plugin && typeof plugin === 'object', `${manifest.id}: default export plugin missing`);
  assert.equal(plugin.manifest?.spiVersion, PLUGIN_SPI_VERSION, `${manifest.id}: must use native defineCadPlugin SPI v${PLUGIN_SPI_VERSION}`);
  assert.equal(typeof plugin.register, 'function', `${manifest.id}: plugin.register() must be a function`);
  assert.equal(typeof plugin.toMcpToolSchemas, 'function', `${manifest.id}: plugin.toMcpToolSchemas() missing`);

  const dispose = plugin.register();
  assert.equal(typeof dispose, 'function', `${manifest.id}: plugin.register() must return a disposer`);
  assert.equal(CadPluginRegistry.has(manifest.id), true, `${manifest.id}: not registered in CadPluginRegistry`);

  try {
    // Plugin-kind-specific runtime smoke verification
    if (manifest.id === 'barocss-gears-pro') {
      const mcpTools = plugin.toMcpToolSchemas();
      assert.equal(mcpTools.length, 1, 'barocss-gears-pro must expose 1 MCP tool schema');
      assert.equal(mcpTools[0].name, 'gears_pro_create', 'unexpected MCP tool name');
      const snap = evaluateCadPart({
        format: 'barocss-cad-part',
        version: 1,
        units: 'mm',
        parameters: {},
        features: [
          {
            id: 'g1',
            kind: 'gears-pro-spur',
            teeth: 16,
            moduleMm: 2,
            faceWidthMm: 10,
            boreDiameterMm: 10,
            gearType: 'spur',
          },
        ],
      });
      const gearBrep = outputOf(snap, 'g1').brep;
      const audit = checkBrep(gearBrep, { strict: true });
      assert.equal(audit.valid, true, 'barocss-gears-pro generated invalid B-Rep');
    } else if (manifest.id === 'aluminum-8020-profiles') {
      const provider = getProfileCatalogProvider('aluminum-8020-profiles');
      assert.ok(provider, 'aluminum-8020-profiles not registered via ProfileCatalogProvider');
      const profiles = await provider.listProfiles({ family: 't-slot' });
      assert.ok(profiles.length >= 4, 'aluminum-8020-profiles must expose >= 4 T-slot profiles');
      assert.ok(await provider.getProfile('t-slot-4040'), 't-slot-4040 missing');
    } else if (manifest.id === 'sheet-bend-tables-kr') {
      const provider = getSheetBendTableProvider('sheet-bend-tables-kr');
      assert.ok(provider, 'sheet-bend-tables-kr not registered via SheetBendTableProvider');
      for (const material of ['SPCC', 'SUS304', 'AL5052']) {
        const res = await provider.lookupBendAllowance({
          material,
          thicknessMm: 2.0,
          innerRadiusMm: 2.0,
          bendAngleDeg: 90,
        });
        assert.ok(res && res.kFactor > 0.3 && res.bendDeductionMm > 0, `Invalid bend lookup for ${material}`);
      }
    }

    // Generate real 3D isometric preview SVG + PNG via @barocss/cad-projection
    assert.equal(typeof mod.createPreviewBrep, 'function', `${manifest.id}: createPreviewBrep() is required`);
    const previewBrep = mod.createPreviewBrep();
    const previewAudit = checkBrep(previewBrep, { strict: true });
    assert.equal(previewAudit.valid, true, `${manifest.id}: preview B-Rep failed strict checkBrep`);

    const doc = projectBreps([previewBrep], ['iso'], { hidden: true });
    const rawSvg = renderSvg(doc, { width: 640, height: 420, hidden: true });
    // Strip opaque white canvas rect so SVG wireframes render natively over dark/light CAD blueprint grids
    const svg = rawSvg.replace(/<rect width="100%" height="100%" fill="white"\s*\/>/, '');
    const png = await renderPng(doc, { width: 640, height: 420, hidden: true });
    assert.match(svg, /<svg[\s>]/, `${manifest.id}: invalid SVG preview`);
    assert.ok(png.byteLength > 500, `${manifest.id}: PNG preview unexpectedly small`);

    writeFileSync(join(PREVIEWS_DIR, `${manifest.id}.svg`), svg, 'utf8');
    writeFileSync(join(PREVIEWS_DIR, `${manifest.id}.png`), png);
  } finally {
    dispose();
    assert.equal(CadPluginRegistry.has(manifest.id), false, `${manifest.id}: disposer failed to unregister plugin`);
  }

  return {
    ...manifest,
    source: 'in-repo',
    entryUrl: `./bundles/${manifest.id}.mjs`,
    cdnEntryUrl: `https://cad-plugins.barocss.com/bundles/${manifest.id}.mjs`,
    sha384,
    bundleBytes: bundleBytes.byteLength,
    screenshots: [`./previews/${manifest.id}.svg`, `./previews/${manifest.id}.png`],
    verified: true,
  };
}

async function main() {
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
  mkdirSync(BUNDLES_DIR, { recursive: true });
  mkdirSync(PREVIEWS_DIR, { recursive: true });
  copyFileSync(SCHEMA_PATH, join(SITE_PUBLIC_DIR, 'registry.schema.json'));

  const entries = [];
  const seenIds = new Set();

  // 1. Verify, security-scan, bundle, execute, and render every in-repo plugin
  const pluginDirs = readdirSync(PLUGINS_DIR)
    .sort()
    .map(name => join(PLUGINS_DIR, name))
    .filter(p => statSync(p).isDirectory() && existsSync(join(p, 'barocss-plugin.json')));

  for (const dir of pluginDirs) {
    const built = await verifyAndRenderInRepoPlugin(dir, schema);
    if (seenIds.has(built.id)) throw new Error(`Duplicate plugin id "${built.id}"`);
    seenIds.add(built.id);
    entries.push(built);
  }

  // 2. Validate and merge external catalog manifests under registry/*.json
  const registryFiles = readdirSync(REGISTRY_DIR)
    .sort()
    .filter(name => name.endsWith('.json') && name !== 'registry.schema.json');

  for (const file of registryFiles) {
    const filePath = join(REGISTRY_DIR, file);
    const catalog = JSON.parse(readFileSync(filePath, 'utf8'));
    assert.ok(Array.isArray(catalog.plugins), `${file}: expected "plugins" array`);
    for (const ext of catalog.plugins) {
      const errs = validateManifest(ext, `${file}:${ext?.id ?? 'unknown'}`, schema);
      if (errs.length) throw new Error(errs.join('\n'));
      if (seenIds.has(ext.id)) throw new Error(`Duplicate plugin id "${ext.id}" in ${file}`);
      seenIds.add(ext.id);
      entries.push({ ...ext, source: 'external' });
    }
  }

  const registryPayload = {
    schemaVersion: 2,
    registryUrl: 'https://cad-plugins.barocss.com/registry.json',
    studioBaseUrl: 'https://cad.barocss.com/',
    generatedAt: new Date().toISOString(),
    pluginCount: entries.length,
    plugins: entries,
  };

  writeFileSync(join(SITE_PUBLIC_DIR, 'registry.json'), `${JSON.stringify(registryPayload, null, 2)}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        inRepoPlugins: entries.filter(e => e.source === 'in-repo').map(e => ({
          id: e.id,
          bundleBytes: e.bundleBytes,
          sha384: `${e.sha384.slice(0, 20)}...`,
        })),
        externalPlugins: entries.filter(e => e.source === 'external').map(e => e.id),
        totalPlugins: entries.length,
      },
      null,
      2,
    ),
  );
}

await main();
