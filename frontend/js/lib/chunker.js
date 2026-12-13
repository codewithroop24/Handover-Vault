const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'you', 'your', 'our', 'all', 'can',
  'will', 'into', 'about', 'what', 'who', 'when', 'where', 'how', 'last',
  'year', 'per', 'its', 'they', 'their', 'been', 'also', 'each', 'only',
]);

/**
 * Tokenize text into unique lowercase keywords (>= 2 chars, excluding stop words).
 * @param {string} text
 * @returns {string[]}
 */
export function tokenize(text) {
  const raw = String(text || '')
    .toLowerCase()
    .match(/[a-z0-9]{2,}/g);
  if (!raw) return [];
  const seen = new Set();
  for (const tok of raw) {
    if (!STOP_WORDS.has(tok)) {
      seen.add(tok);
    }
  }
  return Array.from(seen);
}

/**
 * Split text into ~800-character overlapping chunks along paragraph/line boundaries.
 * @param {string} text
 * @param {string} sourceRef
 * @param {number} [maxLen=800]
 * @returns {Array<{ index: number, text: string, tokens: string[], sourceRef: string }>}
 */
export function chunkText(text, sourceRef, maxLen = 800) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const chunks = [];
  let cursor = 0;
  let index = 0;

  while (cursor < clean.length) {
    let end = Math.min(cursor + maxLen, clean.length);
    if (end < clean.length) {
      const lastBreak = Math.max(
        clean.lastIndexOf('\n', end),
        clean.lastIndexOf('. ', end),
        clean.lastIndexOf(' ', end)
      );
      if (lastBreak > cursor + Math.floor(maxLen * 0.4)) {
        end = lastBreak + 1;
      }
    }
    const slice = clean.slice(cursor, end).trim();
    if (slice) {
      chunks.push({
        index,
        text: slice,
        tokens: tokenize(slice),
        sourceRef,
      });
      index += 1;
    }
    if (end >= clean.length) break;
    cursor = end;
  }
  return chunks;
}
