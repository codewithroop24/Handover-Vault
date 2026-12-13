import { api, getRuntimeMode } from '../api/index.js';
import { clear, h, renderSafeTextBlocks, svgIcon } from '../lib/dom.js';
import { formatDate, formatDateTime } from '../lib/format.js';
import { openDrawer } from '../ui/drawer.js';
import { createEmptyState } from '../ui/emptyState.js';
import { renderSkeletonList } from '../ui/skeleton.js';
import { showToast } from '../ui/toast.js';

const MODES = [
  { id: 'ask', label: 'Ask Society' },
  { id: 'event-plan', label: 'Event Plan' },
  { id: 'checklist', label: 'Checklist Draft' },
  { id: 'vendor-draft', label: 'Vendor Insights & Draft' },
  { id: 'handover-review', label: 'Handover Review' },
];

const QUICK_PROMPTS = [
  "What was the total budget for last year's fest?",
  'Who handled venue booking and sound setup?',
  'Which sponsorship agreements have pending follow-ups?',
  'What compliance and audit rules apply before fest reimbursements?',
];

export async function render(container) {
  clear(container);
  container.appendChild(renderSkeletonList(6));

  const [convRes, hoRes, vendorRes, memRes] = await Promise.all([
    api.listAssistantConversations().catch(() => ({ items: [] })),
    api.listHandovers().catch(() => ({ items: [] })),
    api.listVendors().catch(() => ({ items: [] })),
    api.listMemorySources({ includeArchived: true, pageSize: 200 }).catch(() => ({ items: [] })),
  ]);
  let conversations = convRes.items || [];
  const handovers = hoRes.items || [];
  const vendors = vendorRes.items || [];
  const memorySources = memRes.allItems || memRes.items || [];

  let activeMode = 'ask';
  let activeConversationId = conversations[0]?.id || null;
  let messages = [];

  if (activeConversationId) {
    try {
      const detail = await api.getAssistantConversation(activeConversationId);
      messages = detail.messages || [];
    } catch (_err) {
      activeConversationId = null;
    }
  }

  const sidebarHost = h('div', { style: 'display:flex;flex-direction:column;gap:8px;' });
  const workspaceHost = h('div', { style: 'display:flex;flex-direction:column;gap:14px;' });

  async function openCitationSource(meta) {
    const clean = String(meta?.id || meta || '').replace(/^\[|\]$/g, '');
    if (clean.startsWith('mem:') || clean.startsWith('memory:')) {
      const mid = clean.startsWith('memory:') ? clean.slice(7) : clean.slice(4);
      const mem = memorySources.find((m) => m.id === mid);
      if (mem) {
        const bodyText = mem.content || [mem.description, mem.excerpt].filter(Boolean).join('\n\n') || '';
        openDrawer({
          title: mem.title,
          subtitle: `${mem.category} · ${mem.academicYear}`,
          content: h('div', null, renderSafeTextBlocks(bodyText)),
        });
        return;
      }
    }
    if (clean.startsWith('doc:') && meta?.handoverId) {
      const docName = clean.slice(4).split('#')[0];
      const hoData = await api.getHandover(meta.handoverId);
      const doc = (hoData.documents || []).find((d) => d.name === docName);
      if (doc) {
        const body = h('div', null, renderSkeletonList(3));
        openDrawer({ title: doc.name, subtitle: `${doc.category} · ${hoData.handover.title}`, content: body });
        const txt = await api.getDocumentText(meta.handoverId, doc.id);
        clear(body);
        body.appendChild(
          txt.text
            ? h('pre', { className: 'ai-summary-box mono', style: 'font-size:12px;overflow-x:auto;' }, txt.text)
            : createEmptyState({ icon: 'file', title: 'No preview', message: 'Binary file.' })
        );
        return;
      }
    }
    if (clean.startsWith('vendor:')) {
      const vid = clean.slice(7);
      const v = vendors.find((item) => item.id === vid);
      if (v) {
        openDrawer({
          title: v.name,
          subtitle: `${v.type} · Last engaged ${formatDate(v.lastEngaged)}`,
          content: h(
            'div',
            { style: 'display:flex;flex-direction:column;gap:10px;' },
            h('div', null, h('strong', null, 'Contact: '), v.contactPerson),
            h('div', null, h('strong', null, 'Email: '), h('span', { className: 'mono' }, v.email)),
            h('div', null, h('strong', null, 'Phone: '), h('span', { className: 'mono' }, v.phone)),
            h('p', null, v.notes || '')
          ),
        });
        return;
      }
    }
    if (meta?.handoverId) {
      window.location.hash = `#/handovers/${encodeURIComponent(meta.handoverId)}`;
    } else {
      showToast(`Source reference: ${clean}`);
    }
  }

  function renderSidebar() {
    clear(sidebarHost);
    sidebarHost.append(
      h(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          onClick: () => {
            activeConversationId = null;
            messages = [];
            renderSidebar();
            renderWorkspace();
          },
        },
        svgIcon('plus', 'icon-sm'),
        'New Conversation'
      ),
      h('h4', { style: 'font-size:12px;text-transform:uppercase;letter-spacing:0.04em;color:var(--text-muted);margin-top:8px;' }, 'Saved Threads'),
      conversations.length === 0
        ? h('p', { className: 'muted', style: 'font-size:12px;' }, 'No saved conversations yet.')
        : h(
            'div',
            { style: 'display:flex;flex-direction:column;gap:6px;' },
            ...conversations.map((c) =>
              h(
                'div',
                {
                  style: `display:flex;align-items:center;justify-content:space-between;gap:6px;padding:8px 10px;border-radius:var(--radius-sm);border:1px solid ${c.id === activeConversationId ? 'var(--border-strong)' : 'var(--border)'};background:${c.id === activeConversationId ? 'var(--surface)' : 'transparent'};min-width:0;overflow:hidden;`,
                },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-ghost btn-sm',
                    style: 'flex:1;min-width:0;overflow:hidden;justify-content:flex-start;text-align:left;padding:0;min-height:unset;',
                    onClick: async () => {
                      activeConversationId = c.id;
                      const detail = await api.getAssistantConversation(c.id);
                      messages = detail.messages || [];
                      activeMode = 'ask';
                      renderSidebar();
                      renderWorkspace();
                    },
                  },
                  h('span', { style: 'display:block;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' }, c.title)
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-ghost btn-sm',
                    style: 'padding:2px;min-height:unset;',
                    'aria-label': `Delete conversation ${c.title}`,
                    onClick: async () => {
                      await api.deleteAssistantConversation(c.id);
                      conversations = conversations.filter((item) => item.id !== c.id);
                      if (activeConversationId === c.id) {
                        activeConversationId = conversations[0]?.id || null;
                        messages = activeConversationId
                          ? (await api.getAssistantConversation(activeConversationId)).messages || []
                          : [];
                      }
                      showToast('Conversation deleted.');
                      renderSidebar();
                      renderWorkspace();
                    },
                  },
                  svgIcon('trash', 'icon-sm')
                )
              )
            )
          )
    );
  }

  function renderStructuredAnswer(msg) {
    const metaList = msg.citationMeta || (msg.citations || []).map((c) => ({ id: c }));
    const fbHost = h('div', { style: 'display:flex;align-items:center;gap:6px;' });

    function renderFeedbackBtns(selected = null) {
      clear(fbHost);
      fbHost.append(
        h(
          'button',
          {
            type: 'button',
            className: selected === 'useful' ? 'btn btn-secondary btn-sm' : 'btn btn-ghost btn-sm',
            onClick: async () => {
              await api.assistantFeedback({ conversationId: activeConversationId, rating: 'useful', question: msg.question });
              renderFeedbackBtns('useful');
              showToast('Feedback recorded.');
            },
          },
          svgIcon('thumb-up', 'icon-sm'),
          'Useful'
        ),
        h(
          'button',
          {
            type: 'button',
            className: selected === 'inaccurate' ? 'btn btn-secondary btn-sm' : 'btn btn-ghost btn-sm',
            onClick: async () => {
              await api.assistantFeedback({ conversationId: activeConversationId, rating: 'inaccurate', question: msg.question });
              renderFeedbackBtns('inaccurate');
              showToast('Feedback logged for review.');
            },
          },
          svgIcon('thumb-down', 'icon-sm'),
          'Inaccurate'
        )
      );
    }
    renderFeedbackBtns();

    const evClass =
      msg.evidenceStatus === 'SUPPORTED'
        ? 'evidence-tag evidence-supported'
        : msg.evidenceStatus === 'PARTIAL'
          ? 'evidence-tag evidence-partial'
          : msg.evidenceStatus === 'INSUFFICIENT_EVIDENCE'
            ? 'evidence-tag evidence-insufficient'
            : 'evidence-tag';

    return h(
      'article',
      { className: 'assistant-answer-card' },
      h(
        'div',
        { style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;' },
        h(
          'div',
          { className: 'meta-line' },
          h('span', { className: evClass }, msg.evidenceStatus || 'Grounded response'),
          msg.confidence ? h('span', { className: 'mono' }, `Confidence: ${msg.confidence}`) : null,
          msg.timestamp ? h('span', { className: 'mono muted' }, formatDateTime(msg.timestamp)) : null
        ),
        fbHost
      ),
      renderSafeTextBlocks(msg.content || msg.answer || msg.text || ''),
      metaList.length > 0
        ? h(
            'div',
            { className: 'citation-list' },
            ...metaList.map((m) =>
              h(
                'button',
                { type: 'button', className: 'citation-btn', onClick: () => openCitationSource(m) },
                m.id
              )
            )
          )
        : null,
      (msg.suggestedActions || []).length > 0
        ? h(
            'div',
            { className: 'meta-line', style: 'padding-top:6px;border-top:1px solid var(--border);' },
            h('strong', { style: 'font-size:12px;' }, 'Next steps: '),
            h('span', { style: 'font-size:12px;' }, msg.suggestedActions.join(' · '))
          )
        : null
    );
  }

  function renderWorkspace() {
    clear(workspaceHost);

    const modeTabs = h(
      'div',
      { className: 'segmented', role: 'group', 'aria-label': 'Assistant workflow mode' },
      ...MODES.map((m) =>
        h(
          'button',
          {
            type: 'button',
            className: m.id === activeMode ? 'segmented-btn active' : 'segmented-btn',
            onClick: () => {
              activeMode = m.id;
              renderWorkspace();
            },
          },
          m.label
        )
      )
    );

    workspaceHost.appendChild(modeTabs);

    if (activeMode === 'ask') {
      const thread = h(
        'div',
        { className: 'chat-thread', style: 'min-height:240px;' },
        messages.length === 0
          ? createEmptyState({
              icon: 'assistant',
              title: 'Ask Society Memory',
              message: 'Questions are answered strictly from accessible society records, documents, and vendor notes with verifiable citations.',
            })
          : messages.map((m) =>
              m.role === 'user'
                ? h('div', { className: 'chat-msg user' }, h('strong', null, 'You: '), m.content || m.text || '')
                : renderStructuredAnswer(m)
            )
      );

      const qInput = h('input', {
        type: 'text',
        className: 'input',
        placeholder: 'Ask about budgets, sponsors, past events, SOPs, or deadlines...',
        'aria-label': 'Ask AI Assistant',
      });
      const askBtn = h('button', { type: 'submit', className: 'btn btn-primary' }, 'Ask');

      function renderInlineError(msg, onRetry) {
        return h(
          'div',
          { className: 'clarification-banner', style: 'display:flex;justify-content:space-between;align-items:center;gap:12px;' },
          h('span', null, msg),
          onRetry
            ? h('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: onRetry }, 'Retry')
            : null
        );
      }

      async function sendQuestion(q, { skipUserBubble = false } = {}) {
        const text = String(q || '').trim();
        if (!text || askBtn.disabled) return;
        if (messages.length === 0 && !skipUserBubble) clear(thread);
        if (!skipUserBubble) thread.appendChild(h('div', { className: 'chat-msg user' }, h('strong', null, 'You: '), text));
        const skel = renderSkeletonList(2);
        thread.appendChild(skel);
        askBtn.disabled = true;
        askBtn.textContent = 'Thinking...';
        try {
          const res = await api.assistantAsk({
            question: text,
            conversationId: activeConversationId,
          });
          skel.remove();
          activeConversationId = res.conversationId;
          const convListRes = await api.listAssistantConversations();
          conversations = convListRes.items || [];
          const detail = await api.getAssistantConversation(activeConversationId);
          messages = detail.messages || [];
          renderSidebar();
          renderWorkspace();
        } catch (err) {
          skel.remove();
          const errMsg = err?.message || 'Unable to query Assistant.';
          thread.appendChild(renderInlineError(errMsg, () => sendQuestion(text, { skipUserBubble: true })));
          showToast(errMsg);
        } finally {
          askBtn.disabled = false;
          askBtn.textContent = 'Ask';
        }
      }

      workspaceHost.append(
        h(
          'div',
          { style: 'display:flex;gap:8px;flex-wrap:wrap;' },
          ...QUICK_PROMPTS.map((qp) =>
            h('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => sendQuestion(qp) }, qp)
          )
        ),
        h(
          'section',
          { className: 'card' },
          thread,
          h(
            'form',
            {
              style: 'display:flex;gap:8px;',
              onSubmit: (e) => {
                e.preventDefault();
                const val = qInput.value;
                qInput.value = '';
                sendQuestion(val);
              },
            },
            qInput,
            askBtn
          )
        )
      );
      return;
    }

    if (activeMode === 'event-plan') {
      const evIn = h('input', { className: 'input', value: 'TechFest 2026', placeholder: 'e.g., TechFest 2026, Hackathon' });
      const yearIn = h('input', { className: 'input mono', value: '2026-27' });
      const notesIn = h('input', { className: 'input', placeholder: 'Target scale, budget cap, or constraints...' });
      const resultHost = h('div');
      const submitBtn = h('button', { type: 'submit', className: 'btn btn-primary' }, 'Generate Event Plan');

      workspaceHost.append(
        h(
          'form',
          {
            className: 'card',
            style: 'display:flex;flex-direction:column;gap:12px;',
            onSubmit: async (e) => {
              e.preventDefault();
              clear(resultHost);
              resultHost.appendChild(renderSkeletonList(4));
              submitBtn.disabled = true;
              try {
                const res = await api.assistantEventPlan({
                  eventName: evIn.value.trim(),
                  academicYear: yearIn.value.trim(),
                  constraints: notesIn.value.trim(),
                });
                clear(resultHost);
                resultHost.appendChild(renderStructuredAnswer(res));
              } catch (err) {
                clear(resultHost);
                resultHost.appendChild(h('div', { className: 'clarification-banner' }, err?.message || 'Unable to generate event plan.'));
              } finally {
                submitBtn.disabled = false;
              }
            },
          },
          h('h3', null, 'Generate Evidence-Grounded Event Plan'),
          h(
            'div',
            { className: 'form-grid-2' },
            h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Event Name'), evIn),
            h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Academic Year'), yearIn)
          ),
          h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Additional Context'), notesIn),
          h('div', null, submitBtn)
        ),
        resultHost
      );
      return;
    }

    if (activeMode === 'checklist') {
      const roleIn = h('input', { className: 'input', value: 'Treasurer' });
      const evIn = h('input', { className: 'input', value: 'TechFest 2026' });
      const resultHost = h('div');
      const submitBtn = h('button', { type: 'submit', className: 'btn btn-primary' }, 'Generate Checklist Draft');

      workspaceHost.append(
        h(
          'form',
          {
            className: 'card',
            style: 'display:flex;flex-direction:column;gap:12px;',
            onSubmit: async (e) => {
              e.preventDefault();
              clear(resultHost);
              resultHost.appendChild(renderSkeletonList(3));
              submitBtn.disabled = true;
              try {
                const res = await api.assistantGenerateChecklist({
                  role: roleIn.value.trim(),
                  event: evIn.value.trim(),
                });
                clear(resultHost);
                resultHost.append(
                  h(
                    'section',
                    { className: 'assistant-answer-card' },
                    h('div', { style: 'font-weight:700;' }, `${res.title} (${res.evidenceStatus})`),
                    ...res.items.map((it) =>
                      h(
                        'div',
                        { className: 'checklist-item-row' },
                        h('div', { style: 'font-weight:600;font-size:13px;' }, it.title),
                        h('div', { className: 'muted', style: 'font-size:12px;' }, it.description),
                        h(
                          'div',
                          { className: 'meta-line' },
                          h('span', { className: it.isRecommendation ? 'status-badge status-sent' : 'evidence-tag evidence-supported' }, it.isRecommendation ? 'Recommendation' : 'Evidence-backed'),
                          it.citation ? h('span', { className: 'mono' }, it.citation) : null
                        )
                      )
                    ),
                    h('a', { href: '#/checklists', className: 'btn btn-secondary btn-sm', style: 'align-self:flex-start;' }, 'Open Checklists Workspace')
                  )
                );
              } catch (err) {
                clear(resultHost);
                resultHost.appendChild(h('div', { className: 'clarification-banner' }, err?.message || 'Unable to generate checklist.'));
              } finally {
                submitBtn.disabled = false;
              }
            },
          },
          h('h3', null, 'Generate Role Checklist'),
          h(
            'div',
            { className: 'form-grid-2' },
            h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Society Role'), roleIn),
            h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Event / Track'), evIn)
          ),
          h('div', null, submitBtn)
        ),
        resultHost
      );
      return;
    }

    if (activeMode === 'vendor-draft') {
      const vSel = h(
        'select',
        { className: 'select' },
        ...vendors.map((v) => h('option', { value: v.id }, `${v.name} (${v.type})`))
      );
      const goalIn = h('input', { className: 'input', value: 'Follow up on upcoming event terms and renewal timeline' });
      const resultHost = h('div');

      workspaceHost.append(
        h(
          'section',
          { className: 'card', style: 'display:flex;flex-direction:column;gap:12px;' },
          h('h3', null, 'Vendor Insights & Outreach Drafts'),
          h(
            'div',
            { style: 'display:flex;gap:8px;flex-wrap:wrap;' },
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-secondary',
                onClick: async (e) => {
                  const btn = e.currentTarget;
                  clear(resultHost);
                  resultHost.appendChild(renderSkeletonList(3));
                  btn.disabled = true;
                  try {
                    const res = await api.assistantVendorInsights();
                    clear(resultHost);
                    resultHost.appendChild(renderStructuredAnswer(res));
                  } catch (err) {
                    clear(resultHost);
                    resultHost.appendChild(h('div', { className: 'clarification-banner' }, err?.message || 'Unable to analyze vendors.'));
                  } finally {
                    btn.disabled = false;
                  }
                },
              },
              'Analyze All Vendors & Follow-ups'
            )
          ),
          h('hr', { className: 'divider' }),
          h(
            'div',
            { className: 'form-grid-2' },
            h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Select Vendor / Sponsor'), vSel),
            h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Outreach Goal'), goalIn)
          ),
          h(
            'div',
            null,
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary',
                onClick: async (e) => {
                  if (!vSel.value) return;
                  const btn = e.currentTarget;
                  clear(resultHost);
                  resultHost.appendChild(renderSkeletonList(3));
                  btn.disabled = true;
                  try {
                    const res = await api.assistantDraftMessage({ vendorId: vSel.value, goal: goalIn.value.trim() });
                    clear(resultHost);
                    resultHost.appendChild(
                      renderStructuredAnswer({
                        evidenceStatus: 'Draft for human review (never auto-sent)',
                        content: `Subject: ${res.subject}\n\n${res.body}`,
                        citations: res.citations,
                        citationMeta: res.citationObjects?.map((c) => ({ id: c.sourceId, ...c })),
                        suggestedActions: ['Review terms with sponsor lead before sending manually'],
                      })
                    );
                  } catch (err) {
                    clear(resultHost);
                    resultHost.appendChild(h('div', { className: 'clarification-banner' }, err?.message || 'Unable to draft outreach message.'));
                  } finally {
                    btn.disabled = false;
                  }
                },
              },
              'Draft Follow-up Message'
            )
          )
        ),
        resultHost
      );
      return;
    }

    const hoSel = h(
      'select',
      { className: 'select' },
      ...handovers.map((ho) => h('option', { value: ho.id }, `${ho.title} (${ho.status})`))
    );
    const revHost = h('div');

    workspaceHost.append(
      h(
        'section',
        { className: 'card', style: 'display:flex;flex-direction:column;gap:12px;' },
        h('h3', null, 'Handover Readiness Review'),
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Select Handover'), hoSel),
        h(
          'div',
          null,
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary',
              onClick: async (e) => {
                if (!hoSel.value) return;
                const btn = e.currentTarget;
                clear(revHost);
                revHost.appendChild(renderSkeletonList(3));
                btn.disabled = true;
                try {
                  const res = await api.assistantHandoverReview(hoSel.value);
                  clear(revHost);
                  revHost.appendChild(renderStructuredAnswer(res));
                } catch (err) {
                  clear(revHost);
                  revHost.appendChild(h('div', { className: 'clarification-banner' }, err?.message || 'Unable to review handover.'));
                } finally {
                  btn.disabled = false;
                }
              },
            },
            'Review Handover Completeness'
          )
        )
      ),
      revHost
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
        h('h1', null, 'AI Assistant Studio'),
        h('p', { className: 'muted', style: 'margin-top:4px;' }, 'Grounded answers, event planning, checklist generation, and vendor drafts backed by society evidence.')
      ),
      h(
        'span',
        { className: 'muted', style: 'font-size:12px;' },
        getRuntimeMode() === 'demo'
          ? 'Local Demo Engine · deterministic sample-data responses'
          : 'Amazon Bedrock Converse · AWS production'
      )
    ),
    h(
      'div',
      { className: 'assistant-layout' },
      h('aside', { className: 'card' }, sidebarHost),
      workspaceHost
    )
  );

  renderSidebar();
  renderWorkspace();
}
