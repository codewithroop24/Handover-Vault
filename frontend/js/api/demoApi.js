import { createSeedData } from '../data/seed.js';
import { can } from '../lib/rbac.js';
import { canTransition, validateSendRequirements } from '../lib/stateMachine.js';
import { scanFields, scanHandoverPayload, scanText, SECRET_WARNING_MESSAGE } from '../lib/secretScanner.js';
import {
  buildSearchChunks,
  buildExtractiveSummary,
  answerFromChunks,
  buildHandoverReview,
  buildGeneratedChecklist,
  buildEventPlan,
  buildVendorInsights,
  buildVendorFollowUpDraft,
} from '../lib/extractive.js';
import { putBlob, getBlob, deleteBlob, clearAllBlobs } from '../lib/idb.js';
import { sanitizeFileName } from '../lib/format.js';
import {
  validateMember,
  validateMemorySource,
  validateSecretReference,
  validateUploadFile,
  validateVendor,
} from '../lib/validators.js';

const STORAGE_KEY = 'hv:demo:v2:db';

export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class ForbiddenError extends ApiError {
  constructor(message = 'You do not have permission to perform this action.') {
    super(403, 'FORBIDDEN', message);
  }
}

function delay() {
  const ms = 120 + Math.floor(Math.random() * 140);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function readDb() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const seed = createSeedData();
      // Seamless upgrade if older V1 cache exists
      let upgraded = false;
      for (const key of [
        'societies',
        'memorySources',
        'checklistTemplates',
        'checklists',
        'vendorInteractions',
        'secretReferences',
        'assistantConversations',
        'assistantFeedback',
      ]) {
        if (!Array.isArray(parsed[key])) {
          parsed[key] = seed[key];
          upgraded = true;
        }
      }
      if (upgraded) writeDb(parsed);
      return parsed;
    }
  } catch (_err) {
    // Fallback to fresh seed
  }
  const seeded = createSeedData();
  writeDb(seeded);
  return seeded;
}

function writeDb(db) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}

function currentUser(db) {
  if (!db.sessionUserId) return null;
  return db.users.find((u) => u.id === db.sessionUserId) || null;
}

function requireUser(db) {
  const user = currentUser(db);
  if (!user) throw new ApiError(401, 'UNAUTHORIZED', 'Please sign in to continue.');
  return user;
}

function throwValidation(errors, message = 'Please correct the highlighted fields.') {
  const entries = Object.entries(errors || {}).filter(([, value]) => Boolean(value));
  if (entries.length) {
    throw new ApiError(400, 'VALIDATION_FAILED', `${message} ${entries.map(([field, error]) => `${field}: ${error}`).join(' ')}`, {
      fields: Object.fromEntries(entries),
    });
  }
}

const VALID_TASK_STATUSES = new Set(['todo', 'in_progress', 'done']);
const VALID_TASK_PRIORITIES = new Set(['low', 'medium', 'high']);
const VALID_MEMBER_GROUPS = new Set(['Admin', 'SocietyAdmin', 'OutgoingLead', 'IncomingLead', 'Member', 'FacultyAdvisor']);

function getSocietyHandover(db, handoverId, societyId) {
  if (!handoverId) return null;
  const handover = db.handovers.find((item) => item.id === handoverId && item.societyId === societyId);
  if (!handover) throw new ApiError(404, 'HANDOVER_NOT_FOUND', 'The selected handover was not found in your society.');
  return handover;
}

function userSocietyId(user) {
  return user?.societyId || 'soc-tech';
}

function pushAudit(
  db,
  {
    societyId = 'soc-tech',
    handoverId = null,
    actorId,
    action,
    resourceType = 'System',
    resourceId = null,
    fromStatus = null,
    toStatus = null,
    detail,
  }
) {
  db.audit.unshift({
    id: uid('aud'),
    societyId,
    handoverId,
    actorId,
    resourceType,
    resourceId: resourceId || handoverId,
    action,
    fromStatus,
    toStatus,
    timestamp: new Date().toISOString(),
    detail,
  });
}

function sanitizeHandover(ho) {
  return structuredClone(ho);
}

function saveConversationTurn(db, user, mode, title, userPrompt, assistantPayload, conversationId = null) {
  const now = new Date().toISOString();
  const assistantMsg = {
    role: 'assistant',
    text: assistantPayload.answer,
    content: assistantPayload.answer,
    citations: assistantPayload.citations || [],
    citationObjects: assistantPayload.citationObjects || [],
    citationMeta: (assistantPayload.citationObjects || []).map((c) => ({
      id: c.sourceId,
      handoverId: c.handoverId || null,
      memoryId: c.memoryId || null,
      label: c.title,
      section: c.section,
      academicYear: c.academicYear,
    })),
    evidenceStatus: assistantPayload.evidenceStatus || 'SUPPORTED',
    confidence: assistantPayload.confidence || 'HIGH',
    suggestedActions: assistantPayload.suggestedActions || [],
    generatedBy: assistantPayload.generatedBy || 'demo-extractive-fallback',
    question: userPrompt,
    timestamp: now,
  };
  const userMsg = { role: 'user', text: userPrompt, content: userPrompt, timestamp: now };

  if (conversationId) {
    const existing = (db.assistantConversations || []).find((c) => c.id === conversationId);
    if (existing) {
      existing.messages.push(userMsg, assistantMsg);
      existing.updatedAt = now;
      writeDb(db);
      return existing.id;
    }
  }

  const conv = {
    id: uid('conv'),
    societyId: userSocietyId(user),
    userId: user.id,
    mode,
    title: title.slice(0, 72),
    createdAt: now,
    updatedAt: now,
    messages: [userMsg, assistantMsg],
  };
  db.assistantConversations.unshift(conv);
  writeDb(db);
  return conv.id;
}

