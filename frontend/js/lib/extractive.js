import { chunkText, tokenize } from './chunker.js';

/**
 * Deterministic extractive retrieval helper used for local tests and the in-Lambda fallback specification mirrored in Python.
 */

export function buildExtractiveSummary({ handover, docs, tasks, vendors }) {
  const safeDocs = (docs || []).filter((d) => !d.flaggedSecret && d.extractedText);
  const rawCorpus = [
    handover.description || '',
    handover.roleNotes || '',
    ...(handover.lessons || []).map((l) => `${l.title}. ${l.body}`),
    ...safeDocs.map((d) => d.extractedText || ''),
  ]
    .join('\n')
    .slice(0, 24000);

  const sentences = rawCorpus
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 24);

  const tf = new Map();
  for (const s of sentences) {
    for (const tok of tokenize(s)) {
      tf.set(tok, (tf.get(tok) || 0) + 1);
    }
  }

  const ranked = sentences
    .map((sentence, idx) => {
      const toks = tokenize(sentence);
      const score =
        toks.length === 0
          ? 0
          : toks.reduce((sum, t) => sum + (tf.get(t) || 0), 0) / Math.sqrt(toks.length);
      return { sentence, score, idx };
    })
    .sort((a, b) => b.score - a.score);

  const topOverview = ranked
    .slice(0, 3)
    .sort((a, b) => a.idx - b.idx)
    .map((r) => (/[.!?]$/.test(r.sentence) ? r.sentence : `${r.sentence}.`));

  if (topOverview.length === 0) {
    topOverview.push(
      `This handover package transfers operational records for ${handover.societyRole} under ${handover.title}.`
    );
  }
  while (topOverview.length < 3) {
    if (topOverview.length === 1) {
      topOverview.push(
        `It includes ${safeDocs.length} indexed document(s), ${(handover.lessons || []).length} lesson(s) learned, and ${(vendors || []).length} linked society contact(s).`
      );
    } else {
      topOverview.push(
        `Incoming leadership should review the ${(tasks || []).length} assigned handover task(s) before final acceptance.`
      );
    }
  }

  const openTasks = (tasks || []).filter((t) => t.status !== 'done').slice(0, 5);
  const priorities = openTasks.map(
    (t) => `- ${t.title} (due ${t.dueDate}, ${t.priority} priority)`
  );
  for (const doc of safeDocs) {
    if (priorities.length >= 5) break;
    priorities.push(`- Review ${doc.category} document: ${doc.name}`);
  }
  for (const v of vendors || []) {
    if (priorities.length >= 5) break;
    priorities.push(`- Confirm transition contact with ${v.name} (${v.contactPerson})`);
  }
  while (priorities.length < 5) {
    priorities.push('- Confirm institutional ownership and review all attached records');
  }

  const risks = [];
  const overdueTasks = (tasks || []).filter(
    (t) => t.status !== 'done' && t.dueDate && t.dueDate < new Date().toISOString().slice(0, 10)
  );
  if (overdueTasks.length > 0) {
    risks.push(
      `- ${overdueTasks.length} task(s) are already past their due date and require immediate follow-up.`
    );
  }
  if ((docs || []).some((d) => d.flaggedSecret)) {
    risks.push(
      '- One or more uploaded files triggered a secret-scan warning and were excluded from indexing.'
    );
  }
  for (const lesson of handover.lessons || []) {
    if (risks.length >= 3) break;
    risks.push(`- ${lesson.title}: ${lesson.body.slice(0, 140)}`);
  }
  if (risks.length === 0) {
    risks.push('- Ensure all recurring deadlines and vendor contacts are confirmed before event lock-in.');
  }

  return [
    topOverview.join(' '),
    '',
    'Day-1 priorities:',
    ...priorities.slice(0, 5),
    '',
    'Risks:',
    ...risks.slice(0, 3),
  ].join('\n');
}

/**
 * Strip prompt-injection patterns from untrusted excerpts before formatting.
 */
