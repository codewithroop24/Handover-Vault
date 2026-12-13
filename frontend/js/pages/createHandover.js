import { api } from '../api/index.js';
import { clear, h, svgIcon } from '../lib/dom.js';
import { formatBytes } from '../lib/format.js';
import { scanHandoverPayload, scanText, SECRET_WARNING_MESSAGE } from '../lib/secretScanner.js';
import { validateUploadFile } from '../lib/validators.js';
import { store } from '../store.js';
import { openModal } from '../ui/modal.js';
import { showToast } from '../ui/toast.js';

/**
 * 4-step Create / Edit Handover modal with 10-second draft autosave, V2 metadata, memory linking, and live secret scanning.
 * @param {{ existingHandover?: any, onSaved?: (ho: any) => void }} [opts]
 */
export async function openCreateHandoverModal(opts = {}) {
  const { existingHandover = null, onSaved = null } = opts;
  const user = store.getState().user;
  const [membersRes, memRes] = await Promise.all([
    api.listMembers(),
    api.listMemorySources().catch(() => ({ items: [] })),
  ]);
  const incomingUsers = (membersRes.items || []).filter(
    (u) => u.group === 'IncomingLead' || u.group === 'Admin' || u.group === 'SocietyAdmin'
  );
  const availableMemories = (memRes.items || []).filter((m) => !m.archived);

  let step = 1;
  let savedId = existingHandover?.id || null;
  let autosaveTimer = null;
  let dirty = false;

  const draft = {
    title: existingHandover?.title || '',
    societyId: existingHandover?.societyId || user?.societyId || 'soc-tech',
    societyRole: existingHandover?.societyRole || '',
    academicYear: existingHandover?.academicYear || '2026-27',
    eventCategory: existingHandover?.eventCategory || 'General Operations',
    description: existingHandover?.description || '',
    toUserId: existingHandover?.toUserId || incomingUsers[0]?.id || '',
    dueDate:
      existingHandover?.dueDate ||
      new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    roleNotes: existingHandover?.roleNotes || '',
    lessons: structuredClone(existingHandover?.lessons || []),
    linkedMemoryIds: [...(existingHandover?.linkedMemoryIds || [])],
  };

  /** @type {Array<{ file: File, category: string, isText: boolean, extractedText: string | null, flaggedSecret: boolean }>} */
  const pendingFiles = [];

  const bodyWrap = h('div', { style: 'display:flex;flex-direction:column;gap:16px;' });
  const footerWrap = h(
    'div',
    { style: 'display:flex;align-items:center;justify-content:space-between;width:100%;gap:10px;flex-wrap:wrap;' }
  );
  const autosaveLabel = h('span', { className: 'muted', style: 'font-size:12px;' }, '');

  const { close } = openModal({
    title: existingHandover ? 'Edit Handover Draft' : 'Create Handover Package',
    content: bodyWrap,
    footer: footerWrap,
    width: '760px',
    onClose: () => {
      if (autosaveTimer) clearInterval(autosaveTimer);
    },
  });

  function hasSecretViolations() {
    return (
      scanHandoverPayload(draft).length > 0 ||
      pendingFiles.some((f) => f.flaggedSecret)
    );
  }

  async function persistDraft(silent = false) {
    if (!draft.title.trim()) return null;
    if (hasSecretViolations()) {
      if (!silent) showToast(SECRET_WARNING_MESSAGE);
      return null;
    }

    let ho = null;
    if (savedId) {
      ho = await api.updateHandover(savedId, draft);
    } else {
      ho = await api.createHandover(draft);
      savedId = ho.id;
    }

    while (pendingFiles.length > 0) {
      const nextFile = pendingFiles.shift();
      await api.uploadDocument(ho.id, {
        file: nextFile.file,
        category: nextFile.category,
        extractedText: nextFile.extractedText,
      });
    }

    dirty = false;
    autosaveLabel.textContent = 'Saved just now';
    return ho;
  }

  autosaveTimer = setInterval(() => {
    if (!dirty || !draft.title.trim() || hasSecretViolations()) return;
    persistDraft(true).catch(() => {});
  }, 10000);

  function renderStep() {
    clear(bodyWrap);
    clear(footerWrap);

    const stepNames = ['1. Basics', '2. Notes & Memory', '3. Documents', '4. Review'];
    bodyWrap.appendChild(
      h(
        'div',
        { className: 'wizard-steps', role: 'list' },
        ...stepNames.map((label, idx) => {
          const num = idx + 1;
          const cls =
            num === step ? 'wizard-step active' : num < step ? 'wizard-step done' : 'wizard-step';
          return h('div', { className: cls, role: 'listitem' }, label);
        })
      )
    );

    if (step === 1) renderStep1();
    else if (step === 2) renderStep2();
    else if (step === 3) renderStep3();
    else renderStep4();

    renderFooter();
  }

  function renderStep1() {
    const titleInput = h('input', {
      id: 'wiz-title',
      className: 'input',
      value: draft.title,
      placeholder: 'e.g., Treasurer Handover 2026–27',
      onInput: (e) => {
        draft.title = e.target.value;
        dirty = true;
      },
    });
    const yearInput = h('input', {
      id: 'wiz-year',
      className: 'input mono',
      value: draft.academicYear,
      placeholder: '2026-27',
      onInput: (e) => {
        draft.academicYear = e.target.value;
        dirty = true;
      },
    });
    const roleInput = h('input', {
      id: 'wiz-role',
      className: 'input',
      value: draft.societyRole,
      placeholder: 'e.g., Treasurer',
      onInput: (e) => {
        draft.societyRole = e.target.value;
        dirty = true;
      },
    });
    const eventInput = h('input', {
      id: 'wiz-event',
      className: 'input',
      value: draft.eventCategory,
      placeholder: 'e.g., TechFest 2026, Annual Budget',
      onInput: (e) => {
        draft.eventCategory = e.target.value;
        dirty = true;
      },
    });
    const recipientSelect = h(
      'select',
      {
        id: 'wiz-recipient',
        className: 'select',
        onChange: (e) => {
          draft.toUserId = e.target.value;
          dirty = true;
        },
      },
      ...incomingUsers.map((u) =>
        h('option', { value: u.id, selected: draft.toUserId === u.id }, `${u.name} (${u.societyRole})`)
      )
    );
    const dueInput = h('input', {
      id: 'wiz-due',
      type: 'date',
      className: 'input mono',
      value: draft.dueDate,
      onChange: (e) => {
        draft.dueDate = e.target.value;
        dirty = true;
      },
    });
    const descInput = h('textarea', {
      id: 'wiz-desc',
      className: 'textarea',
      style: 'min-height:68px;',
      value: draft.description,
      placeholder: 'Brief summary of what this handover covers...',
      onInput: (e) => {
        draft.description = e.target.value;
        dirty = true;
      },
    });

    bodyWrap.append(
      h(
        'div',
        { className: 'field' },
        h('label', { className: 'field-label', htmlFor: 'wiz-title' }, 'Handover title'),
        titleInput
      ),
      h(
        'div',
        { className: 'form-grid-2' },
        h('div', { className: 'field' }, h('label', { className: 'field-label', htmlFor: 'wiz-role' }, 'Society role'), roleInput),
        h('div', { className: 'field' }, h('label', { className: 'field-label', htmlFor: 'wiz-year' }, 'Academic year'), yearInput)
      ),
      h(
        'div',
        { className: 'form-grid-2' },
        h('div', { className: 'field' }, h('label', { className: 'field-label', htmlFor: 'wiz-event' }, 'Event / track'), eventInput),
        h('div', { className: 'field' }, h('label', { className: 'field-label', htmlFor: 'wiz-due' }, 'Target acceptance date'), dueInput)
      ),
      h(
        'div',
        { className: 'field' },
        h('label', { className: 'field-label', htmlFor: 'wiz-recipient' }, 'Incoming recipient'),
        recipientSelect
      ),
      h(
        'div',
        { className: 'field' },
        h('label', { className: 'field-label', htmlFor: 'wiz-desc' }, 'Overview description'),
        descInput
      )
    );
  }

  function renderStep2() {
    const counter = h('span', { className: 'mono muted', style: 'font-size:12px;' }, `${draft.roleNotes.length} / 4000`);
    const warningHost = h('div');

    function updateSecretWarning() {
      clear(warningHost);
      const hits = scanHandoverPayload(draft);
      if (hits.length > 0) {
        warningHost.appendChild(
          h(
            'div',
            { className: 'secret-warning', role: 'alert' },
            svgIcon('alert'),
            h(
              'div',
              null,
              h('div', null, SECRET_WARNING_MESSAGE),
              h(
                'div',
                { className: 'muted', style: 'font-size:12px;margin-top:4px;' },
                hits.map((v) => `${v.field}: ${v.types.join(', ')}`).join(' | ')
              )
            )
          )
        );
      }
    }

    const notesArea = h('textarea', {
      id: 'wiz-notes',
      className: 'textarea',
      maxLength: 4000,
      value: draft.roleNotes,
      placeholder: 'Document recurring deadlines, escalation channels, and operational context...',
      onInput: (e) => {
        draft.roleNotes = e.target.value.slice(0, 4000);
        counter.textContent = `${draft.roleNotes.length} / 4000`;
        dirty = true;
        updateSecretWarning();
      },
    });

    const lessonsHost = h('div', { style: 'display:flex;flex-direction:column;gap:10px;' });

    function renderLessonsList() {
      clear(lessonsHost);
      draft.lessons.forEach((lesson, idx) => {
        lessonsHost.appendChild(
          h(
            'div',
            { className: 'card', style: 'padding:14px;display:flex;flex-direction:column;gap:10px;' },
            h(
              'div',
              { style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;' },
              h('strong', { style: 'font-size:13px;' }, `Lesson ${idx + 1}`),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm',
                  onClick: () => {
                    draft.lessons.splice(idx, 1);
                    dirty = true;
                    renderLessonsList();
                    updateSecretWarning();
                  },
                },
                svgIcon('trash', 'icon-sm'),
                'Remove'
              )
            ),
            h(
              'div',
              { className: 'form-grid-2' },
              h('input', {
                className: 'input',
                placeholder: 'Lesson title',
                value: lesson.title,
                onInput: (e) => {
                  lesson.title = e.target.value;
                  dirty = true;
                  updateSecretWarning();
                },
              }),
              h('input', {
                className: 'input',
                placeholder: 'Tag (e.g., Finance, Venue)',
                value: lesson.tag,
                onInput: (e) => {
                  lesson.tag = e.target.value;
                  dirty = true;
                },
              })
            ),
            h('textarea', {
              className: 'textarea',
              style: 'min-height:70px;',
              placeholder: 'What went wrong or right, and what should the next officer do?',
              value: lesson.body,
              onInput: (e) => {
                lesson.body = e.target.value;
                dirty = true;
                updateSecretWarning();
              },
            })
          )
        );
      });
    }

    const memorySelector = availableMemories.length
      ? h(
          'div',
          { style: 'display:flex;flex-direction:column;gap:6px;max-height:140px;overflow-y:auto;padding:8px;border:1px solid var(--border);border-radius:var(--radius-sm);' },
          ...availableMemories.map((m) =>
            h(
              'label',
              { style: 'display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;' },
              h('input', {
                type: 'checkbox',
                checked: draft.linkedMemoryIds.includes(m.id),
                onChange: (e) => {
                  if (e.target.checked && !draft.linkedMemoryIds.includes(m.id)) {
                    draft.linkedMemoryIds.push(m.id);
                  } else if (!e.target.checked) {
                    draft.linkedMemoryIds = draft.linkedMemoryIds.filter((id) => id !== m.id);
                  }
                  dirty = true;
                },
              }),
              h('span', { style: 'font-weight:500;' }, m.title),
              h('span', { className: 'muted', style: 'font-size:12px;' }, `(${m.category} · ${m.academicYear})`)
            )
          )
        )
      : h('p', { className: 'muted', style: 'font-size:13px;' }, 'No memory records available yet.');

    renderLessonsList();
    updateSecretWarning();

    bodyWrap.append(
      h(
        'div',
        { className: 'field' },
        h(
          'div',
          { style: 'display:flex;justify-content:space-between;align-items:center;' },
          h('label', { className: 'field-label', htmlFor: 'wiz-notes' }, 'Role notes'),
          counter
        ),
        notesArea
      ),
      warningHost,
      h(
        'div',
        { className: 'field' },
        h('label', { className: 'field-label' }, 'Link Memory Vault records'),
        memorySelector
      ),
      h('hr', { className: 'divider' }),
      h(
        'div',
        { style: 'display:flex;justify-content:space-between;align-items:center;' },
        h('h3', null, 'Lessons learned'),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            onClick: () => {
              draft.lessons.push({ id: `les-${Date.now().toString(36)}`, title: '', body: '', tag: 'Operations' });
              dirty = true;
              renderLessonsList();
            },
          },
          svgIcon('plus', 'icon-sm'),
          'Add lesson'
        )
      ),
      lessonsHost
    );
  }

  function renderStep3() {
    const fileInput = h('input', {
      type: 'file',
      multiple: true,
      accept: '.txt,.md,.csv,.json,.pdf,.docx,.xlsx',
      className: 'sr-only',
      id: 'wiz-file-input',
      onChange: async (e) => {
        await handleFiles(Array.from(e.target.files || []));
        e.target.value = '';
      },
    });

    const listHost = h('div', { style: 'display:flex;flex-direction:column;gap:8px;' });

    async function handleFiles(files) {
      for (const file of files) {
        const check = validateUploadFile(file);
        if (!check.valid) {
          showToast(check.error);
          continue;
        }
        let extractedText = null;
        let flaggedSecret = false;
        if (check.isText) {
          extractedText = await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => resolve('');
            reader.readAsText(file);
          });
          flaggedSecret = scanText(extractedText).length > 0;
        }
        pendingFiles.push({
          file,
          category: 'SOP',
          isText: check.isText,
          extractedText,
          flaggedSecret,
        });
        dirty = true;
      }
      renderFiles();
    }

    function renderFiles() {
      clear(listHost);
      pendingFiles.forEach((item, idx) => {
        const catSelect = h(
          'select',
          {
            className: 'select',
            style: 'width:auto;min-width:140px;',
            onChange: (e) => {
              item.category = e.target.value;
            },
          },
          ...['SOP', 'Budget', 'Template', 'Event Playbook', 'Agreement', 'Other'].map((cat) =>
            h('option', { value: cat, selected: item.category === cat }, cat)
          )
        );
        listHost.appendChild(
          h(
            'div',
            { className: 'card', style: 'padding:12px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;' },
            h(
              'div',
              { style: 'min-width:0;' },
              h('div', { style: 'font-weight:600;' }, item.file.name),
              h(
                'div',
                { className: 'meta-line' },
                h('span', { className: 'mono' }, formatBytes(item.file.size)),
                h('span', { 'aria-hidden': 'true' }, '·'),
                h(
                  'span',
                  null,
                  !item.isText
                    ? 'Not AI-indexed (binary)'
                    : item.flaggedSecret
                      ? 'Flagged secret — excluded from AI index'
                      : 'Text scanned & ready for AI index'
                )
              )
            ),
            h(
              'div',
              { style: 'display:flex;align-items:center;gap:8px;' },
              catSelect,
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-ghost btn-icon',
                  'aria-label': `Remove ${item.file.name}`,
                  onClick: () => {
                    pendingFiles.splice(idx, 1);
                    renderFiles();
                  },
                },
                svgIcon('trash', 'icon-sm')
              )
            )
          )
        );
      });
    }

    const dropzone = h(
      'div',
      {
        className: 'dropzone',
        onDragover: (e) => {
          e.preventDefault();
          dropzone.classList.add('drag-active');
        },
        onDragleave: () => dropzone.classList.remove('drag-active'),
        onDrop: async (e) => {
          e.preventDefault();
          dropzone.classList.remove('drag-active');
          await handleFiles(Array.from(e.dataTransfer?.files || []));
        },
      },
      svgIcon('upload', 'icon-lg'),
      h('p', { style: 'font-weight:600;' }, 'Drop files here or choose from your device'),
      h('p', { className: 'muted', style: 'font-size:12px;' }, 'Accepted: .txt, .md, .csv, .json, .pdf, .docx, .xlsx (max 5 MB each)'),
      fileInput,
      h('label', { htmlFor: 'wiz-file-input', className: 'btn btn-secondary btn-sm', style: 'cursor:pointer;margin-top:6px;' }, 'Select files')
    );

    renderFiles();
    bodyWrap.append(dropzone, listHost);
  }

  function renderStep4() {
    const recipient = incomingUsers.find((u) => u.id === draft.toUserId);
    const hasSecret = hasSecretViolations();
    bodyWrap.append(
      ...[
        h(
          'div',
          { className: 'card', style: 'display:flex;flex-direction:column;gap:10px;' },
          h('h3', null, draft.title || 'Untitled Handover'),
          h(
            'div',
            { className: 'meta-line' },
            h('span', null, draft.academicYear || '2026-27'),
            h('span', { 'aria-hidden': 'true' }, '·'),
            h('span', null, draft.societyRole || 'Officer'),
            h('span', { 'aria-hidden': 'true' }, '·'),
            h('span', null, draft.eventCategory || 'General Operations'),
            h('span', { 'aria-hidden': 'true' }, '·'),
            h('span', null, `To: ${recipient?.name || 'Unassigned'}`),
            h('span', { 'aria-hidden': 'true' }, '·'),
            h('span', { className: 'mono' }, `Due ${draft.dueDate}`)
          ),
          draft.description ? h('p', { style: 'font-size:13px;' }, draft.description) : null,
          h(
            'p',
            { className: 'muted', style: 'font-size:13px;' },
            `${draft.roleNotes.length} characters in role notes · ${draft.lessons.length} lesson(s) · ${draft.linkedMemoryIds.length} linked memory record(s) · ${pendingFiles.length} queued upload(s)`
          )
        ),
        hasSecret
          ? h(
              'div',
              { className: 'secret-warning' },
              svgIcon('alert'),
              h('span', null, SECRET_WARNING_MESSAGE)
            )
          : null,
      ].filter(Boolean)
    );
  }

  function renderFooter() {
    const leftGroup = h('div', { style: 'display:flex;align-items:center;gap:10px;' }, autosaveLabel);
    const rightGroup = h('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' });

    if (step > 1) {
      rightGroup.appendChild(
        h('button', { type: 'button', className: 'btn btn-secondary', onClick: () => { step -= 1; renderStep(); } }, 'Back')
      );
    }

    if (step < 4) {
      rightGroup.appendChild(
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary',
            onClick: () => {
              if (step === 1 && !draft.title.trim()) {
                showToast('Please enter a handover title before continuing.');
                return;
              }
              if (step === 2 && scanHandoverPayload(draft).length > 0) {
                showToast(SECRET_WARNING_MESSAGE);
                return;
              }
              step += 1;
              renderStep();
            },
          },
          'Next'
        )
      );
    } else {
      const blocked = hasSecretViolations();
      rightGroup.appendChild(
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-secondary',
            disabled: blocked,
            onClick: async () => {
              try {
                const ho = await persistDraft(false);
                if (!ho) return;
                showToast('Draft saved');
                close();
                if (typeof onSaved === 'function') onSaved(ho);
              } catch (err) {
                showToast(err?.message || 'Failed to save draft.');
              }
            },
          },
          'Save as Draft'
        )
      );
      rightGroup.appendChild(
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary',
            disabled: blocked,
            onClick: async () => {
              try {
                const ho = await persistDraft(false);
                if (!ho) return;
                showToast('Saved and opened handover');
                close();
                window.location.hash = `#/handovers/${encodeURIComponent(ho.id)}`;
                if (typeof onSaved === 'function') onSaved(ho);
              } catch (err) {
                showToast(err?.message || 'Failed to save handover.');
              }
            },
          },
          'Save and Continue Editing'
        )
      );
    }

    footerWrap.append(leftGroup, rightGroup);
  }

  renderStep();
}
