/**
 * Zero-Secret Policy scanner (mirrored in backend/src/lib/secret_scanner.py).
 * Never echoes matched secret values; returns field name and violation type only.
 */

export const SECRET_WARNING_MESSAGE =
  'Secrets must never be stored here. Use a dedicated secrets manager.';

/** @type {Array<{ type: string, regex: RegExp }>} */
const PATTERNS = [
  {
    type: 'Credential assignment (password/pin/secret/token/api key)',
    regex: /\b(?:password|passwd|pwd|pin|secret|api[_\s-]?key|token)\s*[:=]\s*[^\s,;]{2,}/i,
  },
  {
    type: 'AWS Access Key ID',
    regex: /\bAKIA[0-9A-Z]{16}\b/,
  },
  {
    type: 'API key prefix (sk- / AIza)',
    regex: /\b(?:sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,})\b/,
  },
  {
    type: '16-digit card-like number',
    regex: /\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/,
  },
  {
    type: 'Banking or ATM PIN',
    regex: /(?:\b(?:bank|atm)\b[^.\n]{0,40}\b\d{4,6}\b|\b\d{4,6}\b[^.\n]{0,40}\b(?:bank|atm)\b)/i,
  },
  {
    type: 'Private key block header',
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  },
];

/**
 * Scan a single string and return matched secret types (without echoing secrets).
 * @param {string} text
 * @returns {string[]}
 */
export function scanText(text) {
  if (!text || typeof text !== 'string') return [];
  const matches = [];
  for (const rule of PATTERNS) {
    if (rule.regex.test(text)) {
      matches.push(rule.type);
    }
  }
  return matches;
}

/**
 * Scan a map of named fields and return all violations.
 * @param {Record<string, string | null | undefined>} fieldsMap
 * @returns {Array<{ field: string, types: string[] }>}
 */
export function scanFields(fieldsMap) {
  /** @type {Array<{ field: string, types: string[] }>} */
  const violations = [];
  for (const [field, value] of Object.entries(fieldsMap || {})) {
    if (!value) continue;
    const types = scanText(String(value));
    if (types.length > 0) {
      violations.push({ field, types });
    }
  }
  return violations;
}

/**
 * Scan a handover payload (notes, lessons, tasks) for secret violations.
 * @param {Record<string, any>} payload
 * @returns {Array<{ field: string, types: string[] }>}
 */
export function scanHandoverPayload(payload) {
  /** @type {Record<string, string>} */
  const fields = {};
  if (payload.title) fields['Title'] = payload.title;
  if (payload.roleNotes) fields['Role Notes'] = payload.roleNotes;
  if (Array.isArray(payload.lessons)) {
    payload.lessons.forEach((lesson, idx) => {
      if (lesson?.title) fields[`Lesson ${idx + 1} Title`] = lesson.title;
      if (lesson?.body) fields[`Lesson ${idx + 1} Body`] = lesson.body;
    });
  }
  return scanFields(fields);
}
