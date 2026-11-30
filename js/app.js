import { AccessManager, getSettings, saveSettings } from './access.js';
import { ArchiveRepository } from './db.js';
import {
  renderAttention,
  renderDashboard,
  renderHistory,
  renderMultiSearch,
  renderSearch
} from './screens-core.js';
import {
  renderAuditList,
  renderAuditRun,
  renderBackup,
  renderImport,
  renderMovements,
  renderNewEmployees,
  renderPhysicalMap,
  renderSettings
} from './screens-ops.js';
import { esc, openModal, performFeedback, showToast } from './ui-helpers.js';

const ROUTES = {
  dashboard: { title: 'Painel', label: '▣ Painel', render: renderDashboard, roles: null },
  search: { title: 'Consulta', label: '⌕ Consulta', render: renderSearch, roles: null },
  multiSearch: { title: 'Consulta múltipla', label: '⊞ Consulta múltipla', render: renderMultiSearch, roles: null },
  attention: { title: '★ Atenção', label: '★ Atenção', render: renderAttention, roles: null },
  history: { title: 'Histórico', label: '◷ Histórico', render: renderHistory, roles: null },
  newEmployees: { title: 'Novos colaboradores', label: '＋ Novos colaboradores', render: renderNewEmployees, roles: null },
  physicalMap: { title: 'Mapa físico', label: '▤ Mapa físico', render: renderPhysicalMap, roles: ['ADMINISTRADOR', 'APROVADOR'] },
  movements: { title: 'Movimentações', label: '⇄ Movimentações', render: renderMovements, roles: null },
  audit: { title: 'Auditoria rápida', label: '✓ Auditoria rápida', render: renderAuditList, roles: ['AUDITOR', 'APROVADOR', 'ADMINISTRADOR'] },
  auditRun: { title: 'Auditoria', label: null, render: renderAuditRun, roles: ['AUDITOR', 'APROVADOR', 'ADMINISTRADOR'] },
  import: { title: 'Importação', label: '↑ Importação (.xlsx)', render: renderImport, roles: null },
  backup: { title: 'Backup e exportação', label: '⛁ Backup e exportação', render: renderBackup, roles: ['APROVADOR', 'ADMINISTRADOR'] },
  settings: { title: 'Configurações', label: null, render: renderSettings, roles: ['ADMINISTRADOR'] }
};

const repo = new ArchiveRepository();
const access = new AccessManager(repo);
let currentRoute = 'dashboard';
let authOpen = false;

function applyTheme(dark) {
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#071426' : '#0B1B33');
}

function openDrawer() {
  document.getElementById('sideDrawer').classList.add('open');
  document.getElementById('drawerOverlay').classList.remove('hidden');
  document.getElementById('drawerLockBtn').classList.toggle('hidden', !access.isPinEnabled);
}

function closeDrawer() {
  document.getElementById('sideDrawer').classList.remove('open');
  document.getElementById('drawerOverlay').classList.add('hidden');
}

function updateNavActive(route) {
  document.querySelectorAll('#drawerNav .drawer-item, #drawerSettingsBtn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.route === route);
  });
  document.querySelectorAll('#bottomNav .tab-btn[data-route]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.route === route);
  });
}

async function navigate(route, params = {}) {
  const def = ROUTES[route];
  if (!def) return;
  if (def.roles && access.isPinEnabled && !def.roles.includes(access.currentRole)) {
    openModal({
      title: 'Acesso restrito',
      message: `Esta função requer um dos perfis: ${def.roles.join(', ')}.`,
      actions: [{ label: 'Entendi' }]
    });
    return;
  }
  currentRoute = route;
  closeDrawer();
  document.getElementById('screenTitle').textContent = params.title || def.title;
  updateNavActive(route);
  const container = document.getElementById('mainContent');
  container.innerHTML = `<div class="spinner"></div>`;
  try {
    await def.render({ container, repo, access, navigate, applyTheme, params });
  } catch (err) {
    console.error(err);
    container.innerHTML = `<div class="card alert-card"><strong>Erro ao carregar tela</strong><div class="row-sub">${esc(err.message || String(err))}</div></div>`;
  }
}

