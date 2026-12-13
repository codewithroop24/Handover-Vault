import { api } from '../api/index.js';
import { clear, h, renderSafeTextBlocks, svgIcon } from '../lib/dom.js';
import { formatDate } from '../lib/format.js';
import { can } from '../lib/rbac.js';
import { scanFields, SECRET_WARNING_MESSAGE } from '../lib/secretScanner.js';
import { validateVendor } from '../lib/validators.js';
import { store } from '../store.js';
import { openConfirmDialog } from '../ui/confirm.js';
import { openDrawer } from '../ui/drawer.js';
import { createEmptyState } from '../ui/emptyState.js';
import { openModal } from '../ui/modal.js';
import { renderSkeletonList } from '../ui/skeleton.js';
import { createTable } from '../ui/table.js';
import { showToast } from '../ui/toast.js';

export async function render(container) {
  clear(container);
  container.appendChild(renderSkeletonList(6));

  const user = store.getState().user;
  const canManage = can(user, 'vendor:manage');
  const canInteract = can(user, 'vendor:interact');
  const { items = [] } = await api.listVendors();

  const initialFilter = store.getState().vendorFilter || { type: 'all', followUpOnly: false };
  let viewMode = 'table';
  let typeFilter = initialFilter.type || 'all';
  let followUpOnly = Boolean(initialFilter.followUpOnly);
  let sortBy = 'name';
  let query = '';
  let debounceTimer = null;

  const listHost = h('div');

  function openVendorModal(existing = null) {
    const formState = {
      id: existing?.id || undefined,
      name: existing?.name || '',
      type: existing?.type || 'Vendor',
      contactPerson: existing?.contactPerson || '',
      email: existing?.email || '',
      phone: existing?.phone || '',
      notes: existing?.notes || '',
      lastEngaged: existing?.lastEngaged || new Date().toISOString().slice(0, 10),
      nextFollowUp: existing?.followUpDate || existing?.nextFollowUp || '',
    };

    const errSummary = h('div', { className: 'secret-warning', hidden: true });
    const nameIn = h('input', { className: 'input', value: formState.name });
    const typeSel = h(
      'select',
      { className: 'select' },
      ...['Vendor', 'Sponsor', 'Venue', 'Campus Contact'].map((t) =>
        h('option', { value: t, selected: formState.type === t }, t)
      )
    );
    const contactIn = h('input', { className: 'input', value: formState.contactPerson });
    const emailIn = h('input', { className: 'input mono', type: 'email', value: formState.email });
    const phoneIn = h('input', { className: 'input mono', value: formState.phone });
    const lastIn = h('input', { className: 'input mono', type: 'date', value: formState.lastEngaged });
    const nextIn = h('input', { className: 'input mono', type: 'date', value: formState.nextFollowUp });
    const notesIn = h('textarea', { className: 'textarea', value: formState.notes });

    const fieldErrors = {
      name: h('div', { className: 'field-error', hidden: true }),
      contactPerson: h('div', { className: 'field-error', hidden: true }),
      email: h('div', { className: 'field-error', hidden: true }),
      phone: h('div', { className: 'field-error', hidden: true }),
    };

    function checkSecrets() {
      const hits = scanFields({ 'Vendor Name': nameIn.value, 'Vendor Notes': notesIn.value });
      if (hits.length > 0) {
        errSummary.hidden = false;
        clear(errSummary);
        errSummary.append(svgIcon('alert'), h('span', null, SECRET_WARNING_MESSAGE));
        return true;
      }
      errSummary.hidden = true;
      return false;
    }

    nameIn.addEventListener('input', checkSecrets);
    notesIn.addEventListener('input', checkSecrets);

    const content = h(
      'div',
      { style: 'display:flex;flex-direction:column;gap:12px;' },
      h(
        'div',
        { className: 'form-grid-2' },
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Name'), nameIn, fieldErrors.name),
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Type'), typeSel)
      ),
      h(
        'div',
        { className: 'form-grid-2' },
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Contact Person'), contactIn, fieldErrors.contactPerson),
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Last Engaged'), lastIn)
      ),
      h(
        'div',
        { className: 'form-grid-2' },
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Email'), emailIn, fieldErrors.email),
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Phone'), phoneIn, fieldErrors.phone)
      ),
      h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Next Follow-up Date'), nextIn),
      h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Notes'), notesIn),
      errSummary
    );

    const saveBtn = h('button', { type: 'button', className: 'btn btn-primary' }, existing ? 'Save Changes' : 'Add Contact');
    const cancelBtn = h('button', { type: 'button', className: 'btn btn-secondary' }, 'Cancel');

    const { close } = openModal({
      title: existing ? `Edit ${existing.name}` : 'Add Vendor or Sponsor',
      content,
      footer: h('div', { style: 'display:flex;gap:8px;' }, cancelBtn, saveBtn),
      width: '620px',
    });

    cancelBtn.addEventListener('click', () => close());
    saveBtn.addEventListener('click', async () => {
      const payload = {
        ...formState,
        name: nameIn.value,
        type: typeSel.value,
        contactPerson: contactIn.value,
        email: emailIn.value,
        phone: phoneIn.value,
        lastEngaged: lastIn.value,
        nextFollowUp: nextIn.value || null,
        notes: notesIn.value,
      };
      const check = validateVendor(payload);
      for (const [k, node] of Object.entries(fieldErrors)) {
        node.hidden = !check.errors[k];
        node.textContent = check.errors[k] || '';
      }
      if (!check.valid || checkSecrets()) return;

      saveBtn.disabled = true;
      try {
        await api.saveVendor(payload);
        showToast(existing ? 'Contact updated.' : 'Contact added.');
        close();
        render(container);
      } catch (err) {
        showToast(err?.message || 'Failed to save contact.');
        saveBtn.disabled = false;
      }
    });
  }

  function openHistoryDrawer(vendor) {
    const body = h('div', { style: 'display:flex;flex-direction:column;gap:14px;' }, renderSkeletonList(3));
    openDrawer({
      title: vendor.name,
      subtitle: `${vendor.type} · ${vendor.contactPerson}`,
      content: body,
    });

    async function loadHistory() {
      const res = await api.listVendorHistory(vendor.id);
      const history = res.interactions || res.history || [];
      clear(body);

      const fu = vendor.followUpDate || vendor.nextFollowUp;
      body.append(
        h(
          'div',
          { style: 'display:flex;flex-direction:column;gap:4px;' },
          h('div', { className: 'mono muted', style: 'font-size:12px;' }, `${vendor.email} · ${vendor.phone}`),
          fu
            ? h('div', { className: 'mono', style: 'font-size:12px;' }, `Next follow-up: ${formatDate(fu)}`)
            : null,
          h('p', { style: 'font-size:13px;margin-top:4px;' }, vendor.notes || '')
        )
      );

      if (canInteract) {
        const typeSel = h(
          'select',
          { className: 'select' },
          h('option', { value: 'Call' }, 'Call'),
          h('option', { value: 'Email' }, 'Email'),
          h('option', { value: 'Meeting' }, 'Meeting'),
          h('option', { value: 'Contract' }, 'Contract / Deliverable')
        );
        const dateIn = h('input', { className: 'input mono', type: 'date', value: new Date().toISOString().slice(0, 10) });
        const nextIn = h('input', { className: 'input mono', type: 'date', placeholder: 'Next follow-up' });
        const sumIn = h('textarea', { className: 'textarea', style: 'min-height:68px;', placeholder: 'Summary of discussion, quotes, or deliverables...' });
        const warnBox = h('div');

        body.append(
          h(
            'form',
            {
              className: 'card',
              style: 'display:flex;flex-direction:column;gap:10px;padding:14px;',
              onSubmit: async (e) => {
                e.preventDefault();
                clear(warnBox);
                if (!sumIn.value.trim()) {
                  showToast('Enter an interaction summary.');
                  return;
                }
                if (scanFields({ Summary: sumIn.value }).length > 0) {
                  warnBox.appendChild(h('div', { className: 'secret-warning' }, svgIcon('alert'), h('span', null, SECRET_WARNING_MESSAGE)));
                  return;
                }
                await api.logVendorInteraction(vendor.id, {
                  type: typeSel.value,
                  date: dateIn.value,
                  summary: sumIn.value.trim(),
                  nextFollowUp: nextIn.value || null,
                });
                showToast('Interaction logged.');
                await loadHistory();
              },
            },
            h('h4', { style: 'font-size:14px;' }, 'Log new interaction'),
            h('div', { className: 'form-grid-2' }, typeSel, dateIn),
            sumIn,
            h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Next follow-up (optional)'), nextIn),
            warnBox,
            h('button', { type: 'submit', className: 'btn btn-primary btn-sm' }, 'Log Interaction')
          )
        );
      }

      body.append(
        h('h4', { style: 'font-size:14px;' }, `Interaction history (${history.length})`),
        history.length === 0
          ? createEmptyState({
              icon: 'clock',
              title: 'No interactions logged yet',
              message: 'Calls, sponsor meetings, and renewal follow-ups will appear here.',
            })
          : h(
              'div',
              { className: 'timeline' },
              ...history.map((item) =>
                h(
                  'div',
                  { className: 'timeline-item' },
                  h('div', { style: 'font-weight:600;font-size:13px;' }, `${item.channel || item.type || 'Note'} · ${formatDate(item.date || item.timestamp)}`),
                  h('p', { style: 'font-size:13px;margin-top:2px;' }, item.summary)
                )
              )
            )
      );
    }

    loadHistory().catch((err) => {
      clear(body);
      body.appendChild(h('p', { className: 'muted' }, err?.message || 'Unable to load history.'));
    });
  }

  function openDraftFollowUpModal(vendor) {
    const goalIn = h('input', {
      className: 'input',
      value: vendor.type === 'Sponsor' ? 'Renew sponsorship package for upcoming academic year' : 'Confirm availability and updated rate card',
    });
    const draftHost = h('div', null, renderSkeletonList(3));
    const genBtn = h('button', { type: 'button', className: 'btn btn-secondary' }, 'Regenerate Draft');
    const copyBtn = h('button', { type: 'button', className: 'btn btn-primary', disabled: true }, 'Copy Draft');
    const closeBtn = h('button', { type: 'button', className: 'btn btn-ghost' }, 'Close');
    let lastText = '';

    const { close } = openModal({
      title: `Draft Follow-up for ${vendor.name}`,
      content: h(
        'div',
        { style: 'display:flex;flex-direction:column;gap:12px;' },
        h('div', { className: 'clarification-banner' }, svgIcon('alert', 'icon-sm'), h('span', null, 'Human review required: drafts are never auto-sent.')),
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Outreach Goal'), goalIn),
        draftHost
      ),
      footer: h('div', { style: 'display:flex;gap:8px;justify-content:space-between;width:100%;' }, genBtn, h('div', { style: 'display:flex;gap:8px;' }, closeBtn, copyBtn)),
      width: '620px',
    });

    async function runDraft() {
      clear(draftHost);
      draftHost.appendChild(renderSkeletonList(3));
      try {
        const res = await api.assistantDraftMessage({ vendorId: vendor.id, goal: goalIn.value.trim() });
        lastText = `Subject: ${res.subject}\n\n${res.body}`;
        clear(draftHost);
        draftHost.append(
          h('div', { style: 'font-weight:600;font-size:13px;' }, `Subject: ${res.subject}`),
          h('pre', { className: 'ai-summary-box', style: 'white-space:pre-wrap;font-family:inherit;font-size:13px;' }, res.body),
          res.citations?.length
            ? h('div', { className: 'meta-line' }, h('span', { className: 'mono' }, `Grounded in: ${res.citations.join(', ')}`))
            : null
        );
        copyBtn.disabled = false;
      } catch (err) {
        clear(draftHost);
        draftHost.appendChild(h('p', { className: 'muted' }, err?.message || 'Unable to generate draft.'));
      }
    }

    genBtn.addEventListener('click', runDraft);
    closeBtn.addEventListener('click', () => close());
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(lastText);
        showToast('Draft copied to clipboard.');
      } catch (_err) {
        showToast('Copy text manually from the preview box.');
      }
    });

    runDraft();
  }

  function openVendorInsightsModal() {
    const body = h('div', null, renderSkeletonList(4));
    const closeBtn = h('button', { type: 'button', className: 'btn btn-primary' }, 'Close');
    const { close } = openModal({
      title: 'AI Vendor & Sponsor Insights',
      content: body,
      footer: closeBtn,
      width: '640px',
    });
    closeBtn.addEventListener('click', () => close());

    api
      .assistantVendorInsights()
      .then((res) => {
        clear(body);
        body.append(
          h(
            'div',
            { className: 'assistant-answer-card' },
            h('div', { className: 'meta-line' }, h('span', { className: 'evidence-tag' }, res.evidenceStatus)),
            renderSafeTextBlocks(res.answer)
          )
        );
      })
      .catch((err) => {
        clear(body);
        body.appendChild(h('p', { className: 'muted' }, err?.message || 'Unable to load insights.'));
      });
  }

  function renderResults() {
    clear(listHost);
    let rows = items.filter((v) => {
      const fu = v.followUpDate || v.nextFollowUp;
      if (typeFilter !== 'all' && v.type !== typeFilter) return false;
      if (followUpOnly && !fu) return false;
      if (query) {
        const hay = `${v.name} ${v.contactPerson} ${v.notes} ${v.type}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    rows = rows.slice().sort((a, b) => {
      if (sortBy === 'engaged') return (b.lastEngaged || '').localeCompare(a.lastEngaged || '');
      if (sortBy === 'followup') {
        const fa = a.followUpDate || a.nextFollowUp || '9999-12-31';
        const fb = b.followUpDate || b.nextFollowUp || '9999-12-31';
        return fa.localeCompare(fb);
      }
      return a.name.localeCompare(b.name);
    });

    if (rows.length === 0) {
      listHost.appendChild(
        createEmptyState({
          icon: 'vendors',
          title: 'No matching contacts',
          message: 'Try clearing filters or add a new vendor, sponsor, or venue.',
          actionLabel: canManage ? 'Add Contact' : '',
          onAction: () => openVendorModal(null),
        })
      );
      return;
    }

    if (viewMode === 'cards') {
      listHost.appendChild(
        h(
          'div',
          { className: 'vendor-grid' },
          ...rows.map((v) =>
            h(
              'article',
              { className: 'card', style: 'display:flex;flex-direction:column;gap:8px;' },
              h('h3', null, v.name),
              h(
                'div',
                { className: 'meta-line' },
                h('span', null, v.type),
                h('span', { 'aria-hidden': 'true' }, '·'),
                h('span', null, v.contactPerson),
                h('span', { 'aria-hidden': 'true' }, '·'),
                h('span', { className: 'mono' }, `Linked in ${v.linkedHandoverCount ?? 0} handovers`)
              ),
              h('div', { className: 'mono muted', style: 'font-size:12px;' }, `${v.email} · ${v.phone}`),
              (v.followUpDate || v.nextFollowUp)
                ? h('div', { className: 'mono', style: 'font-size:12px;color:var(--status-warn-fg);' }, `Follow-up: ${formatDate(v.followUpDate || v.nextFollowUp)}`)
                : null,
              h('p', { style: 'font-size:13px;flex:1;' }, v.notes || ''),
              h(
                'div',
                { style: 'display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;' },
                h('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => openHistoryDrawer(v) }, 'History'),
                h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => openDraftFollowUpModal(v) }, 'Draft (AI)'),
                canManage
                  ? h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => openVendorModal(v) }, 'Edit')
                  : null
              )
            )
          )
        )
      );
      return;
    }

    listHost.appendChild(
      createTable({
        columns: [
          {
            key: 'name',
            label: 'Organization',
            render: (v) =>
              h(
                'div',
                null,
                h('div', { style: 'font-weight:600;' }, v.name),
                h(
                  'div',
                  { className: 'meta-line' },
                  h('span', null, v.type),
                  h('span', { 'aria-hidden': 'true' }, '·'),
                  h('span', { className: 'mono' }, `Linked in ${v.linkedHandoverCount ?? 0} handovers`)
                )
              ),
          },
          {
            key: 'contact',
            label: 'Contact',
            render: (v) =>
              h(
                'div',
                null,
                h('div', null, v.contactPerson),
                h('div', { className: 'mono muted', style: 'font-size:12px;' }, `${v.email} · ${v.phone}`)
              ),
          },
          {
            key: 'nextFollowUp',
            label: 'Follow-up / Last Engaged',
            render: (v) => {
              const fu = v.followUpDate || v.nextFollowUp;
              return h(
                'div',
                null,
                fu
                  ? h('div', { className: 'mono', style: 'font-size:12px;font-weight:600;color:var(--status-warn-fg);' }, `Next: ${formatDate(fu)}`)
                  : null,
                h('div', { className: 'mono muted', style: 'font-size:12px;' }, `Last: ${formatDate(v.lastEngaged)}`)
              );
            },
          },
          {
            key: 'actions',
            label: 'Actions',
            align: 'right',
            render: (v) =>
              h(
                'div',
                { style: 'display:inline-flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;' },
                h('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => openHistoryDrawer(v) }, 'History'),
                h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => openDraftFollowUpModal(v) }, 'Draft (AI)'),
                canManage
                  ? h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => openVendorModal(v) }, 'Edit')
                  : null,
                canManage
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn-ghost btn-sm',
                        'aria-label': `Delete ${v.name}`,
                        onClick: () =>
                          openConfirmDialog({
                            title: 'Delete vendor',
                            message: `Remove "${v.name}" from the directory and unlink from handovers?`,
                            confirmLabel: 'Delete vendor',
                            destructive: true,
                            onConfirm: async () => {
                              await api.deleteVendor(v.id);
                              showToast(`Deleted ${v.name}`);
                              render(container);
                            },
                          }),
                      },
                      svgIcon('trash', 'icon-sm')
                    )
                  : null
              ),
          },
        ],
        rows,
      })
    );
  }

  const searchIn = h('input', {
    type: 'search',
    className: 'input',
    style: 'width:240px;',
    placeholder: 'Search name, contact, notes...',
    'aria-label': 'Search vendors',
    onInput: (e) => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        query = e.target.value.trim().toLowerCase();
        renderResults();
      }, 250);
    },
  });

  const typeTabs = [
    { id: 'all', label: 'All' },
    { id: 'Vendor', label: 'Vendors' },
    { id: 'Sponsor', label: 'Sponsors' },
    { id: 'Venue', label: 'Venues' },
    { id: 'Campus Contact', label: 'Campus' },
  ];

  const typeSeg = h(
    'div',
    { className: 'segmented', role: 'group', 'aria-label': 'Filter by contact category' },
    ...typeTabs.map((t) =>
      h(
        'button',
        {
          type: 'button',
          className: t.id === typeFilter ? 'segmented-btn active' : 'segmented-btn',
          onClick: () => {
            typeFilter = t.id;
            store.setVendorFilter({ type: typeFilter, followUpOnly });
            Array.from(typeSeg.children).forEach((b, idx) => {
              b.className = typeTabs[idx].id === typeFilter ? 'segmented-btn active' : 'segmented-btn';
            });
            renderResults();
          },
        },
        t.label
      )
    )
  );

  const followUpCb = h('input', {
    type: 'checkbox',
    id: 'vendor-followup-cb',
    checked: followUpOnly,
    onChange: (e) => {
      followUpOnly = e.target.checked;
      store.setVendorFilter({ type: typeFilter, followUpOnly });
      renderResults();
    },
  });

  const sortSel = h(
    'select',
    {
      className: 'select',
      style: 'width:auto;',
      'aria-label': 'Sort vendors',
      onChange: (e) => {
        sortBy = e.target.value;
        renderResults();
      },
    },
    h('option', { value: 'name' }, 'Sort: Name (A–Z)'),
    h('option', { value: 'followup' }, 'Sort: Next follow-up'),
    h('option', { value: 'engaged' }, 'Sort: Last engaged')
  );

  const viewToggle = h(
    'div',
    { className: 'segmented', role: 'group', 'aria-label': 'View mode' },
    h(
      'button',
      {
        type: 'button',
        className: 'segmented-btn active',
        onClick: (e) => {
          viewMode = 'table';
          e.currentTarget.classList.add('active');
          e.currentTarget.nextSibling.classList.remove('active');
          renderResults();
        },
      },
      svgIcon('list', 'icon-sm'),
      ' Table'
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'segmented-btn',
        onClick: (e) => {
          viewMode = 'cards';
          e.currentTarget.classList.add('active');
          e.currentTarget.previousSibling.classList.remove('active');
          renderResults();
        },
      },
      svgIcon('dashboard', 'icon-sm'),
      ' Cards'
    )
  );

  clear(container);
  container.append(
    ...[
      h(
        'div',
        { className: 'page-header' },
        h(
          'div',
          null,
          h('h1', null, 'Vendors & Sponsors'),
          h('p', { className: 'muted', style: 'margin-top:4px;' }, 'Society-owned directory of sponsors, suppliers, venues, and outreach history.')
        ),
        h(
          'div',
          { style: 'display:flex;gap:8px;flex-wrap:wrap;' },
          h('button', { type: 'button', className: 'btn btn-secondary', onClick: openVendorInsightsModal }, svgIcon('assistant', 'icon-sm'), 'Vendor Insights'),
          canManage
            ? h(
                'button',
                { type: 'button', className: 'btn btn-primary', onClick: () => openVendorModal(null) },
                svgIcon('plus', 'icon-sm'),
                'Add Contact'
              )
            : null
        )
      ),
      h(
        'div',
        { className: 'toolbar' },
        typeSeg,
        h(
          'div',
          { className: 'toolbar-group' },
          searchIn,
          sortSel,
          h(
            'label',
            { htmlFor: 'vendor-followup-cb', style: 'display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:500;cursor:pointer;' },
            followUpCb,
            'Follow-ups only'
          ),
          viewToggle
        )
      ),
      listHost,
    ].filter(Boolean)
  );

  renderResults();
}
