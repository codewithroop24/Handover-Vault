/**
 * Minimal reactive client store for session, theme, and transient navigation filters.
 */
const listeners = new Set();

const state = {
  user: null,
  theme: document.documentElement.getAttribute('data-theme') || 'light',
  handoverStatusFilter: 'all',
  taskFilter: { overdueOnly: false, status: 'all' },
  dashboardFilters: {
    academicYear: 'all',
    role: 'all',
    event: 'all',
    status: 'all',
    category: 'all',
  },
  vendorFilter: { type: 'all', followUpOnly: false },
  searchQuery: '',
};

export const store = {
  getState() {
    return state;
  },

  setUser(user) {
    state.user = user;
    notify();
  },

  setTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('hv:theme', theme);
    } catch (_e) {
      // Ignore storage failures
    }
    notify();
  },

  toggleTheme() {
    this.setTheme(state.theme === 'dark' ? 'light' : 'dark');
  },

  setHandoverFilter(status) {
    state.handoverStatusFilter = status;
  },

  setTaskFilter(patch) {
    state.taskFilter = { ...state.taskFilter, ...patch };
  },

  setDashboardFilters(patch) {
    state.dashboardFilters = { ...state.dashboardFilters, ...patch };
  },

  setVendorFilter(patch) {
    state.vendorFilter = { ...state.vendorFilter, ...patch };
  },

  setSearchQuery(q) {
    state.searchQuery = q;
  },

  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

function notify() {
  for (const fn of listeners) {
    fn(state);
  }
}
