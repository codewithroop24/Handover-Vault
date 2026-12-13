import { h, svgIcon } from '../lib/dom.js';
import { openModal } from './modal.js';

/**
 * Accessible confirmation dialog with optional mandatory checkbox gate.
 * @param {{
 *   title: string,
 *   message: string,
 *   confirmLabel?: string,
 *   cancelLabel?: string,
 *   destructive?: boolean,
 *   checkboxLabel?: string,
 *   onConfirm: () => Promise<void> | void
 * }} opts
 */
export function openConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  checkboxLabel = '',
  onConfirm,
}) {
  return new Promise((resolve) => {
    let settled = false;
    const confirmBtn = h(
      'button',
      {
        type: 'button',
        className: destructive ? 'btn btn-danger' : 'btn btn-primary',
        disabled: Boolean(checkboxLabel),
      },
      confirmLabel
    );

    let checkbox = null;
    if (checkboxLabel) {
      checkbox = h('input', {
        type: 'checkbox',
        id: 'hv-confirm-gate',
        style: 'width:18px;height:18px;flex-shrink:0;',
        onChange: () => {
          confirmBtn.disabled = !checkbox.checked;
        },
      });
    }

    const body = h(
      'div',
      { style: 'display:flex;flex-direction:column;gap:14px;' },
      destructive
        ? h(
            'div',
            { className: 'secret-warning', style: 'margin-top:0;' },
            svgIcon('alert'),
            h('span', null, message)
          )
        : h('p', null, message),
      checkbox
        ? h(
            'label',
            {
              htmlFor: 'hv-confirm-gate',
              style: 'display:flex;align-items:flex-start;gap:10px;font-weight:500;cursor:pointer;',
            },
            checkbox,
            h('span', null, checkboxLabel)
          )
        : null
    );

    const cancelBtn = h('button', { type: 'button', className: 'btn btn-secondary' }, cancelLabel);
    const footer = h('div', { style: 'display:flex;gap:10px;' }, cancelBtn, confirmBtn);

    const { close } = openModal({
      title,
      content: body,
      footer,
      width: '480px',
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      },
    });

    cancelBtn.addEventListener('click', () => close());

    confirmBtn.addEventListener('click', async () => {
      confirmBtn.disabled = true;
      try {
        await onConfirm();
        settled = true;
        close();
        resolve(true);
      } catch (_err) {
        confirmBtn.disabled = false;
      }
    });
  });
}
