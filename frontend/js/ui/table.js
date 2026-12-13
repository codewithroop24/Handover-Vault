import { h } from '../lib/dom.js';

/**
 * Render a responsive data table using DocumentFragment batching.
 * @param {{
 *   columns: Array<{ key: string, label: string, align?: 'left'|'right', render: (row: any) => Node | string }>,
 *   rows: any[],
 *   responsive?: boolean,
 *   onRowClick?: (row: any) => void
 * }} opts
 */
export function createTable({ columns, rows, responsive = true, onRowClick = null }) {
  const thead = h(
    'thead',
    null,
    h(
      'tr',
      null,
      ...columns.map((col) =>
        h(
          'th',
          { style: col.align === 'right' ? 'text-align:right;' : '' },
          col.label
        )
      )
    )
  );

  const tbody = h('tbody');
  const frag = document.createDocumentFragment();

  for (const row of rows) {
    const tr = h(
      'tr',
      {
        style: onRowClick ? 'cursor:pointer;' : '',
        onClick: onRowClick
          ? (e) => {
              if (e.target instanceof HTMLElement && e.target.closest('button, a, select, input')) {
                return;
              }
              onRowClick(row);
            }
          : null,
      },
      ...columns.map((col) =>
        h(
          'td',
          {
            'data-label': col.label,
            style: col.align === 'right' ? 'text-align:right;' : '',
          },
          col.render(row)
        )
      )
    );
    frag.appendChild(tr);
  }
  tbody.appendChild(frag);

  const table = h(
    'table',
    { className: responsive ? 'data-table responsive-table' : 'data-table' },
    thead,
    tbody
  );

  return h('div', { className: 'table-wrap' }, table);
}
