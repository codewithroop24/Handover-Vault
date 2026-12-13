import { h } from '../lib/dom.js';

/**
 * Attach an accessible tooltip bubble (primarily shown on tablet icon rail).
 * @param {HTMLElement} target
 * @param {string} text
 */
export function withTooltip(target, text) {
  target.classList.add('tooltip-host');
  target.appendChild(h('span', { className: 'tooltip-bubble', role: 'tooltip' }, text));
  return target;
}
