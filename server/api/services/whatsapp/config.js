'use strict';

const client = require('./whatsappClient');

const limit = (value, fallback) => /^\d{1,6}$/.test(value || '') ? Number(value) : fallback;

/** Normalize a WhatsApp destination to +digits. Canadian numbers gain a +1. */
function normalizeWhatsAppNumber(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  if (!/^\+?[\d\s().-]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, '');
  if (text.startsWith('+')) return digits.length >= 8 && digits.length <= 15 && !digits.startsWith("0") ? `+${digits}` : null;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  return null;
}

const testNumbers = () => (process.env.WHATSAPP_TEST_NUMBERS || '').split(',').map(normalizeWhatsAppNumber).filter(Boolean);

/** Until WHATSAPP_FAMILIES_APPROVED is set, real messages go only to the internal test numbers. */
const recipientAllowed = phone => client.usingFake() || process.env.WHATSAPP_FAMILIES_APPROVED === 'true' || testNumbers().includes(phone);

/** The address Meta calls. It must be a valid public HTTPS address. */
const publicUrl = () => {
  try {
    const url = new URL(process.env.WHATSAPP_PUBLIC_URL || '');
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash ? url.href.replace(/\/+$/, '') : null;
  } catch { return null; }
};

module.exports = {
  normalizeWhatsAppNumber, testNumbers, recipientAllowed, publicUrl,
  graphVersion: () => (process.env.WHATSAPP_GRAPH_VERSION || '').trim() || 'v27.0',
  enabled: () => process.env.WHATSAPP_ENABLED === 'true',
  familySending: () => process.env.WHATSAPP_FAMILIES_APPROVED === 'true' && !client.usingFake(),
  webhookReady: () => Boolean(publicUrl() && process.env.WHATSAPP_APP_SECRET && process.env.WHATSAPP_VERIFY_TOKEN),
  webhookUrl: () => publicUrl() ? `${publicUrl()}/api/whatsapp/webhook` : null,
  dailyMessages: () => limit(process.env.WHATSAPP_DAILY_MESSAGES, 200),
};
