#!/usr/bin/env node
/**
 * Automated Verification, Security Audit, Isolated Execution, Preview Rendering & Registry Builder
 * for barocss/cad-plugins (https://cad-plugins.barocss.com/registry.json).
 *
 * Security invariants:
 * - Untrusted plugin ESM bundles NEVER execute in the main CI process; every ESM plugin runs in
 *   an isolated child process (`env: {}`, `5s` timeout) via `verify-plugin-worker.mjs`.
 * - External ESM manifests (`runtime: "esm"` or `.mjs` `entryUrl`) are fetched, verified against
 *   exact `sha384` bytes, size-capped (`<= 250 KB`), statically scanned, executed in isolation,
 *   and rendered into deterministic isometric previews.
 * - Community plugins live 1-plugin-per-file in `registry/community/<id>.json` (zero PR conflicts)
 *   and always receive `verified: false, trust: "community"`. Only IDs in `OFFICIAL_PLUGIN_IDS`
 *   receive `verified: true, trust: "official"`.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build as esbuild } from 'esbuild';
import { renderOfficialExternalPreviews } from './render-official-external-previews.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const WORKER_PATH = resolve(import.meta.dirname, 'verify-plugin-worker.mjs');
const PLUGINS_DIR = join(REPO_ROOT, 'plugins');
const REGISTRY_DIR = join(REPO_ROOT, 'registry');
const COMMUNITY_REGISTRY_DIR = join(REGISTRY_DIR, 'community');
const SCHEMA_PATH = join(REGISTRY_DIR, 'registry.schema.json');
const SITE_PUBLIC_DIR = join(REPO_ROOT, 'site/public');
const BUNDLES_DIR = join(SITE_PUBLIC_DIR, 'bundles');
const PREVIEWS_DIR = join(SITE_PUBLIC_DIR, 'previews');

const MAX_BUNDLE_BYTES = 250 * 1024;
const ISOLATED_TIMEOUT_MS = 5_000;
const REMOTE_FETCH_TIMEOUT_MS = 10_000;
const OFFICIAL_CATALOG_FILE = 'barocss-official-catalog.json';

/** Explicit maintainer-curated allowlist of Official BaroCSS plugins. */
const OFFICIAL_PLUGIN_IDS = Object.freeze(
  new Set([
    'aluminum-8020-profiles',
    'barocss-gears-pro',
    'barocss-photo-to-cad-bridge',
    'barocss-surface-continuity-inspector',
    'sheet-bend-tables-kr',
    'barocss-iso-fasteners-catalog',
    'barocss-dfm-cnc-aerospace',
    'barocss-iso-a3-drawing-kit',
  ]),
);

const ALLOWED_LICENSES = Object.freeze(new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC']));
const ALLOWED_CATEGORIES = Object.freeze(new Set(['Features', 'Parts', 'Frames', 'Sheet Metal', 'DFM', 'Drawings']));
const ALLOWED_KINDS = Object.freeze(
  new Set(['feature', 'part-catalog', 'profile-catalog', 'sheet-bend-table', 'dfm-rule-pack', 'drawing-template']),
);
const ALLOWED_RUNTIMES = Object.freeze(new Set(['esm', 'npm-package']));
const ALLOWED_TARGETS = Object.freeze(new Set(['universal', 'studio']));
const ALLOWED_STUDIO_UI_SLOTS = Object.freeze(new Set(['right-drawer', 'bottom-panel', 'modal']));
const ALLOWED_STUDIO_UI_CAPS = Object.freeze(
  new Set(['selection:read', 'mesh:import', 'feature:insert', 'document:export']),
);
const UNSAFE_URI_SCHEME_RE = /^\s*(?:javascript|data|vbscript):/i;
const ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA384_RE = /^sha384-[A-Za-z0-9+/=]{64}$/;
const EXACT_HTTPS_URL_RE =
  /^https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)(?:\/[^\s*]*)?$/i;
