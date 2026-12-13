import { h, svgIcon } from '../lib/dom.js';

/**
 * Show an accessible toast notification in #toast-region.
 * @param {string} message
 * @param {{ actionLabel?: string, onAction?: () => void, duration?: number }} [opts]
 */
export function showToast(message, opts = {}) {
  const region = document.getElementById('toast-region');
  if (!region) return;

  const closeBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn-ghost',
      'aria-label': 'Dismiss notification',
      style: 'padding: 4px; min-height: 28px; color: inherit;',
      onClick: () => removeToast(),
    },
    svgIcon('x', 'icon-sm')
  );

  const actions = [];
  if (opts.actionLabel && typeof opts.onAction === 'function') {
    actions.push(
      h(
        'button',
        {
          type: 'button',
          className: 'toast-action',
          onClick: () => {
            removeToast();
            opts.onAction();
          },
        },
        opts.actionLabel
      )
    );
  }
  actions.push(closeBtn);

  const toastEl = h(
    'div',
    { className: 'toast', role: 'status' },
    h('span', null, message),
    h('div', { style: 'display:flex;align-items:center;gap:6px;flex-shrink:0;' }, ...actions)
  );

  region.appendChild(toastEl);
  const timer = setTimeout(removeToast, opts.duration || 4500);

  function removeToast() {
    clearTimeout(timer);
    if (toastEl.parentNode) toastEl.parentNode.removeChild(toastEl);
  }
}
