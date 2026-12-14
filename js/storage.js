// Storage layer: the ONLY file that talks to the back end.
// To move to a real database later, rewrite this file and keep the four exports the same.

import { API_URL } from './config.js';

const TIMEOUT_MS = 20000;

export class StorageError extends Error {
  constructor(message, code = '') {
    super(message);
    this.code = code;
  }
}

async function call(action, payload = {}) {
  if (!API_URL || API_URL.startsWith('PASTE')) {
    throw new StorageError('The app is not connected yet. Set API_URL in js/config.js.', 'CONFIG');
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res;
  try {
    // text/plain avoids a CORS preflight, which Apps Script does not support.
    res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, ...payload }),
      signal: ctrl.signal,
      redirect: 'follow',
    });
  } catch (err) {
    throw new StorageError(
      err.name === 'AbortError'
        ? 'The server took too long. Please try again.'
        : 'Could not reach the server. Check your internet and try again.',
      'NETWORK'
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) throw new StorageError(`Server error (${res.status}). Please try again.`, 'HTTP');

  let data;
  try {
    data = await res.json();
  } catch {
    throw new StorageError('Unexpected reply from the server.', 'PARSE');
  }
  if (!data || !data.ok) throw new StorageError((data && data.error) || 'Something went wrong.', data && data.code);
  return data;
}

/** Today's question and the alias list. → { date, question | null, roster: [{alias, workshop}] } */
export function getTodayQuestion() {
  return call('getToday');
}

/** Save (or replace) today's answer for one alias. */
export function saveResponse({ alias, questionId, answer }) {
  return call('saveResponse', { alias, questionId, answer });
}

/** Teacher: responses for one date. → { date, question, roster, responses } */
export function getResponses(pin, { date, workshop } = {}) {
  return call('getResponses', { pin, date, workshop });
}

/** Teacher: CSV for a date range. → { filename, count, csv } */
export function exportCsv(pin, { from, to, workshop } = {}) {
  return call('exportCsv', { pin, from, to, workshop });
}
