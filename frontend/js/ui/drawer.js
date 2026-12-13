import { h, svgIcon } from '../lib/dom.js';

/**
 * Open a right-side <dialog> drawer for document previews or vendor details.
 * @param {{ title: string, subtitle?: string, content: Node, footer?: Node | null }} opts
 */
export function openDrawer({ title, subtitle = '', content, footer = null }) {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const closeBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-ghost btn-icon',
      'aria-label': `Close ${title}`,
      onClick: () => close(),
    },
    svgIcon('x')
  );

  const dialog = h(
    'dialog',
    { className: 'hv-dialog hv-drawer', 'aria-labelledby': 'hv-drawer-title' },
    h(
      'div',
      { className: 'dialog-header' },
      h(
        'div',
        null,
        h('h2', { id: 'hv-drawer-title' }, title),
        subtitle ? h('p', { className: 'muted', style: 'font-size:12px;margin-top:2px;' }, subtitle) : null
      ),
      closeBtn
    ),
    h('div', { className: 'dialog-body' }, content),
    footer ? h('div', { className: 'dialog-footer' }, footer) : null
  );

  function close() {
    if (dialog.open) dialog.close();
  }

  dialog.addEventListener('close', () => {
    if (dialog.parentNode) dialog.parentNode.removeChild(dialog);
    if (opener && typeof opener.focus === 'function') opener.focus();
  });

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close();
  });

  document.body.appendChild(dialog);
  dialog.showModal();
  return { dialog, close };
}
