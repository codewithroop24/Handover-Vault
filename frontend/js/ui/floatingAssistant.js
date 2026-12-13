import { api, getRuntimeMode } from '../api/index.js';
import { clear, h, renderSafeTextBlocks, svgIcon } from '../lib/dom.js';
import { formatDate } from '../lib/format.js';
import { openDrawer } from './drawer.js';
import { renderSkeletonList } from './skeleton.js';
import { showToast } from './toast.js';

const STARTER_PROMPTS = [
  "What was last year's fest budget?",
  'Who was our Title sponsor and what was their tier?',
  'Which sponsorship agreements have pending follow-ups?',
];

export function mountFloatingAssistant() {
  let isOpen = false;
  let isSending = false;
  let conversationId = null;
  let messages = [];
  let errorMessage = '';
  let lastFailedQuestion = '';
  let cachedMemory = null;
  let cachedVendors = null;

  const boxId = 'hv-floating-ai-box';
  const messagesEl = h('div', { className: 'floating-ai-messages', role: 'log', 'aria-live': 'polite' });
  const inputEl = h('input', {
    type: 'text',
    className: 'input',
    placeholder: 'Ask about budgets, vendors, SOPs...',
    'aria-label': 'Ask floating AI assistant',
    autocomplete: 'off',
  });
  const sendBtn = h(
    'button',
    { type: 'submit', className: 'btn btn-primary btn-sm', 'aria-label': 'Send message' },
    svgIcon('send', 'icon-sm'),
    h('span', null, 'Send')
  );

  const fabIconHost = h('span', { className: 'floating-ai-fab-icon' }, svgIcon('assistant'));
  const fabLabelEl = h('span', { className: 'floating-ai-fab-label' }, 'Ask AI');
  const fabBtn = h(
    'button',
    {
      type: 'button',
      className: 'floating-ai-fab',
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
      'aria-controls': boxId,
      'aria-label': 'Open AI Assistant chat',
      onClick: () => setOpen(!isOpen),
    },
    fabIconHost,
    fabLabelEl
  );

  async function openCitationSource(meta) {
    const clean = String(meta?.id || meta || '').replace(/^\[|\]$/g, '');
    try {
      if (clean.startsWith('mem:') || clean.startsWith('memory:')) {
        const mid = clean.startsWith('memory:') ? clean.slice(7) : clean.slice(4);
        if (!cachedMemory) {
          const res = await api.listMemorySources({ includeArchived: true, pageSize: 200 }).catch(() => ({ items: [] }));
          cachedMemory = res.allItems || res.items || [];
        }
        const mem = cachedMemory.find((m) => m.id === mid);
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
          openDrawer({
            title: doc.name,
            subtitle: `${doc.category} · ${hoData.handover.title}`,
            content: body,
          });
          const txt = await api.getDocumentText(meta.handoverId, doc.id);
          clear(body);
          body.appendChild(
            txt.text
              ? h('pre', { className: 'ai-summary-box mono', style: 'font-size:12px;overflow-x:auto;' }, txt.text)
              : h('p', { className: 'muted' }, 'Binary file preview unavailable.')
          );
          return;
        }
      }
      if (clean.startsWith('vendor:')) {
        const vid = clean.slice(7);
        if (!cachedVendors) {
          const res = await api.listVendors().catch(() => ({ items: [] }));
          cachedVendors = res.items || [];
        }
        const v = cachedVendors.find((item) => item.id === vid);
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
        return;
      }
      showToast(`Source reference: ${clean}`);
    } catch (err) {
      showToast(err?.message || 'Unable to open source record.');
    }
  }

  function evidenceClass(status) {
    if (status === 'SUPPORTED') return 'evidence-tag evidence-supported';
    if (status === 'PARTIAL') return 'evidence-tag evidence-partial';
    if (status === 'INSUFFICIENT_EVIDENCE') return 'evidence-tag evidence-insufficient';
    return 'evidence-tag';
  }

  function renderMessages() {
    clear(messagesEl);

    if (messages.length === 0 && !isSending && !errorMessage) {
      messagesEl.append(
        h(
          'div',
          { className: 'floating-ai-welcome' },
          h('div', { className: 'floating-ai-welcome-title' }, 'Direct Society AI Chat'),
          h(
            'p',
            { className: 'muted', style: 'font-size:12px;line-height:1.45;' },
            'Ask anything about past fests, sponsor commitments, budgets, checklists, or SOPs.'
          ),
          h(
            'div',
            { className: 'floating-ai-prompts' },
            ...STARTER_PROMPTS.map((prompt) =>
              h(
                'button',
                {
                  type: 'button',
                  className: 'floating-ai-prompt-btn',
                  onClick: () => sendQuestion(prompt),
                },
                prompt
              )
            )
          )
        )
      );
    } else {
      for (const msg of messages) {
        if (msg.role === 'user') {
          messagesEl.appendChild(
            h('div', { className: 'floating-ai-bubble user' }, msg.content || msg.text || '')
          );
        } else {
          const metaList = msg.citationMeta || (msg.citations || []).map((c) => ({ id: c }));
          messagesEl.appendChild(
            h(
              'article',
              { className: 'floating-ai-bubble assistant' },
              h(
                'div',
                { className: 'meta-line' },
                h('span', { className: evidenceClass(msg.evidenceStatus) }, msg.evidenceStatus || 'Grounded response')
              ),
              h('div', { className: 'floating-ai-answer-body' }, renderSafeTextBlocks(msg.content || msg.answer || '')),
              metaList.length > 0
                ? h(
                    'div',
                    { className: 'citation-list' },
                    ...metaList.map((m) =>
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'citation-btn',
                          onClick: () => openCitationSource(m),
                        },
                        m.id
                      )
                    )
                  )
                : null
            )
          );
        }
      }
    }

    if (isSending) {
      messagesEl.appendChild(
        h(
          'div',
          { className: 'floating-ai-bubble assistant' },
          h('div', { className: 'muted', style: 'font-size:12px;margin-bottom:6px;' }, 'Searching Society Vault...'),
          renderSkeletonList(2)
        )
      );
    }

    if (errorMessage) {
      messagesEl.appendChild(
        h(
          'div',
          {
            className: 'clarification-banner',
            style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:0;',
          },
          h('span', null, errorMessage),
          lastFailedQuestion
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-secondary btn-sm',
                  onClick: () => {
                    const retryText = lastFailedQuestion;
                    errorMessage = '';
                    lastFailedQuestion = '';
                    sendQuestion(retryText, { skipUserPush: true });
                  },
                },
                'Retry'
              )
            : null
        )
      );
    }

    requestAnimationFrame(() => {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    });
  }

  async function sendQuestion(rawText, { skipUserPush = false } = {}) {
    const text = String(rawText || '').trim();
    if (!text || isSending) return;
    errorMessage = '';
    lastFailedQuestion = '';
    if (!skipUserPush) {
      messages = [...messages, { role: 'user', content: text }];
    }
    isSending = true;
    sendBtn.disabled = true;
    renderMessages();

    try {
      const res = await api.assistantAsk({
        question: text,
        conversationId,
      });
      conversationId = res.conversationId || conversationId;
      if (conversationId) {
        const detail = await api.getAssistantConversation(conversationId).catch(() => null);
        if (detail?.messages?.length) {
          messages = detail.messages;
        } else {
          messages = [...messages, { role: 'assistant', ...res }];
        }
      } else {
        messages = [...messages, { role: 'assistant', ...res }];
      }
    } catch (err) {
      errorMessage = err?.message || 'Unable to reach AI Assistant.';
      lastFailedQuestion = text;
    } finally {
      isSending = false;
      sendBtn.disabled = false;
      renderMessages();
    }
  }

  const headerEl = h(
    'header',
    { className: 'floating-ai-header' },
    h(
      'div',
      { className: 'floating-ai-title-wrap' },
      h('span', { className: 'floating-ai-badge' }, svgIcon('assistant', 'icon-sm')),
      h(
        'div',
        { className: 'floating-ai-title-meta' },
        h('h2', { className: 'floating-ai-title' }, 'Society AI Chat'),
        h(
          'span',
          { className: 'floating-ai-subtitle' },
          getRuntimeMode() === 'demo'
            ? 'Local Demo Engine · Sample vault only'
            : 'Amazon Bedrock · Grounded in Vault'
        )
      )
    ),
    h(
      'div',
      { className: 'floating-ai-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          title: 'Start new chat',
          onClick: () => {
            conversationId = null;
            messages = [];
            errorMessage = '';
            lastFailedQuestion = '';
            renderMessages();
            inputEl.focus();
          },
        },
        'New'
      ),
      h(
        'a',
        {
          href: '#/assistant',
          className: 'btn btn-ghost btn-sm',
          title: 'Open full AI Assistant Studio',
          onClick: () => setOpen(false),
        },
        'Studio'
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'btn btn-ghost btn-icon',
          'aria-label': 'Close AI chat',
          onClick: () => setOpen(false, { returnFocus: true }),
        },
        svgIcon('x', 'icon-sm')
      )
    )
  );

  const formEl = h(
    'form',
    {
      className: 'floating-ai-footer',
      onSubmit: (e) => {
        e.preventDefault();
        const val = inputEl.value;
        if (!val.trim()) return;
        inputEl.value = '';
        sendQuestion(val);
      },
    },
    inputEl,
    sendBtn
  );

  const boxEl = h(
    'section',
    {
      id: boxId,
      className: 'floating-ai-box',
      role: 'dialog',
      'aria-label': 'Society AI quick chat',
      hidden: true,
    },
    headerEl,
    messagesEl,
    formEl
  );

  const root = h('div', { className: 'floating-ai-root' }, boxEl, fabBtn);

  function setOpen(nextOpen, { returnFocus = false } = {}) {
    isOpen = Boolean(nextOpen);
    boxEl.hidden = !isOpen;
    root.classList.toggle('is-open', isOpen);
    fabBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    fabBtn.setAttribute('aria-label', isOpen ? 'Close AI Assistant chat' : 'Open AI Assistant chat');
    clear(fabIconHost);
    fabIconHost.appendChild(svgIcon(isOpen ? 'x' : 'assistant'));
    fabLabelEl.textContent = isOpen ? 'Close' : 'Ask AI';
    if (isOpen) {
      renderMessages();
      requestAnimationFrame(() => inputEl.focus());
    } else if (returnFocus) {
      fabBtn.focus();
    }
  }

  function handleKeydown(e) {
    if (e.key === 'Escape' && isOpen && !document.querySelector('dialog.hv-dialog[open]')) {
      setOpen(false, { returnFocus: true });
    }
  }
  window.addEventListener('keydown', handleKeydown);

  renderMessages();

  return {
    element: root,
    close() {
      if (isOpen) setOpen(false);
    },
    destroy() {
      window.removeEventListener('keydown', handleKeydown);
      if (root.parentNode) root.parentNode.removeChild(root);
    },
  };
}