async function showAuthModal() {
  if (authOpen) return;
  const users = await repo.getActiveUsers();
  if (!users.length) {
    saveSettings({ pinEnabled: false });
    return;
  }
  authOpen = true;
  openModal({
    title: 'Acesso ao Arquivo DHO FSA',
    message: 'Selecione o usuário e informe o PIN.',
    cancelable: false,
    bodyHtml: `
      <div class="field-group">
        <label class="field-label">Usuário</label>
        <select id="authUser" class="select">
          ${users.map((u, idx) => `<option value="${idx}">${esc(u.displayName)} • ${esc(u.role)}</option>`).join('')}
        </select>
      </div>
      <div class="field-group">
        <label class="field-label">PIN</label>
        <input id="authPin" class="input" type="password" inputmode="numeric" placeholder="Digite seu PIN" />
      </div>
    `,
    actions: [
      {
        label: 'Entrar',
        onClick: async (sheet) => {
          const idx = Number(sheet.querySelector('#authUser').value);
          const pin = sheet.querySelector('#authPin').value;
          const ok = await access.authenticate(users[idx], pin);
          if (ok) {
            authOpen = false;
            showToast(`Bem-vindo, ${users[idx].displayName}.`);
            return true;
          }
          sheet.querySelector('#authPin').value = '';
          showToast('PIN incorreto.');
          return false;
        }
      }
    ]
  });
}

function buildDrawerNav() {
  const nav = document.getElementById('drawerNav');
  nav.innerHTML = Object.entries(ROUTES)
    .filter(([, def]) => def.label)
    .map(([key, def]) => `<button type="button" class="drawer-item" data-route="${key}">${def.label}</button>`)
    .join('');
  nav.querySelectorAll('.drawer-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      performFeedback();
      navigate(btn.dataset.route);
    });
  });
}

function updateOfflineBadge() {
  const badge = document.getElementById('offlineBadge');
  if (!badge) return;
  badge.textContent = navigator.onLine ? 'Pronto Offline' : 'Modo Offline';
}

async function registerServiceWorker() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    try {
      await navigator.serviceWorker.register('./service-worker.js');
    } catch (err) {
      console.warn('Service Worker não registrado:', err);
    }
  }
}

async function boot() {
  applyTheme(Boolean(getSettings().dark));
  buildDrawerNav();
  updateOfflineBadge();
  window.addEventListener('online', updateOfflineBadge);
  window.addEventListener('offline', updateOfflineBadge);

  document.getElementById('menuBtn').addEventListener('click', () => { performFeedback(); openDrawer(); });
  document.getElementById('drawerCloseBtn').addEventListener('click', () => { performFeedback(); closeDrawer(); });
  document.getElementById('drawerOverlay').addEventListener('click', closeDrawer);
  document.getElementById('drawerSettingsBtn').addEventListener('click', () => { performFeedback(); navigate('settings'); });
  document.getElementById('drawerLockBtn').addEventListener('click', () => {
    performFeedback();
    closeDrawer();
    access.clearSession();
    showAuthModal();
  });

  document.querySelectorAll('#bottomNav .tab-btn[data-route]').forEach((btn) => {
    btn.addEventListener('click', () => {
      performFeedback();
      navigate(btn.dataset.route);
    });
  });
  document.getElementById('tabMoreBtn').addEventListener('click', () => { performFeedback(); openDrawer(); });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) access.markBackground();
    else if (access.shouldLock()) showAuthModal();
  });

  await repo.ensureDemoData();
  await navigate('dashboard');
  if (access.shouldLock()) await showAuthModal();
  registerServiceWorker();
}

boot();
