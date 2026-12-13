import { Amplify } from 'aws-amplify';
import { confirmSignIn, fetchAuthSession, signIn, signOut } from 'aws-amplify/auth';
import { CONFIG } from '../config.js';
import { ApiError } from './errors.js';

let configured = false;

/** Configure the bundled AWS Amplify SDK to use Amazon Cognito. */
function getAmplify() {
  const missing = [];
  if (!CONFIG.COGNITO_USER_POOL_ID) missing.push('COGNITO_USER_POOL_ID');
  if (!CONFIG.COGNITO_CLIENT_ID) missing.push('COGNITO_CLIENT_ID');
  if (!CONFIG.API_BASE_URL) missing.push('API_BASE_URL');
  if (missing.length) {
    throw new Error(`AWS deployment configuration is incomplete: ${missing.join(', ')}. Update frontend/js/config.js.`);
  }
  if (!configured) {
    Amplify.configure({
      Auth: {
        Cognito: {
          userPoolId: CONFIG.COGNITO_USER_POOL_ID,
          userPoolClientId: CONFIG.COGNITO_CLIENT_ID,
        },
      },
    });
    configured = true;
  }
  return Amplify;
}

async function getIdToken() {
  getAmplify();
  const session = await fetchAuthSession();
  const token = session?.tokens?.idToken?.toString();
  if (!token) throw new ApiError(401, 'UNAUTHORIZED', 'Your session has expired.');
  return { token, claims: session.tokens.idToken.payload || {} };
}

