import { api, getRuntimeMode } from './api/index.js';
import { clear, h, svgIcon } from './lib/dom.js';
import { can } from './lib/rbac.js';
import { createRouter } from './router.js';
import { store } from './store.js';
import { userAvatar } from './ui/badge.js';
import { mountFloatingAssistant } from './ui/floatingAssistant.js';
import { showToast } from './ui/toast.js';
import { withTooltip } from './ui/tooltip.js';

const rootEl = document.getElementById('app');

window.addEventListener('error', (event) => {
  showToast(event?.message || 'An unexpected error occurred.', {
    actionLabel: 'Reload',
    onAction: () => window.location.reload(),
  });
});

window.addEventListener('unhandledrejection', (event) => {
  const msg = event?.reason?.message || 'Network or storage operation failed.';
  showToast(msg, {
    actionLabel: 'Retry',
    onAction: () => router.reload(),
  });
});

let shellMain = null;
let shellTitle = null;
let navLinks = [];
let mobileTabs = [];
let sidebarEl = null;
let backdropEl = null;
let floatingAiWidget = null;

function navItemsForUser(user) {
  const items = [
    { hash: '#/', route: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
    { hash: '#/handovers', route: 'handovers', label: 'Handovers', icon: 'handovers' },
    { hash: '#/memory', route: 'memory', label: 'Memory Vault', icon: 'memory' },
    { hash: '#/checklists', route: 'checklists', label: 'Checklists', icon: 'checklist' },
    { hash: '#/vendors', route: 'vendors', label: 'Vendors & Sponsors', icon: 'vendors' },
    { hash: '#/assistant', route: 'assistant', label: 'AI Assistant', icon: 'assistant' },
  ];
  if (can(user, 'secretRef:view')) {
    items.push({ hash: '#/secrets', route: 'secrets', label: 'Secret Refs', icon: 'key' });
  }
  if (can(user, 'audit:view')) {
    items.push({ hash: '#/audit', route: 'audit', label: 'Audit Log', icon: 'audit' });
  }
  if (can(user, 'members:manage')) {
    items.push({ hash: '#/members', route: 'members', label: 'Members', icon: 'members' });
  }
  items.push({ hash: '#/settings', route: 'settings', label: 'Settings', icon: 'settings' });
  return items;
}

function closeMobileDrawer() {
  sidebarEl?.classList.remove('open');
  backdropEl?.classList.remove('open');
}

function renderShell(user, route) {
  if (!user || route.name === 'login') {
    shellMain = null;
    if (floatingAiWidget) {
      floatingAiWidget.destroy();
      floatingAiWidget = null;
    }
    clear(rootEl);
    return rootEl;
  }

  const currentUserId = shellMain?.dataset.userId;
  if (!shellMain || currentUserId !== user.id) {
    if (floatingAiWidget) {
      floatingAiWidget.destroy();
      floatingAiWidget = null;
    }
    clear(rootEl);
    const items = navItemsForUser(user);

    navLinks = items.map((item) => {
      const link = h(
        'a',
        {
          href: item.hash,
          className: 'nav-item',
          dataset: { route: item.route },
          onClick: () => closeMobileDrawer(),
        },
        svgIcon(item.icon),
        h('span', { className: 'nav-item-label' }, item.label)
      );
      return withTooltip(link, item.label);
    });

    backdropEl = h('div', {
      className: 'sidebar-backdrop',
      onClick: () => closeMobileDrawer(),
    });

    sidebarEl = h(
      'aside',
      { className: 'sidebar', 'aria-label': 'Primary navigation' },
      h(
        'a',
        { href: '#/', className: 'sidebar-brand', onClick: () => closeMobileDrawer() },
        h('span', { className: 'sidebar-brand-mark' }, svgIcon('vault', 'icon-sm')),
        h('span', { className: 'sidebar-brand-text' }, 'HandoverVault')
      ),
      h('nav', { className: 'sidebar-nav' }, ...navLinks),
      h(
        'div',
        { className: 'sidebar-footer' },
        h(
          'div',
          { className: 'sidebar-user' },
          userAvatar(user, true),
          h(
            'div',
            { className: 'sidebar-user-meta' },
            h('div', { className: 'sidebar-user-name' }, user.name),
            h('div', { className: 'sidebar-user-role' }, `${user.group} · ${user.societyId || 'soc-tech'}`)
          )
        )
      )
    );

    shellTitle = h('span', { className: 'topbar-title' }, route.title);

    const searchInput = h('input', {
      type: 'search',
      placeholder: 'Search vault & handovers...',
      'aria-label': 'Global search vault',
      onKeydown: (e) => {
        if (e.key === 'Enter') {
          store.setSearchQuery(searchInput.value.trim());
          if (window.location.hash !== '#/memory') {
            window.location.hash = '#/memory';
          } else {
            router.reload();
          }
        }
      },
    });

    const isDark = store.getState().theme === 'dark';
    const themeBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-secondary btn-icon',
        'aria-label': 'Toggle appearance',
        'aria-pressed': isDark ? 'true' : 'false',
        onClick: () => {
          store.toggleTheme();
          const darkNow = store.getState().theme === 'dark';
          themeBtn.setAttribute('aria-pressed', darkNow ? 'true' : 'false');
          clear(themeBtn);
          themeBtn.appendChild(svgIcon(darkNow ? 'sun' : 'moon'));
        },
      },
      svgIcon(isDark ? 'sun' : 'moon')
    );

    const logoutBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-ghost btn-sm',
        'aria-label': 'Sign out',
        onClick: async () => {
          await api.logout();
          store.setUser(null);
          showToast('Signed out.');
          window.location.hash = '#/login';
        },
      },
      svgIcon('logout', 'icon-sm'),
      h('span', { className: 'hide-xs' }, 'Sign out')
    );

    const topbar = h(
      'header',
      { className: 'topbar' },
      h(
        'div',
        { className: 'topbar-left' },
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-ghost btn-icon mobile-menu-btn',
            'aria-label': 'Open navigation menu',
            onClick: () => {
              sidebarEl.classList.toggle('open');
              backdropEl.classList.toggle('open');
            },
          },
          svgIcon('menu')
        ),
        shellTitle
      ),
      h(
        'div',
        { className: 'topbar-right' },
        getRuntimeMode() === 'demo'
          ? h('span', { className: 'environment-pill environment-pill-demo', title: 'Local-only sample data; no AWS resources are modified.' }, 'DEMO · LOCAL')
          : h('span', { className: 'environment-pill', title: 'Requests are routed to your configured AWS environment.' }, 'AWS MODE'),
        h(
          'div',
          { className: 'topbar-search' },
          svgIcon('search', 'icon-sm search-icon'),
          searchInput
        ),
        themeBtn,
        logoutBtn
      )
    );

    shellMain = h('main', {
      id: 'main-content',
      className: 'main-content',
      dataset: { userId: user.id },
      tabindex: '-1',
    });

    const mobileDefs = [
      { hash: '#/', route: 'dashboard', label: 'Home', icon: 'dashboard' },
      { hash: '#/handovers', route: 'handovers', label: 'Handovers', icon: 'handovers' },
      { hash: '#/memory', route: 'memory', label: 'Memory', icon: 'memory' },
      { hash: '#/checklists', route: 'checklists', label: 'Checklists', icon: 'checklist' },
      { hash: '#/assistant', route: 'assistant', label: 'Assistant', icon: 'assistant' },
    ];
    mobileTabs = mobileDefs.map((m) =>
      h(
        'a',
        { href: m.hash, className: 'mobile-tab-item', dataset: { route: m.route } },
        svgIcon(m.icon, 'icon-sm'),
        h('span', null, m.label)
      )
    );

    const mobileBar = h(
      'nav',
      { className: 'mobile-tabbar', 'aria-label': 'Mobile navigation' },
      ...mobileTabs
    );

    floatingAiWidget = mountFloatingAssistant();

    const appShell = h(
      'div',
      { className: 'app-shell' },
      backdropEl,
      sidebarEl,
      h('div', { className: 'main-column' }, topbar, shellMain, mobileBar),
      floatingAiWidget.element
    );

    rootEl.appendChild(appShell);
  }

  const normalizedRoute =
    route.name === 'handoverDetail'
      ? 'handovers'
      : route.name === 'tasks'
        ? 'checklists'
        : route.name;
  for (const link of navLinks) {
    link.classList.toggle('active', link.dataset.route === normalizedRoute);
  }
  for (const tab of mobileTabs) {
    tab.classList.toggle('active', tab.dataset.route === normalizedRoute);
  }

  return shellMain;
}

const router = createRouter({
  async getUser() {
    const existing = store.getState().user;
    if (existing) return existing;
    const sessionUser = await api.getSession();
    if (sessionUser) store.setUser(sessionUser);
    return sessionUser;
  },
  renderShell,
  onTitleChange(title) {
    if (shellTitle) shellTitle.textContent = title;
    document.title = `${title} — Handover Vault`;
  },
});

router.start();
