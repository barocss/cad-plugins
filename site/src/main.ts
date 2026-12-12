interface PluginParameterMeta {
  readonly name: string;
  readonly kind: string;
  readonly label: string;
  readonly default?: unknown;
  readonly range?: string;
  readonly unit?: string;
  readonly description?: string;
}

interface PluginEntry {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly author: string;
  readonly license: string;
  readonly repo?: string;
  readonly npm?: string;
  readonly entryUrl?: string;
  readonly cdnEntryUrl?: string;
  readonly sha384?: string;
  readonly bundleBytes?: number;
  readonly sdkRange: string;
  readonly category: string;
  readonly kind?: string;
  readonly runtime?: 'esm' | 'npm-package';
  readonly source?: 'in-repo' | 'external';
  readonly tags?: readonly string[];
  readonly permissions: readonly string[];
  readonly screenshots?: readonly string[];
  readonly verified?: boolean;
  readonly trust?: 'official' | 'community';
  readonly target?: 'universal' | 'studio';
  readonly studioUi?: Readonly<{
    readonly panelId: string;
    readonly title: string;
    readonly slot: 'right-drawer' | 'bottom-panel' | 'modal';
    readonly capabilities: readonly string[];
    readonly iframeEntry?: string;
  }>;
  readonly codeExample?: string;
  readonly parameters?: readonly PluginParameterMeta[];
}

interface RegistryPayload {
  readonly schemaVersion: number;
  readonly registryUrl: string;
  readonly studioBaseUrl: string;
  readonly generatedAt: string;
  readonly pluginCount: number;
  readonly plugins: readonly PluginEntry[];
}

const CATEGORIES = Object.freeze([
  'All',
  'Features',
  'Parts',
  'Frames',
  'Sheet Metal',
  'DFM',
  'Drawings',
] as const);

const STUDIO_INSTALL_BASE = 'https://cad.barocss.com/?installPlugin=';
const SUBMIT_PLUGIN_URL = 'https://github.com/barocss/cad-plugins/issues/new?template=submit-plugin.yml';

