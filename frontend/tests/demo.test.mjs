import test from 'node:test';
import assert from 'node:assert/strict';

const memory = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem(key) { return memory.has(key) ? memory.get(key) : null; },
    setItem(key, value) { memory.set(key, String(value)); },
    removeItem(key) { memory.delete(key); },
    clear() { memory.clear(); },
  },
});

const { createSeedData } = await import('../js/data/seed.js');
const { demoApi } = await import('../js/api/demoApi.js');

test('demo seed includes realistic society and all six role profiles', () => {
  const seed = createSeedData();
  assert.equal(seed.societies.length, 2);
  assert.equal(seed.users.length, 6);
  assert.ok(seed.handovers.length >= 5);
  assert.ok(seed.vendors.length >= 8);
  assert.ok(seed.checklistTemplates.length >= 1);
  assert.ok(seed.memorySources.length >= 1);
});

test('demo sign-in, role-filtered data, and sign-out work without AWS', async () => {
  const user = await demoApi.login({ email: 'aarav.mehta@campus.edu', password: 'demo-pass' });
  assert.equal(user.group, 'Admin');
  assert.equal((await demoApi.getSession()).id, user.id);

  const handovers = await demoApi.listHandovers();
  assert.ok(Array.isArray(handovers.items));
  assert.ok(handovers.items.length > 0);

  const me = await demoApi.getMe();
  assert.equal(me.user.id, user.id);
  assert.ok(me.society);

  await demoApi.logout();
  assert.equal(await demoApi.getSession(), null);
});

test('demo roles enforce permissions and isolate restricted modules', async () => {
  await demoApi.login({ email: 'ananya.iyer@campus.edu', password: 'demo-pass' });
  await assert.rejects(
    demoApi.listSecretReferences(),
    (error) => error.status === 403
  );
  await assert.rejects(
    demoApi.listAudit(),
    (error) => error.status === 403
  );
  await assert.rejects(
    demoApi.listMembers(),
    (error) => error.status === 403
  );
  await demoApi.logout();
});

test('all demo assistant workflows are local, deterministic, and visibly marked', async () => {
  await demoApi.login({ email: 'aarav.mehta@campus.edu', password: 'demo-pass' });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('External network access is forbidden in demo tests.'); };
  try {
    const handovers = await demoApi.listHandovers();
    const handoverId = handovers.items[0].id;
    const vendors = await demoApi.listVendors();
    const vendorId = vendors.items[0].id;

    const results = await Promise.all([
      demoApi.assistantAsk({ question: 'venue booking and auditorium' }),
      demoApi.summarizeHandover(handoverId),
      demoApi.assistantHandoverReview(handoverId),
      demoApi.assistantGenerateChecklist({ prompt: 'venue auditorium booking sponsor', role: 'Events Coordinator', event: 'TechFest' }),
      demoApi.assistantEventPlan({ eventName: 'TechFest', constraints: 'Budget-conscious campus event' }),
      demoApi.assistantVendorInsights({ query: 'sound sponsor' }),
      demoApi.assistantDraftMessage({ vendorId, purpose: 'Annual Fest sponsor renewal' }),
    ]);

    for (const result of results) {
      assert.equal(result.demoMode, true);
      assert.equal(result.generatedBy, 'local-demo-engine');
      assert.ok((result.answer || result.summary?.text || '').length > 0);
    }
    assert.ok(Array.isArray(results[3].items));
    assert.ok(results[3].items.length > 0);
  } finally {
    globalThis.fetch = originalFetch;
    await demoApi.logout();
  }
});

test('demo reset restores sample data and is isolated under a demo-only storage key', async () => {
  const user = await demoApi.login({ email: 'aarav.mehta@campus.edu', password: 'demo-pass' });
  const STORAGE_KEY = 'hv:demo:v2:db';
  const parsed = JSON.parse(memory.get(STORAGE_KEY));
  parsed.vendors = [];
  memory.set(STORAGE_KEY, JSON.stringify(parsed));

  await demoApi.resetDemoData();
  const restored = JSON.parse(memory.get(STORAGE_KEY));
  assert.ok(restored.vendors.length >= 8);
  assert.equal(restored.sessionUserId, user.id);
  assert.ok(!memory.has('hv:v1:db'));
  await demoApi.logout();
});

