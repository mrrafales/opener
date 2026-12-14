import { getTodayQuestion, saveResponse } from './storage.js';

const $ = (id) => document.getElementById(id);
const VIEWS = ['loading', 'error', 'none', 'workshop', 'alias', 'question', 'done'];
const KEY_ALIAS = 'opener.alias';
const KEY_DONE = 'opener.done';
const TEXT_MAX = 200;

let data = null; // { date, question, roster }
let alias = '';
let lastAnswer = '';

/* ---------- small helpers ---------- */

function show(name) {
  VIEWS.forEach((v) => { $('view-' + v).hidden = v !== name; });
  const h = $('view-' + name).querySelector('h2');
  if (h) { h.tabIndex = -1; h.focus(); }
}

function store(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage unavailable: app still works */ }
}

function recall(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function formatDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

const byAlias = (a, b) => a.alias.localeCompare(b.alias, undefined, { numeric: true });

function button(label, onClick, className = 'btn big') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

/* ---------- flow ---------- */

async function start() {
  show('loading');
  try {
    data = await getTodayQuestion();
  } catch (err) {
    $('error-msg').textContent = err.message;
    show('error');
    return;
  }
  $('today').textContent = formatDate(data.date);
  if (!data.question) { show('none'); return; }

  const saved = recall(KEY_ALIAS);
  if (saved && data.roster.some((r) => r.alias === saved)) {
    alias = saved;
    const done = recall(KEY_DONE);
    if (done && done.date === data.date && done.alias === alias && done.questionId === data.question.id) {
      lastAnswer = done.answer;
      showDone();
    } else {
      showQuestion();
    }
  } else {
    showWorkshops();
  }
}

function showWorkshops() {
  const workshops = [...new Set(data.roster.map((r) => r.workshop))].sort();
  if (workshops.length === 1) { showAliases(workshops[0]); return; }
  const list = $('workshop-list');
  list.replaceChildren(...workshops.map((w) => button('Workshop ' + w, () => showAliases(w))));
  show('workshop');
}

function showAliases(workshop) {
  const people = data.roster.filter((r) => r.workshop === workshop).sort(byAlias);
  $('alias-list').replaceChildren(...people.map((p) => button(p.alias, () => pickAlias(p.alias))));
  show('alias');
}

function pickAlias(a) {
  alias = a;
  store(KEY_ALIAS, a);
  lastAnswer = '';
  showQuestion();
}

function showQuestion() {
  const q = data.question;
  $('who').textContent = alias;
  $('prompt').textContent = q.prompt;
  $('form-msg').textContent = '';
  $('answer-area').replaceChildren(buildInput(q));
  setBusy(false);
  show('question');
}

function buildInput(q) {
  if (q.type === 'mc') {
    const fs = document.createElement('fieldset');
    fs.className = 'stack';
    const legend = document.createElement('legend');
    legend.className = 'sr-only';
    legend.textContent = q.prompt;
    fs.append(legend);
    q.choices.forEach((choice, i) => {
      const label = document.createElement('label');
      label.className = 'choice';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'answer';
      input.value = choice;
      input.id = 'choice-' + i;
      if (choice === lastAnswer) input.checked = true;
      const span = document.createElement('span');
      span.textContent = choice;
      label.append(input, span);
      fs.append(label);
    });
    return fs;
  }

  const wrap = document.createElement('div');
  const label = document.createElement('label');
  label.className = 'sr-only';
  label.htmlFor = 'answer-input';
  label.textContent = 'Your answer';
  wrap.append(label);

  if (q.type === 'number') {
    const input = document.createElement('input');
    input.id = 'answer-input';
    input.type = 'text';
    input.inputMode = 'decimal';
    input.autocomplete = 'off';
    input.className = 'field number';
    input.placeholder = 'Type a number';
    input.maxLength = 20;
    input.value = lastAnswer;
    wrap.append(input);
    return wrap;
  }

  // text
  const ta = document.createElement('textarea');
  ta.id = 'answer-input';
  ta.className = 'field';
  ta.rows = 4;
  ta.maxLength = TEXT_MAX;
  ta.value = lastAnswer;
  const counter = document.createElement('p');
  counter.className = 'counter muted';
  const update = () => { counter.textContent = `${ta.value.length} / ${TEXT_MAX}`; };
  ta.addEventListener('input', update);
  update();
  wrap.append(ta, counter);
  return wrap;
}

function readAnswer() {
  const q = data.question;
  if (q.type === 'mc') {
    const picked = document.querySelector('input[name="answer"]:checked');
    if (!picked) return { error: 'Please pick one of the choices.' };
    return { value: picked.value };
  }
  const value = $('answer-input').value.trim();
  if (!value) return { error: 'Please enter an answer.' };
  if (q.type === 'number' && !/^-?(\d+(\.\d+)?|\.\d+)$/.test(value.replace(/[,\s]/g, ''))) {
    return { error: 'Please enter a number, like 12 or -3.5.' };
  }
  if (value.length > TEXT_MAX) return { error: `Please keep your answer to ${TEXT_MAX} characters or less.` };
  return { value };
}

function setBusy(busy) {
  const b = $('submit');
  b.disabled = busy;
  b.textContent = busy ? 'Saving…' : 'Submit';
}

async function submit(e) {
  e.preventDefault();
  const { value, error } = readAnswer();
  if (error) { $('form-msg').textContent = error; return; }
  $('form-msg').textContent = '';
  setBusy(true);
  try {
    await saveResponse({ alias, questionId: data.question.id, answer: value });
  } catch (err) {
    $('form-msg').textContent = err.message;
    setBusy(false);
    return;
  }
  lastAnswer = value;
  store(KEY_DONE, { date: data.date, alias, questionId: data.question.id, answer: value });
  showDone();
}

function showDone() {
  $('your-answer').textContent = lastAnswer;
  show('done');
}

/* ---------- wiring ---------- */

$('retry').addEventListener('click', start);
$('back-workshop').addEventListener('click', showWorkshops);
$('change-alias').addEventListener('click', () => {
  store(KEY_ALIAS, null);
  store(KEY_DONE, null);
  alias = '';
  lastAnswer = '';
  showWorkshops();
});
$('edit-answer').addEventListener('click', showQuestion);
$('answer-form').addEventListener('submit', submit);

start();
