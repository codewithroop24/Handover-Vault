import { h } from '../lib/dom.js';

/**
 * Loading skeleton placeholder matching dashboard/table geometry.
 * @param {number} [rows=4]
 */
export function renderSkeletonList(rows = 4) {
  const wrap = h('div', {
    className: 'card',
    style: 'display:flex;flex-direction:column;gap:12px;',
    'aria-busy': 'true',
    'aria-label': 'Loading content',
  });
  for (let i = 0; i < rows; i += 1) {
    wrap.appendChild(h('div', { className: 'skeleton', style: 'height:20px;width:100%;' }));
  }
  return wrap;
}

export function renderDashboardSkeleton() {
  return h(
    'div',
    { 'aria-busy': 'true', 'aria-label': 'Loading dashboard' },
    h(
      'div',
      { className: 'kpi-grid' },
      ...[0, 1, 2, 3].map(() =>
        h('div', { className: 'skeleton', style: 'height:96px;border-radius:10px;' })
      )
    ),
    h(
      'div',
      { className: 'dashboard-grid' },
      h('div', { className: 'skeleton', style: 'height:220px;border-radius:10px;' }),
      h('div', { className: 'skeleton', style: 'height:220px;border-radius:10px;' })
    )
  );
}