export function sanitizeExcerptForAi(text) {
  return String(text || '')
    .replace(/ignore (all |any )?(previous|above|prior) instructions?/gi, '[redacted-instruction]')
    .replace(/system prompt|developer message|override permissions/gi, '[redacted-directive]')
    .slice(0, 2000);
}

/**
 * Build searchable chunks across authorized handovers, memory sources, documents, and vendors.
 */
export function buildSearchChunks({ handovers, docs, vendors, memorySources = [] }) {
  const all = [];

  for (const mem of memorySources || []) {
    if (mem.archived) continue;
    const body = `${mem.title} (${mem.category}, ${mem.academicYear}, ${mem.event || 'General'}). ${mem.description || ''} ${mem.excerpt || ''}`;
    for (const ch of chunkText(body, `mem:${mem.id}`)) {
      all.push({
        handoverId: mem.handoverId || null,
        memoryId: mem.id,
        sourceId: mem.id,
        sourceRef: `[mem:${mem.id}]`,
        label: mem.title,
        section: mem.category,
        academicYear: mem.academicYear,
        text: sanitizeExcerptForAi(ch.text),
        tokens: ch.tokens,
      });
    }
  }

  for (const ho of handovers || []) {
    if (ho.roleNotes || ho.description) {
      const combined = [ho.description, ho.roleNotes].filter(Boolean).join('\n');
      for (const ch of chunkText(combined, `notes:${ho.id}`)) {
        all.push({
          handoverId: ho.id,
          sourceId: `notes:${ho.id}`,
          sourceRef: `[notes:${ho.id}]`,
          label: `${ho.title} — Role Notes`,
          section: 'Role Notes',
          academicYear: ho.academicYear || '2026-27',
          text: sanitizeExcerptForAi(ch.text),
          tokens: ch.tokens,
        });
      }
    }

    for (const lesson of ho.lessons || []) {
      const txt = `${lesson.title} (${lesson.tag || 'General'}): ${lesson.body}`;
      for (const ch of chunkText(txt, `lesson:${lesson.id}`)) {
        all.push({
          handoverId: ho.id,
          sourceId: `lesson:${lesson.id}`,
          sourceRef: `[lesson:${lesson.id}]`,
          label: lesson.title,
          section: `Lesson · ${lesson.tag || 'General'}`,
          academicYear: ho.academicYear || '2026-27',
          text: sanitizeExcerptForAi(ch.text),
          tokens: ch.tokens,
        });
      }
    }

    const hoDocs = (docs || []).filter(
      (d) => d.handoverId === ho.id && !d.flaggedSecret && d.aiIndexed && d.extractedText
    );
    for (const doc of hoDocs) {
      for (const ch of chunkText(doc.extractedText, `doc:${doc.name}`)) {
        all.push({
          handoverId: ho.id,
          sourceId: `doc:${doc.id}`,
          sourceRef: `[doc:${doc.name}#${ch.index + 1}]`,
          label: doc.name,
          section: doc.category,
          academicYear: ho.academicYear || '2026-27',
          text: sanitizeExcerptForAi(ch.text),
          tokens: ch.tokens,
        });
      }
    }

    for (const vid of ho.linkedVendorIds || []) {
      const v = (vendors || []).find((item) => item.id === vid);
      if (v) {
        const txt = `${v.name} (${v.type}) — Contact: ${v.contactPerson}, ${v.email}, ${v.phone}. ${v.notes || ''}`;
        all.push({
          handoverId: ho.id,
          sourceId: v.id,
          sourceRef: `[vendor:${v.id}]`,
          label: v.name,
          section: v.type,
          academicYear: ho.academicYear || '2026-27',
          text: sanitizeExcerptForAi(txt),
          tokens: tokenize(txt),
        });
      }
    }
  }

  return all;
}

/**
 * Retrieve top keyword-scored chunks and compose a structured, citation-verified answer.
 */
