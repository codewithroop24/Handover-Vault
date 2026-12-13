import { CONFIG } from '../config.js';
import { api, getRuntimeMode } from '../api/index.js';
import { clear, h, svgIcon } from '../lib/dom.js';
import { store } from '../store.js';
import { userAvatar } from '../ui/badge.js';
import { openConfirmDialog } from '../ui/confirm.js';
import { showToast } from '../ui/toast.js';

export async function render(container) {
  clear(container);
  const { user, theme } = store.getState();
  const isDemo = getRuntimeMode() === 'demo';

  const themeSelect = h(
    'select',
    {
      id: 'settings-theme',
      className: 'select',
      style: 'width:auto;',
      onChange: (e) => {
        store.setTheme(e.target.value);
        showToast(`Appearance set to ${e.target.value} mode.`);
      },
    },
    h('option', { value: 'light', selected: theme === 'light' }, 'Light (Sage & Forest)'),
    h('option', { value: 'dark', selected: theme === 'dark' }, 'Dark (Pine Slate)')
  );

  const runtimeInfo = h(
    'section',
    { className: 'card', style: 'display:flex;flex-direction:column;gap:8px;' },
    h('h3', null, 'Runtime & AI Engine'),
    isDemo
      ? h(
          'div',
          { className: 'meta-line' },
          h('span', null, 'Operating Mode: Local Demo Sandbox'),
          h('span', { 'aria-hidden': 'true' }, '·'),
          h('span', null, 'Assistant: deterministic, source-grounded local simulator'),
          h('span', { 'aria-hidden': 'true' }, '·'),
          h('span', null, 'Storage: this browser only')
        )
      : h(
          'div',
          { className: 'meta-line' },
          h('span', null, 'Operating Mode: AWS Serverless'),
          h('span', { 'aria-hidden': 'true' }, '·'),
          h('span', null, 'AI Provider: Amazon Bedrock Converse API'),
          h('span', { 'aria-hidden': 'true' }, '·'),
          h('span', { className: 'mono' }, `Region: ${CONFIG.AWS_REGION}`)
        )
  );

  const resetSection = isDemo
    ? h(
        'section',
        { className: 'card', style: 'display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;' },
        h(
          'div',
          null,
          h('h3', null, 'Reset demo workspace'),
          h(
            'p',
            { className: 'muted', style: 'font-size:13px;margin-top:4px;' },
            'Restore the sample societies, handovers, memory records, checklists, vendors, and audit history. This affects only this browser’s local demo data.'
          )
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-danger',
            onClick: () =>
              openConfirmDialog({
                title: 'Reset local demo data?',
                message: 'This removes edits and locally stored demo uploads from this browser, then restores the original sample dataset. AWS resources and production data are not touched.',
                confirmLabel: 'Restore demo data',
                destructive: true,
                onConfirm: async () => {
                  await api.resetDemoData();
                  showToast('Demo workspace restored to its original sample data.');
                  window.location.hash = '#/';
                },
              }),
          },
          svgIcon('refresh', 'icon-sm'),
          'Reset demo data'
        )
      )
    : null;

  const technologyRows = [
    ['HTML, CSS, JavaScript', 'Frontend application code'],
    ['Python 3.14', 'Backend application code'],
    ['AWS Amplify Hosting', 'Host and deploy frontend'],
    ['Amazon Cognito', 'User authentication and roles'],
    ['Amazon API Gateway', 'Secure API entry point'],
    ['AWS Lambda', 'Application logic'],
    ['Amazon DynamoDB', 'Society records and search index'],
    ['Amazon S3', 'Private document storage'],
    ['AWS KMS', 'Encryption keys for stored data'],
    ['Amazon Bedrock + Nova 2 Lite', 'AI answers and summaries'],
    ['Amazon CloudWatch', 'Logs, metrics, and alarms'],
    ['AWS X-Ray', 'Distributed request tracing'],
    ['AWS IAM', 'Service roles and least-privilege access'],
    ['AWS CloudFormation / SAM', 'Repeatable infrastructure deployment'],
  ];

  container.append(
    h(
      'div',
      { className: 'page-header' },
      h(
        'div',
        null,
        h('h1', null, 'Settings'),
        h('p', { className: 'muted', style: 'margin-top:4px;' }, 'Manage your profile preferences, appearance, and environment mode.')
      )
    ),
    h(
      'div',
      { style: 'display:flex;flex-direction:column;gap:16px;' },
      h(
        'section',
        { className: 'card', style: 'display:flex;align-items:center;gap:16px;flex-wrap:wrap;' },
        userAvatar(user),
        h(
          'div',
          null,
          h('h2', null, user.name),
          h(
            'div',
            { className: 'meta-line', style: 'margin-top:4px;' },
            h('span', { className: 'mono' }, user.email),
            h('span', { 'aria-hidden': 'true' }, '·'),
            h('span', null, user.group),
            h('span', { 'aria-hidden': 'true' }, '·'),
            h('span', null, user.societyRole)
          )
        )
      ),
      h(
        'section',
        { className: 'card', style: 'display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;' },
        h(
          'div',
          null,
          h('label', { htmlFor: 'settings-theme', style: 'font-weight:600;display:block;' }, 'Appearance'),
          h('p', { className: 'muted', style: 'font-size:13px;margin-top:2px;' }, 'Switch between Sage Light and Pine Slate Dark themes.')
        ),
        themeSelect
      ),
      runtimeInfo,
      h(
        'section',
        { className: 'card', style: 'display:flex;flex-direction:column;gap:12px;' },
        h(
          'div',
          null,
          h('h3', null, 'Technology Stack'),
          h('p', { className: 'muted', style: 'font-size:13px;margin-top:2px;' }, 'The live application uses Amazon services. Demo Mode is a local browser-only simulator and does not introduce another cloud provider.')
        ),
        h(
          'div',
          { className: 'table-wrap' },
          h(
            'table',
            { className: 'data-table responsive-table' },
            h('thead', null, h('tr', null, h('th', null, 'Technology'), h('th', null, 'Responsibility'))),
            h(
              'tbody',
              null,
              ...technologyRows.map(([tech, role]) =>
                h(
                  'tr',
                  null,
                  h('td', { dataset: { label: 'Technology' }, style: 'font-weight:600;' }, tech),
                  h('td', { dataset: { label: 'Responsibility' } }, role)
                )
              )
            )
          )
        )
      ),
      resetSection
    )
  );
}
