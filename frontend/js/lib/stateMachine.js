import { scanHandoverPayload } from './secretScanner.js';

/**
 * Handover lifecycle state machine (mirrored in backend/src/lib/state_machine.py).
 */
export const ALLOWED_TRANSITIONS = {
  draft: ['sent'],
  sent: ['received', 'draft'],
  received: ['accepted', 'draft'],
  accepted: [],
};

function isAdmin(group) {
  return group === 'Admin' || group === 'SocietyAdmin';
}

/**
 * Check if a user can transition a handover to a target status.
 * @param {{ id: string, group: string }} user
 * @param {any} handover
 * @param {string} toStatus
 * @returns {{ allowed: boolean, reason?: string }}
 */
export function canTransition(user, handover, toStatus) {
  if (!user || !handover) return { allowed: false, reason: 'Missing user or handover.' };
  if (handover.locked) return { allowed: false, reason: 'Handover is locked in vault.' };

  const current = handover.status;
  const nextList = ALLOWED_TRANSITIONS[current] || [];
  if (!nextList.includes(toStatus)) {
    return { allowed: false, reason: `Transition from ${current} to ${toStatus} is not allowed.` };
  }

  if (current === 'draft' && toStatus === 'sent') {
    const ok =
      isAdmin(user.group) ||
      (user.group === 'OutgoingLead' && handover.fromUserId === user.id);
    return ok
      ? { allowed: true }
      : { allowed: false, reason: 'Only the authoring Outgoing Lead or Admin can send a draft.' };
  }

  if (current === 'sent' && toStatus === 'received') {
    return handover.toUserId === user.id
      ? { allowed: true }
      : { allowed: false, reason: 'Only the designated recipient can mark a handover received.' };
  }

  if (current === 'received' && toStatus === 'accepted') {
    return handover.toUserId === user.id
      ? { allowed: true }
      : { allowed: false, reason: 'Only the designated recipient can accept this handover.' };
  }

  if (current === 'sent' && toStatus === 'draft') {
    return handover.fromUserId === user.id
      ? { allowed: true }
      : { allowed: false, reason: 'Only the author can recall a sent handover before it is received.' };
  }

  if (current === 'received' && toStatus === 'draft') {
    return isAdmin(user.group) || handover.toUserId === user.id
      ? { allowed: true }
      : { allowed: false, reason: 'Only the designated recipient or Admin can request clarification.' };
  }

  return { allowed: false, reason: 'Unauthorized transition.' };
}

/**
 * Validate completeness & Zero-Secret rules before transitioning draft -> sent.
 * @param {any} handover
 * @param {Array<any>} docs
 * @returns {{ valid: boolean, items: Array<{ label: string, passed: boolean }> }}
 */
export function validateSendRequirements(handover, docs = []) {
  const hasTitle = Boolean(handover?.title && handover.title.trim().length > 0);
  const hasRecipient = Boolean(handover?.toUserId && handover.toUserId.trim().length > 0);
  const hasDocOrLesson =
    (Array.isArray(docs) && docs.length > 0) ||
    (Array.isArray(handover?.lessons) && handover.lessons.length > 0);

  const payloadViolations = scanHandoverPayload(handover || {});
  const docViolations = (docs || []).filter((d) => d.flaggedSecret);
  const noSecrets = payloadViolations.length === 0 && docViolations.length === 0;

  const items = [
    { label: 'Handover title is provided', passed: hasTitle },
    { label: 'Incoming recipient is assigned', passed: hasRecipient },
    { label: 'At least 1 document or 1 lesson learned is attached', passed: hasDocOrLesson },
    { label: 'No secret-scan violations in text or documents', passed: noSecrets },
  ];

  return {
    valid: items.every((item) => item.passed),
    items,
  };
}
