import { h, svgIcon } from '../lib/dom.js';

const STATUS_META = {
  draft: { label: 'Draft', icon: 'pencil', cls: 'status-draft' },
  sent: { label: 'Sent', icon: 'send', cls: 'status-sent' },
  received: { label: 'Received', icon: 'eye', cls: 'status-received' },
  accepted: { label: 'Accepted', icon: 'lock', cls: 'status-accepted' },
};

/**
 * Monochrome status badge distinguishable by border/fill and icon without color.
 * @param {string} status
 */
export function statusBadge(status) {
  const meta = STATUS_META[status] || STATUS_META.draft;
  return h(
    'span',
    {
      className: `status-badge ${meta.cls}`,
      'aria-label': `Status: ${meta.label}`,
    },
    svgIcon(meta.icon, 'icon-sm'),
    meta.label
  );
}

/**
 * Priority indicator using font weight and icon rather than color.
 * @param {'low'|'medium'|'high'} priority
 */
export function priorityLabel(priority) {
  const p = priority || 'medium';
  const label = p.charAt(0).toUpperCase() + p.slice(1);
  return h(
    'span',
    { className: `priority-label priority-${p}` },
    p === 'high' ? svgIcon('alert', 'icon-sm') : null,
    `${label} priority`
  );
}

/**
 * Explicit overdue badge with clock icon.
 */
export function overdueFlag() {
  return h(
    'span',
    { className: 'overdue-flag', 'aria-label': 'Overdue task' },
    svgIcon('clock', 'icon-sm'),
    'Overdue'
  );
}

/**
 * User initials avatar.
 * @param {{ name?: string, avatarInitials?: string } | null | undefined} user
 * @param {boolean} [small=false]
 */
export function userAvatar(user, small = false) {
  const initials =
    user?.avatarInitials ||
    (user?.name || 'U')
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('');
  return h(
    'span',
    {
      className: small ? 'avatar avatar-sm' : 'avatar',
      title: user?.name || 'Member',
      'aria-hidden': 'true',
    },
    initials || 'HV'
  );
}
