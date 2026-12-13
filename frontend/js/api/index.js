import { awsApi } from './awsApi.js';
import { demoApi } from './demoApi.js';

const MODE_KEY = 'hv:runtime-mode';
const VALID_MODES = new Set(['aws', 'demo']);

/** The production-safe default is AWS. Demo is enabled only after explicit selection. */
export function getRuntimeMode() {
  try {
    const saved = globalThis.localStorage?.getItem(MODE_KEY);
    return VALID_MODES.has(saved) ? saved : 'aws';
  } catch (_error) {
    return 'aws';
  }
}

/** Change providers only from the login screen, before a user session is opened. */
export function setRuntimeMode(mode) {
  if (!VALID_MODES.has(mode)) throw new TypeError('Runtime mode must be "aws" or "demo".');
  try {
    globalThis.localStorage?.setItem(MODE_KEY, mode);
  } catch (_error) {
    // The app still runs in the selected in-memory provider for this page lifetime.
  }
  return mode;
}

function activeProvider() {
  return getRuntimeMode() === 'demo' ? demoApi : awsApi;
}

/**
 * Stable facade: existing page modules can keep importing `api`, while each call
 * is routed to the currently selected AWS or local-demo adapter. Methods are
 * bound to their provider so internal `this.method()` calls continue to work.
 */
export const api = new Proxy(Object.create(null), {
  get(_target, property) {
    const provider = activeProvider();
    const value = provider[property];
    return typeof value === 'function' ? value.bind(provider) : value;
  },
  has(_target, property) {
    return property in activeProvider();
  },
});
