import { api } from '../api/index.js';
import { clear, h, svgIcon } from '../lib/dom.js';
import { formatDate, isOverdue } from '../lib/format.js';
import { can } from '../lib/rbac.js';
import { scanFields, SECRET_WARNING_MESSAGE } from '../lib/secretScanner.js';
import { store } from '../store.js';
import { overdueFlag, priorityLabel } from '../ui/badge.js';
import { createEmptyState } from '../ui/emptyState.js';
import { openModal } from '../ui/modal.js';
import { renderSkeletonList } from '../ui/skeleton.js';
import { createTable } from '../ui/table.js';
import { showToast } from '../ui/toast.js';

export async function render(container) {
  clear(container);
  container.appendChild(renderSkeletonList(6));

  const user = store.getState().user;
  const [taskRes, clRes, tplRes] = await Promise.all([
    api.listTasks(),
    api.listChecklists().catch(() => ({ items: [] })),
    api.listChecklistTemplates().catch(() => ({ items: [] })),
  ]);

  const tasks = taskRes.items || [];
  const handovers = taskRes.handovers || [];
  const users = taskRes.users || [];
  const checklists = clRes.checklists || clRes.items || [];
  const templates = tplRes.items || clRes.templates || [];

  const hoMap = new Map(handovers.map((ho) => [ho.id, ho]));
  const userMap = new Map(users.map((u) => [u.id, u]));

  let layout = 'checklists';
  let statusFilter = store.getState().taskFilter?.status || 'all';
  let priorityFilter = 'all';
  let assigneeFilter = 'all';
  let overdueOnly = Boolean(store.getState().taskFilter?.overdueOnly);

  const host = h('div');

  async function changeTaskStatus(taskId, nextStatus) {
    try {
      await api.updateTaskStatus(taskId, nextStatus);
      const t = tasks.find((item) => item.id === taskId);
      if (t) t.status = nextStatus;
      showToast('Task status updated.');
      renderResults();
    } catch (err) {
      showToast(err?.message || 'Unable to update task status.');
    }
  }

  function openCreateFromTemplateModal() {
    if (!templates.length) {
      showToast('No checklist templates available yet.');
      return;
    }
    const tplSel = h(
      'select',
      { className: 'select' },
      ...templates.map((t) => h('option', { value: t.id }, `${t.title} (${t.role} · ${(t.items || []).length} items)`))
    );
    const titleIn = h('input', { className: 'input', placeholder: 'e.g., Treasurer Pre-Fest Readiness 2026-27' });
    const hoSel = h(
      'select',
      { className: 'select' },
      h('option', { value: '' }, 'Standalone society checklist'),
      ...handovers.map((ho) => h('option', { value: ho.id }, ho.title))
    );
    const yearIn = h('input', { className: 'input mono', value: '2026-27' });

    const cancelBtn = h('button', { type: 'button', className: 'btn btn-secondary' }, 'Cancel');
    const createBtn = h('button', { type: 'button', className: 'btn btn-primary' }, 'Create Checklist');

    const { close } = openModal({
      title: 'Create Checklist from Template',
      content: h(
        'div',
        { style: 'display:flex;flex-direction:column;gap:12px;' },
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Template'), tplSel),
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Checklist Title'), titleIn),
        h(
          'div',
          { className: 'form-grid-2' },
          h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Link Handover (optional)'), hoSel),
          h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Academic Year'), yearIn)
        )
      ),
      footer: h('div', { style: 'display:flex;gap:8px;' }, cancelBtn, createBtn),
      width: '560px',
    });

    cancelBtn.addEventListener('click', () => close());
    createBtn.addEventListener('click', async () => {
      createBtn.disabled = true;
      try {
        const res = await api.createChecklistFromTemplate({
          templateId: tplSel.value,
          title: titleIn.value.trim(),
          handoverId: hoSel.value || null,
          academicYear: yearIn.value.trim() || '2026-27',
        });
        showToast(`Created "${res.checklist.title}" with ${res.tasks.length} items.`);
        close();
        render(container);
      } catch (err) {
        showToast(err?.message || 'Unable to create checklist.');
        createBtn.disabled = false;
      }
    });
  }

  function openAssistantGenerateChecklistModal() {
    const roleIn = h('input', { className: 'input', value: user?.societyRole || 'Treasurer', placeholder: 'e.g., Treasurer, Sponsorship Head' });
    const eventIn = h('input', { className: 'input', value: 'TechFest 2026', placeholder: 'e.g., TechFest 2026, Annual Orientation' });
    const yearIn = h('input', { className: 'input mono', value: '2026-27' });
    const previewHost = h('div', { style: 'display:flex;flex-direction:column;gap:10px;' });
    let generated = null;

    const genBtn = h('button', { type: 'button', className: 'btn btn-secondary' }, svgIcon('assistant', 'icon-sm'), 'Generate Draft');
    const saveBtn = h('button', { type: 'button', className: 'btn btn-primary', disabled: true }, 'Save Checklist to Vault');
    const cancelBtn = h('button', { type: 'button', className: 'btn btn-ghost' }, 'Cancel');

    const { close } = openModal({
      title: 'Generate Role Checklist with AI',
      content: h(
        'div',
        { style: 'display:flex;flex-direction:column;gap:12px;' },
        h('p', { className: 'muted', style: 'font-size:13px;' }, 'Generates a reviewable draft grounded in past society records. Items clearly distinguish Evidence vs Recommendation and are never auto-completed.'),
        h(
          'div',
          { className: 'form-grid-2' },
          h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Target Role'), roleIn),
          h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Event / Scope'), eventIn)
        ),
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Academic Year'), yearIn),
        previewHost
      ),
      footer: h('div', { style: 'display:flex;gap:8px;justify-content:space-between;width:100%;' }, genBtn, h('div', { style: 'display:flex;gap:8px;' }, cancelBtn, saveBtn)),
      width: '680px',
    });

    genBtn.addEventListener('click', async () => {
      clear(previewHost);
      previewHost.appendChild(renderSkeletonList(3));
      genBtn.disabled = true;
      try {
        generated = await api.assistantGenerateChecklist({
          role: roleIn.value.trim(),
          event: eventIn.value.trim(),
          academicYear: yearIn.value.trim(),
        });
        clear(previewHost);
        previewHost.append(
          h('div', { style: 'font-weight:600;font-size:14px;' }, `${generated.title} (${generated.evidenceStatus})`),
          ...generated.items.map((it) =>
            h(
              'div',
              { className: 'checklist-item-row' },
              h('div', { style: 'font-weight:600;font-size:13px;' }, it.title),
              h('div', { className: 'muted', style: 'font-size:12px;' }, it.description),
              h(
                'div',
                { className: 'meta-line' },
                h('span', { className: it.isRecommendation ? 'status-badge status-sent' : 'evidence-tag' }, it.isRecommendation ? 'Recommendation' : 'Evidence-backed'),
                it.citation ? h('span', { className: 'mono' }, it.citation) : null,
                h('span', { className: 'mono' }, `Priority: ${it.priority}`)
              )
            )
          )
        );
        saveBtn.disabled = false;
      } catch (err) {
        clear(previewHost);
        showToast(err?.message || 'Unable to generate checklist.');
      } finally {
        genBtn.disabled = false;
      }
    });

    cancelBtn.addEventListener('click', () => close());
    saveBtn.addEventListener('click', async () => {
      if (!generated) return;
      saveBtn.disabled = true;
      try {
        const cl = await api.saveChecklist({
          title: generated.title,
          role: generated.role,
          event: generated.event,
          academicYear: yearIn.value.trim() || '2026-27',
          source: 'ai-generated',
        });
        const baseDue = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
        for (const item of generated.items) {
          await api.saveTask({
            checklistId: cl.id,
            handoverId: '',
            title: item.title,
            description: item.description,
            assigneeId: user.id,
            dueDate: baseDue,
            priority: item.priority || 'medium',
            status: 'todo',
            evidenceRef: item.citation || null,
          });
        }
        showToast(`Saved "${cl.title}" with ${generated.items.length} reviewable tasks.`);
        close();
        render(container);
      } catch (err) {
        showToast(err?.message || 'Failed to save generated checklist.');
        saveBtn.disabled = false;
      }
    });
  }

  function openNewTemplateModal() {
    const titleIn = h('input', { className: 'input', placeholder: 'e.g., Cultural Night Stage Ops Template' });
    const roleIn = h('input', { className: 'input', placeholder: 'e.g., Events Lead' });
    const eventIn = h('input', { className: 'input', placeholder: 'e.g., Annual Fest' });
    const itemsIn = h('textarea', {
      className: 'textarea',
      placeholder: 'Enter one checklist task per line...',
    });
    const warnBox = h('div');

    const cancelBtn = h('button', { type: 'button', className: 'btn btn-secondary' }, 'Cancel');
    const saveBtn = h('button', { type: 'button', className: 'btn btn-primary' }, 'Save Template');

    const { close } = openModal({
      title: 'Create Reusable Checklist Template',
      content: h(
        'div',
        { style: 'display:flex;flex-direction:column;gap:12px;' },
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Template Title'), titleIn),
        h(
          'div',
          { className: 'form-grid-2' },
          h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Role'), roleIn),
          h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Event Category'), eventIn)
        ),
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Checklist Items (one per line)'), itemsIn),
        warnBox
      ),
      footer: h('div', { style: 'display:flex;gap:8px;' }, cancelBtn, saveBtn),
      width: '560px',
    });

    cancelBtn.addEventListener('click', () => close());
    saveBtn.addEventListener('click', async () => {
      clear(warnBox);
      if (!titleIn.value.trim()) {
        showToast('Template title is required.');
        return;
      }
      if (scanFields({ Title: titleIn.value, Items: itemsIn.value }).length > 0) {
        warnBox.appendChild(h('div', { className: 'secret-warning' }, svgIcon('alert'), h('span', null, SECRET_WARNING_MESSAGE)));
        return;
      }
      const lines = itemsIn.value
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (!lines.length) {
        showToast('Enter at least one checklist item.');
        return;
      }
      saveBtn.disabled = true;
      try {
        await api.saveChecklistTemplate({
          title: titleIn.value.trim(),
          role: roleIn.value.trim() || 'General',
          event: eventIn.value.trim() || 'General',
          items: lines.map((title) => ({ title, description: '', priority: 'medium', dueOffsetDays: 7 })),
        });
        showToast('Checklist template saved.');
        close();
        render(container);
      } catch (err) {
        showToast(err?.message || 'Unable to save template.');
        saveBtn.disabled = false;
      }
    });
  }

  function filteredTasks() {
    return tasks.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (assigneeFilter !== 'all' && t.assigneeId !== assigneeFilter) return false;
      if (overdueOnly && !isOverdue(t.dueDate, t.status)) return false;
      return true;
    });
  }

  function renderResults() {
    clear(host);
    const rows = filteredTasks();

    if (layout === 'checklists') {
      if (checklists.length === 0) {
        host.appendChild(
          createEmptyState({
            icon: 'checklist',
            title: 'No checklists yet',
            message: 'Create a checklist from a reusable template or generate one with AI.',
            actionLabel: can(user, 'checklist:manage') ? 'Create from Template' : '',
            onAction: openCreateFromTemplateModal,
          })
        );
        return;
      }

      const cards = checklists.map((cl) => {
        const clTasks = tasks.filter((t) => t.checklistId === cl.id);
        const doneCount = clTasks.filter((t) => t.status === 'done').length;
        const pct = clTasks.length ? Math.round((doneCount / clTasks.length) * 100) : 0;
        const linkedHo = cl.handoverId ? hoMap.get(cl.handoverId) : null;

        return h(
          'section',
          { className: 'card', style: 'display:flex;flex-direction:column;gap:12px;' },
          h(
            'div',
            { style: 'display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;' },
            h(
              'div',
              null,
              h('h3', null, cl.title),
              h(
                'div',
                { className: 'meta-line', style: 'margin-top:4px;' },
                h('span', null, cl.role || 'General'),
                h('span', { 'aria-hidden': 'true' }, '·'),
                h('span', null, cl.event || cl.eventType || 'Operations'),
                h('span', { 'aria-hidden': 'true' }, '·'),
                h('span', { className: 'mono' }, cl.academicYear || '2025-26'),
                cl.source === 'ai-generated' ? h('span', { 'aria-hidden': 'true' }, '·') : null,
                cl.source === 'ai-generated' ? h('span', { className: 'evidence-tag' }, 'AI-assisted draft') : null
              )
            ),
            h(
              'div',
              { style: 'text-align:right;' },
              h('div', { className: 'mono', style: 'font-weight:700;font-size:14px;' }, `${doneCount}/${clTasks.length} (${pct}%)`),
              linkedHo
                ? h('a', { href: `#/handovers/${encodeURIComponent(linkedHo.id)}`, className: 'muted', style: 'font-size:12px;' }, linkedHo.title)
                : null
            )
          ),
          h(
            'div',
            { className: 'completeness-bar', style: 'margin-top:0;' },
            h('div', { className: 'completeness-fill', style: `width:${pct}%;` })
          ),
          clTasks.length === 0
            ? h('p', { className: 'muted', style: 'font-size:13px;' }, 'No tasks assigned to this checklist yet.')
            : h(
                'div',
                { className: 'list-rows' },
                ...clTasks.map((t) => {
                  const ho = hoMap.get(t.handoverId);
                  const editable = can(user, 'task:status', { task: t, handover: ho });
                  return h(
                    'div',
                    { className: 'list-row', style: 'flex-wrap:wrap;' },
                    h(
                      'div',
                      { style: 'min-width:220px;flex:1;' },
                      h('div', { style: 'font-weight:600;' }, t.title),
                      t.description ? h('div', { className: 'muted', style: 'font-size:12px;' }, t.description) : null,
                      h(
                        'div',
                        { className: 'meta-line' },
                        h('span', null, userMap.get(t.assigneeId)?.name || 'Member'),
                        h('span', { 'aria-hidden': 'true' }, '·'),
                        h('span', { className: 'mono' }, formatDate(t.dueDate)),
                        t.evidenceRef ? h('span', { 'aria-hidden': 'true' }, '·') : null,
                        t.evidenceRef ? h('span', { className: 'mono muted' }, t.evidenceRef) : null,
                        isOverdue(t.dueDate, t.status) ? overdueFlag() : null
                      )
                    ),
                    editable
                      ? h(
                          'select',
                          {
                            className: 'select',
                            style: 'width:auto;',
                            'aria-label': `Status for ${t.title}`,
                            onChange: (e) => changeTaskStatus(t.id, e.target.value),
                          },
                          h('option', { value: 'todo', selected: t.status === 'todo' }, 'To Do'),
                          h('option', { value: 'in_progress', selected: t.status === 'in_progress' }, 'In Progress'),
                          h('option', { value: 'done', selected: t.status === 'done' }, 'Done')
                        )
                      : h('span', { className: 'muted', style: 'font-size:12px;' }, t.status.replace('_', ' '))
                  );
                })
              )
        );
      });

      host.appendChild(h('div', { style: 'display:flex;flex-direction:column;gap:16px;' }, ...cards));
      return;
    }

    if (rows.length === 0) {
      host.appendChild(
        createEmptyState({
          icon: 'tasks',
          title: 'No tasks match your filters',
          message: 'Adjust status, priority, assignee, or overdue filters to view tasks.',
          actionLabel: 'Clear filters',
          onAction: () => {
            statusFilter = 'all';
            priorityFilter = 'all';
            assigneeFilter = 'all';
            overdueOnly = false;
            store.setTaskFilter({ overdueOnly: false, status: 'all' });
            statusSel.value = 'all';
            prioSel.value = 'all';
            assigneeSel.value = 'all';
            overdueCb.checked = false;
            renderResults();
          },
        })
      );
      return;
    }

    if (layout === 'kanban') {
      const cols = [
        { key: 'todo', label: 'To Do' },
        { key: 'in_progress', label: 'In Progress' },
        { key: 'done', label: 'Done' },
      ];
      host.appendChild(
        h(
          'div',
          { className: 'kanban-grid' },
          ...cols.map((col) => {
            const colTasks = rows.filter((t) => t.status === col.key);
            const colEl = h(
              'section',
              {
                className: 'kanban-col',
                'aria-label': col.label,
                onDragover: (e) => {
                  e.preventDefault();
                  colEl.classList.add('drag-over');
                },
                onDragleave: () => colEl.classList.remove('drag-over'),
                onDrop: (e) => {
                  e.preventDefault();
                  colEl.classList.remove('drag-over');
                  const taskId = e.dataTransfer?.getData('text/plain');
                  if (taskId) changeTaskStatus(taskId, col.key);
                },
              },
              h(
                'div',
                { style: 'display:flex;justify-content:space-between;align-items:center;' },
                h('h3', null, col.label),
                h('span', { className: 'mono muted', style: 'font-size:12px;' }, String(colTasks.length))
              ),
              ...colTasks.map((t) => {
                const ho = hoMap.get(t.handoverId);
                const editable = can(user, 'task:status', { task: t, handover: ho });
                const overdue = isOverdue(t.dueDate, t.status);
                return h(
                  'article',
                  {
                    className: 'kanban-card',
                    draggable: editable ? 'true' : 'false',
                    onDragstart: (e) => {
                      if (!editable) return;
                      e.dataTransfer?.setData('text/plain', t.id);
                    },
                  },
                  h('div', { style: 'font-weight:600;font-size:14px;' }, t.title),
                  ho
                    ? h('a', { href: `#/handovers/${encodeURIComponent(t.handoverId)}`, className: 'muted', style: 'font-size:12px;' }, ho.title)
                    : null,
                  h(
                    'div',
                    { className: 'meta-line' },
                    h('span', null, userMap.get(t.assigneeId)?.name || 'Member'),
                    h('span', { 'aria-hidden': 'true' }, '·'),
                    h('span', { className: 'mono' }, formatDate(t.dueDate))
                  ),
                  h(
                    'div',
                    { style: 'display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;' },
                    priorityLabel(t.priority),
                    overdue ? overdueFlag() : null
                  ),
                  editable
                    ? h(
                        'select',
                        {
                          className: 'select',
                          style: 'min-height:34px;padding:4px 8px;font-size:12px;',
                          'aria-label': `Change status for ${t.title}`,
                          onChange: (e) => changeTaskStatus(t.id, e.target.value),
                        },
                        h('option', { value: 'todo', selected: t.status === 'todo' }, 'To Do'),
                        h('option', { value: 'in_progress', selected: t.status === 'in_progress' }, 'In Progress'),
                        h('option', { value: 'done', selected: t.status === 'done' }, 'Done')
                      )
                    : null
                );
              })
            );
            return colEl;
          })
        )
      );
      return;
    }

    host.appendChild(
      createTable({
        columns: [
          {
            key: 'title',
            label: 'Task',
            render: (t) => {
              const ho = hoMap.get(t.handoverId);
              return h(
                'div',
                null,
                h('div', { style: 'font-weight:600;' }, t.title),
                ho
                  ? h('a', { href: `#/handovers/${encodeURIComponent(t.handoverId)}`, className: 'muted', style: 'font-size:12px;' }, ho.title)
                  : null
              );
            },
          },
          { key: 'assignee', label: 'Assignee', render: (t) => userMap.get(t.assigneeId)?.name || 'Member' },
          {
            key: 'dueDate',
            label: 'Due Date',
            render: (t) =>
              h(
                'div',
                { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' },
                h('span', { className: 'mono' }, formatDate(t.dueDate)),
                isOverdue(t.dueDate, t.status) ? overdueFlag() : null
              ),
          },
          { key: 'priority', label: 'Priority', render: (t) => priorityLabel(t.priority) },
          {
            key: 'status',
            label: 'Status',
            align: 'right',
            render: (t) => {
              const ho = hoMap.get(t.handoverId);
              const editable = can(user, 'task:status', { task: t, handover: ho });
              if (!editable) {
                return h('span', { className: 'muted', style: 'font-size:13px;' }, t.status.replace('_', ' '));
              }
              return h(
                'select',
                {
                  className: 'select',
                  style: 'width:auto;',
                  'aria-label': `Status for ${t.title}`,
                  onChange: (e) => changeTaskStatus(t.id, e.target.value),
                },
                h('option', { value: 'todo', selected: t.status === 'todo' }, 'To Do'),
                h('option', { value: 'in_progress', selected: t.status === 'in_progress' }, 'In Progress'),
                h('option', { value: 'done', selected: t.status === 'done' }, 'Done')
              );
            },
          },
        ],
        rows,
      })
    );
  }

  const statusSel = h(
    'select',
    {
      className: 'select',
      style: 'width:auto;',
      'aria-label': 'Filter by status',
      onChange: (e) => {
        statusFilter = e.target.value;
        renderResults();
      },
    },
    h('option', { value: 'all', selected: statusFilter === 'all' }, 'All statuses'),
    h('option', { value: 'todo', selected: statusFilter === 'todo' }, 'To Do'),
    h('option', { value: 'in_progress', selected: statusFilter === 'in_progress' }, 'In Progress'),
    h('option', { value: 'done', selected: statusFilter === 'done' }, 'Done')
  );

  const prioSel = h(
    'select',
    {
      className: 'select',
      style: 'width:auto;',
      'aria-label': 'Filter by priority',
      onChange: (e) => {
        priorityFilter = e.target.value;
        renderResults();
      },
    },
    h('option', { value: 'all' }, 'All priorities'),
    h('option', { value: 'high' }, 'High'),
    h('option', { value: 'medium' }, 'Medium'),
    h('option', { value: 'low' }, 'Low')
  );

  const assigneeSel = h(
    'select',
    {
      className: 'select',
      style: 'width:auto;',
      'aria-label': 'Filter by assignee',
      onChange: (e) => {
        assigneeFilter = e.target.value;
        renderResults();
      },
    },
    h('option', { value: 'all' }, 'All assignees'),
    ...users.map((u) => h('option', { value: u.id }, u.name))
  );

  const overdueCb = h('input', {
    type: 'checkbox',
    id: 'task-overdue-cb',
    checked: overdueOnly,
    onChange: (e) => {
      overdueOnly = e.target.checked;
      store.setTaskFilter({ overdueOnly });
      renderResults();
    },
  });

  const layouts = [
    { id: 'checklists', label: 'Checklists', icon: 'checklist' },
    { id: 'list', label: 'All Tasks', icon: 'list' },
    { id: 'kanban', label: 'Board', icon: 'kanban' },
  ];

  const viewToggle = h(
    'div',
    { className: 'segmented', role: 'group', 'aria-label': 'Checklist layout' },
    ...layouts.map((l) =>
      h(
        'button',
        {
          type: 'button',
          className: l.id === layout ? 'segmented-btn active' : 'segmented-btn',
          onClick: () => {
            layout = l.id;
            Array.from(viewToggle.children).forEach((btn, idx) => {
              btn.className = layouts[idx].id === layout ? 'segmented-btn active' : 'segmented-btn';
            });
            renderResults();
          },
        },
        svgIcon(l.icon, 'icon-sm'),
        ` ${l.label}`
      )
    )
  );

  clear(container);
  container.append(
    h(
      'div',
      { className: 'page-header' },
      h(
        'div',
        null,
        h('h1', null, 'Checklists & Tasks'),
        h('p', { className: 'muted', style: 'margin-top:4px;' }, 'Role-specific operational checklists, reusable templates, and AI-assisted task generation.')
      ),
      h(
        'div',
        { style: 'display:flex;gap:8px;flex-wrap:wrap;' },
        can(user, 'checklist:manage')
          ? h(
              'button',
              { type: 'button', className: 'btn btn-secondary', onClick: openAssistantGenerateChecklistModal },
              svgIcon('assistant', 'icon-sm'),
              'AI Generate'
            )
          : null,
        can(user, 'checklist:template')
          ? h(
              'button',
              { type: 'button', className: 'btn btn-secondary', onClick: openNewTemplateModal },
              svgIcon('plus', 'icon-sm'),
              'New Template'
            )
          : null,
        can(user, 'checklist:manage')
          ? h(
              'button',
              { type: 'button', className: 'btn btn-primary', onClick: openCreateFromTemplateModal },
              svgIcon('checklist', 'icon-sm'),
              'From Template'
            )
          : null
      )
    ),
    h(
      'div',
      { className: 'toolbar' },
      viewToggle,
      h(
        'div',
        { className: 'toolbar-group' },
        statusSel,
        prioSel,
        assigneeSel,
        h(
          'label',
          { htmlFor: 'task-overdue-cb', style: 'display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:500;cursor:pointer;' },
          overdueCb,
          'Overdue only'
        )
      )
    ),
    host
  );

  renderResults();
}
