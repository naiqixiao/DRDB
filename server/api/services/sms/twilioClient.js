'use strict';

// The single interface later phases use for texts. Phase 1 ships no real
// provider: with nothing installed every call rejects SMS_DISABLED, so no
// code path can reach Twilio. There is no HTTP code and no Twilio credential
// handling here. A provider may only be installed for the fake demo databases
// or in tests (see installProvider), never for a real database.

const { maskPhone } = require('./phone');

let provider = null;

function smsError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function disabledError() {
  return smsError('SMS_DISABLED', 'SMS sending is disabled: no text provider is installed.');
}

function providerAllowed() {
  if (process.env.NODE_ENV === 'test') return true;
  const dbName = process.env.DB_NAME;
  if (!dbName) return false;
  // Same name rule as demo/install.js, which ignores case.
  if (/^DRDB_DEMO_GOOGLE(?:_|$)/i.test(dbName)) return false;
  return /^DRDB_DEMO(?:_[a-z0-9]+)*$/i.test(dbName);
}

function installProvider(candidate) {
  if (!providerAllowed()) {
    throw smsError(
      'SMS_PROVIDER_REFUSED',
      'A text provider may only be installed for a DRDB_DEMO database or in tests.',
    );
  }
  if (!candidate || typeof candidate !== 'object' ||
      typeof candidate.sendMessage !== 'function' ||
      typeof candidate.fetchMessage !== 'function' ||
      typeof candidate.listMessages !== 'function') {
    throw smsError(
      'SMS_PROVIDER_REFUSED',
      'A text provider must implement sendMessage, fetchMessage and listMessages.',
    );
  }
  provider = candidate;
  return provider;
}

async function sendMessage(message) {
  if (!provider) throw disabledError();
  try {
    return await provider.sendMessage(message);
  } catch (error) {
    // Keep the provider error (and its code) intact, but attach masked
    // destinations only -- never a body or a full phone number.
    if (error && typeof error === 'object' && message && typeof message === 'object') {
      try {
        if (message.from != null) error.maskedFrom = maskPhone(message.from);
        if (message.to != null) error.maskedTo = maskPhone(message.to);
      } catch {
        // Diagnostics must never mask the original failure.
      }
    }
    throw error;
  }
}

async function fetchMessage(sid) {
  if (!provider) throw disabledError();
  return provider.fetchMessage(sid);
}

async function listMessages(filter) {
  if (!provider) throw disabledError();
  return provider.listMessages(filter == null ? {} : filter);
}

module.exports = { sendMessage, fetchMessage, listMessages, installProvider };
