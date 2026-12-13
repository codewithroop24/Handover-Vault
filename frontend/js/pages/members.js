import { api } from '../api/index.js';
import { clear, h, svgIcon } from '../lib/dom.js';
import { validateMember } from '../lib/validators.js';
import { userAvatar } from '../ui/badge.js';
import { openModal } from '../ui/modal.js';
import { renderSkeletonList } from '../ui/skeleton.js';
import { createTable } from '../ui/table.js';
import { showToast } from '../ui/toast.js';

const GROUPS = ['Admin', 'SocietyAdmin', 'OutgoingLead', 'IncomingLead', 'Member', 'FacultyAdvisor'];

export async function render(container) {
  clear(container);
  container.appendChild(renderSkeletonList(5));

  const { items: members = [] } = await api.listMembers();

  function openAddModal() {
    const nameIn = h('input', { className: 'input', placeholder: 'Full name' });
    const emailIn = h('input', { className: 'input', type: 'email', placeholder: 'member@campus.edu' });
    const roleIn = h('input', { className: 'input', placeholder: 'e.g., Events Coordinator' });
    const groupSel = h(
      'select',
      { className: 'select' },
      ...GROUPS.map((g) => h('option', { value: g, selected: g === 'IncomingLead' }, g))
    );

    const nameErr = h('div', { className: 'field-error', hidden: true });
    const emailErr = h('div', { className: 'field-error', hidden: true });

    const content = h(
      'div',
      { style: 'display:flex;flex-direction:column;gap:12px;' },
      h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Full Name'), nameIn, nameErr),
      h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Institutional Email'), emailIn, emailErr),
      h(
        'div',
        { className: 'form-grid-2' },
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Role Group'), groupSel),
        h('div', { className: 'field' }, h('label', { className: 'field-label' }, 'Society Title'), roleIn)
      )
    );

    const saveBtn = h('button', { type: 'button', className: 'btn btn-primary' }, 'Add Member');
    const cancelBtn = h('button', { type: 'button', className: 'btn btn-secondary' }, 'Cancel');
    const { close } = openModal({
      title: 'Add Society Member',
      content,
      footer: h('div', { style: 'display:flex;gap:8px;' }, cancelBtn, saveBtn),
      width: '520px',
    });

    cancelBtn.addEventListener('click', () => close());
    saveBtn.addEventListener('click', async () => {
      const check = validateMember({
        name: nameIn.value,
        email: emailIn.value,
        group: groupSel.value,
      });
      nameErr.hidden = !check.errors.name;
      nameErr.textContent = check.errors.name || '';
      emailErr.hidden = !check.errors.email;
      emailErr.textContent = check.errors.email || '';
      if (!check.valid) return;

      saveBtn.disabled = true;
      try {
        await api.saveMember({
          name: nameIn.value.trim(),
          email: emailIn.value.trim(),
          group: groupSel.value,
          societyRole: roleIn.value.trim() || groupSel.value,
        });
        showToast(`Added ${nameIn.value.trim()}.`);
        close();
        render(container);
      } catch (err) {
        showToast(err?.message || 'Unable to add member.');
        saveBtn.disabled = false;
      }
    });
  }

  clear(container);
  container.append(
    h(
      'div',
      { className: 'page-header' },
      h(
        'div',
        null,
        h('h1', null, 'Members'),
        h('p', { className: 'muted', style: 'margin-top:4px;' }, 'Assign Cognito role groups and manage society access.')
      ),
      h(
        'button',
        { type: 'button', className: 'btn btn-primary', onClick: openAddModal },
        svgIcon('plus', 'icon-sm'),
        'Add Member'
      )
    ),
    createTable({
      columns: [
        {
          key: 'name',
          label: 'Member',
          render: (m) =>
            h(
              'div',
              { style: 'display:flex;align-items:center;gap:10px;' },
              userAvatar(m, true),
              h(
                'div',
                null,
                h('div', { style: 'font-weight:600;' }, m.name),
                h('div', { className: 'muted', style: 'font-size:12px;' }, m.societyRole || m.group)
              )
            ),
        },
        {
          key: 'email',
          label: 'Email',
          render: (m) => h('span', { className: 'mono', style: 'font-size:13px;' }, m.email),
        },
        {
          key: 'group',
          label: 'Role Group',
          align: 'right',
          render: (m) =>
            h(
              'select',
              {
                className: 'select',
                style: 'width:auto;',
                'aria-label': `Role group for ${m.name}`,
                onChange: async (e) => {
                  try {
                    await api.saveMember({ id: m.id, group: e.target.value });
                    showToast(`Updated ${m.name} to ${e.target.value}.`);
                    render(container);
                  } catch (err) {
                    showToast(err?.message || 'Failed to update role.');
                  }
                },
              },
              ...GROUPS.map((g) => h('option', { value: g, selected: m.group === g }, g))
            ),
        },
      ],
      rows: members,
    })
  );
}
