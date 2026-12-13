import { h, svgIcon } from '../lib/dom.js';

/**
 * Open a native <dialog> modal with Esc close, backdrop click close, and focus restoration.
 * @param {{ title: string, content: Node, footer?: Node | null, width?: string, onClose?: () => void }} opts
 */
export function openModal({ title, content, footer = null, width = '', onClose = null }) {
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
    {
      className: 'hv-dialog',
      'aria-labelledby': 'hv-modal-title',
      style: width ? `width: min(${width}, calc(100vw - 24px));` : '',
    },
    h(
      'div',
      { className: 'dialog-header' },
      h('h2', { id: 'hv-modal-title' }, title),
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
    if (typeof onClose === 'function') onClose();
  });

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close();
  });

  document.body.appendChild(dialog);
  dialog.showModal();

  return { dialog, close };
}
