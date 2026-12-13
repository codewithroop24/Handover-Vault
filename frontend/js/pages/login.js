import { api, getRuntimeMode, setRuntimeMode } from '../api/index.js';
import { CONFIG } from '../config.js';
import { clear, h, svgIcon } from '../lib/dom.js';
import { validateLogin } from '../lib/validators.js';
import { store } from '../store.js';
import { userAvatar } from '../ui/badge.js';
import { showToast } from '../ui/toast.js';

const DEMO_ACCOUNTS = [
  {
    email: 'aarav.mehta@campus.edu',
    name: 'Aarav Mehta',
    avatarInitials: 'AM',
    group: 'Admin',
    role: 'Society President',
    desc: 'Full access, member management, audit oversight, and draft administration.',
  },
  {
    email: 'riya.sharma@campus.edu',
    name: 'Riya Sharma',
    avatarInitials: 'RS',
    group: 'OutgoingLead',
    role: 'Treasurer (Graduating) · Outgoing Lead',
    desc: 'Prepare handovers, attach records, manage vendors, and transfer responsibilities.',
  },
  {
    email: 'kabir.nair@campus.edu',
    name: 'Kabir Nair',
    avatarInitials: 'KN',
    group: 'IncomingLead',
    role: 'Treasurer-elect · Incoming Lead',
    desc: 'Receive assigned handovers, complete tasks, request clarification, and accept.',
  },
  {
    email: 'meera.das@campus.edu',
    name: 'Meera Das',
    avatarInitials: 'MD',
    group: 'IncomingLead',
    role: 'Sponsorship Head-elect',
    desc: 'Review sponsorship and Annual Fest handovers assigned to the incoming lead.',
  },
  {
    email: 'ananya.iyer@campus.edu',
    name: 'Ananya Iyer',
    avatarInitials: 'AI',
    group: 'Member',
    role: 'Operations Coordinator · Member',
    desc: 'Browse shared Society Memory, checklists, vendor notes, and the assistant.',
  },
  {
    email: 's.patnaik@campus.edu',
    name: 'Dr. S. Patnaik',
    avatarInitials: 'SP',
    group: 'FacultyAdvisor',
    role: 'Faculty Advisor',
    desc: 'Read-only oversight of handovers, progress, and audit history.',
  },
];

