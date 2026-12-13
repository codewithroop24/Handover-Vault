import { api } from '../api/index.js';
import { clear, h, svgIcon } from '../lib/dom.js';
import { formatDate } from '../lib/format.js';
import { can } from '../lib/rbac.js';
import { scanFields } from '../lib/secretScanner.js';
import { validateSecretReference } from '../lib/validators.js';
import { store } from '../store.js';
import { createEmptyState } from '../ui/emptyState.js';
import { openModal } from '../ui/modal.js';
import { renderSkeletonList } from '../ui/skeleton.js';
import { createTable } from '../ui/table.js';
import { showToast } from '../ui/toast.js';

export async function render(container) {
  clear(container);
  container.appendChild(renderSkeletonList(5));

  const user = store.getState().user;
  const canManage = can(user, 'secretRef:manage');
  const { items = [] } = await api.listSecretReferences();

  function openRefModal(existing = null) {
    const nameIn = h('input', { className: 'input', value: existing?.name || existing?.identifier || '', placeholder: 'e.g., Razorpay Webhook Signing Secret' });
    const arnIn = h('input', {
      className: 'input mono',
      value: existing?.secretArn || '',
      placeholder: 'arn:aws:secretsmanager:ap-south-1:123456789012:secret:techsoc/example-Ab12Cd',
    });
    const purposeIn = h('textarea', {
      className: 'textarea',
      style: 'min-height:80px;',
      value: existing?.purpose || '',
      placeholder: 'Describe where this credential is used and which runbook covers rotation (never paste real values).',
    });
    const roleIn = h('input', { className: 'input', value: existing?.responsibleRole || 'Treasurer' });
    const rotIn = h('input', { className: 'input mono', type: 'number', value: String(existing?.rotationDays ?? existing?.rotationReminderDays ?? 90), min: '7', max: '365' });

    const errName = h('div', { className: 'field-error', hidden: true });
    const errArn = h('div', { className: 'field-error', hidden: true });
    const errPurpose = h('div', { className: 'field-error', hidden: true });
    const errRole = h('div', { className: 'field-error', hidden: true });
    const warnBox = h('div');

    function checkSecretLeak() {
      clear(warnBox);
      const hits = scanFields({ Label: nameIn.value, ARN: arnIn.value, Purpose: purposeIn.value });
      if (hits.length > 0) {
        warnBox.appendChild(
          h(
            'div',
            { className: 'secret-warning' },
            svgIcon('alert'),
            h('span', null, 'Raw API key, token, or password detected. Store only the AWS Secrets Manager ARN and purpose metadata here.')
          )
        );
        return true;
      }
      return false;
    }

    nameIn.addEventListener('input', checkSecretLeak);
    arnIn.addEventListener('input', checkSecretLeak);
    purposeIn.addEventListener('input', checkSecretLeak);

    const cancelBtn = h('button', { type: 'button', className: 'btn btn-secondary' }, 'Cancel');
    const saveBtn = h('button', { type: 'button', className: 'btn btn-primary' }, existing ? 'Update Reference' : 'Register ARN Reference');

    const { close } = openModal({
      title: existing ? `Edit ${existing.name}` : 'Register AWS Secrets Manager Reference',
      content: h(
        'div',
        { style: 'display:flex;flex-direction:column;gap:12px;' },
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Reference Label'), nameIn, errName),
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'AWS Secrets Manager ARN'), arnIn, errArn),
        h(
          'div',
          { className: 'form-grid-2' },
          h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Responsible Role'), roleIn, errRole),
          h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Rotation Cadence (days)'), rotIn)
        ),
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Operational Purpose & Runbook'), purposeIn, errPurpose),
        warnBox
      ),
      footer: h('div', { style: 'display:flex;gap:8px;' }, cancelBtn, saveBtn),
      width: '620px',
    });

    cancelBtn.addEventListener('click', () => close());
    saveBtn.addEventListener('click', async () => {
      const payload = {
        id: existing?.id,
        name: nameIn.value.trim(),
        secretArn: arnIn.value.trim(),
        responsibleRole: roleIn.value.trim(),
        rotationDays: Number(rotIn.value) || 90,
        purpose: purposeIn.value.trim(),
      };
      const check = validateSecretReference(payload);
      errName.hidden = !check.errors.name;
      errName.textContent = check.errors.name || '';
      errArn.hidden = !check.errors.secretArn;
      errArn.textContent = check.errors.secretArn || '';
      errPurpose.hidden = !check.errors.purpose;
      errPurpose.textContent = check.errors.purpose || '';
      errRole.hidden = !check.errors.responsibleRole;
      errRole.textContent = check.errors.responsibleRole || '';
      if (!check.valid || checkSecretLeak()) return;

      saveBtn.disabled = true;
      try {
        await api.saveSecretReference(payload);
        showToast(existing ? 'Secret reference updated.' : 'Secret reference registered.');
        close();
        render(container);
      } catch (err) {
        showToast(err?.message || 'Unable to save secret reference.');
        saveBtn.disabled = false;
      }
    });
  }

  clear(container);
  container.append(
    ...[
      h(
        'div',
        { className: 'page-header' },
        h(
          'div',
          null,
          h('h1', null, 'Secret Manager References'),
          h('p', { className: 'muted', style: 'margin-top:4px;' }, 'Track ownership, rotation schedules, and AWS Secrets Manager ARNs without ever exposing credential values.')
        ),
        canManage
          ? h(
              'button',
              { type: 'button', className: 'btn btn-primary', onClick: () => openRefModal(null) },
              svgIcon('plus', 'icon-sm'),
              'Add Secret Reference'
            )
          : null
      ),
      h(
        'div',
        { className: 'locked-banner', style: 'margin-bottom:16px;' },
        h(
          'div',
          { style: 'display:flex;align-items:center;gap:10px;font-weight:600;' },
          svgIcon('lock'),
          h('span', null, 'Zero-secret boundary: actual credential values live exclusively in AWS Secrets Manager and are never fetched or indexed by AI.')
        )
      ),
      items.length === 0
        ? createEmptyState({
            icon: 'key',
            title: 'No secret references registered',
            message: 'Register AWS Secrets Manager ARNs so incoming officers know which credentials exist and who rotates them.',
            actionLabel: canManage ? 'Add Secret Reference' : '',
            onAction: () => openRefModal(null),
          })
        : createTable({
            columns: [
              {
                key: 'name',
                label: 'Credential',
                render: (r) =>
                  h(
                    'div',
                    null,
                    h('div', { style: 'font-weight:600;' }, r.name || r.identifier),
                    h('div', { className: 'muted', style: 'font-size:12px;' }, r.purpose)
                  ),
              },
              {
                key: 'secretArn',
                label: 'Secrets Manager ARN',
                render: (r) => h('span', { className: 'mono', style: 'font-size:12px;' }, r.secretArn),
              },
              {
                key: 'role',
                label: 'Owner & Rotation',
                render: (r) =>
                  h(
                    'div',
                    null,
                    h('div', null, r.responsibleRole),
                    h('div', { className: 'mono muted', style: 'font-size:12px;' }, `Every ${r.rotationDays ?? r.rotationReminderDays ?? 90}d · Reviewed ${formatDate(r.lastReviewedAt || r.lastReviewedDate)}`)
                  ),
              },
              {
                key: 'actions',
                label: 'Actions',
                align: 'right',
                render: (r) =>
                  canManage
                    ? h('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => openRefModal(r) }, 'Edit')
                    : h('span', { className: 'muted', style: 'font-size:12px;' }, 'Read-only'),
              },
            ],
            rows: items,
          }),
    ].filter(Boolean)
  );
}
