const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Safe DOM element builder. Never parses HTML strings; all text uses textContent.
 * @param {string} tag
 * @param {Record<string, any> | null} [attrs]
 * @param  {...(Node | string | number | null | undefined | false)} children
 * @returns {HTMLElement}
 */
export function h(tag, attrs = null, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, val] of Object.entries(attrs)) {
      if (val === undefined || val === null || val === false) continue;
      if (key === 'className' || key === 'class') {
        el.className = String(val);
      } else if (key === 'dataset' && typeof val === 'object') {
        for (const [dk, dv] of Object.entries(val)) {
          if (dv !== undefined && dv !== null) el.dataset[dk] = String(dv);
        }
      } else if (key.startsWith('on') && typeof val === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (key === 'value' && ('value' in el)) {
        el.value = String(val);
      } else if (key === 'checked' && ('checked' in el)) {
        el.checked = Boolean(val);
      } else if (key === 'disabled' && ('disabled' in el)) {
        el.disabled = Boolean(val);
      } else if (val === true) {
        el.setAttribute(key, '');
      } else {
        el.setAttribute(key, String(val));
      }
    }
  }
  appendChildren(el, children);
  return el;
}

/**
 * @param {Node} parent
 * @param {Array<any>} children
 */
function appendChildren(parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) {
      appendChildren(parent, child);
    } else if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

/**
 * Create an SVG icon referencing the inline sprite in index.html.
 * @param {string} name
 * @param {string} [className]
 * @returns {SVGSVGElement}
 */
export function svgIcon(name, className = 'icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#icon-${name}`);
  svg.appendChild(use);
  return svg;
}

/**
 * Remove all child nodes from a container.
 * @param {HTMLElement} el
 */
export function clear(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

/**
 * Safely render multi-line plain text into paragraph/bullet DOM nodes.
 * @param {string} text
 * @returns {DocumentFragment}
 */
export function renderSafeTextBlocks(text) {
  const frag = document.createDocumentFragment();
  const lines = String(text || '').split(/\r?\n/);
  let currentList = null;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const bulletMatch = line.match(/^\s*[-*•]\s+(.*)$/);
    if (bulletMatch) {
      if (!currentList) {
        currentList = h('ul', { style: 'padding-left: 20px; margin: 8px 0;' });
        frag.appendChild(currentList);
      }
      currentList.appendChild(h('li', { style: 'margin-bottom: 4px;' }, bulletMatch[1]));
    } else {
      currentList = null;
      if (!line.trim()) {
        frag.appendChild(h('div', { style: 'height: 8px;' }));
      } else if (
        line.endsWith(':') ||
        /^(Day-1 priorities|Risks|Overview|Summary)/i.test(line)
      ) {
        frag.appendChild(
          h('p', { style: 'font-weight: 600; margin-top: 8px; margin-bottom: 4px;' }, line)
        );
      } else {
        frag.appendChild(h('p', { style: 'margin-bottom: 4px;' }, line));
      }
    }
  }
  return frag;
}
