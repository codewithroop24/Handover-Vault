const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^[+]?[\d\s().-]{7,20}$/;

/**
 * Validate sign-in credentials.
 * @param {string} email
 * @param {string} password
 * @returns {{ valid: boolean, errors: Record<string, string> }}
 */
export function validateLogin(email, password) {
  /** @type {Record<string, string>} */
  const errors = {};
  if (!email || !EMAIL_RE.test(email.trim())) {
    errors.email = 'Enter a valid institutional email address.';
  }
  if (!password || password.length < 4) {
    errors.password = 'Enter your password (at least 4 characters).';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

/**
 * Validate vendor / sponsor form fields.
 * @param {{ name?: string, type?: string, contactPerson?: string, email?: string, phone?: string }} data
 * @returns {{ valid: boolean, errors: Record<string, string> }}
 */
export function validateVendor(data) {
  /** @type {Record<string, string>} */
  const errors = {};
  if (!data.name || !data.name.trim()) {
    errors.name = 'Organization or vendor name is required.';
  }
  if (!data.type) {
    errors.type = 'Select a contact type.';
  }
  if (!data.contactPerson || !data.contactPerson.trim()) {
    errors.contactPerson = 'Contact person is required.';
  }
  if (!data.email || !EMAIL_RE.test(data.email.trim())) {
    errors.email = 'Enter a valid email address.';
  }
  if (!data.phone || !PHONE_RE.test(data.phone.trim())) {
    errors.phone = 'Enter a valid phone number (7–20 digits/symbols).';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

/**
 * Validate member form.
 * @param {{ name?: string, email?: string, group?: string }} data
 * @returns {{ valid: boolean, errors: Record<string, string> }}
 */
export function validateMember(data) {
  /** @type {Record<string, string>} */
  const errors = {};
  if (!data.name || !data.name.trim()) {
    errors.name = 'Full name is required.';
  }
  if (!data.email || !EMAIL_RE.test(data.email.trim())) {
    errors.email = 'Enter a valid email address.';
  }
  if (!['Admin', 'SocietyAdmin', 'OutgoingLead', 'IncomingLead', 'Member', 'FacultyAdvisor'].includes(String(data.group))) {
    errors.group = 'Select a valid role group.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

/**
 * Validate memory vault source form.
 * @param {{ title?: string, category?: string, content?: string }} data
 */
export function validateMemorySource(data) {
  /** @type {Record<string, string>} */
  const errors = {};
  if (!data.title || !data.title.trim()) {
    errors.title = 'Record title is required.';
  }
  if (!data.category || !data.category.trim()) {
    errors.category = 'Select a knowledge category.';
  }
  if (!data.content || !data.content.trim()) {
    errors.content = 'Record summary or content is required.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

const ARN_RE = /^arn:aws:secretsmanager:[a-z0-9-]+:\d{12}:secret:[A-Za-z0-9/_+=.@!-]+$/;

/**
 * Validate AWS Secrets Manager non-secret reference metadata.
 * @param {{ name?: string, secretArn?: string, purpose?: string, responsibleRole?: string }} data
 */
export function validateSecretReference(data) {
  /** @type {Record<string, string>} */
  const errors = {};
  if (!data.name || !data.name.trim()) {
    errors.name = 'Reference label is required.';
  }
  const arn = String(data.secretArn || '').trim();
  if (!arn || !ARN_RE.test(arn)) {
    errors.secretArn = 'Enter a valid AWS Secrets Manager ARN (arn:aws:secretsmanager:region:account:secret:name).';
  }
  if (!data.purpose || !data.purpose.trim()) {
    errors.purpose = 'Operational purpose is required.';
  }
  if (!data.responsibleRole || !data.responsibleRole.trim()) {
    errors.responsibleRole = 'Responsible role is required.';
  }
  if (data.rotationDays !== undefined) {
    const days = Number(data.rotationDays);
    if (!Number.isInteger(days) || days < 7 || days > 365) {
      errors.rotationDays = 'Rotation reminder must be between 7 and 365 days.';
    }
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

/**
 * Validate file size and extension before upload.
 * @param {{ name: string, size: number }} file
 * @returns {{ valid: boolean, error?: string, isText: boolean }}
 */
export function validateUploadFile(file) {
  const maxBytes = 5 * 1024 * 1024;
  const allowedExts = ['.txt', '.md', '.csv', '.json', '.pdf', '.docx', '.xlsx'];
  const textExts = ['.txt', '.md', '.csv', '.json'];
  const name = String(file?.name || '').trim();
  const size = Number(file?.size);

  if (!name) {
    return { valid: false, error: 'Choose a file with a valid filename.', isText: false };
  }
  if (!Number.isFinite(size) || size < 0) {
    return { valid: false, error: 'The selected file has an invalid size.', isText: false };
  }

  const lower = name.toLowerCase();
  const ext = allowedExts.find((e) => lower.endsWith(e));
  if (!ext) {
    return {
      valid: false,
      error: 'Unsupported file type. Allowed: .txt, .md, .csv, .json, .pdf, .docx, .xlsx',
      isText: false,
    };
  }
  if (size > maxBytes) {
    return {
      valid: false,
      error: 'File exceeds the 5 MB per-file limit.',
      isText: textExts.includes(ext),
    };
  }
  return { valid: true, isText: textExts.includes(ext) };
}