const IPV4_HOST_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const SIMPLE_PERMISSION_SET = Object.freeze(
  new Set(['brep:read', 'brep:write', 'catalog:read', 'dfm:evaluate', 'drawing:template']),
);

const FORBIDDEN_SECURITY_PATTERNS = Object.freeze([
  Object.freeze({ name: 'window global', re: /\bwindow\b/ }),
  Object.freeze({ name: 'document global', re: /\bdocument\b/ }),
  Object.freeze({ name: 'localStorage', re: /\blocalStorage\b/ }),
  Object.freeze({ name: 'sessionStorage', re: /\bsessionStorage\b/ }),
  Object.freeze({ name: 'process global', re: /\bprocess\b/ }),
  Object.freeze({ name: 'eval()', re: /\beval\s*\(/ }),
  Object.freeze({ name: 'new Function()', re: /\bnew\s+Function\s*\(/ }),
  Object.freeze({ name: 'node:* import', re: /['"]node:[a-z0-9_-]+['"]/ }),
]);
const FETCH_CALL_RE = /\bfetch\s*\(/;

function stripCommentsForScan(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function scanPluginSecurity(fileLabel, code, permissions) {
  const cleaned = stripCommentsForScan(code);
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

function isValidExactHttpsUrl(url) {
  if (typeof url !== 'string' || url.includes('*')) return false;
  const match = EXACT_HTTPS_URL_RE.exec(url);
  if (!match) return false;
  const host = match[1].toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || IPV4_HOST_RE.test(host)) return false;
  return true;
}

function isValidPermission(perm) {
  if (typeof perm !== 'string') return false;
  if (SIMPLE_PERMISSION_SET.has(perm)) return true;
  if (perm.startsWith('catalog:fetch:')) {
    return isValidExactHttpsUrl(perm.slice('catalog:fetch:'.length));
  }
  return false;
}

function validateManifest(entry, label, schema, options = {}) {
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
  if (typeof entry.license !== 'string' || !ALLOWED_LICENSES.has(entry.license)) {
    errors.push(`${label}: unsupported license "${entry.license}" (allowed: ${[...ALLOWED_LICENSES].join(', ')})`);
  }
  if (!ALLOWED_CATEGORIES.has(entry.category)) {
    errors.push(`${label}: invalid category "${entry.category}"`);
  }
  if (entry.kind !== undefined && !ALLOWED_KINDS.has(entry.kind)) {
    errors.push(`${label}: invalid kind "${entry.kind}"`);
  }
  if (entry.runtime !== undefined && !ALLOWED_RUNTIMES.has(entry.runtime)) {
    errors.push(`${label}: invalid runtime "${entry.runtime}" (allowed: esm, npm-package)`);
  }
  if (entry.target !== undefined && !ALLOWED_TARGETS.has(entry.target)) {
    errors.push(`${label}: invalid target "${entry.target}" (allowed: universal, studio)`);
  }
  if (entry.studioUi !== undefined) {
    const ui = entry.studioUi;
    if (!ui || typeof ui !== 'object') {
      errors.push(`${label}: studioUi must be an object`);
    } else {
      if (typeof ui.panelId !== 'string' || !ID_RE.test(ui.panelId)) {
        errors.push(`${label}: studioUi.panelId invalid ("${ui.panelId}")`);
      }
      if (typeof ui.title !== 'string' || ui.title.trim().length < 1 || ui.title.length > 80) {
        errors.push(`${label}: studioUi.title must be 1..80 chars`);
      }
      if (!ALLOWED_STUDIO_UI_SLOTS.has(ui.slot)) {
        errors.push(`${label}: studioUi.slot invalid ("${ui.slot}")`);
      }
      if (!Array.isArray(ui.capabilities)) {
        errors.push(`${label}: studioUi.capabilities must be an array`);
      } else {
        for (const cap of ui.capabilities) {
          if (!ALLOWED_STUDIO_UI_CAPS.has(cap)) {
            errors.push(`${label}: studioUi.capabilities contains unknown capability "${cap}"`);
          }
        }
      }
      if (ui.iframeEntry !== undefined) {
        if (typeof ui.iframeEntry !== 'string' || ui.iframeEntry.trim().length === 0 || UNSAFE_URI_SCHEME_RE.test(ui.iframeEntry)) {
          errors.push(`${label}: studioUi.iframeEntry rejected (unsafe or empty URI)`);
        } else if (ui.iframeEntry.includes('://') && !isValidExactHttpsUrl(ui.iframeEntry)) {
          errors.push(`${label}: studioUi.iframeEntry remote URL must be exact https://`);
        }
      }
    }
  }
  if (!Array.isArray(entry.permissions)) {
    errors.push(`${label}: permissions must be an array`);
  } else {
    for (const perm of entry.permissions) {
      if (!isValidPermission(perm)) {
        errors.push(`${label}: invalid permission "${perm}" (catalog:fetch:* must use an exact HTTPS domain with no wildcards)`);
      }
    }
  }
  if (entry.repo !== undefined && !isValidExactHttpsUrl(entry.repo)) {
    errors.push(`${label}: repo must be a valid https:// URL`);
  }
  if (entry.sha384 !== undefined && (typeof entry.sha384 !== 'string' || !SHA384_RE.test(entry.sha384))) {
    errors.push(`${label}: invalid sha384 SRI hash "${entry.sha384}"`);
  }
  if (options.external) {
    if (!isValidExactHttpsUrl(entry.entryUrl)) {
      errors.push(`${label}: external manifest entryUrl must be a valid https:// URL`);
    }
    if (entry.cdnEntryUrl !== undefined && !isValidExactHttpsUrl(entry.cdnEntryUrl)) {
      errors.push(`${label}: external manifest cdnEntryUrl must be a valid https:// URL`);
    }
    if (typeof entry.sha384 !== 'string' || !SHA384_RE.test(entry.sha384)) {
      errors.push(`${label}: external manifest requires a valid sha384-... SRI hash`);
    }
    if (entry.verified === true && !options.allowVerified) {
      errors.push(`${label}: verified: true is maintainer-only (allowed only for official plugins)`);
    }
  }
  return errors;
}

function computeSha384(bytes) {
  return `sha384-${createHash('sha384').update(bytes).digest('base64')}`;
}

function resolveTrust(id, allowOfficial) {
  const isOfficial = allowOfficial && OFFICIAL_PLUGIN_IDS.has(id);
  return {
    verified: isOfficial,
    trust: isOfficial ? 'official' : 'community',
  };
}

/**
 * Execute an ESM plugin bundle inside an isolated Node child process (`env: {}`, 5s timeout).
 * Never imports untrusted code into the parent CI process.
 */
function runIsolatedPluginWorker(id, bundlePath) {
  const res = spawnSync(process.execPath, [WORKER_PATH], {
    cwd: REPO_ROOT,
    input: JSON.stringify({ id, bundlePath }),
    env: {},
    timeout: ISOLATED_TIMEOUT_MS,
    maxBuffer: 12 * 1024 * 1024,
    encoding: 'utf8',
  });
  if (res.error) {
    throw new Error(`${id}: isolated worker failed (${res.error.message})`);
  }
  if (res.signal) {
    throw new Error(`${id}: isolated worker terminated by signal ${res.signal} (timeout ${ISOLATED_TIMEOUT_MS}ms)`);
  }
  if (res.status !== 0) {
    throw new Error(`${id}: isolated verification failed (exit ${res.status}):\n${(res.stderr || res.stdout || '').trim()}`);
  }
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.ok, true, `${id}: isolated worker returned ok !== true`);
  return parsed;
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

  const sourceText = readFileSync(entryPath, 'utf8');
  const srcViolations = scanPluginSecurity(`${manifest.id}/index.ts`, sourceText, manifest.permissions);
  if (srcViolations.length) {
    throw new Error(`Security scan failed:\n${srcViolations.join('\n')}`);
  }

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
  if (bundleBytes.byteLength > MAX_BUNDLE_BYTES) {
    throw new Error(
      `${manifest.id}: bundle size ${(bundleBytes.byteLength / 1024).toFixed(1)} KB exceeds ${(MAX_BUNDLE_BYTES / 1024).toFixed(0)} KB ceiling`,
    );
  }
  const bundleText = bundleBytes.toString('utf8');
  const bundleViolations = scanPluginSecurity(`bundles/${manifest.id}.mjs`, bundleText, manifest.permissions);
  if (bundleViolations.length) {
    throw new Error(`Bundle security scan failed:\n${bundleViolations.join('\n')}`);
  }
  const sha384 = computeSha384(bundleBytes);

  const workerResult = runIsolatedPluginWorker(manifest.id, bundlePath);
  writeFileSync(join(PREVIEWS_DIR, `${manifest.id}.svg`), workerResult.svg, 'utf8');
  writeFileSync(join(PREVIEWS_DIR, `${manifest.id}.png`), Buffer.from(workerResult.pngBase64, 'base64'));

  // Optional sandboxed Studio UI iframe HTML (`panel.html` -> `site/public/bundles/<id>.html`)
  const panelHtmlPath = join(pluginDir, 'panel.html');
  if (existsSync(panelHtmlPath)) {
    const htmlText = readFileSync(panelHtmlPath, 'utf8');
    if (/<script\b[^>]*\bsrc\s*=/i.test(htmlText)) {
      throw new Error(`${manifest.id}/panel.html: external <script src=...> tags are forbidden in sandboxed Studio panels`);
    }
    if (/\beval\s*\(|\bnew\s+Function\s*\(|javascript:/i.test(htmlText)) {
      throw new Error(`${manifest.id}/panel.html: eval(), new Function(), and javascript: URIs are forbidden`);
    }
    copyFileSync(panelHtmlPath, join(BUNDLES_DIR, `${manifest.id}.html`));
  }

  const trustFields = resolveTrust(manifest.id, true);
  return {
    ...manifest,
    target: manifest.target ?? 'universal',
    source: 'in-repo',
    runtime: 'esm',
    entryUrl: `./bundles/${manifest.id}.mjs`,
    cdnEntryUrl: `https://cad-plugins.barocss.com/bundles/${manifest.id}.mjs`,
    sha384,
    bundleBytes: bundleBytes.byteLength,
    screenshots: [`./previews/${manifest.id}.svg`, `./previews/${manifest.id}.png`],
    ...trustFields,
    _audit: workerResult,
  };
}

function isRemoteEsmEntry(ext) {
  if (ext.runtime === 'esm') return true;
  if (ext.runtime === 'npm-package') return false;
  return typeof ext.entryUrl === 'string' && /\.m?js(?:[?#].*)?$/i.test(ext.entryUrl);
}

async function verifyRemoteEsmExternalPlugin(ext, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REMOTE_FETCH_TIMEOUT_MS);
  let bytes;
  try {
    const resp = await fetch(ext.entryUrl, { signal: controller.signal, redirect: 'follow' });
    if (!resp.ok) {
      throw new Error(`${label}: failed to fetch remote ESM bundle (${resp.status} ${resp.statusText}): ${ext.entryUrl}`);
    }
    bytes = Buffer.from(await resp.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }

  if (bytes.byteLength === 0) {
    throw new Error(`${label}: remote ESM bundle is empty`);
  }
  if (bytes.byteLength > MAX_BUNDLE_BYTES) {
    throw new Error(
      `${label}: remote ESM bundle ${(bytes.byteLength / 1024).toFixed(1)} KB exceeds ${(MAX_BUNDLE_BYTES / 1024).toFixed(0)} KB ceiling`,
    );
  }

  const actualSha384 = computeSha384(bytes);
  if (actualSha384 !== ext.sha384) {
    throw new Error(
      `${label}: remote ESM sha384 mismatch!\n  expected: ${ext.sha384}\n  actual:   ${actualSha384}`,
    );
  }

  const code = bytes.toString('utf8');
  const violations = scanPluginSecurity(`${label} (${ext.entryUrl})`, code, ext.permissions);
  if (violations.length) {
    throw new Error(`Remote bundle security scan failed:\n${violations.join('\n')}`);
  }

  const tempDir = mkdtempSync(join(tmpdir(), 'barocss-remote-plugin-'));
  const tempBundlePath = join(tempDir, `${ext.id}.mjs`);
  try {
    writeFileSync(tempBundlePath, bytes);
    const workerResult = runIsolatedPluginWorker(ext.id, tempBundlePath);
    writeFileSync(join(PREVIEWS_DIR, `${ext.id}.svg`), workerResult.svg, 'utf8');
    writeFileSync(join(PREVIEWS_DIR, `${ext.id}.png`), Buffer.from(workerResult.pngBase64, 'base64'));
    return {
      bundleBytes: bytes.byteLength,
      screenshots: [`./previews/${ext.id}.svg`, `./previews/${ext.id}.png`],
      workerResult,
    };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function writeStepSummary(entries) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  const rows = entries.map(entry => {
    const sizeCell = entry.bundleBytes !== undefined ? `${(entry.bundleBytes / 1024).toFixed(1)} KB` : 'npm tarball';
    const sriCell = entry.sha384 ? `\`${entry.sha384.slice(0, 19)}…\`` : '—';
    const permsCell = entry.permissions.map(p => `\`${p}\``).join(', ');
    const trustCell = entry.trust === 'official' ? '✅ Official' : 'Community';
    const runtimeCell = entry.runtime === 'esm' ? '`esm`' : '`npm-package`';
    const auditCell =
      entry.runtime === 'esm'
        ? '✅ Isolated (`env:{}` 5s) + SPI v2 + strict `checkBrep` + Sandbox'
        : '✅ Schema + HTTPS + SRI';
    return `| \`${entry.id}\` | ${entry.category} | ${runtimeCell} | ${permsCell} | ${sizeCell} | ${sriCell} | ${trustCell} | ${auditCell} |`;
  });
  const md = [
    '## Plugin Security & B-Rep Audit Summary',
    '',
    `Verified **${entries.length}** plugins (isolated child-process execution \`env: {}\` / \`5s\` timeout, bundle ceiling \`<= ${(MAX_BUNDLE_BYTES / 1024).toFixed(0)} KB\`, exact-domain HTTPS fetch policy, zero forbidden globals, zero \`node:*\` imports).`,
    '',
    '| Plugin ID | Category | Runtime | Permissions | Bundle | SHA-384 SRI | Trust | Audit |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
  appendFileSync(summaryPath, md, 'utf8');
}

async function main() {
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
  mkdirSync(BUNDLES_DIR, { recursive: true });
  mkdirSync(PREVIEWS_DIR, { recursive: true });
  copyFileSync(SCHEMA_PATH, join(SITE_PUBLIC_DIR, 'registry.schema.json'));
  await renderOfficialExternalPreviews(PREVIEWS_DIR);

  const entries = [];
  const seenIds = new Set();

  // 1. Verify, security-scan, bundle, isolated-execute, and render every in-repo plugin
  const pluginDirs = readdirSync(PLUGINS_DIR)
    .sort()
    .map(name => join(PLUGINS_DIR, name))
    .filter(p => statSync(p).isDirectory() && existsSync(join(p, 'barocss-plugin.json')));

  for (const dir of pluginDirs) {
    const built = await verifyAndRenderInRepoPlugin(dir, schema);
    if (seenIds.has(built.id)) throw new Error(`Duplicate plugin id "${built.id}"`);
    seenIds.add(built.id);
    const { _audit, ...publicEntry } = built;
    entries.push(publicEntry);
  }

  // 2. Validate and merge maintainer official catalog(s) under registry/*.json
  const registryFiles = readdirSync(REGISTRY_DIR)
    .sort()
    .filter(name => name.endsWith('.json') && name !== 'registry.schema.json');

  for (const file of registryFiles) {
    const filePath = join(REGISTRY_DIR, file);
    const catalog = JSON.parse(readFileSync(filePath, 'utf8'));
    assert.ok(Array.isArray(catalog.plugins), `${file}: expected "plugins" array`);
    const isOfficialFile = file === OFFICIAL_CATALOG_FILE;
    for (const ext of catalog.plugins) {
      const label = `${file}:${ext?.id ?? 'unknown'}`;
      const allowVerified = isOfficialFile && OFFICIAL_PLUGIN_IDS.has(ext?.id);
      const errs = validateManifest(ext, label, schema, { external: true, allowVerified });
      if (errs.length) throw new Error(errs.join('\n'));
      if (seenIds.has(ext.id)) throw new Error(`Duplicate plugin id "${ext.id}" in ${file}`);
      seenIds.add(ext.id);

      const trustFields = resolveTrust(ext.id, isOfficialFile);
      if (isRemoteEsmEntry(ext)) {
        const verifiedRemote = await verifyRemoteEsmExternalPlugin(ext, label);
        entries.push({
          ...ext,
          target: ext.target ?? 'universal',
          source: 'external',
          runtime: 'esm',
          bundleBytes: verifiedRemote.bundleBytes,
          screenshots: verifiedRemote.screenshots,
          ...trustFields,
        });
      } else {
        entries.push({
          ...ext,
          target: ext.target ?? 'universal',
          source: 'external',
          runtime: 'npm-package',
          ...trustFields,
        });
      }
    }
  }

  // 3. Validate and merge 1-plugin-per-file community manifests under registry/community/<id>.json
  if (existsSync(COMMUNITY_REGISTRY_DIR)) {
    const communityFiles = readdirSync(COMMUNITY_REGISTRY_DIR)
      .sort()
      .filter(name => name.endsWith('.json'));

    for (const file of communityFiles) {
      const filePath = join(COMMUNITY_REGISTRY_DIR, file);
      const ext = JSON.parse(readFileSync(filePath, 'utf8'));
      const label = `registry/community/${file}`;
      const expectedFile = `${ext?.id}.json`;
      if (file !== expectedFile) {
        throw new Error(`${label}: filename must match plugin id ("${expectedFile}")`);
      }
      const errs = validateManifest(ext, label, schema, { external: true, allowVerified: false });
      if (errs.length) throw new Error(errs.join('\n'));
      if (seenIds.has(ext.id)) throw new Error(`Duplicate plugin id "${ext.id}" in ${label}`);
      seenIds.add(ext.id);

      const trustFields = { verified: false, trust: 'community' };
      if (isRemoteEsmEntry(ext)) {
        const verifiedRemote = await verifyRemoteEsmExternalPlugin(ext, label);
        entries.push({
          ...ext,
          target: ext.target ?? 'universal',
          source: 'external',
          runtime: 'esm',
          bundleBytes: verifiedRemote.bundleBytes,
          screenshots: verifiedRemote.screenshots,
          ...trustFields,
        });
      } else {
        entries.push({
          ...ext,
          target: ext.target ?? 'universal',
          source: 'external',
          runtime: 'npm-package',
          ...trustFields,
        });
      }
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
  writeStepSummary(entries);

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        inRepoPlugins: entries
          .filter(e => e.source === 'in-repo')
          .map(e => ({
            id: e.id,
            runtime: e.runtime,
            trust: e.trust,
            bundleBytes: e.bundleBytes,
            sha384: `${e.sha384.slice(0, 20)}...`,
          })),
        externalPlugins: entries
          .filter(e => e.source === 'external')
          .map(e => ({ id: e.id, runtime: e.runtime, trust: e.trust })),
        totalPlugins: entries.length,
      },
      null,
      2,
    ),
  );
}

await main();
