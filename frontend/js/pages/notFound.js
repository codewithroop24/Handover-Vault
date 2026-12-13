import { clear, h, svgIcon } from '../lib/dom.js';

export async function render(container) {
  clear(container);
  container.appendChild(
    h(
      'section',
      { className: 'empty-state' },
      svgIcon('alert', 'icon-lg'),
      h('h1', null, '404 — Page not found'),
      h('p', { className: 'muted' }, 'The requested vault route does not exist.'),
      h('a', { href: '#/', className: 'btn btn-primary' }, 'Return to Dashboard')
    )
  );
}
