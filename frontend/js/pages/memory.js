import { api } from '../api/index.js';
import { clear, h, renderSafeTextBlocks, svgIcon } from '../lib/dom.js';
import { formatDate } from '../lib/format.js';
import { can } from '../lib/rbac.js';
import { scanFields, SECRET_WARNING_MESSAGE } from '../lib/secretScanner.js';
import { validateMemorySource } from '../lib/validators.js';
import { store } from '../store.js';
import { openConfirmDialog } from '../ui/confirm.js';
import { openDrawer } from '../ui/drawer.js';
import { createEmptyState } from '../ui/emptyState.js';
import { openModal } from '../ui/modal.js';
import { renderSkeletonList } from '../ui/skeleton.js';
import { showToast } from '../ui/toast.js';

const PAGE_SIZE = 6;
const DEFAULT_CATEGORIES = [
  'Event budget',
  'Sponsorship information',
  'Event planning records',
  'Venue information',
  'Important procedures',
  'Lessons learned',
  'Vendor experiences',
  'Event reports',
  'Meeting summaries',
  'Technical documentation',
  'Society policies',
];

function getBodyText(m) {
  return m?.content || [m?.description, m?.excerpt].filter(Boolean).join('\n\n') || '';
}

export async function render(container) {
  clear(container);
  container.appendChild(renderSkeletonList(6));

  const user = store.getState().user;
  const memRes = await api.listMemorySources({ includeArchived: true, pageSize: 200 });
  const items = memRes.allItems || memRes.items || [];
  const users = memRes.users || [];
  const userMap = new Map(users.map((u) => [u.id, u]));
  const categories = Array.from(new Set([...DEFAULT_CATEGORIES, ...items.map((m) => m.category).filter(Boolean)])).sort();

  let query = (store.getState().searchQuery || '').toLowerCase();
  let categoryFilter = 'all';
  let yearFilter = 'all';
  let eventFilter = 'all';
  let roleFilter = 'all';
  let showArchived = false;
  let page = 1;
  let debounceTimer = null;

  const years = Array.from(new Set(items.map((m) => m.academicYear).filter(Boolean))).sort((a, b) =>
    b.localeCompare(a)
  );
  const events = Array.from(new Set(items.map((m) => m.event).filter(Boolean))).sort();
  const roles = Array.from(new Set(items.map((m) => m.role).filter(Boolean))).sort();

  const host = h('div');

  function openSourceDrawer(mem) {
    openDrawer({
      title: mem.title,
      subtitle: `${mem.category} · ${mem.academicYear || '2025-26'} · ${mem.role || 'Society'}`,
      content: h(
        'div',
        { style: 'display:flex;flex-direction:column;gap:12px;' },
        h(
          'div',
          { className: 'meta-line' },
          h('span', null, `Event: ${mem.event || 'General'}`),
          h('span', { 'aria-hidden': 'true' }, '·'),
          h('span', null, `Author: ${userMap.get(mem.createdBy || mem.authorId)?.name || 'Member'}`),
          h('span', { 'aria-hidden': 'true' }, '·'),
          h('span', { className: 'mono' }, `Updated ${formatDate(mem.updatedAt)}`)
        ),
        (mem.tags || []).length > 0
          ? h(
              'div',
              { className: 'meta-line' },
              h('span', { className: 'muted' }, `Tags: ${(mem.tags || []).join(', ')}`)
            )
          : null,
        h('hr', { className: 'divider' }),
        renderSafeTextBlocks(getBodyText(mem))
      ),
    });
  }

  function openMemoryModal(existing = null) {
    const titleIn = h('input', { className: 'input', value: existing?.title || '', placeholder: 'e.g., TechFest Stage & Sound SOP' });
    const catSel = h(
      'select',
      { className: 'select' },
      ...categories.map((c) => h('option', { value: c, selected: (existing?.category || categories[0]) === c }, c))
    );
    const yearIn = h('input', { className: 'input mono', value: existing?.academicYear || '2025-26' });
    const eventIn = h('input', { className: 'input', value: existing?.event || '', placeholder: 'e.g., TechFest 2026' });
    const roleIn = h('input', { className: 'input', value: existing?.role || user?.societyRole || '' });
    const tagsIn = h('input', { className: 'input', value: (existing?.tags || []).join(', '), placeholder: 'budget, vendors, checklist' });
    const contentIn = h('textarea', {
      className: 'textarea',
      style: 'min-height:140px;',
      value: getBodyText(existing),
      placeholder: 'Record operational details, exact numbers, timelines, and lessons learned...',
    });

    const errTitle = h('div', { className: 'field-error', hidden: true });
    const errContent = h('div', { className: 'field-error', hidden: true });
    const warnBox = h('div');

    function checkSecrets() {
      clear(warnBox);
      const hits = scanFields({ Title: titleIn.value, Content: contentIn.value });
      if (hits.length > 0) {
        warnBox.appendChild(
          h('div', { className: 'secret-warning' }, svgIcon('alert'), h('span', null, SECRET_WARNING_MESSAGE))
        );
        return true;
      }
      return false;
    }

    titleIn.addEventListener('input', checkSecrets);
    contentIn.addEventListener('input', checkSecrets);

    const saveBtn = h('button', { type: 'button', className: 'btn btn-primary' }, existing ? 'Save Changes' : 'Add Record');
    const cancelBtn = h('button', { type: 'button', className: 'btn btn-secondary' }, 'Cancel');

    const { close } = openModal({
      title: existing ? `Edit: ${existing.title}` : 'Add Society Memory Record',
      content: h(
        'div',
        { style: 'display:flex;flex-direction:column;gap:12px;' },
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Title'), titleIn, errTitle),
        h(
          'div',
          { className: 'form-grid-2' },
          h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Category'), catSel),
          h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Academic Year'), yearIn)
        ),
        h(
          'div',
          { className: 'form-grid-2' },
          h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Event'), eventIn),
          h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Role'), roleIn)
        ),
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Tags (comma-separated)'), tagsIn),
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Content'), contentIn, errContent),
        warnBox
      ),
      footer: h('div', { style: 'display:flex;gap:8px;' }, cancelBtn, saveBtn),
      width: '660px',
    });

    cancelBtn.addEventListener('click', () => close());
    saveBtn.addEventListener('click', async () => {
      const payload = {
        id: existing?.id,
        title: titleIn.value.trim(),
        category: catSel.value,
        academicYear: yearIn.value.trim() || '2025-26',
        event: eventIn.value.trim() || 'General Operations',
        role: roleIn.value.trim() || 'General',
        tags: tagsIn.value
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        content: contentIn.value.trim(),
      };
      const check = validateMemorySource(payload);
      errTitle.hidden = !check.errors.title;
      errTitle.textContent = check.errors.title || '';
      errContent.hidden = !check.errors.content;
      errContent.textContent = check.errors.content || '';
      if (!check.valid || checkSecrets()) return;

      saveBtn.disabled = true;
      try {
        await api.saveMemorySource(payload);
        showToast(existing ? 'Memory record updated.' : 'Memory record added to Vault.');
        close();
        render(container);
      } catch (err) {
        showToast(err?.message || 'Unable to save memory record.');
        saveBtn.disabled = false;
      }
    });
  }

  function renderResults() {
    clear(host);

    const filtered = items.filter((m) => {
      if (!showArchived && m.archived) return false;
      if (categoryFilter !== 'all' && m.category !== categoryFilter) return false;
      if (yearFilter !== 'all' && m.academicYear !== yearFilter) return false;
      if (eventFilter !== 'all' && m.event !== eventFilter) return false;
      if (roleFilter !== 'all' && m.role !== roleFilter) return false;
      if (query) {
        const hay = `${m.title} ${getBodyText(m)} ${m.category} ${m.event} ${m.role} ${(m.tags || []).join(' ')}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (page > totalPages) page = totalPages;
    const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

    if (filtered.length === 0) {
      host.appendChild(
        createEmptyState({
          icon: 'memory',
          title: 'No matching memory records',
          message: 'Adjust search or filters, or add a new institutional playbook or record.',
          actionLabel: can(user, 'memory:create') ? 'Add Record' : '',
          onAction: () => openMemoryModal(null),
        })
      );
      return;
    }

    const grid = h(
      'div',
      { className: 'memory-grid' },
      ...pageRows.map((m) => {
        const canEdit = can(user, 'memory:edit', m);
        const canArchive = can(user, 'memory:archive', m) && !m.archived;
        const bodyText = getBodyText(m);
        return h(
          'article',
          { className: 'card memory-card' },
          h(
            'div',
            { style: 'display:flex;justify-content:space-between;align-items:flex-start;gap:8px;' },
            h('h3', { style: 'font-size:16px;' }, m.title),
            m.archived
              ? h('span', { className: 'status-badge status-draft' }, svgIcon('archive', 'icon-sm'), 'Archived')
              : h('span', { className: 'evidence-tag' }, m.category)
          ),
          h(
            'div',
            { className: 'meta-line' },
            h('span', null, m.academicYear || '2025-26'),
            h('span', { 'aria-hidden': 'true' }, '·'),
            h('span', null, m.role || 'General'),
            h('span', { 'aria-hidden': 'true' }, '·'),
            h('span', null, m.event || 'General')
          ),
          h(
            'p',
            { style: 'font-size:13px;color:var(--text-muted);flex:1;' },
            bodyText.length > 180 ? `${bodyText.slice(0, 180)}...` : bodyText
          ),
          (m.tags || []).length > 0
            ? h('div', { className: 'meta-line', style: 'font-size:12px;' }, `Tags: ${m.tags.join(', ')}`)
            : null,
          h(
            'div',
            { style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;padding-top:6px;border-top:1px solid var(--border);' },
            h('span', { className: 'muted mono', style: 'font-size:12px;' }, formatDate(m.updatedAt)),
            h(
              'div',
              { style: 'display:inline-flex;gap:6px;' },
              h(
                'button',
                { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => openSourceDrawer(m) },
                'Preview'
              ),
              canEdit
                ? h(
                    'button',
                    { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => openMemoryModal(m) },
                    'Edit'
                  )
                : null,
              canArchive
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-ghost btn-sm',
                      'aria-label': `Archive ${m.title}`,
                      onClick: () =>
                        openConfirmDialog({
                          title: 'Archive memory record',
                          message: `Archive "${m.title}"? Archived records stay in audit history but are hidden from default search.`,
                          confirmLabel: 'Archive record',
                          onConfirm: async () => {
                            await api.archiveMemorySource(m.id);
                            showToast(`Archived "${m.title}"`);
                            render(container);
                          },
                        }),
                    },
                    svgIcon('archive', 'icon-sm')
                  )
                : null
            )
          )
        );
      })
    );

    const pager = h(
      'div',
      { style: 'display:flex;justify-content:space-between;align-items:center;margin-top:16px;' },
      h('span', { className: 'muted mono', style: 'font-size:12px;' }, `Showing ${pageRows.length} of ${filtered.length} records · Page ${page}/${totalPages}`),
      h(
        'div',
        { style: 'display:flex;gap:8px;' },
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            disabled: page <= 1,
            onClick: () => {
              page -= 1;
              renderResults();
            },
          },
          'Previous'
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            disabled: page >= totalPages,
            onClick: () => {
              page += 1;
              renderResults();
            },
          },
          'Next'
        )
      )
    );

    host.append(grid, pager);
  }

  const searchIn = h('input', {
    type: 'search',
    className: 'input',
    style: 'min-width:220px;',
    placeholder: 'Search playbooks, tags, budgets...',
    'aria-label': 'Search memory vault',
    value: query,
    onInput: (e) => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        query = e.target.value.trim().toLowerCase();
        store.setSearchQuery(query);
        page = 1;
        renderResults();
      }, 200);
    },
  });

  const catSel = h(
    'select',
    {
      className: 'select',
      'aria-label': 'Filter by category',
      onChange: (e) => {
        categoryFilter = e.target.value;
        page = 1;
        renderResults();
      },
    },
    h('option', { value: 'all' }, 'All Categories'),
    ...categories.map((c) => h('option', { value: c }, c))
  );

  const yearSel = h(
    'select',
    {
      className: 'select',
      'aria-label': 'Filter by year',
      onChange: (e) => {
        yearFilter = e.target.value;
        page = 1;
        renderResults();
      },
    },
    h('option', { value: 'all' }, 'All Years'),
    ...years.map((y) => h('option', { value: y }, y))
  );

  const eventSel = h(
    'select',
    {
      className: 'select',
      'aria-label': 'Filter by event',
      onChange: (e) => {
        eventFilter = e.target.value;
        page = 1;
        renderResults();
      },
    },
    h('option', { value: 'all' }, 'All Events'),
    ...events.map((ev) => h('option', { value: ev }, ev))
  );

  const roleSel = h(
    'select',
    {
      className: 'select',
      'aria-label': 'Filter by role',
      onChange: (e) => {
        roleFilter = e.target.value;
        page = 1;
        renderResults();
      },
    },
    h('option', { value: 'all' }, 'All Roles'),
    ...roles.map((r) => h('option', { value: r }, r))
  );

  const archivedCb = h('input', {
    type: 'checkbox',
    id: 'mem-archived-cb',
    onChange: (e) => {
      showArchived = e.target.checked;
      page = 1;
      renderResults();
    },
  });

  clear(container);
  container.append(
    ...[
      h(
        'div',
        { className: 'page-header' },
        h(
          'div',
          null,
          h('h1', null, 'Society Memory Vault'),
          h('p', { className: 'muted', style: 'margin-top:4px;' }, 'Permanent searchable knowledge base owned by the society across academic years.')
        ),
        h(
          'div',
          { style: 'display:flex;gap:8px;flex-wrap:wrap;' },
          h('a', { href: '#/assistant', className: 'btn btn-secondary' }, svgIcon('assistant', 'icon-sm'), 'Ask Assistant'),
          can(user, 'memory:create')
            ? h(
                'button',
                { type: 'button', className: 'btn btn-primary', onClick: () => openMemoryModal(null) },
                svgIcon('plus', 'icon-sm'),
                'Add Memory Record'
              )
            : null
        )
      ),
      h(
        'div',
        { className: 'filter-bar' },
        searchIn,
        catSel,
        yearSel,
        eventSel,
        roleSel,
        h(
          'label',
          { htmlFor: 'mem-archived-cb', style: 'display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:500;cursor:pointer;' },
          archivedCb,
          'Show archived'
        )
      ),
      host,
    ].filter(Boolean)
  );

  renderResults();
}
