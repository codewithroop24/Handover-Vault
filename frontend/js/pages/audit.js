import { api } from '../api/index.js';
import { clear, h, svgIcon } from '../lib/dom.js';
import { csvEscape, formatDateTime } from '../lib/format.js';
import { createEmptyState } from '../ui/emptyState.js';
import { renderSkeletonList } from '../ui/skeleton.js';
import { createTable } from '../ui/table.js';
import { showToast } from '../ui/toast.js';

export async function render(container) {
  clear(container);
  container.appendChild(renderSkeletonList(6));

  let currentRows = [];
  let users = [];

  const filters = { action: '', actor: '', from: '', to: '' };
  const tableHost = h('div');

  const actionSel = h(
    'select',
    {
      className: 'select',
      style: 'width:auto;',
      'aria-label': 'Filter by action',
      onChange: () => {
        filters.action = actionSel.value;
        load();
      },
    },
    h('option', { value: '' }, 'All actions'),
    ...[
      'HANDOVER_CREATED',
      'HANDOVER_DELETED',
      'HANDOVER_RECALLED',
      'CLARIFICATION_REQUESTED',
      'STATUS_TRANSITION',
      'DOCUMENT_UPLOADED',
      'DOCUMENT_DELETED',
      'DOCUMENT_FLAGGED_SECRET',
      'MEMORY_CREATED',
      'MEMORY_ARCHIVED',
      'CHECKLIST_CREATED',
      'VENDOR_CREATED',
      'VENDOR_UPDATED',
      'VENDOR_DELETED',
      'VENDOR_INTERACTION_LOGGED',
      'VENDOR_LINKED',
      'VENDOR_UNLINKED',
      'TASK_CREATED',
      'TASK_STATUS_UPDATED',
      'SECRET_REF_SAVED',
      'MEMBER_ADDED',
      'MEMBER_ROLE_CHANGED',
    ].map((act) => h('option', { value: act }, act))
  );

  const actorSel = h(
    'select',
    {
      className: 'select',
      style: 'width:auto;',
      'aria-label': 'Filter by actor',
      onChange: () => {
        filters.actor = actorSel.value;
        load();
      },
    },
    h('option', { value: '' }, 'All actors')
  );

  const fromIn = h('input', {
    type: 'date',
    className: 'input mono',
    style: 'width:auto;',
    'aria-label': 'From date',
    onChange: () => {
      filters.from = fromIn.value;
      load();
    },
  });

  const toIn = h('input', {
    type: 'date',
    className: 'input mono',
    style: 'width:auto;',
    'aria-label': 'To date',
    onChange: () => {
      filters.to = toIn.value;
      load();
    },
  });

  function exportCsv() {
    const userMap = new Map(users.map((u) => [u.id, u.name]));
    const header = ['Timestamp', 'Actor', 'Action', 'From', 'To', 'HandoverID', 'Detail'];
    const lines = [
      header.map(csvEscape).join(','),
      ...currentRows.map((r) =>
        [
          r.timestamp,
          userMap.get(r.actorId) || r.actorId,
          r.action,
          r.fromStatus || '',
          r.toStatus || '',
          r.handoverId || '',
          r.detail,
        ]
          .map(csvEscape)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `handover-vault-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast(`Exported ${currentRows.length} audit row(s).`);
  }

  async function load() {
    const res = await api.listAudit(filters);
    currentRows = res.items || [];
    users = res.users || [];

    if (actorSel.options.length === 1 && users.length > 0) {
      for (const u of users) {
        actorSel.appendChild(h('option', { value: u.id }, u.name));
      }
    }

    const userMap = new Map(users.map((u) => [u.id, u]));
    clear(tableHost);

    if (currentRows.length === 0) {
      tableHost.appendChild(
        createEmptyState({
          icon: 'audit',
          title: 'No matching audit entries',
          message: 'Adjust action, actor, or date range filters to inspect historical events.',
        })
      );
      return;
    }

    tableHost.appendChild(
      createTable({
        columns: [
          {
            key: 'timestamp',
            label: 'Timestamp',
            render: (r) => h('span', { className: 'mono', style: 'font-size:12px;' }, formatDateTime(r.timestamp)),
          },
          {
            key: 'actor',
            label: 'Actor',
            render: (r) => userMap.get(r.actorId)?.name || 'System',
          },
          {
            key: 'action',
            label: 'Action',
            render: (r) => h('span', { className: 'mono', style: 'font-size:12px;' }, r.action),
          },
          {
            key: 'detail',
            label: 'Detail',
            render: (r) => r.detail,
          },
        ],
        rows: currentRows,
      })
    );
  }

  clear(container);
  container.append(
    h(
      'div',
      { className: 'page-header' },
      h(
        'div',
        null,
        h('h1', null, 'Audit Log'),
        h('p', { className: 'muted', style: 'margin-top:4px;' }, 'Immutable record of lifecycle transitions, document actions, and role changes.')
      ),
      h(
        'button',
        { type: 'button', className: 'btn btn-secondary', onClick: exportCsv },
        svgIcon('download', 'icon-sm'),
        'Export CSV'
      )
    ),
    h(
      'div',
      { className: 'toolbar' },
      h('div', { className: 'toolbar-group' }, actionSel, actorSel, fromIn, toIn)
    ),
    tableHost
  );

  await load();
}
