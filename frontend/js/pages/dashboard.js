import { api } from '../api/index.js';
import { clear, h, svgIcon } from '../lib/dom.js';
import { formatDate, formatDateTime, isOverdue } from '../lib/format.js';
import { can } from '../lib/rbac.js';
import { store } from '../store.js';
import { statusBadge } from '../ui/badge.js';
import { createBarChart } from '../ui/barChart.js';
import { createEmptyState } from '../ui/emptyState.js';
import { renderDashboardSkeleton } from '../ui/skeleton.js';
import { openCreateHandoverModal } from './createHandover.js';

export async function render(container) {
  clear(container);
  container.appendChild(renderDashboardSkeleton());

  const user = store.getState().user;
  const [hoRes, taskRes, memRes, vendorRes, auditRes] = await Promise.all([
    api.listHandovers(),
    api.listTasks(),
    api.listMemorySources().catch(() => ({ items: [] })),
    api.listVendors().catch(() => ({ items: [] })),
    can(user, 'audit:view') ? api.listAudit().catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
  ]);

  const handovers = hoRes.items || [];
  const users = hoRes.users || [];
  const tasks = taskRes.items || [];
  const memoryItems = (memRes.items || []).filter((m) => !m.archived);
  const vendors = vendorRes.items || [];
  const userName = (id) => users.find((u) => u.id === id)?.name || 'Member';

  const filters = { ...store.getState().dashboardFilters };
  const years = Array.from(
    new Set([
      ...handovers.map((ho) => ho.academicYear).filter(Boolean),
      ...memoryItems.map((m) => m.academicYear).filter(Boolean),
    ])
  ).sort((a, b) => b.localeCompare(a));

  const roles = Array.from(
    new Set([
      ...handovers.map((ho) => ho.societyRole).filter(Boolean),
      ...memoryItems.map((m) => m.role).filter(Boolean),
    ])
  ).sort();

  const events = Array.from(
    new Set([
      ...handovers.map((ho) => ho.eventCategory).filter(Boolean),
      ...memoryItems.map((m) => m.event).filter(Boolean),
    ])
  ).sort();

  const categories = Array.from(new Set(memoryItems.map((m) => m.category).filter(Boolean))).sort();

  const bodyHost = h('div', { style: 'display:flex;flex-direction:column;gap:20px;' });

  function renderDashboardBody() {
    clear(bodyHost);
    store.setDashboardFilters(filters);

    const filteredHandovers = handovers.filter((ho) => {
      if (filters.academicYear !== 'all' && ho.academicYear !== filters.academicYear) return false;
      if (filters.role !== 'all' && ho.societyRole !== filters.role) return false;
      if (filters.event !== 'all' && ho.eventCategory !== filters.event) return false;
      if (filters.status !== 'all' && ho.status !== filters.status) return false;
      return true;
    });

    const filteredHoIds = new Set(filteredHandovers.map((ho) => ho.id));
    const hasHoFilter =
      filters.academicYear !== 'all' ||
      filters.role !== 'all' ||
      filters.event !== 'all' ||
      filters.status !== 'all';

    const filteredTasks = hasHoFilter
      ? tasks.filter((t) => filteredHoIds.has(t.handoverId))
      : tasks;

    const filteredMemory = memoryItems.filter((m) => {
      if (filters.academicYear !== 'all' && m.academicYear !== filters.academicYear) return false;
      if (filters.role !== 'all' && m.role !== filters.role) return false;
      if (filters.event !== 'all' && m.event !== filters.event) return false;
      if (filters.category !== 'all' && m.category !== filters.category) return false;
      return true;
    });

    const totalCount = filteredHandovers.length;
    const pendingCount = filteredHandovers.filter((ho) => ho.status !== 'accepted').length;
    const acceptedCount = filteredHandovers.filter((ho) => ho.status === 'accepted').length;
    const pendingTasks = filteredTasks.filter((t) => t.status !== 'done');
    const completedTasks = filteredTasks.filter((t) => t.status === 'done');
    const overdueTasks = pendingTasks.filter((t) => isOverdue(t.dueDate, t.status));

    const activeVendors = vendors.filter((v) => v.type === 'Vendor' || v.type === 'Venue');
    const activeSponsors = vendors.filter((v) => v.type === 'Sponsor');
    const todayIso = new Date().toISOString().slice(0, 10);
    const upcomingFollowUps = vendors
      .filter((v) => v.followUpDate || v.nextFollowUp)
      .map((v) => ({ ...v, nextFollowUp: v.followUpDate || v.nextFollowUp }))
      .sort((a, b) => a.nextFollowUp.localeCompare(b.nextFollowUp));

    const statusCounts = [
      { label: 'Draft', value: filteredHandovers.filter((ho) => ho.status === 'draft').length },
      { label: 'Sent', value: filteredHandovers.filter((ho) => ho.status === 'sent').length },
      { label: 'Received', value: filteredHandovers.filter((ho) => ho.status === 'received').length },
      { label: 'Accepted', value: acceptedCount },
    ];

    const awaitingItems = filteredHandovers.filter((ho) => {
      if (user.group === 'IncomingLead') {
        return ho.toUserId === user.id && (ho.status === 'sent' || ho.status === 'received');
      }
      if (user.group === 'OutgoingLead') {
        return ho.fromUserId === user.id && ho.status === 'draft';
      }
      return ho.status !== 'accepted';
    });

    const activityRows = can(user, 'audit:view')
      ? (auditRes.items || []).slice(0, 8)
      : [
          ...filteredHandovers.map((ho) => ({
            timestamp: ho.updatedAt,
            detail: `Handover "${ho.title}" (${ho.status})`,
            actorId: ho.fromUserId,
          })),
          ...filteredMemory.map((m) => ({
            timestamp: m.updatedAt,
            detail: `Memory record "${m.title}" (${m.category})`,
            actorId: m.createdBy || m.authorId,
          })),
        ]
          .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
          .slice(0, 8);

    const kpis = h(
      'section',
      { className: 'kpi-grid', 'aria-label': 'Society key metrics' },
      kpiCard('Total Handovers', totalCount, 'Filtered society scope', () => {
        store.setHandoverFilter('all');
        window.location.hash = '#/handovers';
      }),
      kpiCard('Pending Handovers', pendingCount, 'Draft, Sent, or Received', () => {
        store.setHandoverFilter('sent');
        window.location.hash = '#/handovers';
      }),
      kpiCard('Completed Handovers', acceptedCount, 'Locked in Vault', () => {
        store.setHandoverFilter('accepted');
        window.location.hash = '#/handovers';
      }),
      kpiCard('Pending Tasks', pendingTasks.length, `${overdueTasks.length} overdue`, () => {
        store.setTaskFilter({ overdueOnly: overdueTasks.length > 0, status: 'todo' });
        window.location.hash = '#/checklists';
      }),
      kpiCard('Completed Tasks', completedTasks.length, 'Checklist items done', () => {
        store.setTaskFilter({ overdueOnly: false, status: 'done' });
        window.location.hash = '#/checklists';
      }),
      kpiCard('Memory Records', filteredMemory.length, 'Indexed knowledge sources', () => {
        window.location.hash = '#/memory';
      }),
      kpiCard(
        'Vendors & Sponsors',
        `${activeVendors.length} / ${activeSponsors.length}`,
        'Active vendors / sponsors',
        () => {
          store.setVendorFilter({ type: 'all', followUpOnly: false });
          window.location.hash = '#/vendors';
        }
      ),
      kpiCard('Upcoming Follow-ups', upcomingFollowUps.length, 'Scheduled outreach dates', () => {
        store.setVendorFilter({ type: 'all', followUpOnly: true });
        window.location.hash = '#/vendors';
      })
    );

    const chartCard = h(
      'section',
      { className: 'card' },
      h('div', { className: 'card-header' }, h('h2', null, 'Handover status distribution')),
      createBarChart(statusCounts)
    );

    const awaitingCard = h(
      'section',
      { className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h('h2', null, 'Awaiting action'),
        h('a', { href: '#/handovers', className: 'btn btn-ghost btn-sm' }, 'View all')
      ),
      awaitingItems.length === 0
        ? createEmptyState({
            icon: 'check',
            title: 'Nothing awaiting action',
            message: 'All filtered handovers for your role are complete.',
          })
        : h(
            'div',
            { className: 'list-rows' },
            ...awaitingItems.slice(0, 5).map((ho) =>
              h(
                'div',
                { className: 'list-row' },
                h(
                  'div',
                  { style: 'min-width:0;' },
                  h(
                    'a',
                    { href: `#/handovers/${encodeURIComponent(ho.id)}`, style: 'font-weight:600;display:block;' },
                    ho.title
                  ),
                  h(
                    'div',
                    { className: 'meta-line' },
                    h('span', null, ho.societyRole),
                    h('span', { 'aria-hidden': 'true' }, '·'),
                    h('span', null, ho.academicYear || '2025-26'),
                    h('span', { 'aria-hidden': 'true' }, '·'),
                    h('span', null, `Due ${formatDate(ho.dueDate)}`)
                  )
                ),
                statusBadge(ho.status)
              )
            )
          )
    );

    const followUpCard = h(
      'section',
      { className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h('h2', null, 'Upcoming follow-ups'),
        h('a', { href: '#/vendors', className: 'btn btn-ghost btn-sm' }, 'Open directory')
      ),
      upcomingFollowUps.length === 0
        ? createEmptyState({
            icon: 'clock',
            title: 'No scheduled follow-ups',
            message: 'Add follow-up dates in Vendors & Sponsors to track outreach.',
          })
        : h(
            'div',
            { className: 'list-rows' },
            ...upcomingFollowUps.slice(0, 6).map((v) =>
              h(
                'div',
                { className: 'list-row' },
                h(
                  'div',
                  { style: 'min-width:0;' },
                  h('a', { href: '#/vendors', style: 'font-weight:600;display:block;' }, v.name),
                  h(
                    'div',
                    { className: 'meta-line' },
                    h('span', null, v.type),
                    h('span', { 'aria-hidden': 'true' }, '·'),
                    h('span', null, v.contactPerson),
                    h('span', { 'aria-hidden': 'true' }, '·'),
                    h('span', { className: 'mono' }, formatDate(v.nextFollowUp))
                  )
                ),
                v.nextFollowUp < todayIso
                  ? h('span', { className: 'overdue-flag' }, svgIcon('clock', 'icon-sm'), 'Due')
                  : h('span', { className: 'muted mono', style: 'font-size:12px;' }, formatDate(v.nextFollowUp))
              )
            )
          )
    );

    const activityCard = h(
      'section',
      { className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h('h2', null, 'Recent society updates'),
        can(user, 'audit:view')
          ? h('a', { href: '#/audit', className: 'btn btn-ghost btn-sm' }, 'Audit log')
          : null
      ),
      activityRows.length === 0
        ? createEmptyState({
            icon: 'audit',
            title: 'No recent activity',
            message: 'Society updates, handovers, and memory additions will appear here.',
          })
        : h(
            'div',
            { className: 'list-rows' },
            ...activityRows.map((row) =>
              h(
                'div',
                { className: 'list-row' },
                h(
                  'div',
                  { style: 'min-width:0;' },
                  h('div', { style: 'font-size:14px;font-weight:500;' }, row.detail),
                  h(
                    'div',
                    { className: 'meta-line' },
                    h('span', null, userName(row.actorId)),
                    h('span', { 'aria-hidden': 'true' }, '·'),
                    h('span', { className: 'mono' }, formatDateTime(row.timestamp))
                  )
                )
              )
            )
          )
    );

    bodyHost.append(
      ...[
        kpis,
        h('div', { className: 'dashboard-grid' }, chartCard, awaitingCard),
        h('div', { className: 'dashboard-grid' }, activityCard, followUpCard),
      ].filter(Boolean)
    );
  }

  function makeSelect(label, key, options) {
    const sel = h(
      'select',
      {
        className: 'select',
        'aria-label': label,
        onChange: (e) => {
          filters[key] = e.target.value;
          renderDashboardBody();
        },
      },
      h('option', { value: 'all', selected: filters[key] === 'all' }, `All ${label}`),
      ...options.map((opt) =>
        h('option', { value: opt.value, selected: filters[key] === opt.value }, opt.label)
      )
    );
    return sel;
  }

  const yearSel = makeSelect(
    'Academic Years',
    'academicYear',
    years.map((y) => ({ value: y, label: y }))
  );
  const roleSel = makeSelect(
    'Society Roles',
    'role',
    roles.map((r) => ({ value: r, label: r }))
  );
  const eventSel = makeSelect(
    'Events',
    'event',
    events.map((ev) => ({ value: ev, label: ev }))
  );
  const statusSel = makeSelect('Statuses', 'status', [
    { value: 'draft', label: 'Draft' },
    { value: 'sent', label: 'Sent' },
    { value: 'received', label: 'Received' },
    { value: 'accepted', label: 'Accepted' },
  ]);
  const catSel = makeSelect(
    'Record Categories',
    'category',
    categories.map((c) => ({ value: c, label: c }))
  );

  const resetBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-ghost btn-sm',
      onClick: () => {
        Object.assign(filters, {
          academicYear: 'all',
          role: 'all',
          event: 'all',
          status: 'all',
          category: 'all',
        });
        yearSel.value = 'all';
        roleSel.value = 'all';
        eventSel.value = 'all';
        statusSel.value = 'all';
        catSel.value = 'all';
        renderDashboardBody();
      },
    },
    'Reset filters'
  );

  clear(container);

  const header = h(
    'div',
    { className: 'page-header' },
    h(
      'div',
      null,
      h('h1', null, `Welcome back, ${user.name}`),
      h(
        'p',
        { className: 'muted', style: 'margin-top:4px;' },
        `${user.societyRole} · Society operational memory, handovers, and checklists.`
      )
    ),
    h(
      'div',
      { style: 'display:flex;gap:8px;flex-wrap:wrap;' },
      h('a', { href: '#/assistant', className: 'btn btn-secondary' }, svgIcon('assistant', 'icon-sm'), 'Ask Assistant'),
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
    )
  );

  const filterBar = h(
    'section',
    { className: 'filter-bar', 'aria-label': 'Dashboard filters' },
    yearSel,
    roleSel,
    eventSel,
    statusSel,
    catSel,
    resetBtn
  );

  container.append(header, filterBar, bodyHost);
  renderDashboardBody();
}

function kpiCard(label, value, sub, onClick) {
  return h(
    'button',
    { type: 'button', className: 'kpi-card', onClick },
    h('span', { className: 'muted', style: 'font-size:13px;font-weight:500;' }, label),
    h('span', { className: 'kpi-value' }, String(value)),
    h('span', { className: 'muted', style: 'font-size:12px;' }, sub)
  );
}
