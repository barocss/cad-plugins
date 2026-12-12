#!/usr/bin/env node
/**
 * Parses a GitHub Issue Form body from `.github/ISSUE_TEMPLATE/submit-plugin.yml`
 * (or CLI flags from `workflow_dispatch`) and writes `registry/community/<id>.json`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const COMMUNITY_DIR = join(REPO_ROOT, 'registry/community');
const ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;

const FIELD_MAP = Object.freeze({
  'Plugin ID': 'id',
  'Display Name': 'name',
  'SemVer Version': 'version',
  Category: 'category',
  'Plugin Kind': 'kind',
  License: 'license',
  'Author / Organization': 'author',
  'Source Repository URL (HTTPS)': 'repo',
  'ESM Bundle URL (.mjs, HTTPS)': 'entryUrl',
  'SHA-384 Subresource Integrity Hash': 'sha384',
  'Declared Permissions (comma-separated)': 'permissions',
  'Short Description': 'description',
});

function parseIssueBody(body) {
  const fields = {};
  const sections = body.split(/^###\s+/m).slice(1);
  for (const section of sections) {
    const [headingLine, ...rest] = section.split(/\r?\n/);
    const key = FIELD_MAP[headingLine.trim()];
    if (!key) continue;
    const value = rest.join('\n').trim();
    if (value && value !== '_No response_') {
      fields[key] = value;
    }
  }
  return fields;
}

function main() {
  const rawJson = process.env.SUBMISSION_JSON;
  const issueBody = process.env.ISSUE_BODY;
  const raw = rawJson ? JSON.parse(rawJson) : parseIssueBody(issueBody || '');

  const id = String(raw.id || '').trim();
  if (!ID_RE.test(id)) {
    throw new Error(`Invalid Plugin ID "${id}"`);
  }

  const permissions = Array.isArray(raw.permissions)
    ? raw.permissions
    : String(raw.permissions || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);

  const manifest = {
    spiVersion: 2,
    id,
    name: String(raw.name || '').trim(),
    version: String(raw.version || '').trim(),
    description: String(raw.description || '').trim(),
    author: String(raw.author || '').trim(),
    license: String(raw.license || '').trim(),
    repo: String(raw.repo || '').trim(),
    entryUrl: String(raw.entryUrl || '').trim(),
    sha384: String(raw.sha384 || '').trim(),
    sdkRange: String(raw.sdkRange || '^0.3.1').trim(),
    category: String(raw.category || '').trim(),
    kind: String(raw.kind || 'feature').trim(),
    runtime: 'esm',
    permissions,
    verified: false,
    trust: 'community',
  };

  mkdirSync(COMMUNITY_DIR, { recursive: true });
  const targetPath = join(COMMUNITY_DIR, `${id}.json`);
  writeFileSync(targetPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  console.log(JSON.stringify({ ok: true, id, targetPath }));
}

main();