async function request(path, options = {}) {
  const { token } = await getIdToken();
  const controller = new AbortController();
  const timeoutMs = path.startsWith('/assistant/') ? 28000 : 15000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${CONFIG.API_BASE_URL.replace(/\/$/, '')}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new ApiError(
        res.status,
        data.error || 'API_ERROR',
        data.message || `Request failed (${res.status})`,
        data
      );
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new ApiError(504, 'TIMEOUT', 'Request timed out. Please retry the operation.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export const awsApi = {
  async login({ email, password }) {
    getAmplify();
    const result = await signIn({ username: email.trim(), password });
    if (result?.nextStep?.signInStep === 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED') {
      return { requiresNewPassword: true };
    }
    if (!result?.isSignedIn) {
      throw new ApiError(401, 'SIGN_IN_INCOMPLETE', 'Sign-in requires an additional verification step.');
    }
    return this.getSession();
  },

  async completeNewPassword(newPassword) {
    getAmplify();
    await confirmSignIn({ challengeResponse: newPassword });
    return this.getSession();
  },

  async logout() {
    getAmplify();
    await signOut();
    return { ok: true };
  },

  async getSession() {
    try {
      const { claims } = await getIdToken();
      const rawGroups = claims['cognito:groups'] || [];
      const groups = Array.isArray(rawGroups) ? rawGroups : [String(rawGroups)];
      const priority = ['Admin', 'SocietyAdmin', 'OutgoingLead', 'IncomingLead', 'FacultyAdvisor', 'Member'];
      const group = priority.find((candidate) => groups.includes(candidate)) || 'Member';
      const name = String(claims.name || claims.email || 'Member');
      return {
        id: String(claims.sub),
        societyId: String(claims['custom:societyId'] || ''),
        name,
        email: String(claims.email || ''),
        group,
        societyRole: group,
        avatarInitials: name
          .split(/\s+/)
          .slice(0, 2)
          .map((s) => s[0]?.toUpperCase() || '')
          .join(''),
      };
    } catch (_err) {
      return null;
    }
  },

  getMe: () => request('/me'),

  listHandovers: () => request('/handovers'),
  getHandover: (id) => request(`/handovers/${encodeURIComponent(id)}`),
  getHandoverHistory: (id) => request(`/handovers/${encodeURIComponent(id)}/history`),
  getHandoverSummary: (id) => request(`/handovers/${encodeURIComponent(id)}/summary`),
  createHandover: (payload) =>
    request('/handovers', { method: 'POST', body: JSON.stringify(payload) }),
  updateHandover: (id, payload) =>
    request(`/handovers/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteHandover: (id) =>
    request(`/handovers/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  transitionHandover: (id, toStatus, message = '') =>
    request(`/handovers/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ to: toStatus, message }),
    }),

  async uploadDocument(handoverId, { file, category, extractedText }) {
    const presign = await request('/uploads/presign', {
      method: 'POST',
      body: JSON.stringify({
        handoverId,
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        size: file.size || 0,
        category,
      }),
    });
    const docId = presign?.document?.id;
    if (!presign?.uploadUrl || !docId) {
      throw new ApiError(502, 'INVALID_UPLOAD_RESPONSE', 'The server did not return a valid upload URL.');
    }

    try {
      const putRes = await fetch(presign.uploadUrl, {
        method: 'PUT',
        headers: presign.uploadHeaders || { 'Content-Type': file.type || 'application/octet-stream' },
        body: file,
      });
      if (!putRes.ok) {
        throw new ApiError(putRes.status, 'S3_UPLOAD_FAILED', 'S3 rejected the document upload. Check the file and try again.');
      }
      return await request('/uploads/complete', {
        method: 'POST',
        body: JSON.stringify({
          handoverId,
          docId,
          extractedText: typeof extractedText === 'string' && extractedText.trim()
            ? extractedText.slice(0, 200000)
            : null,
        }),
      });
    } catch (error) {
      // Remove the pending DynamoDB item and any partially uploaded S3 object.
      await this.deleteDocument(handoverId, docId).catch(() => {});
      throw error;
    }
  },

  getDocumentText: (handoverId, docId) =>
    request(`/handovers/${encodeURIComponent(handoverId)}/documents/${encodeURIComponent(docId)}/text`),
  getDocumentDownloadUrl: (handoverId, docId) =>
    request(`/handovers/${encodeURIComponent(handoverId)}/documents/${encodeURIComponent(docId)}/download`),
  deleteDocument: (handoverId, docId) =>
    request(`/handovers/${encodeURIComponent(handoverId)}/documents/${encodeURIComponent(docId)}`, {
      method: 'DELETE',
    }),

  listMemorySources: (filters = {}) => {
    const qs = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== 'all') qs.set(k, String(v));
    });
    return request(`/memory/sources?${qs.toString()}`);
  },
  saveMemorySource: (payload) =>
    request(payload.id ? `/memory/sources/${encodeURIComponent(payload.id)}` : '/memory/sources', {
      method: payload.id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }),
  archiveMemorySource: (id) =>
    request(`/memory/sources/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listVendors: () => request('/vendors'),
  saveVendor: (payload) =>
    request(payload.id ? `/vendors/${encodeURIComponent(payload.id)}` : '/vendors', {
      method: payload.id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }),
  deleteVendor: (id) => request(`/vendors/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listVendorHistory: (vendorId) => request(`/vendors/${encodeURIComponent(vendorId)}/history`),
  addVendorInteraction: (vendorId, payload) =>
    request(`/vendors/${encodeURIComponent(vendorId)}/interactions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logVendorInteraction: (vendorId, payload) =>
    request(`/vendors/${encodeURIComponent(vendorId)}/interactions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  linkVendor: (handoverId, vendorId) =>
    request(`/handovers/${encodeURIComponent(handoverId)}/vendors/${encodeURIComponent(vendorId)}`, {
      method: 'POST',
    }),
  unlinkVendor: (handoverId, vendorId) =>
    request(`/handovers/${encodeURIComponent(handoverId)}/vendors/${encodeURIComponent(vendorId)}`, {
      method: 'DELETE',
    }),

  listChecklists: () => request('/checklists'),
  listChecklistTemplates: () => request('/checklists/templates'),
  saveChecklist: (payload) =>
    request('/checklists', { method: 'POST', body: JSON.stringify(payload) }),
  createChecklistFromTemplate: (payload) =>
    request('/checklists/from-template', { method: 'POST', body: JSON.stringify(payload) }),
  saveChecklistTemplate: (payload) =>
    request(payload.id ? `/checklists/templates/${encodeURIComponent(payload.id)}` : '/checklists/templates', {
      method: payload.id ? 'PATCH' : 'POST',
      body: JSON.stringify(payload),
    }),

  listTasks: () => request('/tasks'),
  saveTask: (payload) =>
    request(payload.id ? `/tasks/${encodeURIComponent(payload.id)}` : '/tasks', {
      method: payload.id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }),
  updateTaskStatus: (taskId, status) =>
    request(`/tasks/${encodeURIComponent(taskId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  listAudit: (filters = {}) => {
    const qs = new URLSearchParams();
    if (filters.action) qs.set('action', filters.action);
    if (filters.actor) qs.set('actor', filters.actor);
    if (filters.from) qs.set('from', filters.from);
    if (filters.to) qs.set('to', filters.to);
    return request(`/audit?${qs.toString()}`);
  },

  listMembers: () => request('/members'),
  saveMember: (payload) =>
    request(payload.id ? `/members/${encodeURIComponent(payload.id)}/role` : '/members/invitations', {
      method: payload.id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }),

  listSecretReferences: () => request('/secret-references'),
  saveSecretReference: (payload) =>
    request(payload.id ? `/secret-references/${encodeURIComponent(payload.id)}` : '/secret-references', {
      method: payload.id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }),

  summarizeHandover: (handoverId) =>
    request('/assistant/summarise', { method: 'POST', body: JSON.stringify({ handoverId }) }),
  askMemory: (question, handoverId = null, conversationId = null) =>
    request('/assistant/ask', { method: 'POST', body: JSON.stringify({ question, handoverId, conversationId }) }),
  assistantAsk: ({ question, handoverId = null, conversationId = null }) =>
    request('/assistant/ask', { method: 'POST', body: JSON.stringify({ question, handoverId, conversationId }) }),
  assistantHandoverReview: (handoverId) =>
    request('/assistant/handover-review', { method: 'POST', body: JSON.stringify({ handoverId }) }),
  assistantGenerateChecklist: (payload) =>
    request('/assistant/generate-checklist', { method: 'POST', body: JSON.stringify(payload) }),
  assistantEventPlan: (payload) =>
    request('/assistant/event-plan', { method: 'POST', body: JSON.stringify(payload) }),
  assistantVendorInsights: (payload = {}) =>
    request('/assistant/vendor-insights', { method: 'POST', body: JSON.stringify(payload) }),
  assistantDraftMessage: (payload) =>
    request('/assistant/draft-message', { method: 'POST', body: JSON.stringify(payload) }),
  assistantFeedback: (payload) =>
    request('/assistant/feedback', { method: 'POST', body: JSON.stringify(payload) }),
  listAssistantConversations: () => request('/assistant/conversations'),
  getAssistantConversation: (id) =>
    request(`/assistant/conversations/${encodeURIComponent(id)}`),
  deleteAssistantConversation: (id) =>
    request(`/assistant/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' }),

};