let registry: RegistryPayload | null = null;
let activeCategory = 'All';
let searchQuery = '';
let selectedPluginId: string | null = null;
let theme: 'dark' | 'light' = 'dark';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function filteredPlugins(): readonly PluginEntry[] {
  if (!registry) return [];
  const q = searchQuery.trim().toLowerCase();
  return registry.plugins.filter(plugin => {
    if (activeCategory !== 'All' && plugin.category !== activeCategory) return false;
    if (!q) return true;
    const haystack = [
      plugin.id,
      plugin.name,
      plugin.description,
      plugin.category,
      plugin.author,
      plugin.npm ?? '',
      ...(plugin.tags ?? []),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

function renderCard(plugin: PluginEntry): string {
  const preview = plugin.screenshots?.[0] ?? './previews/barocss-gears-pro.svg';
  const installHref = `${STUDIO_INSTALL_BASE}${encodeURIComponent(plugin.id)}`;
  const isOfficial = plugin.trust === 'official' || plugin.verified === true;
  const trustLabel = isOfficial ? '✓ Official Verified' : 'Community';
  const trustClass = isOfficial ? 'badge-verified' : 'badge-community';
  const runtimeLabel = plugin.runtime === 'npm-package' ? 'npm' : 'ESM';
  const targetLabel = plugin.target === 'studio' ? 'Studio App' : 'Universal';
  return `
    <article class="card" data-plugin-card="${escapeHtml(plugin.id)}">
      <div class="card-preview" data-open-plugin="${escapeHtml(plugin.id)}">
        <div class="card-badges">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <span class="badge">${escapeHtml(plugin.category)}</span>
            <span class="badge">${runtimeLabel}</span>
            <span class="badge">${targetLabel}</span>
          </div>
          <span class="badge ${trustClass}">${trustLabel}</span>
        </div>
        <img src="${escapeHtml(preview)}" alt="${escapeHtml(plugin.name)} 3D CAD preview" loading="lazy" />
      </div>
      <div class="card-body">
        <div class="card-title-row">
          <h3 class="card-title">${escapeHtml(plugin.name)}</h3>
          <span class="card-version">v${escapeHtml(plugin.version)}</span>
        </div>
        <p class="card-desc">${escapeHtml(plugin.description)}</p>
        <div class="tag-row">
          ${(plugin.tags ?? [])
            .slice(0, 5)
            .map(tag => `<span class="tag">#${escapeHtml(tag)}</span>`)
            .join('')}
        </div>
        <div class="card-actions">
          <button type="button" class="btn" data-open-plugin="${escapeHtml(plugin.id)}">Details</button>
          <a class="btn btn-primary" href="${escapeHtml(installHref)}" target="_blank" rel="noopener noreferrer">
            Open in BaroCSS Studio ↗
          </a>
        </div>
      </div>
    </article>
  `;
}

function renderModal(plugin: PluginEntry): string {
  const preview = plugin.screenshots?.[0] ?? './previews/barocss-gears-pro.svg';
  const installHref = `${STUDIO_INSTALL_BASE}${encodeURIComponent(plugin.id)}`;
  const code =
    plugin.codeExample ??
    `import plugin from '${plugin.cdnEntryUrl ?? plugin.entryUrl ?? ''}';\nconst dispose = plugin.register();`;
  const paramsRows = (plugin.parameters ?? [])
    .map(
      p => `
      <tr>
        <td><code>${escapeHtml(p.name)}</code></td>
        <td><code>${escapeHtml(p.kind)}</code></td>
        <td>${escapeHtml(p.label)}</td>
        <td><code>${escapeHtml(String(p.default ?? '—'))}${p.unit ? ` ${escapeHtml(p.unit)}` : ''}</code></td>
        <td>${escapeHtml(p.range ?? '—')}</td>
      </tr>`,
    )
    .join('');

  return `
    <div class="modal-backdrop" data-close-modal="backdrop" role="dialog" aria-modal="true" aria-label="${escapeHtml(plugin.name)}">
      <div class="modal">
        <div class="modal-header">
          <div>
            <h2>${escapeHtml(plugin.name)}</h2>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
              <span class="badge">${escapeHtml(plugin.category)}</span>
              <span class="badge">SPI v2</span>
              <span class="badge">${plugin.target === 'studio' ? 'Studio App' : 'Universal'}</span>
              <span class="badge">${plugin.runtime === 'npm-package' ? 'npm Package' : 'Browser ESM'}</span>
              <span class="badge ${plugin.trust === 'official' || plugin.verified ? 'badge-verified' : 'badge-community'}">${
                plugin.trust === 'official' || plugin.verified ? '✓ Official Verified' : 'Community · SRI Audited'
              }</span>
              <span class="badge">SDK ${escapeHtml(plugin.sdkRange)}</span>
            </div>
          </div>
          <button type="button" class="close-btn" data-close-modal="button" aria-label="Close">×</button>
        </div>

        <div class="modal-preview">
          <img src="${escapeHtml(preview)}" alt="${escapeHtml(plugin.name)} 3D preview" />
        </div>

        <p style="margin:0 0 16px;color:var(--text-muted);font-size:14px;">${escapeHtml(plugin.description)}</p>

        <div class="meta-grid">
          <div class="meta-cell">
            <div class="meta-label">Plugin ID</div>
            <div class="meta-value"><code>${escapeHtml(plugin.id)}</code></div>
          </div>
          <div class="meta-cell">
            <div class="meta-label">Version &amp; License</div>
            <div class="meta-value">v${escapeHtml(plugin.version)} · ${escapeHtml(plugin.license)}</div>
          </div>
          <div class="meta-cell">
            <div class="meta-label">Author</div>
            <div class="meta-value">${escapeHtml(plugin.author)}</div>
          </div>
          <div class="meta-cell">
            <div class="meta-label">Distribution</div>
            <div class="meta-value">${plugin.source === 'in-repo' ? `ESM Bundle (${((plugin.bundleBytes ?? 0) / 1024).toFixed(1)} KB)` : 'External Package'}</div>
          </div>
        </div>

        ${
          plugin.sha384
            ? `
          <div class="section-title">Subresource Integrity (SHA-384)</div>
          <pre class="code-block" style="margin-bottom:12px;">${escapeHtml(plugin.sha384)}</pre>
        `
            : ''
        }

        <div class="section-title">Sandbox Permissions</div>
        <div class="tag-row" style="margin-bottom:12px;">
          ${plugin.permissions.map(perm => `<span class="badge badge-perm">${escapeHtml(perm)}</span>`).join('')}
        </div>

        ${
          paramsRows
            ? `
          <div class="section-title">Declarative Parameters</div>
          <table class="param-table">
            <thead>
              <tr><th>Param</th><th>Kind</th><th>Label</th><th>Default</th><th>Range</th></tr>
            </thead>
            <tbody>${paramsRows}</tbody>
          </table>
        `
            : ''
        }

        <div class="section-title">Quick Usage Snippet</div>
        <pre class="code-block">${escapeHtml(code)}</pre>

        <div class="modal-footer">
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
            ${plugin.repo ? `<a class="btn" href="${escapeHtml(plugin.repo)}" target="_blank" rel="noopener noreferrer">GitHub Repo ↗</a>` : ''}
            ${
              plugin.npm
                ? `<button type="button" class="btn" data-copy-cmd="pnpm add ${escapeHtml(plugin.npm)}" title="Copy install command to clipboard">📋 Copy <code>pnpm add ${escapeHtml(plugin.npm)}</code></button>`
                : ''
            }
            ${plugin.entryUrl ? `<a class="btn" href="${escapeHtml(plugin.entryUrl)}" target="_blank" rel="noopener noreferrer">${plugin.runtime === 'npm-package' ? 'Release Tarball ↗' : 'ESM Bundle ↗'}</a>` : ''}
          </div>
          <a class="btn btn-primary" style="flex:0 0 auto;" href="${escapeHtml(installHref)}" target="_blank" rel="noopener noreferrer">
            Open in BaroCSS Studio ↗
          </a>
        </div>
      </div>
    </div>
  `;
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;
  document.documentElement.setAttribute('data-theme', theme);

  const items = filteredPlugins();
  const activePlugin = selectedPluginId ? registry?.plugins.find(p => p.id === selectedPluginId) ?? null : null;

  root.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand">
          <span class="brand-mark">BC</span>
          <span>BaroCSS CAD Plugins</span>
          <span class="brand-sub">SPI v2 · Zero WASM</span>
        </div>
        <nav class="nav-actions">
          <a class="nav-link" href="./registry.json" target="_blank" rel="noopener noreferrer">registry.json</a>
          <a class="nav-link" href="https://cad-docs.barocss.com/guide/plugins" target="_blank" rel="noopener noreferrer">Plugin Docs</a>
          <a class="nav-link" href="https://cad.barocss.com/" target="_blank" rel="noopener noreferrer">CAD Studio ↗</a>
          <a class="nav-link nav-cta" href="${SUBMIT_PLUGIN_URL}" target="_blank" rel="noopener noreferrer">+ Submit Plugin</a>
          <button type="button" class="theme-btn" id="theme-toggle">${theme === 'dark' ? '☀ Light' : '☾ Dark'}</button>
        </nav>
      </div>
    </header>

    <section class="hero">
      <div class="hero-kicker">✓ Static Security Scanned · Headless B-Rep Tested · SHA-384 SRI Verified</div>
      <h1>Official BaroCSS CAD Plugin Marketplace</h1>
      <p>
        Extend pure-TypeScript B-Rep modeling, frame extrusion catalogs, sheet-metal press-brake tables, DFM rule packs,
        and 2D engineering drawing kits — install directly into <strong>BaroCSS CAD Studio</strong> or load via
        <code>@barocss/cad/plugin</code> v2 in Node, browsers, and Cloudflare Workers.
      </p>

      <div class="controls">
        <div class="search-row">
          <input
            id="search-input"
            class="search-input"
            type="search"
            placeholder="Search plugins, standards, materials (e.g. gears, 80/20, SPCC, ISO, CNC)..."
            value="${escapeHtml(searchQuery)}"
          />
        </div>
        <div class="category-pills" role="tablist" aria-label="Plugin categories">
          ${CATEGORIES.map(
            cat =>
              `<button type="button" class="pill ${cat === activeCategory ? 'active' : ''}" data-category="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`,
          ).join('')}
        </div>
      </div>
    </section>

    <main class="grid-wrap">
      <div class="status-bar">
        <span>Showing <strong>${items.length}</strong> of <strong>${registry?.pluginCount ?? 0}</strong> verified plugins</span>
        <span>Registry JSON: <a href="./registry.json"><code>https://cad-plugins.barocss.com/registry.json</code></a></span>
      </div>
      <div class="grid">
        ${items.length ? items.map(renderCard).join('') : '<p style="color:var(--text-muted)">No plugins match your current search/filter.</p>'}
      </div>
    </main>

    <footer class="footer">
      MIT Open Source · Powered by <a href="https://github.com/barocss/cad">barocss/cad</a> &amp;
      <a href="https://github.com/barocss/cad-plugins">barocss/cad-plugins</a> ·
      <a href="${SUBMIT_PLUGIN_URL}" target="_blank" rel="noopener noreferrer">Submit a Plugin (Zero-Clone)</a>
    </footer>

    ${activePlugin ? renderModal(activePlugin) : ''}
  `;

  const searchEl = document.getElementById('search-input') as HTMLInputElement | null;
  if (searchEl) {
    searchEl.addEventListener('input', e => {
      searchQuery = (e.target as HTMLInputElement).value;
      render();
      const refocused = document.getElementById('search-input') as HTMLInputElement | null;
      if (refocused) {
        refocused.focus();
        refocused.setSelectionRange(refocused.value.length, refocused.value.length);
      }
    });
  }

  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    theme = theme === 'dark' ? 'light' : 'dark';
    render();
  });

  root.querySelectorAll<HTMLButtonElement>('[data-category]').forEach(btn => {
    btn.addEventListener('click', () => {
      activeCategory = btn.dataset.category ?? 'All';
      render();
    });
  });

  root.querySelectorAll<HTMLElement>('[data-open-plugin]').forEach(el => {
    el.addEventListener('click', () => {
      selectedPluginId = el.dataset.openPlugin ?? null;
      if (selectedPluginId) window.history.replaceState(null, '', `#plugin=${encodeURIComponent(selectedPluginId)}`);
      render();
    });
  });

  root.querySelectorAll<HTMLElement>('[data-close-modal]').forEach(el => {
    el.addEventListener('click', e => {
      if (el.dataset.closeModal === 'backdrop' && e.target !== el) return;
      selectedPluginId = null;
      window.history.replaceState(null, '', window.location.pathname);
      render();
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-copy-cmd]').forEach(btn => {
    btn.addEventListener('click', () => {
      const cmd = btn.dataset.copyCmd ?? '';
      if (!cmd) return;
      void navigator.clipboard?.writeText(cmd);
      const original = btn.innerHTML;
      btn.textContent = `✓ Copied: ${cmd}`;
      setTimeout(() => {
        btn.innerHTML = original;
      }, 1800);
    });
  });
}

window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && selectedPluginId) {
    selectedPluginId = null;
    window.history.replaceState(null, '', window.location.pathname);
    render();
  }
});

async function bootstrap(): Promise<void> {
  const hashMatch = /^#plugin=([^&]+)$/.exec(window.location.hash);
  if (hashMatch) {
    selectedPluginId = decodeURIComponent(hashMatch[1]);
  }
  const resp = await fetch('./registry.json');
  registry = (await resp.json()) as RegistryPayload;
  render();
}

void bootstrap();
