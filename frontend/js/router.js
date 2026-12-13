import { clear, h, svgIcon } from './lib/dom.js';
import { can } from './lib/rbac.js';

/**
 * Lazy-load page modules using explicit static import paths so both native browser ESM
 * and optional static inspection work reliably.
 * @param {string} hash
 */
export function matchRoute(hash) {
  const path = (hash || '#/').replace(/^#/, '') || '/';
  if (path === '/login') return { name: 'login', title: 'Sign In', params: {} };
  if (path === '/') return { name: 'dashboard', title: 'Society Dashboard', params: {} };
  if (path === '/handovers') return { name: 'handovers', title: 'Handovers', params: {} };
  if (path === '/handovers/create') return { name: 'handovers', title: 'Create Handover', params: { openCreate: true } };
  const hoMatch = path.match(/^\/handovers\/([^/]+)$/);
  if (hoMatch) {
    return {
      name: 'handoverDetail',
      title: 'Handover Detail',
      params: { id: decodeURIComponent(hoMatch[1]) },
    };
  }
  if (path === '/memory') return { name: 'memory', title: 'Memory Vault', params: {} };
  if (path === '/checklists') return { name: 'checklists', title: 'Checklists & Tasks', params: {} };
  if (path === '/tasks') return { name: 'tasks', title: 'Checklists & Tasks', params: {} };
  if (path === '/vendors') return { name: 'vendors', title: 'Vendors & Sponsors', params: {} };
  if (path === '/assistant') return { name: 'assistant', title: 'AI Assistant', params: {} };
  if (path === '/secrets') return { name: 'secrets', title: 'Secret References', params: {} };
  if (path === '/audit') return { name: 'audit', title: 'Audit Log', params: {} };
  if (path === '/members') return { name: 'members', title: 'Members', params: {} };
  if (path === '/settings') return { name: 'settings', title: 'Settings', params: {} };
  return { name: 'notFound', title: 'Page Not Found', params: {} };
}

async function loadPageModule(name) {
  switch (name) {
    case 'login':
      return import('./pages/login.js');
    case 'dashboard':
      return import('./pages/dashboard.js');
    case 'handovers':
      return import('./pages/handovers.js');
    case 'handoverDetail':
      return import('./pages/handoverDetail.js');
    case 'memory':
      return import('./pages/memory.js');
    case 'checklists':
      return import('./pages/checklists.js');
    case 'tasks':
      return import('./pages/tasks.js');
    case 'vendors':
      return import('./pages/vendors.js');
    case 'assistant':
      return import('./pages/assistant.js');
    case 'secrets':
      return import('./pages/secrets.js');
    case 'audit':
      return import('./pages/audit.js');
    case 'members':
      return import('./pages/members.js');
    case 'settings':
      return import('./pages/settings.js');
    default:
      return import('./pages/notFound.js');
  }
}

export function createRouter({ getUser, renderShell, onTitleChange }) {
  let activeCleanup = null;

  async function resolve() {
    const route = matchRoute(window.location.hash || '#/');
    const user = await getUser();

    if (!user && route.name !== 'login') {
      window.location.hash = '#/login';
      return;
    }

    if (user && route.name === 'login') {
      window.location.hash = '#/';
      return;
    }

    if (typeof activeCleanup === 'function') {
      activeCleanup();
      activeCleanup = null;
    }

    document.querySelectorAll('dialog.hv-dialog[open]').forEach((d) => d.close());

    const container = renderShell(user, route);
    onTitleChange(route.title);

    // RBAC route guards
    if (
      (route.name === 'audit' && !can(user, 'audit:view')) ||
      (route.name === 'members' && !can(user, 'members:manage')) ||
      (route.name === 'secrets' && !can(user, 'secretRef:view'))
    ) {
      clear(container);
      container.appendChild(
        h(
          'section',
          { className: 'empty-state' },
          svgIcon('lock', 'icon-lg'),
          h('h2', null, 'Access denied'),
          h('p', { className: 'muted' }, 'Your current role does not permit access to this screen.'),
          h('a', { href: '#/', className: 'btn btn-primary' }, 'Return to Dashboard')
        )
      );
      return;
    }

    try {
      const mod = await loadPageModule(route.name);
      const cleanup = await mod.render(container, route.params);
      activeCleanup = typeof cleanup === 'function' ? cleanup : mod.destroy || null;
    } catch (err) {
      console.error('Page render failure:', err);
      clear(container);
      container.appendChild(
        h(
          'section',
          { className: 'empty-state' },
          svgIcon('alert', 'icon-lg'),
          h('h2', null, 'Unable to render this view'),
          h('p', { className: 'muted' }, err?.message || 'An unexpected error occurred.'),
          h(
            'button',
            { type: 'button', className: 'btn btn-primary', onClick: () => resolve() },
            'Reload view'
          )
        )
      );
    }
  }

  return {
    start() {
      window.addEventListener('hashchange', resolve);
      return resolve();
    },
    reload: resolve,
  };
}
