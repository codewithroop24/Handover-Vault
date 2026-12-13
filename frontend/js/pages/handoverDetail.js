import { api, getRuntimeMode } from '../api/index.js';
import { clear, h, renderSafeTextBlocks, svgIcon } from '../lib/dom.js';
import { formatBytes, formatDate, formatDateTime, isOverdue } from '../lib/format.js';
import { can } from '../lib/rbac.js';
import { scanFields, SECRET_WARNING_MESSAGE } from '../lib/secretScanner.js';
import { canTransition, validateSendRequirements } from '../lib/stateMachine.js';
import { validateUploadFile } from '../lib/validators.js';
import { store } from '../store.js';
import { overdueFlag, priorityLabel, statusBadge, userAvatar } from '../ui/badge.js';
import { openConfirmDialog } from '../ui/confirm.js';
import { openDrawer } from '../ui/drawer.js';
import { createEmptyState } from '../ui/emptyState.js';
import { openModal } from '../ui/modal.js';
import { renderSkeletonList } from '../ui/skeleton.js';
import { createTable } from '../ui/table.js';
import { createTabs, renderTabPanel } from '../ui/tabs.js';
import { showToast } from '../ui/toast.js';
import { openCreateHandoverModal } from './createHandover.js';

export async function render(container, params) {
  clear(container);
  container.appendChild(renderSkeletonList(6));

  const user = store.getState().user;
  const assistantProviderLabel = getRuntimeMode() === 'demo'
    ? 'Local Demo Engine · Handover records only'
    : 'Amazon Bedrock · Grounded in Handover';
  let data = await api.getHandover(params.id);

  // Automatic sent -> received transition on recipient's first open
  if (
    data.handover.status === 'sent' &&
    data.handover.toUserId === user.id &&
    canTransition(user, data.handover, 'received').allowed
  ) {
    try {
      await api.transitionHandover(params.id, 'received');
      data = await api.getHandover(params.id);
      showToast('Handover marked as Received.');
    } catch (_err) {
      // Ignore concurrent transition
    }
  }

  let { handover, documents, tasks, vendors, allVendors, linkedMemory, linkedMemories, audit, users } = data;
  const linkedMemList = linkedMemories || linkedMemory || [];
  const userMap = new Map(users.map((u) => [u.id, u]));
  const fromUser = userMap.get(handover.fromUserId);
  const toUser = userMap.get(handover.toUserId);

  let activeTab = 'overview';
  const panel = h('div', { style: 'margin-top:16px;' });

  function computeCompleteness() {
    const checks = [
      { label: 'Role notes documented', ok: Boolean(handover.roleNotes?.trim()) },
      { label: 'At least 1 document uploaded', ok: documents.length > 0 },
      { label: 'At least 1 vendor linked', ok: vendors.length > 0 },
      { label: 'At least 1 task assigned', ok: tasks.length > 0 },
      { label: 'At least 1 lesson learned', ok: (handover.lessons || []).length > 0 },
    ];
    const done = checks.filter((c) => c.ok).length;
    return { pct: Math.round((done / checks.length) * 100), checks };
  }

  function exportSummaryMarkdown() {
    const lines = [
      `# ${handover.title}`,
      `- Status: ${handover.status.toUpperCase()}`,
      `- Role: ${handover.societyRole} (${handover.academicYear || '2025-26'})`,
      `- Event / Track: ${handover.eventCategory || 'General Operations'}`,
      `- From: ${fromUser?.name || handover.fromUserId}`,
      `- To: ${toUser?.name || handover.toUserId}`,
      `- Due Date: ${handover.dueDate}`,
      '',
      '## Role Notes',
      handover.roleNotes || '(None recorded)',
      '',
      '## Lessons Learned',
      ...(handover.lessons || []).map((l) => `- **${l.title}** (${l.tag || 'General'}): ${l.body}`),
      '',
      '## Linked Vendors & Sponsors',
      ...vendors.map((v) => `- ${v.name} (${v.type}) — ${v.contactPerson} <${v.email}>`),
      '',
      '## Pending & Completed Tasks',
      ...tasks.map((t) => `- [${t.status === 'done' ? 'x' : ' '}] ${t.title} (Due ${t.dueDate}, ${t.priority})`),
      '',
      '## Documents',
      ...documents.map((d) => `- ${d.name} (${d.category})`),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${handover.id}-summary.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast('Exported handover summary (.md).');
  }

  function openClarificationModal() {
    const msgIn = h('textarea', {
      className: 'textarea',
      placeholder: 'Specify what details, documents, or vendor clarifications are needed from the outgoing lead...',
    });
    const errEl = h('div', { className: 'field-error', hidden: true });
    const cancelBtn = h('button', { type: 'button', className: 'btn btn-secondary' }, 'Cancel');
    const sendBtn = h('button', { type: 'button', className: 'btn btn-primary' }, 'Return to Draft');

    const { close } = openModal({
      title: 'Request Clarification',
      content: h(
        'div',
        { style: 'display:flex;flex-direction:column;gap:12px;' },
        h(
          'p',
          { className: 'muted', style: 'font-size:13px;' },
          'Returning this handover to Draft lets the outgoing lead update documents and notes while preserving the full lifecycle history.'
        ),
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Clarification message'), msgIn, errEl)
      ),
      footer: h('div', { style: 'display:flex;gap:8px;' }, cancelBtn, sendBtn),
      width: '540px',
    });

    cancelBtn.addEventListener('click', () => close());
    sendBtn.addEventListener('click', async () => {
      const msg = msgIn.value.trim();
      if (!msg) {
        errEl.hidden = false;
        errEl.textContent = 'Enter a clarification note before returning to Draft.';
        return;
      }
      sendBtn.disabled = true;
      try {
        await api.transitionHandover(handover.id, 'draft', msg);
        showToast('Returned to Draft with clarification request.');
        close();
        render(container, params);
      } catch (err) {
        showToast(err?.message || 'Unable to request clarification.');
        sendBtn.disabled = false;
      }
    });
  }

  function showChecklistModal(items) {
    const list = h(
      'ul',
      { style: 'list-style:none;padding:0;display:flex;flex-direction:column;gap:10px;' },
      ...items.map((item) =>
        h(
          'li',
          { style: 'display:flex;align-items:center;gap:10px;font-weight:500;' },
          svgIcon(item.passed ? 'check' : 'alert', 'icon-sm'),
          h('span', null, item.label)
        )
      )
    );
    const { close } = openModal({
      title: 'Send requirements incomplete',
      content: h(
        'div',
        { style: 'display:flex;flex-direction:column;gap:12px;' },
        h('p', { className: 'muted' }, 'Resolve the items below before sending this handover:'),
        list
      ),
      footer: h('button', { type: 'button', className: 'btn btn-primary', onClick: () => close() }, 'Close'),
      width: '480px',
    });
  }

  function openDocDrawer(docId, docName) {
    const body = h('div', null, renderSkeletonList(4));
    openDrawer({ title: docName, subtitle: 'Document text preview', content: body });
    api
      .getDocumentText(handover.id, docId)
      .then((res) => {
        clear(body);
        if (res.flaggedSecret) {
          body.appendChild(
            h(
              'div',
              { className: 'secret-warning' },
              svgIcon('alert'),
              h('span', null, 'This file failed secret scanning and is excluded from AI indexing.')
            )
          );
        }
        if (!res.text) {
          body.appendChild(
            createEmptyState({
              icon: 'file',
              title: 'Binary or empty document',
              message: 'No plain-text preview is available for this file format. Use Download to open locally.',
            })
          );
          return;
        }
        body.appendChild(
          h('pre', { className: 'ai-summary-box mono', style: 'font-size:12px;overflow-x:auto;' }, res.text)
        );
      })
      .catch((err) => {
        clear(body);
        body.appendChild(h('p', { className: 'muted' }, err?.message || 'Unable to load preview.'));
      });
  }

  function openVendorDrawer(vendor) {
    openDrawer({
      title: vendor.name,
      subtitle: `${vendor.type} · Last engaged ${formatDate(vendor.lastEngaged)}`,
      content: h(
        'div',
        { style: 'display:flex;flex-direction:column;gap:12px;' },
        h('div', null, h('strong', null, 'Contact Person: '), vendor.contactPerson),
        h('div', null, h('strong', null, 'Email: '), h('span', { className: 'mono' }, vendor.email)),
        h('div', null, h('strong', null, 'Phone: '), h('span', { className: 'mono' }, vendor.phone)),
        h('hr', { className: 'divider' }),
        h('p', null, vendor.notes || 'No notes recorded.')
      ),
    });
  }

  function openCitation(citationId) {
    const clean = String(citationId || '').replace(/^\[|\]$/g, '');
    if (clean.startsWith('doc:')) {
      const name = clean.slice(4).split('#')[0];
      const doc = documents.find((d) => d.name === name);
      if (doc) openDocDrawer(doc.id, doc.name);
      else showToast(`Referenced document "${name}" is in another handover.`);
    } else if (clean.startsWith('vendor:')) {
      const vid = clean.slice(7);
      const v = vendors.find((item) => item.id === vid) || allVendors.find((item) => item.id === vid);
      if (v) openVendorDrawer(v);
      else showToast('Vendor record not found.');
    } else if (clean.startsWith('lesson:')) {
      activeTab = 'lessons';
      renderAll();
    } else {
      activeTab = 'overview';
      renderAll();
    }
  }

  function buildHeaderActions() {
    const btns = [
      h(
        'button',
        {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          onClick: exportSummaryMarkdown,
        },
        svgIcon('download', 'icon-sm'),
        'Export'
      ),
    ];

    if (can(user, 'handover:edit', handover) && handover.status === 'draft') {
      btns.push(
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-secondary',
            onClick: () =>
              openCreateHandoverModal({
                existingHandover: handover,
                onSaved: () => render(container, params),
              }),
          },
          svgIcon('pencil', 'icon-sm'),
          'Edit Draft'
        )
      );
    }

    if (canTransition(user, handover, 'sent').allowed) {
      btns.push(
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary',
            onClick: async () => {
              const reqs = validateSendRequirements(handover, documents);
              if (!reqs.valid) {
                showChecklistModal(reqs.items);
                return;
              }
              try {
                await api.transitionHandover(handover.id, 'sent');
                showToast('Handover sent to recipient.');
                render(container, params);
              } catch (err) {
                showToast(err?.message || 'Unable to send handover.');
              }
            },
          },
          svgIcon('send', 'icon-sm'),
          'Send Handover'
        )
      );
    }

    if (canTransition(user, handover, 'draft').allowed) {
      if (handover.status === 'received') {
        btns.push(
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-secondary',
              onClick: openClarificationModal,
            },
            svgIcon('message', 'icon-sm'),
            'Request Clarification'
          )
        );
      } else {
        btns.push(
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-secondary',
              onClick: async () => {
                try {
                  await api.transitionHandover(handover.id, 'draft');
                  showToast('Handover recalled to Draft.');
                  render(container, params);
                } catch (err) {
                  showToast(err?.message || 'Unable to recall handover.');
                }
              },
            },
            svgIcon('rotate-ccw', 'icon-sm'),
            'Recall to Draft'
          )
        );
      }
    }

    if (canTransition(user, handover, 'accepted').allowed) {
      btns.push(
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary',
            onClick: () => {
              openConfirmDialog({
                title: 'Accept and lock handover',
                message:
                  'Accepting seals this handover permanently in the vault. No user—including Admins—will be able to edit or delete it afterward.',
                confirmLabel: 'Accept & Lock in Vault',
                checkboxLabel: 'I have reviewed all documents, contacts, and tasks.',
                onConfirm: async () => {
                  await api.transitionHandover(handover.id, 'accepted');
                  showToast('Handover accepted and locked in vault.');
                  render(container, params);
                },
              });
            },
          },
          svgIcon('lock', 'icon-sm'),
          'Accept Handover'
        )
      );
    }

    return h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;' }, ...btns);
  }

  function renderOverview() {
    const { pct, checks } = computeCompleteness();
    const stages = [
      { key: 'draft', label: '1. Draft', ts: handover.timestamps?.draftAt },
      { key: 'sent', label: '2. Sent', ts: handover.timestamps?.sentAt },
      { key: 'received', label: '3. Received', ts: handover.timestamps?.receivedAt },
      { key: 'accepted', label: '4. Accepted', ts: handover.timestamps?.acceptedAt },
    ];
    const order = ['draft', 'sent', 'received', 'accepted'];
    const curIdx = order.indexOf(handover.status);

    return h(
      'div',
      { style: 'display:flex;flex-direction:column;gap:16px;' },
      (handover.clarificationNote || handover.clarificationMessage)
        ? h(
            'div',
            { className: 'clarification-banner', role: 'status' },
            svgIcon('message'),
            h(
              'div',
              null,
              h('div', { style: 'font-weight:700;' }, 'Clarification requested by recipient'),
              h('div', { style: 'font-size:13px;margin-top:2px;' }, handover.clarificationNote || handover.clarificationMessage)
            )
          )
        : null,
      h(
        'section',
        { className: 'card' },
        h('h3', { style: 'margin-bottom:12px;' }, 'Lifecycle progress'),
        h(
          'div',
          { className: 'stepper', role: 'list', 'aria-label': 'Handover status lifecycle' },
          ...stages.map((st, idx) => {
            const cls =
              idx === curIdx
                ? 'stepper-step current'
                : idx < curIdx
                  ? 'stepper-step done'
                  : 'stepper-step';
            return h(
              'div',
              { className: cls, role: 'listitem' },
              h('div', { style: 'font-weight:600;font-size:13px;' }, st.label),
              h(
                'div',
                { className: 'mono muted', style: 'font-size:12px;margin-top:4px;' },
                st.ts ? formatDateTime(st.ts) : 'Pending'
              )
            );
          })
        )
      ),
      h(
        'div',
        { className: 'dashboard-grid' },
        h(
          'section',
          { className: 'card' },
          h('h3', { style: 'margin-bottom:10px;' }, 'Role notes & context'),
          handover.description ? h('p', { className: 'muted', style: 'margin-bottom:10px;' }, handover.description) : null,
          handover.roleNotes
            ? h('div', null, renderSafeTextBlocks(handover.roleNotes))
            : h('p', { className: 'muted' }, 'No role notes added yet.'),
          linkedMemList.length > 0
            ? h(
                'div',
                { style: 'margin-top:16px;' },
                h('h4', { style: 'font-size:13px;margin-bottom:8px;' }, 'Linked Memory Vault records'),
                h(
                  'div',
                  { style: 'display:flex;flex-direction:column;gap:6px;' },
                  ...linkedMemList.map((m) =>
                    h(
                      'div',
                      { style: 'font-size:13px;display:flex;justify-content:space-between;gap:8px;' },
                      h('a', { href: '#/memory', style: 'font-weight:500;' }, m.title),
                      h('span', { className: 'muted mono', style: 'font-size:12px;' }, m.category)
                    )
                  )
                )
              )
            : null
        ),
        h(
          'section',
          { className: 'card' },
          h(
            'div',
            { style: 'display:flex;justify-content:space-between;align-items:center;' },
            h('h3', null, 'Package completeness'),
            h('span', { className: 'mono', style: 'font-weight:700;' }, `${pct}%`)
          ),
          h(
            'div',
            { className: 'completeness-bar', role: 'progressbar', 'aria-valuenow': String(pct), 'aria-valuemin': '0', 'aria-valuemax': '100' },
            h('div', { className: 'completeness-fill', style: `width:${pct}%;` })
          ),
          h(
            'ul',
            { style: 'list-style:none;padding:0;margin-top:14px;display:flex;flex-direction:column;gap:8px;' },
            ...checks.map((c) =>
              h(
                'li',
                { style: 'display:flex;align-items:center;gap:8px;font-size:13px;' },
                svgIcon(c.ok ? 'check' : 'x', 'icon-sm'),
                h('span', { className: c.ok ? '' : 'muted' }, c.label)
              )
            )
          )
        )
      )
    );
  }

  function renderDocuments() {
    const canUpload = can(user, 'document:upload', handover);
    const canDel = can(user, 'document:delete', handover);

    const catSelect = h(
      'select',
      { className: 'select', style: 'width:auto;' },
      ...['SOP', 'Budget', 'Template', 'Event Playbook', 'Agreement', 'Other'].map((c) =>
        h('option', { value: c }, c)
      )
    );

    const uploadStatus = h('span', {
      className: 'muted',
      style: 'font-size:12px;',
      'aria-live': 'polite',
    }, getRuntimeMode() === 'demo'
        ? 'Maximum 5 MB. TXT, MD, CSV and JSON files can be searched by the local Demo Assistant. PDF and Office files are stored for download only.'
        : 'Maximum 5 MB. Files are stored in private Amazon S3. Text indexing depends on the configured AWS document-processing pipeline.');

    const fileInput = h('input', {
      type: 'file',
      id: 'detail-upload-input',
      accept: '.txt,.md,.csv,.json,.pdf,.docx,.xlsx',
      className: 'sr-only',
      onChange: async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;

        const check = validateUploadFile(file);
        if (!check.valid) {
          showToast(check.error);
          uploadStatus.textContent = check.error;
          return;
        }

        fileInput.disabled = true;
        uploadStatus.textContent = `Saving ${file.name}…`;
        try {
          let extractedText = null;
          if (check.isText) {
            try {
              extractedText = typeof file.text === 'function'
                ? await file.text()
                : await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result || ''));
                    reader.onerror = () => reject(reader.error || new Error('The browser could not read this text file.'));
                    reader.readAsText(file);
                  });
            } catch (readError) {
              throw new Error(`Could not read ${file.name}: ${readError.message || 'file read failed'}`);
            }
            if (!String(extractedText || '').trim()) extractedText = null;
          }

          const uploaded = await api.uploadDocument(handover.id, {
            file,
            category: catSelect.value,
            extractedText,
          });

          if (uploaded.flaggedSecret) {
            showToast('File saved, but secret-like content was detected. It is excluded from Assistant search.');
          } else if (uploaded.aiIndexed) {
            showToast(`${uploaded.name} uploaded and indexed for Demo Assistant search.`);
          } else if (check.isText) {
            showToast(`${uploaded.name} uploaded. It is empty, so it was not indexed for Assistant search.`);
          } else {
            showToast(`${uploaded.name} uploaded. Demo Mode stores this format for download; text extraction is not enabled.`);
          }
          render(container, params);
        } catch (err) {
          const message = err?.message || 'Upload failed.';
          uploadStatus.textContent = message;
          showToast(message);
        } finally {
          fileInput.disabled = false;
        }
      },
    });

    const uploadBar = canUpload
      ? h(
          'div',
          { className: 'toolbar card', style: 'padding:14px 16px;align-items:flex-start;' },
          h(
            'div',
            { className: 'toolbar-group', style: 'align-items:flex-start;flex-direction:column;gap:6px;' },
            h('div', { style: 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;' },
              h('span', { style: 'font-weight:600;font-size:14px;' }, 'Add document'),
              catSelect
            ),
            uploadStatus
          ),
          h(
            'div',
            null,
            fileInput,
            h(
              'label',
              { htmlFor: 'detail-upload-input', className: 'btn btn-primary btn-sm', style: 'cursor:pointer;' },
              svgIcon('upload', 'icon-sm'),
              'Upload file'
            )
          )
        )
      : null;

    if (documents.length === 0) {
      return h(
        'div',
        { style: 'display:flex;flex-direction:column;gap:14px;' },
        uploadBar,
        createEmptyState({
          icon: 'file',
          title: 'No documents attached',
          message: 'Upload SOPs, budgets, templates, or post-event reports for the incoming lead.',
        })
      );
    }

    return h(
      'div',
      { style: 'display:flex;flex-direction:column;gap:14px;' },
      uploadBar,
      createTable({
        columns: [
          {
            key: 'name',
            label: 'Document',
            render: (doc) =>
              h(
                'div',
                null,
                h('div', { style: 'font-weight:600;' }, doc.name),
                h(
                  'div',
                  { className: 'meta-line' },
                  h('span', null, doc.flaggedSecret ? 'Secret flagged (excluded from AI)' : doc.aiIndexed ? 'AI-indexed' : 'Not AI-indexed (binary)')
                )
              ),
          },
          { key: 'category', label: 'Category', render: (doc) => doc.category },
          { key: 'size', label: 'Size', render: (doc) => h('span', { className: 'mono' }, formatBytes(doc.size)) },
          { key: 'uploader', label: 'Uploaded By', render: (doc) => userMap.get(doc.uploadedBy)?.name || 'Member' },
          { key: 'date', label: 'Date', render: (doc) => h('span', { className: 'mono' }, formatDate(doc.uploadedAt)) },
          {
            key: 'actions',
            label: 'Actions',
            align: 'right',
            render: (doc) =>
              h(
                'div',
                { style: 'display:inline-flex;gap:6px;' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-secondary btn-sm',
                    onClick: () => openDocDrawer(doc.id, doc.name),
                  },
                  'Preview'
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-ghost btn-sm',
                    'aria-label': `Download ${doc.name}`,
                    onClick: async () => {
                      try {
                        const dl = await api.getDocumentDownloadUrl(handover.id, doc.id);
                        const a = document.createElement('a');
                        a.href = dl.url;
                        a.download = dl.name || doc.name;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        if (dl.revokeAfterMs) {
                          setTimeout(() => URL.revokeObjectURL(dl.url), dl.revokeAfterMs);
                        }
                      } catch (err) {
                        showToast(err?.message || 'Download failed.');
                      }
                    },
                  },
                  svgIcon('download', 'icon-sm')
                ),
                canDel
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn-ghost btn-sm',
                        'aria-label': `Delete ${doc.name}`,
                        onClick: async () => {
                          await api.deleteDocument(handover.id, doc.id);
                          showToast(`Deleted ${doc.name}`);
                          render(container, params);
                        },
                      },
                      svgIcon('trash', 'icon-sm')
                    )
                  : null
              ),
          },
        ],
        rows: documents,
      })
    );
  }

  function renderVendors() {
    const canLink = can(user, 'vendor:link', handover);
    const unlinked = allVendors.filter((v) => !vendors.some((lv) => lv.id === v.id));

    let linkBar = null;
    if (canLink && unlinked.length > 0) {
      const sel = h(
        'select',
        { className: 'select', style: 'min-width:240px;', 'aria-label': 'Select vendor to link' },
        ...unlinked.map((v) => h('option', { value: v.id }, `${v.name} (${v.type})`))
      );
      linkBar = h(
        'div',
        { className: 'toolbar card', style: 'padding:14px 16px;' },
        h('span', { style: 'font-weight:600;font-size:14px;' }, 'Link society vendor or sponsor'),
        h(
          'div',
          { className: 'toolbar-group' },
          sel,
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              onClick: async () => {
                await api.linkVendor(handover.id, sel.value);
                showToast('Vendor linked.');
                render(container, params);
              },
            },
            svgIcon('link', 'icon-sm'),
            'Link'
          )
        )
      );
    }

    if (vendors.length === 0) {
      return h(
        'div',
        { style: 'display:flex;flex-direction:column;gap:14px;' },
        linkBar,
        createEmptyState({
          icon: 'vendors',
          title: 'No linked vendors',
          message: 'Link key sponsors, venues, or campus contacts needed for this role.',
        })
      );
    }

    return h(
      'div',
      { style: 'display:flex;flex-direction:column;gap:14px;' },
      linkBar,
      h(
        'div',
        { className: 'vendor-grid' },
        ...vendors.map((v) =>
          h(
            'article',
            { className: 'card', style: 'display:flex;flex-direction:column;gap:8px;' },
            h(
              'div',
              { style: 'display:flex;justify-content:space-between;align-items:flex-start;gap:8px;' },
              h('h3', null, v.name),
              canLink
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-ghost btn-sm',
                      'aria-label': `Unlink ${v.name}`,
                      onClick: async () => {
                        await api.unlinkVendor(handover.id, v.id);
                        showToast(`Unlinked ${v.name}`);
                        render(container, params);
                      },
                    },
                    svgIcon('unlink', 'icon-sm')
                  )
                : null
            ),
            h(
              'div',
              { className: 'meta-line' },
              h('span', null, v.type),
              h('span', { 'aria-hidden': 'true' }, '·'),
              h('span', null, v.contactPerson)
            ),
            h('div', { className: 'mono muted', style: 'font-size:12px;' }, `${v.email} · ${v.phone}`),
            h('p', { style: 'font-size:13px;' }, v.notes || '')
          )
        )
      )
    );
  }

  function renderTasks() {
    const canAdd = can(user, 'task:create', handover);
    const groups = [
      { key: 'todo', label: 'To Do' },
      { key: 'in_progress', label: 'In Progress' },
      { key: 'done', label: 'Done' },
    ];

    let addTaskCard = null;
    if (canAdd) {
      const titleIn = h('input', { className: 'input', placeholder: 'Task title' });
      const descIn = h('input', { className: 'input', placeholder: 'Short description' });
      const dueIn = h('input', { type: 'date', className: 'input mono', value: handover.dueDate });
      const prioSel = h(
        'select',
        { className: 'select' },
        h('option', { value: 'high' }, 'High priority'),
        h('option', { value: 'medium', selected: true }, 'Medium priority'),
        h('option', { value: 'low' }, 'Low priority')
      );
      const warnBox = h('div');

      const checkTaskSecrets = () => {
        clear(warnBox);
        const hits = scanFields({ Title: titleIn.value, Description: descIn.value });
        if (hits.length > 0) {
          warnBox.appendChild(
            h('div', { className: 'secret-warning' }, svgIcon('alert'), h('span', null, SECRET_WARNING_MESSAGE))
          );
          return true;
        }
        return false;
      };
      titleIn.addEventListener('input', checkTaskSecrets);
      descIn.addEventListener('input', checkTaskSecrets);

      addTaskCard = h(
        'form',
        {
          className: 'card',
          style: 'display:flex;flex-direction:column;gap:10px;',
          onSubmit: async (e) => {
            e.preventDefault();
            if (!titleIn.value.trim()) {
              showToast('Task title is required.');
              return;
            }
            if (checkTaskSecrets()) {
              showToast(SECRET_WARNING_MESSAGE);
              return;
            }
            await api.saveTask({
              handoverId: handover.id,
              title: titleIn.value.trim(),
              description: descIn.value.trim(),
              assigneeId: handover.toUserId || user.id,
              dueDate: dueIn.value,
              priority: prioSel.value,
            });
            showToast('Task added.');
            render(container, params);
          },
        },
        h('h3', null, 'Add handover task'),
        h('div', { className: 'form-grid-2' }, titleIn, descIn),
        h(
          'div',
          { className: 'form-grid-2' },
          dueIn,
          h('div', { style: 'display:flex;gap:8px;' }, prioSel, h('button', { type: 'submit', className: 'btn btn-primary' }, 'Add Task'))
        ),
        warnBox
      );
    }

    return h(
      'div',
      { style: 'display:flex;flex-direction:column;gap:16px;' },
      addTaskCard,
      ...groups.map((grp) => {
        const list = tasks.filter((t) => t.status === grp.key);
        return h(
          'section',
          { className: 'card' },
          h('h3', { style: 'margin-bottom:10px;' }, `${grp.label} (${list.length})`),
          list.length === 0
            ? h('p', { className: 'muted', style: 'font-size:13px;' }, `No tasks in ${grp.label}.`)
            : h(
                'div',
                { className: 'list-rows' },
                ...list.map((t) => {
                  const canEditStatus = can(user, 'task:status', { task: t, handover });
                  const overdue = isOverdue(t.dueDate, t.status);
                  return h(
                    'div',
                    { className: 'list-row', style: 'flex-wrap:wrap;' },
                    h(
                      'div',
                      { style: 'min-width:220px;flex:1;' },
                      h('div', { style: 'font-weight:600;' }, t.title),
                      t.description ? h('p', { className: 'muted', style: 'font-size:13px;' }, t.description) : null,
                      h(
                        'div',
                        { className: 'meta-line', style: 'margin-top:4px;' },
                        h('span', null, `Assignee: ${userMap.get(t.assigneeId)?.name || 'Member'}`),
                        h('span', { 'aria-hidden': 'true' }, '·'),
                        h('span', { className: 'mono' }, `Due ${formatDate(t.dueDate)}`),
                        h('span', { 'aria-hidden': 'true' }, '·'),
                        priorityLabel(t.priority),
                        overdue ? overdueFlag() : null
                      )
                    ),
                    canEditStatus
                      ? h(
                          'select',
                          {
                            className: 'select',
                            style: 'width:auto;',
                            'aria-label': `Status for ${t.title}`,
                            onChange: async (e) => {
                              await api.updateTaskStatus(t.id, e.target.value);
                              showToast('Task status updated.');
                              render(container, params);
                            },
                          },
                          h('option', { value: 'todo', selected: t.status === 'todo' }, 'To Do'),
                          h('option', { value: 'in_progress', selected: t.status === 'in_progress' }, 'In Progress'),
                          h('option', { value: 'done', selected: t.status === 'done' }, 'Done')
                        )
                      : h('span', { className: 'muted', style: 'font-size:13px;' }, grp.label)
                  );
                })
              )
        );
      })
    );
  }

  function renderLessons() {
    const lessons = handover.lessons || [];
    if (lessons.length === 0) {
      return createEmptyState({
        icon: 'memory',
        title: 'No lessons recorded',
        message: 'Edit this draft to capture key pitfalls and operational tips for your successor.',
      });
    }
    return h(
      'div',
      { style: 'display:flex;flex-direction:column;gap:12px;' },
      ...lessons.map((l) =>
        h(
          'article',
          { className: 'card' },
          h(
            'div',
            { className: 'meta-line', style: 'margin-bottom:6px;' },
            h('span', null, l.tag || 'General')
          ),
          h('h3', null, l.title),
          h('p', { style: 'margin-top:6px;' }, l.body)
        )
      )
    );
  }

  function renderAiAssistant() {
    const summaryHost = h('div');
    const reviewHost = h('div');

    const summaryBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        onClick: async () => {
          clear(summaryHost);
          summaryHost.appendChild(renderSkeletonList(4));
          try {
            const res = await api.summarizeHandover(handover.id);
            handover.summary = res.summary;
            renderSummaryBox();
            showToast('Executive summary generated.');
          } catch (err) {
            clear(summaryHost);
            showToast(err?.message || 'Summary generation failed.', {
              actionLabel: 'Retry',
              onAction: () => summaryBtn.click(),
            });
          }
        },
      },
      handover.summary ? 'Regenerate summary' : 'Generate executive summary'
    );

    const reviewBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        onClick: async () => {
          clear(reviewHost);
          reviewHost.appendChild(renderSkeletonList(3));
          try {
            const res = await api.assistantHandoverReview(handover.id);
            clear(reviewHost);
            reviewHost.append(
              h(
                'div',
                { className: 'assistant-answer-card' },
                h(
                  'div',
                  { className: 'meta-line' },
                  h('span', { className: 'evidence-tag' }, `Readiness score: ${res.score}%`),
                  h('span', null, res.evidenceStatus)
                ),
                renderSafeTextBlocks(res.answer)
              )
            );
          } catch (err) {
            clear(reviewHost);
            showToast(err?.message || 'Review failed.');
          }
        },
      },
      svgIcon('assistant', 'icon-sm'),
      'Run AI Handover Review'
    );

    function renderSummaryBox() {
      clear(summaryHost);
      summaryBtn.textContent = handover.summary ? 'Regenerate summary' : 'Generate executive summary';
      if (!handover.summary) {
        summaryHost.appendChild(
          h(
            'p',
            { className: 'muted' },
            'Generate a 3-sentence overview, 5 Day-1 priorities, and up to 3 risks grounded strictly in this handover.'
          )
        );
        return;
      }
      summaryHost.append(
        h('div', { className: 'ai-summary-box' }, renderSafeTextBlocks(handover.summary.text)),
        h(
          'div',
          { className: 'meta-line', style: 'margin-top:8px;' },
          h('span', { className: 'mono' }, `Generated ${formatDateTime(handover.summary.generatedAt)}`)
        )
      );
    }
    renderSummaryBox();

    const chatThread = h('div', { className: 'chat-thread' });
    const qInput = h('input', {
      className: 'input',
      placeholder: 'Ask a question about this handover...',
      'aria-label': 'Ask handover memory',
    });

    async function askQuestion(q) {
      const trimmed = q.trim();
      if (!trimmed) return;
      chatThread.appendChild(
        h('div', { className: 'chat-msg user' }, h('strong', null, 'Question: '), trimmed)
      );
      const loadingMsg = renderSkeletonList(2);
      chatThread.appendChild(loadingMsg);
      try {
        const res = await api.askMemory(trimmed, handover.id);
        loadingMsg.remove();
        chatThread.appendChild(
          h(
            'div',
            { className: 'chat-msg' },
            renderSafeTextBlocks(res.answer),
            res.citations?.length
              ? h(
                  'div',
                  { className: 'citation-list' },
                  ...res.citations.map((cid) =>
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'citation-btn',
                        onClick: () => openCitation(cid),
                      },
                      cid
                    )
                  )
                )
              : null
          )
        );
      } catch (err) {
        loadingMsg.remove();
        showToast(err?.message || 'Failed to query society memory.', {
          actionLabel: 'Retry',
          onAction: () => askQuestion(trimmed),
        });
      }
    }

    return h(
      'div',
      { style: 'display:flex;flex-direction:column;gap:16px;' },
      h(
        'section',
        { className: 'card' },
        h(
          'div',
          { className: 'card-header' },
          h(
            'div',
            null,
            h('h3', null, 'Executive Summary & Readiness Review'),
            h('div', { className: 'muted', style: 'font-size:12px;' }, assistantProviderLabel)
          ),
          h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;' }, reviewBtn, summaryBtn)
        ),
        summaryHost,
        reviewHost
      ),
      h(
        'section',
        { className: 'card' },
        h(
          'div',
          { className: 'card-header' },
          h('h3', null, 'Ask this handover'),
          h('span', { className: 'muted', style: 'font-size:12px;' }, assistantProviderLabel)
        ),
        chatThread,
        h(
          'form',
          {
            style: 'display:flex;gap:8px;',
            onSubmit: (e) => {
              e.preventDefault();
              const val = qInput.value;
              qInput.value = '';
              askQuestion(val);
            },
          },
          qInput,
          h('button', { type: 'submit', className: 'btn btn-primary' }, 'Ask')
        )
      )
    );
  }

  function renderHistory() {
    const historyRows = (handover.history || []).slice().reverse();
    const auditRows = audit || [];
    return h(
      'div',
      { className: 'dashboard-grid' },
      h(
        'section',
        { className: 'card' },
        h('h3', { style: 'margin-bottom:12px;' }, 'Lifecycle & Clarification History'),
        historyRows.length === 0
          ? createEmptyState({
              icon: 'clock',
              title: 'No lifecycle transitions recorded',
              message: 'Draft creation, sending, clarifications, and acceptance events appear here.',
            })
          : h(
              'div',
              { className: 'timeline' },
              ...historyRows.map((ev) =>
                h(
                  'div',
                  { className: 'timeline-item' },
                  h('div', { style: 'font-weight:600;font-size:14px;' }, `${ev.fromStatus || 'new'} → ${ev.toStatus}`),
                  (ev.message || ev.note) ? h('p', { style: 'font-size:13px;margin-top:2px;' }, ev.message || ev.note) : null,
                  h(
                    'div',
                    { className: 'meta-line' },
                    h('span', null, userMap.get(ev.actorId)?.name || 'System'),
                    h('span', { 'aria-hidden': 'true' }, '·'),
                    h('span', { className: 'mono' }, formatDateTime(ev.timestamp))
                  )
                )
              )
            )
      ),
      h(
        'section',
        { className: 'card' },
        h('h3', { style: 'margin-bottom:12px;' }, 'Audit Trail'),
        auditRows.length === 0
          ? createEmptyState({
              icon: 'audit',
              title: 'No audit entries yet',
              message: 'Lifecycle changes, uploads, and vendor links are recorded here.',
            })
          : h(
              'div',
              { className: 'timeline' },
              ...auditRows.map((entry) =>
                h(
                  'div',
                  { className: 'timeline-item' },
                  h('div', { style: 'font-weight:600;font-size:14px;' }, entry.detail),
                  h(
                    'div',
                    { className: 'meta-line' },
                    h('span', null, userMap.get(entry.actorId)?.name || 'System'),
                    h('span', { 'aria-hidden': 'true' }, '·'),
                    h('span', { className: 'mono' }, entry.action),
                    h('span', { 'aria-hidden': 'true' }, '·'),
                    h('span', { className: 'mono' }, formatDateTime(entry.timestamp))
                  )
                )
              )
            )
      )
    );
  }

  function renderPanelContent() {
    let content = null;
    if (activeTab === 'overview') content = renderOverview();
    else if (activeTab === 'documents') content = renderDocuments();
    else if (activeTab === 'vendors') content = renderVendors();
    else if (activeTab === 'tasks') content = renderTasks();
    else if (activeTab === 'lessons') content = renderLessons();
    else if (activeTab === 'ai') content = renderAiAssistant();
    else content = renderHistory();
    renderTabPanel(panel, activeTab, content);
  }

  function renderAll() {
    clear(container);

    const lockedBanner = handover.locked
      ? h(
          'div',
          { className: 'locked-banner', role: 'status' },
          h(
            'div',
            { style: 'display:flex;align-items:center;gap:10px;font-weight:700;' },
            svgIcon('lock'),
            h('span', null, 'Locked in Vault')
          ),
          h(
            'span',
            { className: 'mono muted', style: 'font-size:12px;' },
            `Accepted ${formatDateTime(handover.timestamps?.acceptedAt)}`
          )
        )
      : null;

    const header = h(
      'div',
      { className: 'detail-header' },
      h(
        'div',
        null,
        h(
          'div',
          { style: 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;' },
          h('h1', null, handover.title),
          statusBadge(handover.status)
        ),
        h(
          'div',
          { className: 'detail-transfer' },
          userAvatar(fromUser, true),
          h('span', { style: 'font-weight:500;' }, fromUser?.name || 'Outgoing'),
          svgIcon('arrow-right', 'icon-sm'),
          userAvatar(toUser, true),
          h('span', { style: 'font-weight:500;' }, toUser?.name || 'Unassigned'),
          h('span', { className: 'muted', 'aria-hidden': 'true' }, '·'),
          h('span', { className: 'muted' }, `${handover.societyRole} (${handover.academicYear || '2025-26'})`),
          h('span', { className: 'muted', 'aria-hidden': 'true' }, '·'),
          h('span', { className: 'mono muted' }, `Due ${formatDate(handover.dueDate)}`)
        )
      ),
      buildHeaderActions()
    );

    const tabBar = createTabs({
      activeId: activeTab,
      tabs: [
        { id: 'overview', label: 'Overview' },
        { id: 'documents', label: 'Documents', count: documents.length },
        { id: 'vendors', label: 'Vendors', count: vendors.length },
        { id: 'tasks', label: 'Tasks', count: tasks.length },
        { id: 'lessons', label: 'Lessons', count: (handover.lessons || []).length },
        { id: 'ai', label: 'AI Assistant' },
        { id: 'history', label: 'History', count: (handover.history || []).length + audit.length },
      ],
      onSelect: (id) => {
        activeTab = id;
        renderPanelContent();
      },
    });

    container.append(
      ...[
        h('div', { style: 'margin-bottom:12px;' }, h('a', { href: '#/handovers', className: 'btn btn-ghost btn-sm' }, svgIcon('chevron-left', 'icon-sm'), 'Back to Handovers')),
        lockedBanner,
        header,
        tabBar,
        panel,
      ].filter(Boolean)
    );
    renderPanelContent();
  }

  renderAll();
}