export async function render(container) {
  clear(container);

  let mode = getRuntimeMode();
  let completingNewPassword = false;

  const isDark = store.getState().theme === 'dark';
  const themeBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-secondary btn-icon',
      'aria-label': 'Toggle appearance',
      'aria-pressed': isDark ? 'true' : 'false',
      onClick: () => {
        store.toggleTheme();
        const darkNow = store.getState().theme === 'dark';
        themeBtn.setAttribute('aria-pressed', darkNow ? 'true' : 'false');
        clear(themeBtn);
        themeBtn.appendChild(svgIcon(darkNow ? 'sun' : 'moon'));
      },
    },
    svgIcon(isDark ? 'sun' : 'moon')
  );

  const modeDescription = h('p', { className: 'muted', style: 'font-size:13px;margin-top:8px;' });
  const modeSwitch = h(
    'div',
    { className: 'segmented login-mode-switch', role: 'group', 'aria-label': 'Choose workspace mode' }
  );

  function renderModeSwitch() {
    clear(modeSwitch);
    modeSwitch.append(
      ...[
        { id: 'aws', label: 'AWS Production', icon: 'vault' },
        { id: 'demo', label: 'Explore Demo', icon: 'eye' },
      ].map((item) =>
        h(
          'button',
          {
            type: 'button',
            className: `segmented-btn ${mode === item.id ? 'active' : ''}`,
            'aria-pressed': mode === item.id ? 'true' : 'false',
            onClick: () => {
              if (mode === item.id) return;
              mode = item.id;
              setRuntimeMode(mode);
              completingNewPassword = false;
              render(container);
            },
          },
          svgIcon(item.icon, 'icon-sm'),
          item.label
        )
      )
    );
  }

  const leftHost = h('div', { className: 'login-column', style: 'display:flex;flex-direction:column;gap:16px;' });
  const rightHost = h('div', { className: 'login-column', style: 'display:flex;flex-direction:column;gap:16px;' });
  leftHost.append(
    h('div', { className: 'login-mode-heading' },
      h('div', { className: 'eyebrow' }, 'SOCIETY OPERATIONS PLATFORM'),
      modeSwitch,
      modeDescription
    )
  );

  function showFormError(host, message) {
    host.hidden = false;
    clear(host);
    host.append(svgIcon('alert'), h('span', null, message));
  }

  async function loginDemo(account) {
    const buttons = [...container.querySelectorAll('[data-demo-account]')];
    buttons.forEach((button) => { button.disabled = true; });
    try {
      const user = await api.login({ email: account.email, password: 'demo-pass' });
      store.setUser(user);
      showToast(`Demo workspace opened as ${user.name}`);
      window.location.hash = '#/';
    } catch (err) {
      showToast(err?.message || 'Unable to open the demo profile.');
      buttons.forEach((button) => { button.disabled = false; });
    }
  }

  renderModeSwitch();

  if (mode === 'demo') {
    modeDescription.textContent = 'A fully interactive sample workspace with six role-based accounts and realistic society records.';

    leftHost.append(
      h(
        'section',
        { className: 'card', style: 'display:flex;flex-direction:column;gap:14px;' },
        h('div', { className: 'eyebrow' }, 'SAFE SANDBOX'),
        h('h1', null, 'Explore Handover Vault'),
        h(
          'p',
          { className: 'muted' },
          'Try complete handover workflows, role-specific permissions, checklists, vendor records, Society Memory, and the assistant without configuring an AWS account.'
        ),
        h(
          'div',
          { className: 'demo-notice', role: 'note' },
          svgIcon('lock', 'icon-sm'),
          h(
            'div',
            null,
            h('strong', null, 'Local demo data only'),
            h('p', { className: 'muted', style: 'font-size:12px;margin-top:3px;' },
              'Changes stay in this browser. Demo mode makes no external AI or cloud API calls.'
            )
          )
        ),
        h(
          'div',
          { className: 'demo-feature-grid' },
          ...[
            ['handovers', 'Lifecycle workflows'],
            ['members', 'Six permission profiles'],
            ['checklist', 'Tasks and checklists'],
            ['assistant', 'Local evidence assistant'],
          ].map(([icon, label]) =>
            h('div', { className: 'demo-feature' }, svgIcon(icon, 'icon-sm'), h('span', null, label))
          )
        )
      ),
      h(
        'section',
        { className: 'card', style: 'display:flex;flex-direction:column;gap:8px;' },
        h('h3', null, 'Suggested walkthrough'),
        h('ol', { className: 'demo-walkthrough' },
          h('li', null, h('strong', null, 'Admin: '), 'review the dashboard, member permissions, and audit log.'),
          h('li', null, h('strong', null, 'Outgoing Lead: '), 'open a draft, attach supporting records, link vendors, and send it.'),
          h('li', null, h('strong', null, 'Incoming Lead: '), 'receive the handover, update tasks, request clarification, and accept it.'),
          h('li', null, h('strong', null, 'Any permitted role: '), 'ask the local assistant about saved society records and inspect its citations.')
        )
      ),
      h(
        'section',
        { className: 'card', style: 'display:flex;flex-direction:column;gap:6px;' },
        h('h3', null, 'What is Demo Mode?'),
        h('p', { className: 'muted', style: 'font-size:13px;' },
          'It uses the same screens and permission rules as the AWS application, but its data layer is simulated locally with browser storage. Use it to learn, present, and test workflows safely.'
        )
      )
    );

    rightHost.append(
      h(
        'section',
        { className: 'card', style: 'display:flex;flex-direction:column;gap:14px;' },
        h(
          'div',
          null,
          h('h2', null, 'Choose a demo account'),
          h('p', { className: 'muted', style: 'font-size:13px;margin-top:4px;' },
            'Select a role to open the workspace with its exact permissions. No password is required.'
          )
        ),
        h(
          'div',
          { className: 'demo-account-list' },
          ...DEMO_ACCOUNTS.map((account) =>
            h(
              'button',
              {
                type: 'button',
                className: 'demo-account-btn',
                dataset: { demoAccount: account.group },
                onClick: () => loginDemo(account),
              },
              h(
                'div',
                { style: 'display:flex;align-items:center;gap:12px;min-width:0;' },
                userAvatar(account),
                h(
                  'div',
                  { style: 'min-width:0;' },
                  h('div', { style: 'font-weight:600;font-size:14px;' }, account.name),
                  h('div', { className: 'muted', style: 'font-size:12px;' }, account.role),
                  h('div', { className: 'muted', style: 'font-size:12px;margin-top:3px;' }, account.desc)
                )
              ),
              svgIcon('arrow-right', 'icon-sm')
            )
          )
        )
      )
    );
  } else {
    modeDescription.textContent = 'Sign in to your live society workspace using the Amazon Cognito credentials assigned to you.';

    const emailInput = h('input', {
      id: 'login-email', type: 'email', className: 'input', placeholder: 'name@campus.edu',
      autocomplete: 'email', required: true,
    });
    const passwordInput = h('input', {
      id: 'login-password', type: 'password', className: 'input', placeholder: 'Enter password',
      autocomplete: 'current-password', required: true,
    });
    const emailErr = h('div', { className: 'field-error', hidden: true });
    const passErr = h('div', { className: 'field-error', hidden: true });
    const formErr = h('div', { className: 'secret-warning', hidden: true });
    const passwordLabel = h('label', { className: 'field-label', htmlFor: 'login-password' }, 'Password');
    const submitBtn = h('button', { type: 'submit', className: 'btn btn-primary' }, 'Sign in with Amazon Cognito');

    async function doAwsLogin(email, password) {
      submitBtn.disabled = true;
      formErr.hidden = true;
      try {
        const result = completingNewPassword
          ? await api.completeNewPassword(password)
          : await api.login({ email, password });
        if (result?.requiresNewPassword) {
          completingNewPassword = true;
          passwordInput.value = '';
          passwordInput.autocomplete = 'new-password';
          passwordInput.placeholder = 'Create your permanent password';
          passwordLabel.textContent = 'Create a new password (10+ characters, upper/lowercase and a number)';
          submitBtn.textContent = 'Set password';
          showToast('Temporary password accepted. Create your permanent password to continue.');
          return;
        }
        if (!result) throw new Error('Sign-in completed but no user session was returned.');
        store.setUser(result);
        showToast(`Signed in as ${result.name}`);
        window.location.hash = '#/';
      } catch (err) {
        showFormError(formErr, err?.message || 'Sign-in failed.');
      } finally {
        submitBtn.disabled = false;
      }
    }

    const form = h(
      'form',
      {
        className: 'card',
        novalidate: true,
        style: 'display:flex;flex-direction:column;gap:16px;',
        onSubmit: (e) => {
          e.preventDefault();
          if (completingNewPassword) {
            const value = passwordInput.value;
            const valid = value.length >= 10 && /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value);
            passErr.hidden = valid;
            passErr.textContent = valid ? '' : 'Use at least 10 characters with uppercase, lowercase, and a number.';
            if (!valid) return;
            doAwsLogin(emailInput.value, value);
            return;
          }
          const check = validateLogin(emailInput.value, passwordInput.value);
          emailErr.hidden = !check.errors.email;
          emailErr.textContent = check.errors.email || '';
          passErr.hidden = !check.errors.password;
          passErr.textContent = check.errors.password || '';
          if (check.valid) doAwsLogin(emailInput.value, passwordInput.value);
        },
      },
      h('h1', null, 'Sign in to Handover Vault'),
      h('p', { className: 'muted' }, 'Transfer club playbooks, vendor contacts, and recurring deadlines across leadership terms.'),
      h('div', { className: 'field' }, h('label', { className: 'field-label', htmlFor: 'login-email' }, 'Institutional email'), emailInput, emailErr),
      h('div', { className: 'field' }, passwordLabel, passwordInput, passErr),
      formErr,
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:12px;' },
        h('span', { className: 'muted', style: 'font-size:12px;' }, 'Authentication: Amazon Cognito'),
        submitBtn
      )
    );

    leftHost.append(form);
    rightHost.append(
      h(
        'section',
        { className: 'card', style: 'display:flex;flex-direction:column;gap:12px;' },
        h('h2', null, 'Live AWS workspace'),
        h('p', { className: 'muted', style: 'font-size:13px;' },
          'Your production workspace connects to Amazon Cognito, API Gateway, Lambda, DynamoDB, S3, and Amazon Bedrock. Access is controlled by your assigned society role.'
        ),
        h('div', { className: 'demo-feature-grid' },
          ...[
            ['lock', 'Cognito sign-in'],
            ['memory', 'DynamoDB records'],
            ['file', 'Private S3 files'],
            ['assistant', 'Amazon Bedrock AI'],
          ].map(([icon, label]) => h('div', { className: 'demo-feature' }, svgIcon(icon, 'icon-sm'), h('span', null, label)))
        ),
        h('div', { className: 'clarification-banner' },
          'AWS sign-in requires deployment outputs to be entered in frontend/js/config.js.'
        ),
        h('p', { className: 'muted', style: 'font-size:12px;' }, `AWS Region: ${CONFIG.AWS_REGION}`)
      )
    );
  }

  const shell = h(
    'div',
    { className: 'login-shell' },
    h(
      'header',
      { className: 'login-topbar' },
      h('div', { style: 'display:flex;align-items:center;gap:10px;font-weight:700;font-size:16px;' },
        h('span', { className: 'sidebar-brand-mark' }, svgIcon('vault', 'icon-sm')),
        h('span', null, 'Handover Vault')
      ),
      themeBtn
    ),
    h('main', { id: 'main-content', className: 'login-container' }, leftHost, rightHost)
  );

  container.appendChild(shell);
}
