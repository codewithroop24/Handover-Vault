import { h } from '../lib/dom.js';

/**
 * Pure CSS/SVG horizontal distribution bar chart.
 * @param {Array<{ label: string, value: number }>} items
 */
export function createBarChart(items) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return h(
    'div',
    { className: 'bar-chart', role: 'img', 'aria-label': 'Handover status distribution' },
    ...items.map((item) => {
      const pct = Math.round((item.value / max) * 100);
      return h(
        'div',
        { className: 'bar-row' },
        h('span', { style: 'font-weight:500;' }, item.label),
        h(
          'div',
          { className: 'bar-track' },
          h('div', { className: 'bar-fill', style: `width: ${pct}%;` })
        ),
        h('span', { className: 'mono', style: 'text-align:right;font-size:13px;' }, String(item.value))
      );
    })
  );
}
