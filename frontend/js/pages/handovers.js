import { api } from '../api/index.js';
import { clear, h, svgIcon } from '../lib/dom.js';
import { formatDate } from '../lib/format.js';
import { can } from '../lib/rbac.js';
import { store } from '../store.js';
import { statusBadge, userAvatar } from '../ui/badge.js';
import { openConfirmDialog } from '../ui/confirm.js';
import { createEmptyState } from '../ui/emptyState.js';
import { renderSkeletonList } from '../ui/skeleton.js';
import { createTable } from '../ui/table.js';
import { showToast } from '../ui/toast.js';
import { openCreateHandoverModal } from './createHandover.js';

export async function render(container, params = {}) {
  clear(container);
  container.appendChild(renderSkeletonList(6));

  const user = store.getState().user;
  const { items = [], users = [] } = await api.listHandovers();

  let statusFilter = store.getState().handoverStatusFilter || 'all';
  let yearFilter = 'all';
  let searchTerm = store.getState().searchQuery || '';
  let sortBy = 'updated';
  let debounceTimer = null;

  const userMap = new Map(users.map((u) => [u.id, u]));
  const years = Array.from(new Set(items.map((ho) => ho.academicYear).filter(Boolean))).sort((a, b) =>
    b.localeCompare(a)
  );

  const listHost = h('div');

  const searchInput = h('input', {
    type: 'search',
    className: 'input',
    style: 'width:240px;',
    placeholder: 'Filter by title, role, or event...',
    'aria-label': 'Search handovers',
    value: searchTerm,
    onInput: (e) => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        searchTerm = e.target.value.trim().toLowerCase();
        renderRows();
      }, 250);
    },
  });

  const yearSelect = h(
    'select',
    {
      className: 'select',
      style: 'width:auto;',
      'aria-label': 'Filter by academic year',
      onChange: (e) => {
        yearFilter = e.target.value;
        renderRows();
      },
    },
    h('option', { value: 'all' }, 'All years'),
    ...years.map((y) => h('option', { value: y }, y))
  );

  const sortSelect = h(
    'select',
    {
      className: 'select',
      style: 'width:auto;',
      'aria-label': 'Sort handovers',
      onChange: (e) => {
        sortBy = e.target.value;
        renderRows();
      },
    },
    h('option', { value: 'updated' }, 'Sort: Recently updated'),
    h('option', { value: 'due' }, 'Sort: Due date'),
    h('option', { value: 'title' }, 'Sort: Title (A–Z)')
  );

  const statuses = [
    { id: 'all', label: 'All' },
    { id: 'draft', label: 'Draft' },
    { id: 'sent', label: 'Sent' },
    { id: 'received', label: 'Received' },
    { id: 'accepted', label: 'Accepted' },
  ];

  const segmented = h(
    'div',
    { className: 'segmented', role: 'group', 'aria-label': 'Status filter' },
    ...statuses.map((st) =>
      h(
        'button',
        {
          type: 'button',
          className: st.id === statusFilter ? 'segmented-btn active' : 'segmented-btn',
          onClick: () => {
            statusFilter = st.id;
            store.setHandoverFilter(st.id);
            Array.from(segmented.children).forEach((btn, idx) => {
              btn.className = statuses[idx].id === statusFilter ? 'segmented-btn active' : 'segmented-btn';
            });
            renderRows();
          },
        },
        st.label
      )
    )
  );

  function renderRows() {
    clear(listHost);
    let filtered = items.filter((ho) => {
      if (statusFilter !== 'all' && ho.status !== statusFilter) return false;
      if (yearFilter !== 'all' && ho.academicYear !== yearFilter) return false;
      if (searchTerm) {
        const hay = `${ho.title} ${ho.societyRole} ${ho.eventCategory || ''} ${ho.academicYear || ''}`.toLowerCase();
        if (!hay.includes(searchTerm)) return false;
      }
      return true;
    });

    filtered = filtered.slice().sort((a, b) => {
      if (sortBy === 'due') return (a.dueDate || '').localeCompare(b.dueDate || '');
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });

    if (filtered.length === 0) {
      listHost.appendChild(
        createEmptyState({
          icon: 'handovers',
          title: 'No matching handovers',
          message: 'Adjust your filters or create a new handover package.',
          actionLabel: can(user, 'handover:create') ? 'New Handover' : '',
          onAction: () => openCreateHandoverModal({ onSaved: () => render(container) }),
        })
      );
      return;
    }

    listHost.appendChild(
      createTable({
        onRowClick: (row) => {
          window.location.hash = `#/handovers/${encodeURIComponent(row.id)}`;
        },
        columns: [
          {
            key: 'title',
            label: 'Handover',
            render: (row) =>
              h(
                'div',
                null,
                h(
                  'a',
                  {
                    href: `#/handovers/${encodeURIComponent(row.id)}`,
                    style: 'font-weight:600;display:block;',
                  },
                  row.title
                ),
                h(
                  'div',
                  { className: 'meta-line' },
                  h('span', null, row.academicYear || '2025-26'),
                  h('span', { 'aria-hidden': 'true' }, '·'),
                  h('span', null, row.societyRole),
                  row.eventCategory ? h('span', { 'aria-hidden': 'true' }, '·') : null,
                  row.eventCategory ? h('span', null, row.eventCategory) : null
                )
              ),
          },
          {
            key: 'transfer',
            label: 'Transfer',
            render: (row) => {
              const fromUser = userMap.get(row.fromUserId);
              const toUser = userMap.get(row.toUserId);
              return h(
                'div',
                { style: 'display:flex;align-items:center;gap:6px;' },
                userAvatar(fromUser, true),
                h('span', { style: 'font-size:13px;' }, fromUser?.name || '—'),
                svgIcon('arrow-right', 'icon-sm'),
                userAvatar(toUser, true),
                h('span', { style: 'font-size:13px;' }, toUser?.name || 'Unassigned')
              );
            },
          },
          {
            key: 'status',
            label: 'Status',
            render: (row) =>
              h(
                'div',
                { style: 'display:flex;flex-direction:column;align-items:flex-start;gap:4px;' },
                statusBadge(row.status),
                (row.clarificationNote || row.clarificationMessage)
                  ? h('span', { style: 'font-size:11px;color:var(--status-warn-fg);font-weight:600;' }, 'Clarification requested')
                  : null
              ),
          },
          {
            key: 'dueDate',
            label: 'Due Date',
            render: (row) => h('span', { className: 'mono' }, formatDate(row.dueDate)),
          },
          {
            key: 'contents',
            label: 'Contents',
            render: (row) =>
              h(
                'span',
                { className: 'mono muted', style: 'font-size:12px;' },
                `${row.documentCount ?? 0} docs · ${row.taskCount ?? 0} tasks`
              ),
          },
          {
            key: 'actions',
            label: 'Actions',
            align: 'right',
            render: (row) =>
              h(
                'div',
                { style: 'display:inline-flex;gap:6px;' },
                h(
                  'a',
                  {
                    href: `#/handovers/${encodeURIComponent(row.id)}`,
                    className: 'btn btn-secondary btn-sm',
                  },
                  'Open'
                ),
                can(user, 'handover:delete', row)
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn-ghost btn-sm',
                        'aria-label': `Delete ${row.title}`,
                        onClick: () => {
                          openConfirmDialog({
                            title: 'Delete draft handover',
                            message: `Permanently delete "${row.title}" and its draft documents?`,
                            confirmLabel: 'Delete draft',
                            destructive: true,
                            onConfirm: async () => {
                              await api.deleteHandover(row.id);
                              showToast(`Deleted "${row.title}"`);
                              render(container);
                            },
                          });
                        },
                      },
                      svgIcon('trash', 'icon-sm')
                    )
                  : null
              ),
          },
        ],
        rows: filtered,
      })
    );
  }

  clear(container);
  container.append(
    ...[
      h(
        'div',
        { className: 'page-header' },
        h(
          'div',
          null,
          h('h1', null, 'Handovers'),
          h('p', { className: 'muted', style: 'margin-top:4px;' }, 'Draft, review, request clarifications, and archive leadership transitions.')
        ),
        can(user, 'handover:create')
          ? h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary',
                onClick: () => openCreateHandoverModal({ onSaved: () => render(container) }),
              },
              svgIcon('plus', 'icon-sm'),
              'New Handover'
            )
          : null
      ),
      h(
        'div',
        { className: 'toolbar' },
        segmented,
        h('div', { className: 'toolbar-group' }, yearSelect, searchInput, sortSelect)
      ),
      listHost,
    ].filter(Boolean)
  );

  renderRows();
  if (params?.openCreate && can(user, 'handover:create')) {
    openCreateHandoverModal({ onSaved: () => render(container) });
  }
}
