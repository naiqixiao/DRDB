'use strict';

// Meta-approved WhatsApp templates for the six booking kinds. Suggested
// wording meets every usability rule below; Meta refuses a body that starts
// or ends with a variable, so each suggestion opens with plain text.

const BOOKING_TYPES = ['Confirmation', 'ScheduleUpdate', 'Reminder', 'Reschedule', 'cancelledReminder', 'noShowReminder'];
const TIMED_TYPES = new Set(['Confirmation', 'ScheduleUpdate', 'Reminder']);
const ALLOWED_VARIABLES = new Set(['lab', 'when', 'where']);

const SUGGESTED_TEMPLATES = {
  Confirmation: 'Hello from {{lab}}: Your visit is booked for {{when}}. Where: {{where}}. Reply here with questions. Reply STOP to opt out.',
  ScheduleUpdate: 'Hello from {{lab}}: Your visit is now {{when}}. Where: {{where}}. Reply here with questions. Reply STOP to opt out.',
  Reminder: 'Hello from {{lab}}: A reminder of your visit tomorrow, {{when}}. Where: {{where}}. Reply if you need to change it. Reply STOP to opt out.',
  Reschedule: 'Hello from {{lab}}: We would be happy to find a new time for your visit. Which days suit you? Reply STOP to opt out.',
  cancelledReminder: 'Hello from {{lab}}: Your visit was cancelled. We would be happy to find a new time for your visit. Which days suit you? Reply STOP to opt out.',
  noShowReminder: 'Hello from {{lab}}: We missed you at your visit. We would be happy to find a new time for your visit. Which days suit you? Reply STOP to opt out.',
};

const suggestedBody = type => SUGGESTED_TEMPLATES[type] || null;

const variablesOf = text => [...String(text || '').matchAll(/\{\{([^}]+)\}\}/g)].map(match => match[1].trim());

function extractParts(template) {
  const components = Array.isArray(template?.components) ? template.components : [];
  const one = type => components.find(component => String(component?.type || '').toUpperCase() === type) || null;
  return {
    components,
    bodyPart: one('BODY'),
    footerPart: one('FOOTER'),
    headerPart: one('HEADER'),
    body: one('BODY')?.text ?? null,
    footer: one('FOOTER')?.text ?? null,
    header: one('HEADER')?.text ?? null,
  };
}

/**
 * Every rule a Meta template must meet. With no `type`, the per-type
 * {{when}} rule is skipped, for the unmapped catalogue. Returns
 * { usable, problem } where problem says why, for staff.
 */
function analyzeTemplate(template, type) {
  if (!template || typeof template !== 'object') return { usable: false, problem: 'Template not found.' };
  if (String(template.status || '').toUpperCase() !== 'APPROVED') {
    return { usable: false, problem: `Template status is ${template.status || 'unknown'}; only APPROVED templates can be used.` };
  }
  if (!['UTILITY', 'MARKETING'].includes(String(template.category || '').toUpperCase())) {
    return { usable: false, problem: 'Template category must be UTILITY or MARKETING.' };
  }
  const { components, bodyPart, footerPart, headerPart, body, footer, header } = extractParts(template);
  if (!Array.isArray(template.components)) return { usable: false, problem: 'Template has no components.' };
  const counts = {};
  for (const component of components) {
    const kind = String(component?.type || '').toUpperCase();
    counts[kind] = (counts[kind] || 0) + 1;
    if (!['BODY', 'FOOTER', 'HEADER'].includes(kind)) {
      return { usable: false, problem: `Template component ${kind || 'unknown'} is not supported; only a body, an optional footer and an optional text header are allowed.` };
    }
  }
  if (counts.BODY !== 1) return { usable: false, problem: 'Template must have exactly one body.' };
  if ((counts.FOOTER || 0) > 1) return { usable: false, problem: 'Template must have at most one footer.' };
  if ((counts.HEADER || 0) > 1) return { usable: false, problem: 'Template must have at most one header.' };
  if (headerPart && String(headerPart.format || '').toUpperCase() !== 'TEXT') {
    return { usable: false, problem: 'Template header must be text.' };
  }
  if (headerPart && variablesOf(header).length) return { usable: false, problem: 'Template header must not contain variables.' };
  if (!body || !String(body).trim()) return { usable: false, problem: 'Template body is empty.' };
  if (String(body).trimStart().startsWith('{{') || String(body).trimEnd().endsWith('}}')) {
    return { usable: false, problem: 'Template body must not start or end with a variable.' };
  }
  // Meta does not support variables in a footer at all.
  if (variablesOf(footer).length) return { usable: false, problem: 'Template footer must not contain variables.' };
  for (const name of variablesOf(body)) {
    if (!ALLOWED_VARIABLES.has(name)) return { usable: false, problem: `Template uses an unsupported variable {{${name}}}; only {{lab}}, {{when}} and {{where}} are allowed.` };
  }
  if (variablesOf(body).length && String(template.parameter_format || '').toUpperCase() !== 'NAMED') {
    return { usable: false, problem: 'Template must use named parameters for its variables.' };
  }
  if (!String(body).includes('{{lab}}')) return { usable: false, problem: 'Template body must include {{lab}}.' };
  if (type) {
    if (TIMED_TYPES.has(type) && !String(body).includes('{{when}}')) {
      return { usable: false, problem: `Template for ${type} must include {{when}}.` };
    }
    if (!TIMED_TYPES.has(type) && String(body).includes('{{when}}')) {
      return { usable: false, problem: `Template for ${type} must not include {{when}}.` };
    }
  }
  if (!/reply[-\s]+stop\b/i.test(body) && !/reply[-\s]+stop\b/i.test(footer || '')) {
    return { usable: false, problem: 'Template body or footer must include "reply STOP", because Meta does not add it.' };
  }
  return { usable: true, problem: null };
}

/** Re-check a stored mapping with the data DRDB kept when it was chosen. */
function analyzeStoredTemplate(row, type) {
  const components = [];
  if (row?.body != null) components.push({ type: 'BODY', text: row.body });
  if (row?.footer) components.push({ type: 'FOOTER', text: row.footer });
  return analyzeTemplate({ status: row?.status, category: row?.category, parameter_format: 'NAMED', components }, type);
}

/** Render an approved body. An empty {{where}} leaves no gap behind. */
function renderWhatsAppBody(body, values) {
  const rendered = String(body || '').replace(/\{\{([^}]+)\}\}/g, (_, name) => String(values?.[name.trim()] ?? ''));
  return rendered.replace(/\s+/g, ' ').trim();
}

module.exports = {
  BOOKING_TYPES, TIMED_TYPES, SUGGESTED_TEMPLATES, suggestedBody,
  extractParts, variablesOf, analyzeTemplate, analyzeStoredTemplate, renderWhatsAppBody,
};