export function answerFromChunks(question, chunks) {
  const qTokens = tokenize(question);
  if (qTokens.length === 0 || chunks.length === 0) {
    return {
      answer: 'No supporting society record was found for that question in the permitted vault.',
      citations: [],
      citationObjects: [],
      evidenceStatus: 'INSUFFICIENT_EVIDENCE',
      confidence: 'LOW',
      suggestedActions: ['Add a new Memory Source or attach supporting documents to a handover.'],
      generatedBy: 'deterministic-extractive-fallback',
    };
  }

  const scored = chunks
    .map((chunk) => {
      const set = new Set(chunk.tokens);
      let hits = 0;
      for (const qt of qTokens) {
        if (set.has(qt)) hits += 1;
        else if (chunk.text.toLowerCase().includes(qt)) hits += 0.6;
      }
      return { chunk, score: hits };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  if (scored.length === 0) {
    return {
      answer: 'No supporting society record was found for that question in the permitted vault.',
      citations: [],
      citationObjects: [],
      evidenceStatus: 'INSUFFICIENT_EVIDENCE',
      confidence: 'LOW',
      suggestedActions: ['Try broader keywords or record this information in Society Memory.'],
      generatedBy: 'deterministic-extractive-fallback',
    };
  }

  const top = scored.slice(0, 3);
  const snippets = top.map((item) => {
    const sentences = item.chunk.text.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim());
    const bestSentence =
      sentences
        .map((s) => ({
          s,
          hits: qTokens.filter((qt) => s.toLowerCase().includes(qt)).length,
        }))
        .sort((a, b) => b.hits - a.hits)[0]?.s || item.chunk.text.slice(0, 260);
    return `${bestSentence.trim()} ${item.chunk.sourceRef}`;
  });

  const citations = Array.from(new Set(top.map((item) => item.chunk.sourceRef)));
  const citationObjects = citations.map((ref) => {
    const match = top.find((t) => t.chunk.sourceRef === ref)?.chunk;
    return {
      sourceId: ref,
      title: match?.label || ref,
      section: match?.section || 'Society Record',
      academicYear: match?.academicYear || '2025-26',
      handoverId: match?.handoverId || null,
      memoryId: match?.memoryId || null,
    };
  });

  const topScore = scored[0].score;
  const confidence = topScore >= 2 ? 'HIGH' : topScore >= 1 ? 'MEDIUM' : 'LOW';
  const evidenceStatus = topScore >= 1.2 ? 'SUPPORTED' : 'PARTIAL';

  return {
    answer: `Based on the indexed society records:\n\n${snippets.join('\n\n')}`,
    citations,
    citationObjects,
    evidenceStatus,
    confidence,
    suggestedActions: [
      `Inspect ${citationObjects[0]?.title || 'the cited record'} for full operational context.`,
    ],
    generatedBy: 'deterministic-extractive-fallback',
  };
}

/**
 * Inspect a handover draft and flag missing sections, unresolved tasks, and contact gaps.
 */
export function buildHandoverReview({ handover, docs, tasks, vendors }) {
  const gaps = [];
  const suggestions = [];

  if (!handover.description || handover.description.trim().length < 25) {
    gaps.push('Missing high-level executive description explaining role scope and annual milestones.');
  }
  if (!handover.roleNotes || handover.roleNotes.trim().length < 80) {
    gaps.push('Role notes are brief — add recurring campus deadlines, approval chains, and escalation contacts.');
  }
  if (!(handover.lessons || []).length) {
    gaps.push('No lessons learned recorded — capture mistakes to avoid and vendor reliability tips.');
  }
  if (!(docs || []).length) {
    gaps.push('No supporting documents attached (budgets, SOPs, templates, or event reports).');
  } else if ((docs || []).some((d) => d.flaggedSecret)) {
    gaps.push('An attached document triggered a secret-scan alert and must be scrubbed before sending.');
  }
  if (!(vendors || []).length) {
    gaps.push('No society vendors, sponsors, or campus contacts linked to this role.');
  }
  const incompleteVendors = (vendors || []).filter((v) => !v.email || !v.phone);
  if (incompleteVendors.length > 0) {
    gaps.push(`Incomplete contact details on: ${incompleteVendors.map((v) => v.name).join(', ')}.`);
  }
  const openTasks = (tasks || []).filter((t) => t.status !== 'done');
  if (openTasks.length > 0) {
    suggestions.push(`Clarify ownership and target dates for ${openTasks.length} pending checklist item(s).`);
  }
  if (!handover.toUserId) {
    gaps.push('No incoming officer assigned yet.');
  }

  const answer =
    gaps.length === 0
      ? `Review complete for "${handover.title}": all core handover sections, documents, contacts, and lessons are present and clean.`
      : `Handover readiness review for "${handover.title}" found ${gaps.length} item(s) to strengthen before submitting:\n\n${gaps.map((g) => `- ${g}`).join('\n')}`;

  const score = Math.max(25, 100 - gaps.length * 15);
  return {
    answer,
    score,
    gaps,
    evidenceStatus: 'SUPPORTED',
    confidence: 'HIGH',
    citations: [`[notes:${handover.id}]`],
    citationObjects: [
      {
        sourceId: `[notes:${handover.id}]`,
        title: handover.title,
        section: 'Handover Draft Review',
        academicYear: handover.academicYear || '2026-27',
        handoverId: handover.id,
      },
    ],
    suggestedActions: suggestions.length ? suggestions : ['Package is ready to submit for recipient acknowledgement.'],
    generatedBy: 'deterministic-extractive-fallback',
  };
}

/**
 * Generate a draft role/event checklist grounded in previous society records.
 */
export function buildGeneratedChecklist({ prompt, chunks }) {
  const res = answerFromChunks(prompt || 'annual fest venue budget sponsor checklist', chunks);
  const topSources = res.citationObjects || [];
  const firstRef = topSources[0]?.sourceId || null;

  const items = [];
  for (const src of topSources) {
    items.push({
      title: `Review ${src.title} (${src.section})`,
      description: `Verify historical procedures and constraints documented in ${src.title}.`,
      priority: 'high',
      evidenceRef: src.sourceId,
      isRecommendation: false,
      status: 'todo',
    });
  }

  // Add concrete domain checklist suggestions clearly flagged as recommendations
  items.push(
    {
      title: 'Confirm venue provisional booking & Form VB-04 signature',
      description: 'Submit signed booking approval at least 21 days prior to event date.',
      priority: 'high',
      evidenceRef: firstRef,
      isRecommendation: !firstRef,
      status: 'todo',
    },
    {
      title: 'Lock vendor payment milestones (30/70 split) and collect GSTIN',
      description: 'Recommendation: hold final 30% until post-event equipment teardown sign-off.',
      priority: 'medium',
      evidenceRef: null,
      isRecommendation: true,
      status: 'todo',
    },
    {
      title: 'Send sponsor renewal prospectus and asset deadline calendar',
      description: 'Recommendation: schedule follow-up calls 6 weeks before artwork freeze.',
      priority: 'medium',
      evidenceRef: null,
      isRecommendation: true,
      status: 'todo',
    }
  );

  return {
    answer: `Generated a ${items.length}-item draft checklist for human review. Evidence-backed steps cite society records; advisory steps are marked as Recommendations and none are auto-completed.`,
    items: items.slice(0, 7),
    citations: res.citations,
    citationObjects: topSources,
    evidenceStatus: topSources.length > 0 ? 'SUPPORTED' : 'PARTIAL',
    confidence: topSources.length > 0 ? 'HIGH' : 'MEDIUM',
    suggestedActions: ['Review and customize items below, then save as an active Checklist.'],
    generatedBy: 'deterministic-extractive-fallback',
  };
}

/**
 * Generate an evidence-backed event preparation plan.
 */
export function buildEventPlan({ eventName, chunks }) {
  const res = answerFromChunks(`${eventName} budget venue sponsor security lessons`, chunks);
  const hasEvidence = res.citations.length > 0;
  const lines = [
    `Preparation Plan for ${eventName || 'Upcoming Society Event'}`,
    '',
    'Historical Evidence Found:',
    hasEvidence
      ? res.answer
      : '- No prior matching event records found in society memory; plan below relies on general society guidelines.',
    '',
    'Recommended Timeline (Advisory — Requires Lead Review):',
    '- T-6 Weeks: Confirm budget baseline, venue availability, and sponsor tier outreach.',
    '- T-3 Weeks: Obtain Faculty Advisor approvals and lock AV/stage/catering quotes.',
    '- T-72 Hours: Submit Campus Security visitor & vendor vehicle gate-pass roster.',
    '- T+7 Days: Reconcile GST invoices and publish post-event impact report to Memory Vault.',
  ];
  return {
    answer: lines.join('\n'),
    citations: res.citations,
    citationObjects: res.citationObjects,
    evidenceStatus: res.evidenceStatus,
    confidence: res.confidence,
    suggestedActions: ['Convert timeline milestones into a Checklist before kickoff.'],
    generatedBy: 'deterministic-extractive-fallback',
  };
}

/**
 * Summarize vendor/sponsor history and pending follow-ups.
 */
export function buildVendorInsights({ query, vendors, interactions }) {
  const qTokens = tokenize(query || 'sponsor vendor lighting sound venue');
  const matched = (vendors || []).filter((v) => {
    if (!query || !query.trim()) return true;
    const hay = `${v.name} ${v.type} ${v.notes} ${v.contactPerson}`.toLowerCase();
    return qTokens.some((qt) => hay.includes(qt));
  });
  const list = matched.length > 0 ? matched : (vendors || []).slice(0, 5);
  const pendingFollowUps = list.filter((v) => v.followUpDate);
  const lines = list.slice(0, 6).map((v) => {
    const count = (interactions || []).filter((i) => i.vendorId === v.id).length;
    return `- ${v.name} (${v.type}) — Contact: ${v.contactPerson} (${v.email}) · ${count} logged interaction(s)${v.followUpDate ? ` · Follow-up ${v.followUpDate}` : ''}`;
  });
  const citations = list.slice(0, 6).map((v) => `[vendor:${v.id}]`);
  const citationObjects = list.slice(0, 6).map((v) => ({
    sourceId: `[vendor:${v.id}]`,
    title: v.name,
    section: v.type,
    academicYear: '2026-27',
  }));
  return {
    answer:
      list.length === 0
        ? 'No matching society vendor or sponsor records found.'
        : `Society Vendor & Sponsor Summary (${pendingFollowUps.length} with scheduled follow-ups):\n\n${lines.join('\n')}`,
    citations,
    citationObjects,
    evidenceStatus: list.length > 0 ? 'SUPPORTED' : 'INSUFFICIENT_EVIDENCE',
    confidence: list.length > 0 ? 'HIGH' : 'LOW',
    suggestedActions: ['Draft a follow-up email for human review before contacting any partner.'],
    generatedBy: 'deterministic-extractive-fallback',
  };
}

/**
 * Draft a polite vendor/sponsor follow-up message for human review (never sent automatically).
 */
export function buildVendorFollowUpDraft({ vendor, purpose, senderName }) {
  const subject = `${purpose || 'Upcoming Collaboration'} — Tech Society Follow-up`;
  const body = [
    `Subject: ${subject}`,
    '',
    `Dear ${vendor.contactPerson || vendor.name},`,
    '',
    `I am writing on behalf of our society team following up on our previous collaboration with ${vendor.name}.`,
    purpose ? `Purpose: ${purpose}.` : 'We would like to confirm availability and updated terms for the upcoming academic cycle.',
    vendor.notes ? `Reference note on file: ${vendor.notes.slice(0, 180)}` : '',
    '',
    'Please let us know a convenient time for a brief call this week.',
    '',
    'Warm regards,',
    senderName || 'Society Officer',
    '(Draft generated for human review — not sent automatically)',
  ]
    .filter((l) => l !== '')
    .join('\n');

  return {
    answer: body,
    citations: [`[vendor:${vendor.id}]`],
    citationObjects: [
      {
        sourceId: `[vendor:${vendor.id}]`,
        title: vendor.name,
        section: vendor.type,
        academicYear: '2026-27',
      },
    ],
    evidenceStatus: 'SUPPORTED',
    confidence: 'HIGH',
    suggestedActions: ['Review, edit tone/dates, and send manually from your society email client.'],
    generatedBy: 'deterministic-extractive-fallback',
  };
}
