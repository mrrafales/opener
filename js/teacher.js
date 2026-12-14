import { getResponses, exportCsv } from './storage.js';

const $ = (id) => document.getElementById(id);
const REFRESH_MS = 20000;
const TYPE_LABEL = { mc: 'Multiple choice', text: 'Short text', number: 'Number' };

let pin = ''; // kept in page memory only; never saved
let timer = null;
let inFlight = false;

/* ---------- helpers ---------- */

const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayIso = () => isoDate(new Date());
const byAlias = (a, b) => a.alias.localeCompare(b.alias, undefined, { numeric: true });
const isAuthError = (err) => ['BAD_PIN', 'LOCKED', 'NO_PIN'].includes(err.code);

function el(tag, text, className) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (className) e.className = className;
  return e;
}

function formatTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
}

/* ---------- login / logout ---------- */

async function login(e) {
  e.preventDefault();
  const value = $('pin').value;
  if (!value) return;
  $('login-btn').disabled = true;
  $('login-msg').textContent = '';
  pin = value;
  try {
    const res = await getResponses(pin, { date: $('date').value, workshop: $('workshop').value });
    $('pin').value = '';
    $('view-login').hidden = true;
    $('view-dash').hidden = false;
    $('logout').hidden = false;
    render(res);
    startTimer();
  } catch (err) {
    pin = '';
    $('login-msg').textContent = err.message;
  } finally {
    $('login-btn').disabled = false;
  }
}

function logout(message = '') {
  pin = '';
  stopTimer();
  $('view-dash').hidden = true;
  $('logout').hidden = true;
  $('view-login').hidden = false;
  $('login-msg').textContent = message;
  $('pin').focus();
}

/* ---------- loading ---------- */

async function load() {
  if (!pin || inFlight) return;
  inFlight = true;
  $('dash-msg').textContent = '';
  try {
    const res = await getResponses(pin, { date: $('date').value, workshop: $('workshop').value });
    render(res);
  } catch (err) {
    if (isAuthError(err)) logout(err.message);
    else $('dash-msg').textContent = err.message;
  } finally {
    inFlight = false;
  }
}

function startTimer() {
  stopTimer();
  timer = setInterval(() => {
    if ($('auto').checked && $('date').value === todayIso() && document.visibilityState === 'visible') load();
  }, REFRESH_MS);
}

function stopTimer() {
  if (timer) clearInterval(timer);
  timer = null;
}

/* ---------- rendering ---------- */

function render(res) {
  const q = res.question;
  const roster = res.roster.slice().sort(byAlias);
  const responses = res.responses.slice().sort(byAlias);

  // Question header
  if (q) {
    $('q-prompt').textContent = q.prompt;
    $('q-meta').textContent = `${TYPE_LABEL[q.type] || q.type} · ${q.id}`;
  } else if (responses.length) {
    $('q-prompt').textContent = responses[0].questionText;
    $('q-meta').textContent = 'This date is no longer on the Schedule tab.';
  } else {
    $('q-prompt').textContent = 'No question scheduled for this date.';
    $('q-meta').textContent = 'Add a row to the Schedule tab in the Sheet.';
  }

  // Count
  const answered = new Set(responses.map((r) => r.alias));
  const total = roster.length;
  $('stat').textContent = `${answered.size} of ${total} answered`;

  // Bars (multiple choice and number). Only answers to the current question are counted.
  const bars = $('bars');
  bars.replaceChildren();
  if (q && (q.type === 'mc' || q.type === 'number')) {
    const counts = new Map();
    if (q.type === 'mc') q.choices.forEach((c) => counts.set(c, 0));
    responses
      .filter((r) => r.questionId === q.id)
      .forEach((r) => counts.set(r.answer, (counts.get(r.answer) || 0) + 1));
    let entries = [...counts.entries()];
    if (q.type === 'number') entries.sort((a, b) => Number(a[0]) - Number(b[0]));
    const max = Math.max(1, ...entries.map((e) => e[1]));
    entries.forEach(([label, n]) => {
      const row = el('div', null, 'bar-row');
      const track = el('div', null, 'bar-track');
      const fill = el('div', null, 'bar-fill');
      fill.style.width = `${(n / max) * 100}%`;
      if (n === 0) fill.style.minWidth = '0';
      track.append(fill);
      row.append(el('span', label, 'bar-label'), track, el('span', String(n), 'bar-count'));
      bars.append(row);
    });
  }

  // Answers table
  const tbody = $('answers');
  tbody.replaceChildren(
    ...responses.map((r) => {
      const tr = document.createElement('tr');
      tr.append(el('td', r.alias), el('td', r.workshop), el('td', r.answer, 'answer'), el('td', formatTime(r.timestamp)));
      return tr;
    })
  );
  $('no-answers').hidden = responses.length > 0;
  $('answers-card').hidden = $('hide').checked;

  // Not answered yet
  const missing = roster.filter((r) => !answered.has(r.alias));
  $('missing').replaceChildren(...missing.map((r) => el('li', r.alias)));
  $('all-in').hidden = missing.length > 0 || total === 0;

  $('updated').textContent = `Updated ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

/* ---------- CSV export ---------- */

async function download() {
  const msg = $('export-msg');
  const btn = $('export');
  btn.disabled = true;
  msg.textContent = 'Preparing…';
  try {
    const res = await exportCsv(pin, { from: $('from').value, to: $('to').value, workshop: $('ex-workshop').value });
    // The BOM helps Excel open the file as UTF-8.
    const blob = new Blob(['﻿' + res.csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    msg.textContent = `Downloaded ${res.count} response${res.count === 1 ? '' : 's'}.`;
  } catch (err) {
    if (isAuthError(err)) logout(err.message);
    else msg.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

/* ---------- wiring ---------- */

const now = new Date();
$('date').value = todayIso();
$('to').value = todayIso();
$('from').value = isoDate(new Date(now.getFullYear(), now.getMonth(), 1));

$('login-form').addEventListener('submit', login);
$('logout').addEventListener('click', () => logout());
$('refresh').addEventListener('click', load);
$('date').addEventListener('change', load);
$('workshop').addEventListener('change', load);
$('hide').addEventListener('change', () => { $('answers-card').hidden = $('hide').checked; });
$('export').addEventListener('click', download);