export const demoApi = {
  async login({ email, password }) {
    await delay();
    const db = readDb();
    const user = db.users.find(
      (u) => u.email.toLowerCase() === String(email || '').trim().toLowerCase()
    );
    if (!user || !password || String(password).length < 4) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }
    db.sessionUserId = user.id;
    writeDb(db);
    return structuredClone(user);
  },

  async logout() {
    await delay();
    const db = readDb();
    db.sessionUserId = null;
    writeDb(db);
    return { ok: true };
  },

  async getSession() {
    const db = readDb();
    const user = currentUser(db);
    return user ? structuredClone(user) : null;
  },

  async getMe() {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const society = (db.societies || []).find((s) => s.id === userSocietyId(user)) || null;
    return { user: structuredClone(user), society: structuredClone(society) };
  },

  async listHandovers() {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const items = db.handovers
      .filter((h) => can(user, 'handover:view', h))
      .map((h) => ({
        ...sanitizeHandover(h),
        documentCount: db.documents.filter((d) => d.handoverId === h.id && !d.archived).length,
        taskCount: db.tasks.filter((t) => t.handoverId === h.id).length,
      }));
    const societyUsers = db.users.filter((u) => !u.societyId || u.societyId === userSocietyId(user));
    const society = (db.societies || []).find((s) => s.id === userSocietyId(user)) || null;
    return { items, users: structuredClone(societyUsers), society };
  },

  async getHandover(id) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const handover = db.handovers.find((h) => h.id === id);
    if (!handover) throw new ApiError(404, 'NOT_FOUND', 'Handover not found.');
    if (!can(user, 'handover:view', handover)) {
      throw new ForbiddenError('You are not authorized to view this handover.');
    }
    const documents = db.documents.filter((d) => d.handoverId === id && !d.archived);
    const tasks = db.tasks.filter((t) => t.handoverId === id);
    const vendors = db.vendors.filter((v) => (handover.linkedVendorIds || []).includes(v.id));
    const allVendors = db.vendors.filter((v) => v.societyId === handover.societyId);
    const linkedMemory = (db.memorySources || []).filter(
      (m) => !m.archived && ((handover.linkedMemoryIds || []).includes(m.id) || m.handoverId === id)
    );
    const audit = db.audit.filter((a) => a.handoverId === id);
    const societyUsers = db.users.filter((u) => u.societyId === handover.societyId);
    return {
      handover: sanitizeHandover(handover),
      documents: structuredClone(documents),
      tasks: structuredClone(tasks),
      vendors: structuredClone(vendors),
      allVendors: structuredClone(allVendors),
      linkedMemory: structuredClone(linkedMemory),
      audit: structuredClone(audit),
      users: structuredClone(societyUsers),
    };
  },

  async getHandoverHistory(id) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const ho = db.handovers.find((h) => h.id === id);
    if (!ho || !can(user, 'handover:view', ho)) {
      throw new ForbiddenError('Cannot access handover history.');
    }
    return {
      history: structuredClone(ho.history || []),
      audit: structuredClone(db.audit.filter((a) => a.handoverId === id)),
    };
  },

  async getHandoverSummary(id) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const ho = db.handovers.find((h) => h.id === id);
    if (!ho || !can(user, 'handover:view', ho)) {
      throw new ForbiddenError('Cannot access handover summary.');
    }
    const docs = db.documents.filter((d) => d.handoverId === id && !d.archived);
    const tasks = db.tasks.filter((t) => t.handoverId === id);
    const vendors = db.vendors.filter((v) => (ho.linkedVendorIds || []).includes(v.id));
    return {
      handover: sanitizeHandover(ho),
      documents: structuredClone(docs),
      tasks: structuredClone(tasks),
      vendors: structuredClone(vendors),
      users: structuredClone(db.users.filter((u) => u.societyId === ho.societyId)),
    };
  },

  async createHandover(payload) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    if (!can(user, 'handover:create')) {
      throw new ForbiddenError('Only Outgoing Leads or Admins can create handovers.');
    }
    const violations = scanHandoverPayload(payload);
    if (violations.length > 0) {
      throw new ApiError(422, 'SECRET_DETECTED', SECRET_WARNING_MESSAGE, { fields: violations });
    }
    const now = new Date().toISOString();
    const socId = userSocietyId(user);
    const ho = {
      id: uid('ho'),
      societyId: socId,
      academicYear: payload.academicYear || '2026-27',
      eventCategory: String(payload.eventCategory || 'General Operations').trim(),
      title: String(payload.title || '').trim(),
      societyRole: String(payload.societyRole || '').trim() || 'Officer',
      fromUserId: user.id,
      toUserId: payload.toUserId || '',
      status: 'draft',
      description: String(payload.description || '').trim(),
      roleNotes: String(payload.roleNotes || ''),
      lessons: Array.isArray(payload.lessons)
        ? payload.lessons.map((l) => ({
            id: l.id || uid('les'),
            title: String(l.title || '').trim(),
            body: String(l.body || '').trim(),
            tag: String(l.tag || 'General').trim(),
          }))
        : [],
      dueDate: payload.dueDate || new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
      createdAt: now,
      updatedAt: now,
      timestamps: { draftAt: now, sentAt: null, receivedAt: null, acceptedAt: null },
      locked: false,
      linkedVendorIds: Array.isArray(payload.linkedVendorIds) ? payload.linkedVendorIds : [],
      linkedMemoryIds: Array.isArray(payload.linkedMemoryIds) ? payload.linkedMemoryIds : [],
      clarificationNote: '',
      history: [
        {
          id: uid('hhist'),
          actorId: user.id,
          action: 'CREATED',
          fromStatus: null,
          toStatus: 'draft',
          message: 'Created handover draft.',
          timestamp: now,
        },
      ],
      summary: null,
    };
    db.handovers.unshift(ho);
    pushAudit(db, {
      societyId: socId,
      handoverId: ho.id,
      actorId: user.id,
      resourceType: 'Handover',
      action: 'HANDOVER_CREATED',
      toStatus: 'draft',
      detail: `Created ${ho.title}`,
    });
    writeDb(db);
    return sanitizeHandover(ho);
  },

  async updateHandover(id, payload) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const idx = db.handovers.findIndex((h) => h.id === id);
    if (idx === -1) throw new ApiError(404, 'NOT_FOUND', 'Handover not found.');
    const existing = db.handovers[idx];
    if (existing.locked) {
      throw new ApiError(409, 'LOCKED', 'Accepted handovers are locked in vault.');
    }
    if (!can(user, 'handover:edit', existing)) {
      throw new ForbiddenError('You cannot edit this handover.');
    }
    const merged = { ...existing, ...payload };
    const violations = scanHandoverPayload(merged);
    if (violations.length > 0) {
      throw new ApiError(422, 'SECRET_DETECTED', SECRET_WARNING_MESSAGE, { fields: violations });
    }
    const updated = {
      ...existing,
      title: payload.title !== undefined ? String(payload.title).trim() : existing.title,
      academicYear: payload.academicYear !== undefined ? payload.academicYear : existing.academicYear,
      eventCategory: payload.eventCategory !== undefined ? payload.eventCategory : existing.eventCategory,
      societyRole: payload.societyRole !== undefined ? String(payload.societyRole).trim() : existing.societyRole,
      toUserId: payload.toUserId !== undefined ? payload.toUserId : existing.toUserId,
      dueDate: payload.dueDate !== undefined ? payload.dueDate : existing.dueDate,
      description: payload.description !== undefined ? String(payload.description) : existing.description,
      roleNotes: payload.roleNotes !== undefined ? String(payload.roleNotes) : existing.roleNotes,
      lessons: payload.lessons !== undefined ? payload.lessons : existing.lessons,
      linkedMemoryIds: payload.linkedMemoryIds !== undefined ? payload.linkedMemoryIds : existing.linkedMemoryIds,
      updatedAt: new Date().toISOString(),
    };
    db.handovers[idx] = updated;
    writeDb(db);
    return sanitizeHandover(updated);
  },

  async deleteHandover(id) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const idx = db.handovers.findIndex((h) => h.id === id);
    if (idx === -1) throw new ApiError(404, 'NOT_FOUND', 'Handover not found.');
    const ho = db.handovers[idx];
    if (ho.locked) throw new ApiError(409, 'LOCKED', 'Locked handovers cannot be deleted.');
    if (!can(user, 'handover:delete', ho)) {
      throw new ForbiddenError('Only draft handovers may be deleted by the author or Admin.');
    }
    db.handovers.splice(idx, 1);
    const docsToRemove = db.documents.filter((d) => d.handoverId === id);
    db.documents = db.documents.filter((d) => d.handoverId !== id);
    db.tasks = db.tasks.filter((t) => t.handoverId !== id);
    pushAudit(db, {
      societyId: ho.societyId,
      handoverId: id,
      actorId: user.id,
      resourceType: 'Handover',
      action: 'HANDOVER_DELETED',
      fromStatus: ho.status,
      detail: `Deleted draft ${ho.title}`,
    });
    writeDb(db);
    for (const d of docsToRemove) {
      try {
        await deleteBlob(d.id);
      } catch (_err) {
        // Ignore missing IDB blob
      }
    }
    return { ok: true };
  },

  async transitionHandover(id, toStatus, message = '') {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const idx = db.handovers.findIndex((h) => h.id === id);
    if (idx === -1) throw new ApiError(404, 'NOT_FOUND', 'Handover not found.');
    const ho = db.handovers[idx];
    if (ho.locked) throw new ApiError(409, 'LOCKED', 'Accepted handovers are locked.');

    const check = canTransition(user, ho, toStatus);
    if (!check.allowed) {
      throw new ForbiddenError(check.reason || 'Transition not allowed.');
    }

    const docs = db.documents.filter((d) => d.handoverId === id && !d.archived);
    if (ho.status === 'draft' && toStatus === 'sent') {
      const reqs = validateSendRequirements(ho, docs);
      if (!reqs.valid) {
        throw new ApiError(422, 'VALIDATION_FAILED', 'Send requirements not met.', { items: reqs.items });
      }
    }

    const cleanMsg = String(message || '').trim();
    if (ho.status === 'received' && toStatus === 'draft' && !cleanMsg) {
      throw new ApiError(422, 'CLARIFICATION_REQUIRED', 'Please enter a clarification note for the outgoing lead.');
    }
    if (cleanMsg && scanText(cleanMsg).length > 0) {
      throw new ApiError(422, 'SECRET_DETECTED', SECRET_WARNING_MESSAGE);
    }

    const now = new Date().toISOString();
    const fromStatus = ho.status;
    ho.status = toStatus;
    ho.updatedAt = now;
    if (toStatus === 'sent') {
      ho.timestamps.sentAt = now;
      ho.clarificationNote = '';
    }
    if (toStatus === 'received') ho.timestamps.receivedAt = now;
    if (toStatus === 'accepted') {
      ho.timestamps.acceptedAt = now;
      ho.locked = true;
    }
    if (toStatus === 'draft') {
      ho.timestamps.sentAt = null;
      if (fromStatus === 'received') {
        ho.timestamps.receivedAt = null;
        ho.clarificationNote = cleanMsg;
      }
    }

    const actionLabel =
      fromStatus === 'received' && toStatus === 'draft'
        ? 'CLARIFICATION_REQUESTED'
        : toStatus === 'draft'
          ? 'HANDOVER_RECALLED'
          : 'STATUS_TRANSITION';

    if (!Array.isArray(ho.history)) ho.history = [];
    ho.history.unshift({
      id: uid('hhist'),
      actorId: user.id,
      action: actionLabel,
      fromStatus,
      toStatus,
      message: cleanMsg || `Transitioned from ${fromStatus} to ${toStatus}.`,
      timestamp: now,
    });

    pushAudit(db, {
      societyId: ho.societyId,
      handoverId: ho.id,
      actorId: user.id,
      resourceType: 'Handover',
      action: actionLabel,
      fromStatus,
      toStatus,
      detail:
        actionLabel === 'CLARIFICATION_REQUESTED'
          ? `Requested clarification on ${ho.title}: ${cleanMsg}`
          : toStatus === 'draft'
            ? `Recalled ${ho.title} back to Draft`
            : `Transitioned ${ho.title} from ${fromStatus} to ${toStatus}`,
    });
    writeDb(db);
    return sanitizeHandover(ho);
  },

  async uploadDocument(handoverId, { file, category = 'Other', extractedText = null } = {}) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const ho = db.handovers.find((h) => h.id === handoverId);
    if (!ho) throw new ApiError(404, 'NOT_FOUND', 'Handover not found.');
    if (ho.locked) throw new ApiError(409, 'LOCKED', 'Handover is locked.');
    if (!can(user, 'document:upload', ho)) {
      throw new ForbiddenError('You cannot upload documents to this handover.');
    }

    const validation = validateUploadFile(file);
    if (!validation.valid) throw new ApiError(400, 'INVALID_FILE', validation.error);
    if (!(file instanceof Blob)) {
      throw new ApiError(400, 'INVALID_FILE', 'The selected file could not be read by this browser. Choose it again and retry.');
    }

    const docId = uid('doc');
    const cleanName = sanitizeFileName(file.name);
    const normalizedText = typeof extractedText === 'string' && extractedText.trim()
      ? extractedText.slice(0, 200000)
      : null;
    const secretHits = normalizedText ? scanText(normalizedText) : [];
    const flaggedSecret = secretHits.length > 0;
    const aiIndexed = Boolean(normalizedText) && !flaggedSecret;

    const record = {
      id: docId,
      societyId: ho.societyId,
      handoverId,
      name: file.name,
      mimeType: file.type || 'application/octet-stream',
      size: file.size || 0,
      category,
      storageType: 'indexeddb',
      s3Key: `demo/society/${ho.societyId}/role/${sanitizeFileName(ho.societyRole)}/handover/${ho.id}/${docId}-${cleanName}`,
      extractedText: normalizedText,
      aiIndexed,
      flaggedSecret,
      archived: false,
      uploadedBy: user.id,
      uploadedAt: new Date().toISOString(),
    };

    try {
      // Persist the original file before exposing a metadata record as uploaded.
      await putBlob(docId, file);
      db.documents.push(record);
      pushAudit(db, {
        societyId: ho.societyId,
        handoverId,
        actorId: user.id,
        resourceType: 'Document',
        resourceId: docId,
        action: flaggedSecret ? 'DOCUMENT_FLAGGED_SECRET' : 'DOCUMENT_UPLOADED',
        detail: flaggedSecret
          ? `Uploaded ${file.name} (flagged secret, excluded from AI index)`
          : `Uploaded ${file.name}`,
      });
      writeDb(db);
    } catch (error) {
      try { await deleteBlob(docId); } catch (_cleanupError) { /* best-effort rollback */ }
      if (error instanceof ApiError) throw error;
      throw new ApiError(507, 'DEMO_STORAGE_FAILED', 'The file could not be saved in this browser. Check available site storage and try again.');
    }

    return structuredClone(record);
  },

  async getDocumentText(handoverId, docId) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const ho = db.handovers.find((h) => h.id === handoverId);
    if (!ho || !can(user, 'handover:view', ho)) {
      throw new ForbiddenError('Cannot access this document.');
    }
    const doc = db.documents.find((d) => d.id === docId && d.handoverId === handoverId && !d.archived);
    if (!doc) throw new ApiError(404, 'NOT_FOUND', 'Document not found.');
    return {
      id: doc.id,
      name: doc.name,
      category: doc.category,
      flaggedSecret: doc.flaggedSecret,
      aiIndexed: doc.aiIndexed,
      text: doc.extractedText || null,
    };
  },

  async getDocumentDownloadUrl(handoverId, docId) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const ho = db.handovers.find((h) => h.id === handoverId);
    if (!ho || !can(user, 'handover:view', ho)) {
      throw new ForbiddenError('Cannot download this document.');
    }
    const doc = db.documents.find((d) => d.id === docId && d.handoverId === handoverId && !d.archived);
    if (!doc) throw new ApiError(404, 'NOT_FOUND', 'Document not found.');

    let blob = null;
    try {
      blob = await getBlob(doc.id);
    } catch (_err) {
      blob = null;
    }
    if (!blob) {
      if (doc.storageType === 'indexeddb') {
        throw new ApiError(410, 'DEMO_FILE_MISSING', 'The original uploaded file is missing from this browser. It may have been cleared by the browser or site-storage settings; upload the file again.');
      }
      // Seeded demonstration documents have searchable sample text but no original binary.
      const fallback = doc.extractedText || `Handover Vault sample record: ${doc.name}\nCategory: ${doc.category}`;
      blob = new Blob([fallback], { type: doc.mimeType || 'text/plain' });
    }
    const url = URL.createObjectURL(blob);
    return { url, name: doc.name, revokeAfterMs: 5000 };
  },

  async deleteDocument(handoverId, docId) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const ho = db.handovers.find((h) => h.id === handoverId);
    if (!ho) throw new ApiError(404, 'NOT_FOUND', 'Handover not found.');
    if (ho.locked) throw new ApiError(409, 'LOCKED', 'Locked handovers cannot be modified.');
    if (!can(user, 'document:delete', ho)) {
      throw new ForbiddenError('Documents can only be deleted in Draft status by the author or Admin.');
    }
    const doc = db.documents.find((d) => d.id === docId && d.handoverId === handoverId && !d.archived);
    if (!doc) throw new ApiError(404, 'NOT_FOUND', 'Document not found.');
    doc.archived = true;
    pushAudit(db, {
      societyId: ho.societyId,
      handoverId,
      actorId: user.id,
      resourceType: 'Document',
      resourceId: docId,
      action: 'DOCUMENT_ARCHIVED',
      detail: `Archived ${doc.name}`,
    });
    writeDb(db);
    try { await deleteBlob(docId); } catch (_err) { /* metadata remains archived; cleanup is best-effort */ }
    return { ok: true };
  },

  // --- Memory Sources API ---
  async listMemorySources(filters = {}) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    let items = (db.memorySources || []).filter(
      (m) => (!m.archived || filters.includeArchived) && can(user, 'memory:view', m)
    );
    if (filters.category && filters.category !== 'all') {
      items = items.filter((m) => m.category === filters.category);
    }
    if (filters.academicYear && filters.academicYear !== 'all') {
      items = items.filter((m) => m.academicYear === filters.academicYear);
    }
    if (filters.event && filters.event !== 'all') {
      items = items.filter((m) => m.event === filters.event);
    }
    if (filters.role && filters.role !== 'all') {
      items = items.filter((m) => m.role === filters.role);
    }
    if (filters.tag && filters.tag !== 'all') {
      items = items.filter((m) => (m.tags || []).includes(filters.tag));
    }
    if (filters.query) {
      const q = filters.query.toLowerCase();
      items = items.filter((m) =>
        `${m.title} ${m.description} ${m.excerpt} ${(m.tags || []).join(' ')} ${m.event}`.toLowerCase().includes(q)
      );
    }
    const page = Math.max(1, Number(filters.page || 1));
    const pageSize = Math.max(1, Number(filters.pageSize || 12));
    const total = items.length;
    const paged = items.slice((page - 1) * pageSize, page * pageSize);
    return {
      items: structuredClone(paged),
      allItems: structuredClone(items),
      total,
      page,
      pageSize,
      users: structuredClone(db.users.filter((u) => u.societyId === userSocietyId(user))),
    };
  },

  async saveMemorySource(payload) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    if (!can(user, 'memory:create')) {
      throw new ForbiddenError('Not authorized to create or update society memory records.');
    }
    const validation = validateMemorySource({
      title: payload.title,
      category: payload.category,
      content: payload.content || payload.excerpt || payload.description,
    });
    throwValidation(validation.errors, 'Memory record is incomplete.');
    if (payload.handoverId) getSocietyHandover(db, payload.handoverId, userSocietyId(user));
    if (payload.documentId) {
      const document = db.documents.find((item) => item.id === payload.documentId && item.societyId === userSocietyId(user) && !item.archived);
      if (!document) throw new ApiError(404, 'DOCUMENT_NOT_FOUND', 'The linked document is not available in your society.');
    }
    const violations = scanFields({
      Title: payload.title,
      Description: payload.description,
      Excerpt: payload.excerpt,
      Content: payload.content,
    });
    if (violations.length > 0) {
      throw new ApiError(422, 'SECRET_DETECTED', SECRET_WARNING_MESSAGE, { fields: violations });
    }
    const now = new Date().toISOString();
    const tags = Array.isArray(payload.tags)
      ? payload.tags
      : String(payload.tags || '')
          .split(',')
          .map((t) => t.trim().toLowerCase())
          .filter(Boolean);

    if (payload.id) {
      const idx = db.memorySources.findIndex((m) => m.id === payload.id && m.societyId === userSocietyId(user));
      if (idx === -1) throw new ApiError(404, 'NOT_FOUND', 'Memory record not found.');
      const existing = db.memorySources[idx];
      if (!can(user, 'memory:edit', existing)) {
        throw new ForbiddenError('Cannot edit this memory record.');
      }
      const nextContent = payload.content !== undefined ? String(payload.content).trim() : null;
      db.memorySources[idx] = {
        ...existing,
        title: String(payload.title || existing.title).trim(),
        category: payload.category || existing.category,
        academicYear: payload.academicYear || existing.academicYear,
        event: String(payload.event || existing.event || 'General Operations').trim(),
        role: String(payload.role || existing.role || 'Officer').trim(),
        description: String(payload.description ?? (nextContent !== null ? nextContent.slice(0, 140) : existing.description)).trim(),
        excerpt: String(payload.excerpt ?? (nextContent !== null ? nextContent : existing.excerpt)).trim(),
        content: nextContent !== null ? nextContent : existing.content,
        tags,
        visibility: payload.visibility || existing.visibility || 'society',
        updatedAt: now,
      };
      pushAudit(db, {
        societyId: existing.societyId,
        actorId: user.id,
        resourceType: 'MemorySource',
        resourceId: existing.id,
        action: 'MEMORY_UPDATED',
        detail: `Updated memory record "${db.memorySources[idx].title}"`,
      });
      writeDb(db);
      return structuredClone(db.memorySources[idx]);
    }

    const rawContent = String(payload.content || payload.excerpt || payload.description || '').trim();
    const created = {
      id: uid('mem'),
      societyId: userSocietyId(user),
      handoverId: payload.handoverId || null,
      title: String(payload.title || '').trim(),
      category: payload.category || 'Important procedures',
      academicYear: payload.academicYear || '2026-27',
      event: String(payload.event || 'General Operations').trim(),
      role: String(payload.role || user.societyRole || 'Officer').trim(),
      description: String(payload.description || rawContent.slice(0, 160)).trim(),
      excerpt: String(payload.excerpt || rawContent).trim(),
      content: rawContent,
      tags,
      documentId: payload.documentId || null,
      authorId: user.id,
      createdBy: user.id,
      visibility: payload.visibility || 'society',
      archived: false,
      createdAt: now,
      updatedAt: now,
    };
    db.memorySources.unshift(created);
    pushAudit(db, {
      societyId: created.societyId,
      actorId: user.id,
      resourceType: 'MemorySource',
      resourceId: created.id,
      action: 'MEMORY_CREATED',
      detail: `Added memory record "${created.title}"`,
    });
    writeDb(db);
    return structuredClone(created);
  },

  async archiveMemorySource(id) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const item = (db.memorySources || []).find((m) => m.id === id);
    if (!item) throw new ApiError(404, 'NOT_FOUND', 'Memory record not found.');
    if (!can(user, 'memory:archive', item)) {
      throw new ForbiddenError('Only Society Admins or the authoring lead can archive memory records.');
    }
    item.archived = true;
    item.updatedAt = new Date().toISOString();
    pushAudit(db, {
      societyId: item.societyId,
      actorId: user.id,
      resourceType: 'MemorySource',
      resourceId: item.id,
      action: 'MEMORY_ARCHIVED',
      detail: `Archived memory record "${item.title}"`,
    });
    writeDb(db);
    return { ok: true };
  },

  // --- Vendors & Sponsors + Interactions ---
  async listVendors() {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const items = db.vendors
      .filter((v) => can(user, 'vendor:view', v))
      .map((v) => ({
        ...v,
        linkedHandoverCount: db.handovers.filter((h) => (h.linkedVendorIds || []).includes(v.id)).length,
        interactionCount: (db.vendorInteractions || []).filter((i) => i.vendorId === v.id).length,
      }));
    return { items };
  },

  async saveVendor(payload) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    if (!can(user, 'vendor:manage')) {
      throw new ForbiddenError('Only Outgoing Leads or Admins can manage vendors and sponsors.');
    }
    const validation = validateVendor({
      name: payload.name,
      type: payload.type || 'Vendor',
      contactPerson: payload.contactPerson,
      email: payload.email,
      phone: payload.phone,
    });
    throwValidation(validation.errors, 'Vendor details are incomplete.');
    const violations = scanFields({ 'Vendor Notes': payload.notes, 'Vendor Name': payload.name });
    if (violations.length > 0) {
      throw new ApiError(422, 'SECRET_DETECTED', SECRET_WARNING_MESSAGE, { fields: violations });
    }

    const followUp = payload.followUpDate ?? payload.nextFollowUp ?? '';
    if (payload.id) {
      const idx = db.vendors.findIndex((v) => v.id === payload.id && v.societyId === userSocietyId(user));
      if (idx === -1) throw new ApiError(404, 'NOT_FOUND', 'Vendor not found.');
      if (!can(user, 'vendor:view', db.vendors[idx])) throw new ForbiddenError('Cross-society access denied.');
      db.vendors[idx] = {
        ...db.vendors[idx],
        name: String(payload.name).trim(),
        type: payload.type || db.vendors[idx].type,
        contactPerson: String(payload.contactPerson).trim(),
        email: String(payload.email).trim().toLowerCase(),
        phone: String(payload.phone).trim(),
        notes: String(payload.notes || '').trim(),
        lastEngaged: payload.lastEngaged || db.vendors[idx].lastEngaged,
        followUpDate: followUp,
        tier: payload.tier ?? db.vendors[idx].tier,
      };
      pushAudit(db, {
        societyId: db.vendors[idx].societyId,
        actorId: user.id,
        resourceType: 'Vendor',
        resourceId: db.vendors[idx].id,
        action: 'VENDOR_UPDATED',
        detail: `Updated ${db.vendors[idx].type.toLowerCase()} ${db.vendors[idx].name}`,
      });
      writeDb(db);
      return structuredClone(db.vendors[idx]);
    }

    const created = {
      id: uid('ven'),
      societyId: userSocietyId(user),
      name: String(payload.name || '').trim(),
      type: payload.type || 'Vendor',
      contactPerson: String(payload.contactPerson || '').trim(),
      email: String(payload.email || '').trim().toLowerCase(),
      phone: String(payload.phone || '').trim(),
      notes: String(payload.notes || '').trim(),
      lastEngaged: payload.lastEngaged || new Date().toISOString().slice(0, 10),
      followUpDate: followUp,
      tier: payload.tier || '',
      status: 'active',
    };
    db.vendors.unshift(created);
    pushAudit(db, {
      societyId: created.societyId,
      actorId: user.id,
      resourceType: 'Vendor',
      resourceId: created.id,
      action: 'VENDOR_CREATED',
      detail: `Added ${created.type.toLowerCase()} ${created.name}`,
    });
    writeDb(db);
    return structuredClone(created);
  },

  async deleteVendor(vendorId) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    if (!can(user, 'vendor:manage')) {
      throw new ForbiddenError('Only Outgoing Leads or Admins can delete vendors.');
    }
    const idx = db.vendors.findIndex((v) => v.id === vendorId);
    if (idx === -1) throw new ApiError(404, 'NOT_FOUND', 'Vendor not found.');
    if (!can(user, 'vendor:view', db.vendors[idx])) throw new ForbiddenError('Cross-society access denied.');
    const [removed] = db.vendors.splice(idx, 1);
    for (const h of db.handovers) {
      if (Array.isArray(h.linkedVendorIds)) {
        h.linkedVendorIds = h.linkedVendorIds.filter((id) => id !== vendorId);
      }
    }
    pushAudit(db, {
      societyId: removed.societyId,
      actorId: user.id,
      resourceType: 'Vendor',
      resourceId: vendorId,
      action: 'VENDOR_DELETED',
      detail: `Deleted vendor ${removed.name}`,
    });
    writeDb(db);
    return { ok: true };
  },

  async listVendorHistory(vendorId) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const vendor = db.vendors.find((v) => v.id === vendorId);
    if (!vendor || !can(user, 'vendor:view', vendor)) {
      throw new ForbiddenError('Vendor not found in your society.');
    }
    const interactions = (db.vendorInteractions || []).filter((i) => i.vendorId === vendorId);
    return {
      vendor: structuredClone(vendor),
      interactions: structuredClone(interactions),
      history: structuredClone(interactions),
      users: structuredClone(db.users.filter((u) => u.societyId === vendor.societyId)),
    };
  },

  async addVendorInteraction(vendorId, payload) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const vendor = db.vendors.find((v) => v.id === vendorId);
    if (!vendor || !can(user, 'vendor:interact', vendor)) {
      throw new ForbiddenError('Cannot log interactions for this vendor.');
    }
    const summary = String(payload.summary || '').trim();
    if (!summary) throw new ApiError(400, 'BAD_REQUEST', 'Interaction summary is required.');
    if (scanText(summary).length > 0) {
      throw new ApiError(422, 'SECRET_DETECTED', SECRET_WARNING_MESSAGE);
    }
    const channel = payload.channel || payload.type || 'Email';
    const item = {
      id: uid('vint'),
      societyId: vendor.societyId,
      vendorId,
      actorId: user.id,
      channel,
      type: channel,
      summary,
      date: payload.date || new Date().toISOString().slice(0, 10),
      timestamp: payload.date ? `${payload.date}T10:00:00.000Z` : new Date().toISOString(),
    };
    db.vendorInteractions.unshift(item);
    vendor.lastEngaged = item.timestamp.slice(0, 10);
    const nextFollowUp = payload.followUpDate ?? payload.nextFollowUp;
    if (nextFollowUp !== undefined && nextFollowUp !== null) vendor.followUpDate = nextFollowUp;
    pushAudit(db, {
      societyId: vendor.societyId,
      actorId: user.id,
      resourceType: 'VendorInteraction',
      resourceId: vendorId,
      action: 'VENDOR_INTERACTION_LOGGED',
      detail: `Logged ${item.channel} interaction with ${vendor.name}`,
    });
    writeDb(db);
    return structuredClone(item);
  },

  async logVendorInteraction(vendorId, payload) {
    return this.addVendorInteraction(vendorId, payload);
  },

  async linkVendor(handoverId, vendorId) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const ho = db.handovers.find((h) => h.id === handoverId);
    if (!ho) throw new ApiError(404, 'NOT_FOUND', 'Handover not found.');
    if (ho.locked) throw new ApiError(409, 'LOCKED', 'Locked handovers cannot be modified.');
    if (!can(user, 'vendor:link', ho)) {
      throw new ForbiddenError('Cannot link vendors to this handover.');
    }
    const vendor = db.vendors.find((v) => v.id === vendorId && v.societyId === ho.societyId);
    if (!vendor) throw new ApiError(404, 'NOT_FOUND', 'Vendor not found.');
    if (!ho.linkedVendorIds.includes(vendorId)) {
      ho.linkedVendorIds.push(vendorId);
      ho.updatedAt = new Date().toISOString();
      pushAudit(db, {
        societyId: ho.societyId,
        handoverId,
        actorId: user.id,
        resourceType: 'Handover',
        action: 'VENDOR_LINKED',
        detail: `Linked ${vendor.name} to ${ho.title}`,
      });
      writeDb(db);
    }
    return sanitizeHandover(ho);
  },

  async unlinkVendor(handoverId, vendorId) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const ho = db.handovers.find((h) => h.id === handoverId);
    if (!ho) throw new ApiError(404, 'NOT_FOUND', 'Handover not found.');
    if (ho.locked) throw new ApiError(409, 'LOCKED', 'Locked handovers cannot be modified.');
    if (!can(user, 'vendor:link', ho)) {
      throw new ForbiddenError('Cannot unlink vendors from this handover.');
    }
    ho.linkedVendorIds = (ho.linkedVendorIds || []).filter((id) => id !== vendorId);
    ho.updatedAt = new Date().toISOString();
    pushAudit(db, {
      societyId: ho.societyId,
      handoverId,
      actorId: user.id,
      resourceType: 'Handover',
      action: 'VENDOR_UNLINKED',
      detail: `Unlinked vendor ${vendorId} from ${ho.title}`,
    });
    writeDb(db);
    return sanitizeHandover(ho);
  },

  // --- Checklists, Templates & Tasks ---
  async listChecklists() {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const checklists = (db.checklists || []).filter((c) => can(user, 'checklist:view', c));
    const templates = (db.checklistTemplates || []).filter((t) => can(user, 'checklist:view', t));
    const visibleHoIds = new Set(db.handovers.filter((h) => can(user, 'handover:view', h)).map((h) => h.id));
    const tasks = db.tasks.filter(
      (t) => (!t.societyId || t.societyId === userSocietyId(user)) && (!t.handoverId || visibleHoIds.has(t.handoverId))
    );
    return {
      checklists: structuredClone(checklists),
      templates: structuredClone(templates),
      items: structuredClone(tasks),
      handovers: db.handovers.filter((h) => visibleHoIds.has(h.id)).map(sanitizeHandover),
      users: structuredClone(db.users.filter((u) => u.societyId === userSocietyId(user))),
    };
  },

  async listChecklistTemplates() {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const templates = (db.checklistTemplates || []).filter((t) => can(user, 'checklist:view', t));
    return { items: structuredClone(templates) };
  },

  async saveChecklist(payload) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    if (!can(user, 'checklist:manage')) {
      throw new ForbiddenError('Only Outgoing Leads or Admins can save checklists.');
    }
    const handover = payload.handoverId ? getSocietyHandover(db, payload.handoverId, userSocietyId(user)) : null;
    if (handover && (handover.locked || !can(user, 'task:create', handover))) {
      throw new ForbiddenError('You cannot attach a checklist to this handover.');
    }
    const title = String(payload.title || 'Society Operations Checklist').trim();
    if (!title) throw new ApiError(400, 'VALIDATION_FAILED', 'Checklist title is required.');
    const chk = {
      id: uid('chk'),
      societyId: userSocietyId(user),
      handoverId: handover?.id || null,
      title,
      role: payload.role || user.societyRole,
      event: payload.event || payload.eventType || 'General Operations',
      eventType: payload.event || payload.eventType || 'General Operations',
      academicYear: payload.academicYear || '2026-27',
      source: payload.source || 'custom',
      createdAt: new Date().toISOString(),
    };
    db.checklists.unshift(chk);
    writeDb(db);
    return structuredClone(chk);
  },

  async createChecklistFromTemplate({ templateId, handoverId = null, title = '', academicYear = '2026-27', items = null }) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    if (!can(user, 'checklist:manage')) {
      throw new ForbiddenError('Only Outgoing Leads or Admins can create checklists.');
    }
    const socId = userSocietyId(user);
    const tmpl = templateId
      ? (db.checklistTemplates || []).find((t) => t.id === templateId && t.societyId === socId)
      : null;
    if (templateId && !tmpl) throw new ApiError(404, 'TEMPLATE_NOT_FOUND', 'Checklist template not found in your society.');
    const linkedHandover = handoverId ? getSocietyHandover(db, handoverId, socId) : null;
    if (linkedHandover && (linkedHandover.locked || !can(user, 'task:create', linkedHandover))) {
      throw new ForbiddenError('You cannot attach a checklist to this handover.');
    }

    const chk = {
      id: uid('chk'),
      societyId: socId,
      handoverId: linkedHandover?.id || null,
      title: String(title || tmpl?.title || 'Society Operations Checklist').trim(),
      role: tmpl?.role || user.societyRole,
      event: tmpl?.event || tmpl?.eventType || 'General Operations',
      eventType: tmpl?.eventType || tmpl?.event || 'General Operations',
      academicYear: academicYear || tmpl?.academicYear || '2026-27',
      templateId: tmpl?.id || null,
      createdAt: new Date().toISOString(),
    };
    db.checklists.unshift(chk);

    const sourceItems = Array.isArray(items) ? items : tmpl?.items || [];
    const ho = linkedHandover;
    const createdTasks = [];
    for (const raw of sourceItems) {
      const due = new Date(Date.now() + (Number(raw.offsetDays || raw.dueOffsetDays || 10) * 86400000)).toISOString().slice(0, 10);
      const t = {
        id: uid('tsk'),
        societyId: socId,
        checklistId: chk.id,
        handoverId: handoverId || '',
        title: String(raw.title || '').trim(),
        description: String(raw.description || '').trim(),
        assigneeId: ho?.toUserId || user.id,
        dueDate: raw.dueDate || due,
        priority: raw.priority || 'medium',
        status: 'todo',
        evidenceRef: raw.evidenceRef || raw.citation || null,
        isRecommendation: Boolean(raw.isRecommendation),
      };
      db.tasks.push(t);
      createdTasks.push(t);
    }
    pushAudit(db, {
      societyId: socId,
      handoverId,
      actorId: user.id,
      resourceType: 'Checklist',
      resourceId: chk.id,
      action: 'CHECKLIST_CREATED',
      detail: `Created checklist "${chk.title}" (${sourceItems.length} items)`,
    });
    writeDb(db);
    return { checklist: structuredClone(chk), tasks: structuredClone(createdTasks) };
  },

  async saveChecklistTemplate(payload) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    if (!can(user, 'checklist:template')) {
      throw new ForbiddenError('Only Society Admins can create or edit checklist templates.');
    }
    const violations = scanFields({ Title: payload.title, Items: (payload.items || []).map((item) => item.title).join(' ') });
    if (violations.length > 0) throw new ApiError(422, 'SECRET_DETECTED', SECRET_WARNING_MESSAGE);
    const title = String(payload.title || '').trim();
    if (!title) throw new ApiError(400, 'VALIDATION_FAILED', 'Template title is required.');
    if (payload.id && !(db.checklistTemplates || []).some((t) => t.id === payload.id && t.societyId === userSocietyId(user))) {
      throw new ApiError(404, 'NOT_FOUND', 'Checklist template not found.');
    }
    const templateItems = Array.isArray(payload.items) ? payload.items : [];
    if (!templateItems.length || templateItems.some((item) => !String(item?.title || '').trim())) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Add at least one checklist item and give each item a title.');
    }
    const tmpl = {
      id: payload.id || uid('tmpl'),
      societyId: userSocietyId(user),
      title,
      role: String(payload.role || 'Officer').trim(),
      event: String(payload.event || payload.eventType || 'General Operations').trim(),
      eventType: String(payload.eventType || payload.event || 'General Operations').trim(),
      academicYear: payload.academicYear || '2026-27',
      items: templateItems.map((item) => ({ ...item, title: String(item.title).trim() })),
    };
    const idx = db.checklistTemplates.findIndex((t) => t.id === tmpl.id);
    if (idx >= 0) db.checklistTemplates[idx] = tmpl;
    else db.checklistTemplates.unshift(tmpl);
    writeDb(db);
    return structuredClone(tmpl);
  },

  async listTasks() {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const visibleHoIds = new Set(
      db.handovers.filter((h) => can(user, 'handover:view', h)).map((h) => h.id)
    );
    const items = db.tasks.filter(
      (t) => (!t.societyId || t.societyId === userSocietyId(user)) && (!t.handoverId || visibleHoIds.has(t.handoverId))
    );
    return {
      items: structuredClone(items),
      handovers: db.handovers.filter((h) => visibleHoIds.has(h.id)).map(sanitizeHandover),
      users: structuredClone(db.users.filter((u) => u.societyId === userSocietyId(user))),
    };
  },

  async saveTask(payload) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const existing = payload.id ? db.tasks.find((item) => item.id === payload.id) : null;
    if (payload.id && !existing) throw new ApiError(404, 'NOT_FOUND', 'Task not found.');
    if (existing && existing.societyId && existing.societyId !== userSocietyId(user)) {
      throw new ApiError(404, 'NOT_FOUND', 'Task not found.');
    }

    const effectiveHandoverId = payload.handoverId !== undefined
      ? payload.handoverId
      : (existing?.handoverId || '');
    const ho = effectiveHandoverId
      ? getSocietyHandover(db, effectiveHandoverId, userSocietyId(user))
      : null;
    if (ho) {
      if (ho.locked) throw new ApiError(409, 'LOCKED', 'Handover is locked.');
      if (!can(user, existing ? 'task:edit' : 'task:create', ho)) {
        throw new ForbiddenError('Only draft authors or Admins can add or edit tasks.');
      }
    } else if (!can(user, 'checklist:manage')) {
      throw new ForbiddenError('Only Outgoing Leads or Admins can add checklist items.');
    }

    const violations = scanFields({ 'Task Title': payload.title, 'Task Description': payload.description });
    if (violations.length > 0) {
      throw new ApiError(422, 'SECRET_DETECTED', SECRET_WARNING_MESSAGE, { fields: violations });
    }
    const title = String(payload.title ?? existing?.title ?? '').trim();
    if (!title) throw new ApiError(400, 'VALIDATION_FAILED', 'Task title is required.');
    const priority = payload.priority ?? existing?.priority ?? 'medium';
    if (!VALID_TASK_PRIORITIES.has(priority)) throw new ApiError(400, 'INVALID_PRIORITY', 'Task priority must be Low, Medium, or High.');
    const status = payload.status ?? existing?.status ?? 'todo';
    if (!VALID_TASK_STATUSES.has(status)) throw new ApiError(400, 'INVALID_STATUS', 'Task status must be To do, In progress, or Done.');

    const checklistId = payload.checklistId !== undefined ? payload.checklistId : (existing?.checklistId || null);
    if (checklistId) {
      const checklist = db.checklists.find((item) => item.id === checklistId && item.societyId === userSocietyId(user));
      if (!checklist) throw new ApiError(404, 'CHECKLIST_NOT_FOUND', 'Checklist not found in your society.');
    }
    const assigneeId = payload.assigneeId ?? existing?.assigneeId ?? ho?.toUserId ?? user.id;
    const assignee = db.users.find((member) => member.id === assigneeId && member.societyId === userSocietyId(user));
    if (!assignee) throw new ApiError(400, 'INVALID_ASSIGNEE', 'Choose a member from your society.');

    if (existing) {
      const updated = {
        ...existing,
        checklistId,
        handoverId: effectiveHandoverId || '',
        title,
        description: String(payload.description ?? existing.description ?? '').trim(),
        assigneeId,
        dueDate: payload.dueDate ?? existing.dueDate,
        priority,
        status,
        evidenceRef: payload.evidenceRef ?? existing.evidenceRef ?? null,
        isRecommendation: payload.isRecommendation ?? existing.isRecommendation ?? false,
      };
      const idx = db.tasks.findIndex((item) => item.id === existing.id);
      db.tasks[idx] = updated;
      writeDb(db);
      return structuredClone(updated);
    }

    const created = {
      id: uid('tsk'),
      societyId: userSocietyId(user),
      checklistId,
      handoverId: effectiveHandoverId || '',
      title,
      description: String(payload.description || '').trim(),
      assigneeId,
      dueDate: payload.dueDate || ho?.dueDate || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      priority,
      status,
      evidenceRef: payload.evidenceRef || null,
      isRecommendation: Boolean(payload.isRecommendation),
    };
    db.tasks.push(created);
    pushAudit(db, {
      societyId: created.societyId,
      handoverId: ho?.id || null,
      actorId: user.id,
      resourceType: 'ChecklistItem',
      resourceId: created.id,
      action: 'TASK_CREATED',
      detail: `Added task: ${created.title}`,
    });
    writeDb(db);
    return structuredClone(created);
  },

  async updateTaskStatus(taskId, status) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const idx = db.tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) throw new ApiError(404, 'NOT_FOUND', 'Task not found.');
    const task = db.tasks[idx];
    if (task.societyId && task.societyId !== userSocietyId(user)) throw new ApiError(404, 'NOT_FOUND', 'Task not found.');
    if (!VALID_TASK_STATUSES.has(status)) throw new ApiError(400, 'INVALID_STATUS', 'Task status must be To do, In progress, or Done.');
    const ho = task.handoverId ? getSocietyHandover(db, task.handoverId, userSocietyId(user)) : null;
    if (ho && ho.locked) {
      throw new ApiError(409, 'LOCKED', 'Tasks in accepted handovers are locked.');
    }
    if (!can(user, 'task:status', { task, handover: ho, societyId: task.societyId })) {
      throw new ForbiddenError('Only the assignee, draft author, or Admin can update task status.');
    }
    const prev = task.status;
    task.status = status;
    pushAudit(db, {
      societyId: task.societyId || userSocietyId(user),
      handoverId: task.handoverId || null,
      actorId: user.id,
      resourceType: 'ChecklistItem',
      resourceId: task.id,
      action: 'TASK_STATUS_UPDATED',
      fromStatus: prev,
      toStatus: status,
      detail: `Marked "${task.title}" as ${status}`,
    });
    writeDb(db);
    return structuredClone(task);
  },

  // --- Audit & Members & Secret References ---
  async listAudit(filters = {}) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    if (!can(user, 'audit:view')) {
      throw new ForbiddenError('Only Admin and Faculty Advisor can view the full audit log.');
    }
    let rows = db.audit.filter((r) => !r.societyId || can(user, 'audit:view', r));
    if (filters.action) rows = rows.filter((r) => r.action === filters.action);
    if (filters.actor) rows = rows.filter((r) => r.actorId === filters.actor);
    if (filters.from) rows = rows.filter((r) => r.timestamp.slice(0, 10) >= filters.from);
    if (filters.to) rows = rows.filter((r) => r.timestamp.slice(0, 10) <= filters.to);
    return {
      items: structuredClone(rows),
      users: structuredClone(db.users.filter((u) => u.societyId === userSocietyId(user))),
    };
  },

  async listMembers() {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    if (!can(user, 'members:manage')) {
      throw new ForbiddenError('Only Society Admins can view and manage the member directory.');
    }
    return {
      items: structuredClone(db.users.filter((u) => u.societyId === userSocietyId(user))),
    };
  },

  async saveMember(payload) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    if (!can(user, 'members:manage')) {
      throw new ForbiddenError('Only Admins can manage society members.');
    }
    if (payload.id) {
      if (!VALID_MEMBER_GROUPS.has(String(payload.group || ''))) throw new ApiError(400, 'INVALID_ROLE', 'Select a valid member role.');
      const idx = db.users.findIndex((u) => u.id === payload.id && u.societyId === userSocietyId(user));
      if (idx === -1) throw new ApiError(404, 'NOT_FOUND', 'Member not found.');
      const prevGroup = db.users[idx].group;
      if (db.users[idx].id === user.id && ['Admin', 'SocietyAdmin'].includes(prevGroup) && !['Admin', 'SocietyAdmin'].includes(payload.group)) {
        const otherAdmins = db.users.filter((member) => member.societyId === userSocietyId(user) && member.id !== user.id && ['Admin', 'SocietyAdmin'].includes(member.group));
        if (otherAdmins.length === 0) throw new ApiError(409, 'LAST_ADMIN', 'Promote another society administrator before changing your own role.');
      }
      db.users[idx] = { ...db.users[idx], group: payload.group };
      pushAudit(db, {
        societyId: userSocietyId(user),
        actorId: user.id,
        resourceType: 'Member',
        resourceId: payload.id,
        action: 'MEMBER_ROLE_CHANGED',
        fromStatus: prevGroup,
        toStatus: payload.group,
        detail: `Changed ${db.users[idx].name} role from ${prevGroup} to ${payload.group}`,
      });
      writeDb(db);
      return structuredClone(db.users[idx]);
    }
    const memberValidation = validateMember({ name: payload.name, email: payload.email, group: payload.group });
    throwValidation(memberValidation.errors, 'Member details are incomplete.');
    const cleanEmail = String(payload.email).trim().toLowerCase();
    if (db.users.some((member) => member.societyId === userSocietyId(user) && String(member.email).toLowerCase() === cleanEmail)) {
      throw new ApiError(409, 'DUPLICATE_EMAIL', 'A member with this email address already exists in your society.');
    }
    const initials = String(payload.name || 'U')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('');
    const created = {
      id: uid('u'),
      societyId: userSocietyId(user),
      name: String(payload.name || '').trim(),
      email: cleanEmail,
      group: payload.group,
      societyRole: payload.societyRole || payload.group,
      avatarInitials: initials || 'HV',
    };
    db.users.push(created);
    pushAudit(db, {
      societyId: created.societyId,
      actorId: user.id,
      resourceType: 'Member',
      resourceId: created.id,
      action: 'MEMBER_ADDED',
      toStatus: created.group,
      detail: `Added member ${created.name} (${created.group})`,
    });
    writeDb(db);
    return structuredClone(created);
  },

  async listSecretReferences() {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    if (!can(user, 'secretRef:view')) {
      throw new ForbiddenError('Members cannot view Secret Manager references.');
    }
    const items = (db.secretReferences || []).filter((s) => s.societyId === userSocietyId(user));
    return { items: structuredClone(items) };
  },

  async saveSecretReference(payload) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    if (!can(user, 'secretRef:manage')) {
      throw new ForbiddenError('Only Outgoing Leads or Admins can register secret references.');
    }
    const label = String(payload.name || payload.identifier || '').trim();
    const validation = validateSecretReference({
      name: label,
      secretArn: payload.secretArn,
      purpose: payload.purpose,
      responsibleRole: payload.responsibleRole,
    });
    throwValidation(validation.errors, 'Secret reference details are incomplete.');
    const violations = scanFields({
      Identifier: label,
      Purpose: payload.purpose,
      ARN: payload.secretArn,
    });
    if (violations.length > 0) {
      throw new ApiError(422, 'SECRET_DETECTED', 'Do not paste actual secret values here—enter only the Secrets Manager ARN or identifier.');
    }
    const rot = Number(payload.rotationDays ?? payload.rotationReminderDays ?? 90);
    if (!Number.isInteger(rot) || rot < 7 || rot > 365) {
      throw new ApiError(400, 'INVALID_ROTATION', 'Rotation reminder must be between 7 and 365 days.');
    }
    const reviewed = payload.lastReviewedAt || payload.lastReviewedDate || new Date().toISOString().slice(0, 10);
    const item = {
      id: payload.id || uid('sref'),
      societyId: userSocietyId(user),
      name: label,
      identifier: label,
      secretArn: String(payload.secretArn || '').trim(),
      purpose: String(payload.purpose || '').trim(),
      responsibleRole: String(payload.responsibleRole || 'Treasurer').trim(),
      rotationDays: rot,
      rotationReminderDays: rot,
      lastReviewedAt: reviewed,
      lastReviewedDate: reviewed,
    };
    const idx = db.secretReferences.findIndex((s) => s.id === item.id && s.societyId === userSocietyId(user));
    if (payload.id && idx < 0) throw new ApiError(404, 'NOT_FOUND', 'Secret reference not found.');
    if (idx >= 0) db.secretReferences[idx] = item;
    else db.secretReferences.unshift(item);
    pushAudit(db, {
      societyId: item.societyId,
      actorId: user.id,
      resourceType: 'SecretReference',
      resourceId: item.id,
      action: 'SECRET_REFERENCE_SAVED',
      detail: `Registered non-secret ARN reference "${label}"`,
    });
    writeDb(db);
    return structuredClone(item);
  },

  // --- Local-only Demo Assistant (deterministic; never calls an external AI endpoint) ---
  async _postAi(endpoint, payload) {
    await delay();
    let result;
    switch (endpoint) {
      case '/api/assistant/summarize':
        result = {
          answer: buildExtractiveSummary(payload),
          citations: [],
          citationObjects: [],
          evidenceStatus: 'SUPPORTED',
          confidence: 'HIGH',
          suggestedActions: ['Review the priorities and confirm open tasks with the incoming officer.'],
        };
        break;
      case '/api/assistant/ask':
        result = answerFromChunks(payload.question, payload.chunks || []);
        break;
      case '/api/assistant/review':
        result = buildHandoverReview(payload);
        break;
      case '/api/assistant/checklist':
        result = buildGeneratedChecklist({ prompt: payload.prompt, chunks: payload.chunks || [] });
        break;
      case '/api/assistant/event-plan':
        result = buildEventPlan({ eventName: payload.eventName, chunks: payload.chunks || [] });
        break;
      case '/api/assistant/vendor-insights':
        result = buildVendorInsights(payload);
        break;
      case '/api/assistant/draft-message':
        result = buildVendorFollowUpDraft({
          vendor: payload.vendor,
          purpose: payload.goal,
          senderName: payload.senderName,
        });
        break;
      default:
        throw new ApiError(501, 'DEMO_FEATURE_UNAVAILABLE', 'This demo assistant workflow is not available.');
    }
    return {
      ...(typeof result === 'string' ? { answer: result } : result),
      generatedBy: 'local-demo-engine',
      demoMode: true,
    };
  },

  async summarizeHandover(handoverId) {
    const db = readDb();
    const user = requireUser(db);
    const ho = db.handovers.find((h) => h.id === handoverId);
    if (!ho) throw new ApiError(404, 'NOT_FOUND', 'Handover not found.');
    if (!can(user, 'ai:use', ho)) {
      throw new ForbiddenError('Not authorized to summarize this handover.');
    }
    const docs = db.documents.filter((d) => d.handoverId === handoverId && !d.flaggedSecret && !d.archived);
    const tasks = db.tasks.filter((t) => t.handoverId === handoverId);
    const vendors = db.vendors.filter((v) => (ho.linkedVendorIds || []).includes(v.id));
    const res = await this._postAi('/api/assistant/summarize', {
      handover: sanitizeHandover(ho),
      docs: structuredClone(docs),
      tasks: structuredClone(tasks),
      vendors: structuredClone(vendors),
    });
    const summary = { text: res.answer, generatedAt: new Date().toISOString() };
    ho.summary = summary;
    writeDb(db);
    return {
      ...res,
      summary,
      demoMode: true,
    };
  },

  async askMemory(question, handoverId = null, conversationId = null) {
    const cleanQuestion = String(question || '').trim();
    if (!cleanQuestion) throw new ApiError(400, 'QUESTION_REQUIRED', 'Enter a question for the Assistant.');
    if (cleanQuestion.length > 1000) throw new ApiError(400, 'QUESTION_TOO_LONG', 'Keep Assistant questions under 1,000 characters.');
    const db = readDb();
    const user = requireUser(db);
    let authorizedHandovers = db.handovers.filter((h) => can(user, 'handover:view', h));
    if (handoverId) {
      authorizedHandovers = authorizedHandovers.filter((h) => h.id === handoverId);
      if (authorizedHandovers.length === 0) {
        throw new ForbiddenError('Not authorized to query this handover.');
      }
    }
    const authorizedMemory = handoverId
      ? []
      : (db.memorySources || []).filter((m) => can(user, 'memory:view', m));
    const authorizedVendors = db.vendors.filter((v) => can(user, 'vendor:view', v));
    const chunks = buildSearchChunks({
      handovers: authorizedHandovers,
      docs: db.documents.filter((d) => !d.archived),
      vendors: authorizedVendors,
      memorySources: authorizedMemory,
    });
    const existingConv = conversationId
      ? (db.assistantConversations || []).find(
          (c) => c.id === conversationId && c.societyId === userSocietyId(user) &&
            (c.userId === user.id || user.group === 'Admin' || user.group === 'SocietyAdmin')
        )
      : null;
    if (conversationId && !existingConv) throw new ApiError(404, 'NOT_FOUND', 'Assistant conversation not found.');
    const history = existingConv ? existingConv.messages.slice(-6) : [];
    const res = await this._postAi('/api/assistant/ask', {
      question: cleanQuestion,
      history,
      chunks,
      handoverTitle: handoverId ? authorizedHandovers[0]?.title : null,
    });
    const citationMeta = (res.citationObjects || []).map((c) => ({
      id: c.sourceId,
      handoverId: c.handoverId || null,
      memoryId: c.memoryId || null,
      label: c.title,
      section: c.section,
      academicYear: c.academicYear,
    }));
    const convId = saveConversationTurn(db, user, 'ask', cleanQuestion, cleanQuestion, res, conversationId);
    return { ...res, citationMeta, conversationId: convId, demoMode: true };
  },

  async assistantAsk({ question, handoverId = null, conversationId = null }) {
    return this.askMemory(question, handoverId, conversationId);
  },

  async assistantHandoverReview(handoverId) {
    const db = readDb();
    const user = requireUser(db);
    const ho = db.handovers.find((h) => h.id === handoverId);
    if (!ho || !can(user, 'ai:use', ho)) {
      throw new ForbiddenError('Cannot review this handover.');
    }
    const docs = db.documents.filter((d) => d.handoverId === handoverId && !d.archived);
    const tasks = db.tasks.filter((t) => t.handoverId === handoverId);
    const vendors = db.vendors.filter((v) => (ho.linkedVendorIds || []).includes(v.id));
    const res = await this._postAi('/api/assistant/review', {
      handover: sanitizeHandover(ho),
      docs: structuredClone(docs),
      tasks: structuredClone(tasks),
      vendors: structuredClone(vendors),
    });
    const convId = saveConversationTurn(
      db,
      user,
      'handover-review',
      `Review: ${ho.title}`,
      `Inspect handover draft "${ho.title}" for missing sections`,
      res
    );
    return { ...res, conversationId: convId, demoMode: true };
  },

  async assistantGenerateChecklist({
    prompt = '',
    role = 'Officer',
    event = 'Annual Operations',
    academicYear = '2026-27',
    handoverId = null,
  }) {
    const db = readDb();
    const user = requireUser(db);
    const queryPrompt = prompt || `${role} ${event} checklist`;
    const authorizedHandovers = db.handovers.filter((h) => can(user, 'handover:view', h));
    const authorizedMemory = (db.memorySources || []).filter((m) => can(user, 'memory:view', m));
    const chunks = buildSearchChunks({
      handovers: authorizedHandovers,
      docs: db.documents.filter((d) => !d.archived),
      vendors: db.vendors.filter((v) => can(user, 'vendor:view', v)),
      memorySources: authorizedMemory,
    });
    const res = await this._postAi('/api/assistant/checklist', {
      role,
      event,
      academicYear,
      prompt: queryPrompt,
      chunks,
    });
    res.title = res.title || `${role} — ${event} Checklist`;
    res.role = res.role || role;
    res.event = res.event || event;
    res.items = (res.items || []).map((it) => ({ ...it, citation: it.citation || it.evidenceRef || null }));
    const convId = saveConversationTurn(db, user, 'generate-checklist', `Checklist: ${queryPrompt}`, queryPrompt, res);
    return { ...res, handoverId, conversationId: convId, demoMode: true };
  },

  async assistantEventPlan({ eventName, academicYear = '2026-27', constraints = '' }) {
    const db = readDb();
    const user = requireUser(db);
    const chunks = buildSearchChunks({
      handovers: db.handovers.filter((h) => can(user, 'handover:view', h)),
      docs: db.documents.filter((d) => !d.archived),
      vendors: db.vendors.filter((v) => can(user, 'vendor:view', v)),
      memorySources: (db.memorySources || []).filter((m) => can(user, 'memory:view', m)),
    });
    const res = await this._postAi('/api/assistant/event-plan', {
      eventName,
      academicYear,
      constraints,
      chunks,
    });
    const convId = saveConversationTurn(db, user, 'event-plan', `Event Plan: ${eventName}`, `Prepare event plan for ${eventName}`, res);
    return { ...res, conversationId: convId, demoMode: true };
  },

  async assistantVendorInsights({ query = '' } = {}) {
    const db = readDb();
    const user = requireUser(db);
    const vendors = db.vendors.filter((v) => can(user, 'vendor:view', v));
    const interactions = (db.vendorInteractions || []).filter((i) => i.societyId === userSocietyId(user));
    const res = await this._postAi('/api/assistant/vendor-insights', {
      query,
      vendors: structuredClone(vendors),
      interactions: structuredClone(interactions),
    });
    const convId = saveConversationTurn(db, user, 'vendor-insights', `Vendors: ${query || 'Insights'}`, query || 'Summarize vendor history', res);
    return { ...res, conversationId: convId, demoMode: true };
  },

  async assistantDraftMessage({ vendorId, purpose = '', goal = '' }) {
    const db = readDb();
    const user = requireUser(db);
    const vendor = db.vendors.find((v) => v.id === vendorId && can(user, 'vendor:view', v));
    if (!vendor) throw new ApiError(404, 'NOT_FOUND', 'Vendor not found.');
    const outreachGoal = purpose || goal || 'Upcoming Collaboration';
    const interactions = (db.vendorInteractions || []).filter((i) => i.vendorId === vendorId);
    const res = await this._postAi('/api/assistant/draft-message', {
      vendor: structuredClone(vendor),
      interactions: structuredClone(interactions),
      goal: outreachGoal,
      senderName: user.name,
    });
    const convId = saveConversationTurn(
      db,
      user,
      'draft-message',
      `Draft for ${vendor.name}`,
      `Draft follow-up for ${vendor.name}: ${outreachGoal}`,
      res
    );
    return { ...res, conversationId: convId, demoMode: true };
  },

  async assistantFeedback({ conversationId, rating, comment = '' } = {}) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    if (!['useful', 'inaccurate'].includes(rating)) {
      throw new ApiError(400, 'INVALID_FEEDBACK', 'Choose either Useful or Inaccurate feedback.');
    }
    const conversation = (db.assistantConversations || []).find(
      (item) => item.id === conversationId && item.societyId === userSocietyId(user)
    );
    if (!conversation || (conversation.userId !== user.id && !['Admin', 'SocietyAdmin'].includes(user.group))) {
      throw new ApiError(404, 'NOT_FOUND', 'Assistant conversation not found.');
    }
    const fb = {
      id: uid('fb'),
      societyId: userSocietyId(user),
      userId: user.id,
      conversationId,
      rating,
      comment: String(comment || '').trim().slice(0, 1000),
      timestamp: new Date().toISOString(),
    };
    db.assistantFeedback.unshift(fb);
    writeDb(db);
    return { ok: true, feedback: fb };
  },

  async listAssistantConversations() {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const items = (db.assistantConversations || []).filter(
      (c) => c.societyId === userSocietyId(user) && (c.userId === user.id || user.group === 'Admin' || user.group === 'SocietyAdmin')
    );
    return { items: structuredClone(items) };
  },

  async getAssistantConversation(id) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const conv = (db.assistantConversations || []).find(
      (c) =>
        c.id === id &&
        c.societyId === userSocietyId(user) &&
        (c.userId === user.id || user.group === 'Admin' || user.group === 'SocietyAdmin')
    );
    if (!conv) throw new ApiError(404, 'NOT_FOUND', 'Conversation not found.');
    return structuredClone(conv);
  },

  async deleteAssistantConversation(id) {
    await delay();
    const db = readDb();
    const user = requireUser(db);
    const idx = (db.assistantConversations || []).findIndex(
      (c) => c.id === id && c.societyId === userSocietyId(user)
    );
    if (idx === -1) throw new ApiError(404, 'NOT_FOUND', 'Conversation not found.');
    const conv = db.assistantConversations[idx];
    if (conv.userId !== user.id && user.group !== 'Admin' && user.group !== 'SocietyAdmin') {
      throw new ForbiddenError('Cannot delete another user conversation.');
    }
    db.assistantConversations.splice(idx, 1);
    writeDb(db);
    return { ok: true };
  },

  async resetDemoData() {
    await delay();
    const fresh = createSeedData();
    const current = readDb();
    fresh.sessionUserId = current.sessionUserId;
    writeDb(fresh);
    try {
      await clearAllBlobs();
    } catch (_err) {
      // Ignore
    }
    return { ok: true };
  },
};