// Minimal deterministic IndexedDB test double for the upload lifecycle. The
// application still uses real IndexedDB in browsers; this only gives Node tests
// Blob persistence without adding a third-party dependency.
function installFakeIndexedDB() {
  const stores = new Map();
  const db = {
    objectStoreNames: { contains: (name) => stores.has(name) },
    createObjectStore(name) { stores.set(name, new Map()); },
    close() {},
    transaction(storeName) {
      const tx = { error: null };
      const data = stores.get(storeName);
      tx.objectStore = () => ({
        put(value, key) {
          data.set(key, value);
          queueMicrotask(() => tx.oncomplete?.());
        },
        get(key) {
          const req = {};
          queueMicrotask(() => {
            req.result = data.get(key);
            req.onsuccess?.();
            tx.oncomplete?.();
          });
          return req;
        },
        delete(key) {
          data.delete(key);
          queueMicrotask(() => tx.oncomplete?.());
        },
        clear() {
          data.clear();
          queueMicrotask(() => tx.oncomplete?.());
        },
      });
      return tx;
    },
  };

  globalThis.indexedDB = {
    open(_name, _version) {
      const req = {};
      queueMicrotask(() => {
        req.result = db;
        if (!stores.has('files')) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}

installFakeIndexedDB();
const { getBlob } = await import('../js/lib/idb.js');

function namedBlob(name, text, type = 'text/plain') {
  const blob = new Blob([text], { type });
  Object.defineProperty(blob, 'name', { value: name });
  return blob;
}

test('demo document upload stores the original file, indexes clean text, downloads, and archives', async () => {
  const user = await demoApi.login({ email: 'aarav.mehta@campus.edu', password: 'demo-pass' });
  try {
    const handover = await demoApi.createHandover({
      title: 'Upload lifecycle test',
      societyRole: 'Treasurer',
      toUserId: 'u-in-1',
      description: 'Test the complete document upload and download lifecycle.',
      roleNotes: 'Use this test handover to validate local file storage and retrieval.',
    });
    const file = namedBlob('venue-notes.txt', 'Venue booking is coordinated by the Central Auditorium Office.');
    const saved = await demoApi.uploadDocument(handover.id, {
      file,
      category: 'SOP',
      extractedText: await file.text(),
    });

    assert.equal(saved.aiIndexed, true);
    assert.equal(saved.flaggedSecret, false);
    assert.equal(saved.storageType, 'indexeddb');
    assert.equal((await getBlob(saved.id)).size, file.size);
    assert.match((await demoApi.getDocumentText(handover.id, saved.id)).text, /Central Auditorium Office/);

    const assistantAnswer = await demoApi.assistantAsk({ question: 'Who coordinated venue booking for the Central Auditorium?' });
    assert.equal(assistantAnswer.evidenceStatus, 'SUPPORTED');
    assert.ok(assistantAnswer.citations.some((citation) => citation.includes('venue-notes.txt')));

    const download = await demoApi.getDocumentDownloadUrl(handover.id, saved.id);
    const downloadedText = await (await fetch(download.url)).text();
    assert.match(downloadedText, /Central Auditorium Office/);
    URL.revokeObjectURL(download.url);

    await demoApi.deleteDocument(handover.id, saved.id);
    assert.equal(await getBlob(saved.id), null);
    const afterDelete = await demoApi.getHandover(handover.id);
    assert.equal(afterDelete.documents.some((doc) => doc.id === saved.id), false);
  } finally {
    await demoApi.logout();
  }
});

test('demo upload blocks unsupported files and excludes secret or empty text from Assistant indexing', async () => {
  await demoApi.login({ email: 'aarav.mehta@campus.edu', password: 'demo-pass' });
  try {
    const handover = await demoApi.createHandover({
      title: 'Upload validation test',
      societyRole: 'Treasurer',
      toUserId: 'u-in-1',
      description: 'Test file validation and secret exclusion.',
    });

    await assert.rejects(
      demoApi.uploadDocument(handover.id, { file: namedBlob('payload.exe', 'not allowed') }),
      (error) => error.status === 400 && error.code === 'INVALID_FILE'
    );

    const secretText = 'password=not-a-real-password-for-test';
    const secret = namedBlob('credential-note.txt', secretText);
    const flagged = await demoApi.uploadDocument(handover.id, {
      file: secret,
      category: 'Other',
      extractedText: secretText,
    });
    assert.equal(flagged.flaggedSecret, true);
    assert.equal(flagged.aiIndexed, false);

    const empty = namedBlob('empty-notes.txt', '');
    const emptySaved = await demoApi.uploadDocument(handover.id, {
      file: empty,
      extractedText: '',
    });
    assert.equal(emptySaved.aiIndexed, false);
    assert.equal(emptySaved.extractedText, null);
  } finally {
    await demoApi.logout();
  }
});

test('demo Assistant refuses empty or oversized questions and keeps feedback tied to an owned conversation', async () => {
  const admin = await demoApi.login({ email: 'aarav.mehta@campus.edu', password: 'demo-pass' });
  try {
    await assert.rejects(demoApi.assistantAsk({ question: '   ' }), (error) => error.status === 400);
    await assert.rejects(demoApi.assistantAsk({ question: 'x'.repeat(1001) }), (error) => error.status === 400);

    const answer = await demoApi.assistantAsk({ question: 'Who handled venue booking and auditorium setup?' });
    assert.equal(answer.demoMode, true);
    assert.ok(answer.citations.length > 0);
    assert.equal(answer.evidenceStatus, 'SUPPORTED');
    await demoApi.assistantFeedback({ conversationId: answer.conversationId, rating: 'useful' });
    await assert.rejects(
      demoApi.assistantFeedback({ conversationId: answer.conversationId, rating: 'maybe' }),
      (error) => error.status === 400
    );

    await demoApi.logout();
    await demoApi.login({ email: 'ananya.iyer@campus.edu', password: 'demo-pass' });
    await assert.rejects(
      demoApi.getAssistantConversation(answer.conversationId),
      (error) => error.status === 404
    );
    await assert.rejects(
      demoApi.assistantFeedback({ conversationId: answer.conversationId, rating: 'useful' }),
      (error) => error.status === 404
    );
  } finally {
    await demoApi.logout();
  }
});


test('demo records validate required fields, role values, task state and tenant ownership', async () => {
  const admin = await demoApi.login({ email: 'aarav.mehta@campus.edu', password: 'demo-pass' });
  try {
    await assert.rejects(
      demoApi.saveVendor({ name: 'Incomplete Contact', type: 'Vendor', contactPerson: '', email: 'bad', phone: '1' }),
      (error) => error.code === 'VALIDATION_FAILED'
    );
    const vendor = await demoApi.saveVendor({
      name: 'Test AV Services', type: 'Vendor', contactPerson: 'Sam Test',
      email: 'sam@example.edu', phone: '+91 98765 43210', notes: 'Sample test contact',
    });
    assert.equal(vendor.societyId, admin.societyId);

    await assert.rejects(
      demoApi.saveMember({ name: 'Duplicate', email: admin.email, group: 'Member' }),
      (error) => error.code === 'DUPLICATE_EMAIL'
    );
    await assert.rejects(
      demoApi.saveMember({ name: 'Bad Role', email: 'badrole@example.edu', group: 'Root' }),
      (error) => error.code === 'VALIDATION_FAILED'
    );

    const checklist = await demoApi.saveChecklist({ title: 'API validation checklist' });
    const task = await demoApi.saveTask({
      checklistId: checklist.id,
      title: 'Confirm event safety plan',
      description: 'Verify emergency contact list and access route.',
      assigneeId: admin.id,
      priority: 'high',
    });
    await assert.rejects(
      demoApi.updateTaskStatus(task.id, 'finished'),
      (error) => error.code === 'INVALID_STATUS'
    );
    const updated = await demoApi.updateTaskStatus(task.id, 'in_progress');
    assert.equal(updated.status, 'in_progress');

    await assert.rejects(
      demoApi.saveSecretReference({
        name: 'Bad ARN', secretArn: 'arn:aws:secretsmanager:not-an-arn',
        purpose: 'Validation only', responsibleRole: 'Treasurer', rotationDays: 90,
      }),
      (error) => error.code === 'VALIDATION_FAILED'
    );
  } finally {
    await demoApi.logout();
  }
});


test('demo downloads seeded examples but reports a missing uploaded binary honestly', async () => {
  await demoApi.login({ email: 'aarav.mehta@campus.edu', password: 'demo-pass' });
  try {
    const seeded = await demoApi.getDocumentDownloadUrl('ho-stage-ops-2026', 'doc-3');
    const seededText = await (await fetch(seeded.url)).text();
    assert.match(seededText, /Venue Booking Process/);
    URL.revokeObjectURL(seeded.url);

    const handover = await demoApi.createHandover({
      title: 'Missing file test', societyRole: 'Treasurer', toUserId: 'u-in-1',
      description: 'Verify that missing uploaded binaries are reported as missing.',
    });
    const file = namedBlob('missing-original.txt', 'Original file content.');
    const saved = await demoApi.uploadDocument(handover.id, { file, extractedText: await file.text() });
    // Simulate a browser clearing its IndexedDB blob while metadata remains.
    const { deleteBlob } = await import('../js/lib/idb.js');
    await deleteBlob(saved.id);
    await assert.rejects(
      demoApi.getDocumentDownloadUrl(handover.id, saved.id),
      (error) => error.code === 'DEMO_FILE_MISSING'
    );
  } finally {
    await demoApi.logout();
  }
});
