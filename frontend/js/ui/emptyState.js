import { h, svgIcon } from '../lib/dom.js';

/**
 * Consistent empty state block with icon, sentence, and optional primary action.
 * @param {{ icon?: string, title: string, message: string, actionLabel?: string, onAction?: () => void }} opts
 */
export function createEmptyState({
  icon = 'handovers',
  title,
  message,
  actionLabel = '',
  onAction = null,
}) {
  return h(
    'div',
    { className: 'empty-state' },
    svgIcon(icon, 'icon-lg'),
    h('h3', null, title),
    h('p', { className: 'muted', style: 'max-width:420px;' }, message),
    actionLabel && typeof onAction === 'function'
      ? h('button', { type: 'button', className: 'btn btn-primary', onClick: onAction }, actionLabel)
      : null
  );
}
