import { clear, h } from '../lib/dom.js';

/**
 * Accessible ARIA tablist with ArrowLeft/ArrowRight/Home/End keyboard navigation.
 * @param {{
 *   tabs: Array<{ id: string, label: string, count?: number }>,
 *   activeId: string,
 *   onSelect: (id: string) => void
 * }} opts
 */
export function createTabs({ tabs, activeId, onSelect }) {
  const buttons = [];
  const bar = h('div', { className: 'tablist', role: 'tablist' });

  tabs.forEach((tab, index) => {
    const selected = tab.id === activeId;
    const btn = h(
      'button',
      {
        type: 'button',
        role: 'tab',
        id: `tab-${tab.id}`,
        className: 'tab-btn',
        'aria-selected': selected ? 'true' : 'false',
        tabindex: selected ? '0' : '-1',
        onClick: () => {
          updateSelection(tab.id);
          onSelect(tab.id);
        },
        onKeydown: (e) => {
          let nextIdx = -1;
          if (e.key === 'ArrowRight') nextIdx = (index + 1) % tabs.length;
          else if (e.key === 'ArrowLeft') nextIdx = (index - 1 + tabs.length) % tabs.length;
          else if (e.key === 'Home') nextIdx = 0;
          else if (e.key === 'End') nextIdx = tabs.length - 1;
          if (nextIdx >= 0) {
            e.preventDefault();
            const nextTab = tabs[nextIdx];
            updateSelection(nextTab.id);
            buttons[nextIdx].focus();
            onSelect(nextTab.id);
          }
        },
      },
      tab.label,
      typeof tab.count === 'number'
        ? h('span', { className: 'mono muted', style: 'font-size:12px;' }, `(${tab.count})`)
        : null
    );
    buttons.push(btn);
    bar.appendChild(btn);
  });

  function updateSelection(nextId) {
    buttons.forEach((btn, idx) => {
      const isSelected = tabs[idx].id === nextId;
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      btn.setAttribute('tabindex', isSelected ? '0' : '-1');
    });
  }

  return bar;
}

/**
 * Helper to bind a tab panel container cleanly.
 * @param {HTMLElement} panel
 * @param {string} tabId
 * @param {Node} content
 */
export function renderTabPanel(panel, tabId, content) {
  panel.setAttribute('role', 'tabpanel');
  panel.setAttribute('aria-labelledby', `tab-${tabId}`);
  clear(panel);
  panel.appendChild(content);
}
