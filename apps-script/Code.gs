/**
 * Class Opener — Google Apps Script back end.
 *
 * This file is safe to keep in a public repository. It contains NO secrets.
 * The teacher PIN lives in Project Settings > Script Properties as TEACHER_PIN.
 *
 * Every request is validated here. The browser is never trusted.
 */

const TZ = 'America/New_York';

const SHEETS = {
  questions: 'Questions',
  schedule: 'Schedule',
  roster: 'Roster',
  responses: 'Responses',
};

const HEADERS = {
  Questions: ['id', 'type', 'prompt', 'choices', 'active'],
  Schedule: ['date', 'questionId'],
  Roster: ['alias', 'workshop'],
  Responses: ['timestamp', 'date', 'questionId', 'questionText', 'alias', 'answer'],
};

const LIMITS = { body: 4000, alias: 10, questionId: 40, pin: 64, text: 200, number: 20 };
const TYPES = ['mc', 'text', 'number'];
const PIN_MAX_FAILS = 5;
const PIN_LOCK_SECONDS = 600; // 10 minutes
const MAX_EXPORT_DAYS = 400;

/* ------------------------------------------------------------------ */
/* Entry points                                                        */
/* ------------------------------------------------------------------ */

function doPost(e) {
  let result;
  try {
    const raw = (e && e.postData && e.postData.contents) || '';
    if (raw.length > LIMITS.body) throw userError('Request too large.');
    let req;
    try {
      req = JSON.parse(raw);
    } catch (err) {
      throw userError('Bad request.');
    }
    if (!req || typeof req !== 'object' || Array.isArray(req)) throw userError('Bad request.');
    result = route(req);
  } catch (err) {
    if (err && err.isUserError) {
      result = { ok: false, error: err.message, code: err.code || '' };
    } else {
      console.error(err);
      result = { ok: false, error: 'Server error. Please try again.', code: 'SERVER' };
    }
  }
  return json(result);
}

function doGet() {
  return json({ ok: true, message: 'Class Opener API is running.' });
}

function route(req) {
  switch (req.action) {
    case 'getToday':
      return getToday();
    case 'saveResponse':
      return saveResponse(req);
    case 'getResponses':
      checkPin(req.pin);
      return getResponses(req);
    case 'exportCsv':
      checkPin(req.pin);
      return exportCsv(req);
    default:
      throw userError('Unknown action.');
  }
}

/* ------------------------------------------------------------------ */
/* Student actions                                                     */
/* ------------------------------------------------------------------ */

function getToday() {
  const date = todayStr();
  const q = scheduledQuestion(date, false);
  return {
    ok: true,
    date: date,
    question: q ? publicQuestion(q) : null,
    roster: getRoster(),
  };
}

function saveResponse(req) {
  const alias = cleanStr(req.alias, LIMITS.alias);
  const questionId = cleanStr(req.questionId, LIMITS.questionId);
  if (!alias || !questionId) throw userError('Missing information. Please reload the page.');
  if (!getRoster().some(function (r) { return r.alias === alias; })) {
    throw userError('Unknown student code. Please reload the page.');
  }

  const date = todayStr();
  const q = scheduledQuestion(date, false);
  if (!q) throw userError('There is no opener today.');
  if (q.id !== questionId) throw userError("Today's question has changed. Please reload the page.");

  const answer = validateAnswer(q, req.answer);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw userError('The server is busy. Please try again.');
  try {
    const s = sheet(SHEETS.responses);
    const row = [new Date(), asText(date), asText(q.id), asText(q.prompt), asText(alias), asText(answer)];

    // One answer per student per day: replace an earlier answer if there is one.
    const last = s.getLastRow();
    let target = 0;
    if (last >= 2) {
      const vals = s.getRange(2, 2, last - 1, 4).getValues(); // columns: date, questionId, questionText, alias
      for (let i = vals.length - 1; i >= 0; i--) {
        if (dateStr(vals[i][0]) === date && String(vals[i][3]).trim() === alias) {
          target = i + 2;
          break;
        }
      }
    }
    if (!target) {
      target = last + 1;
      if (target > s.getMaxRows()) s.insertRowsAfter(s.getMaxRows(), 100);
    }
    s.getRange(target, 1, 1, row.length).setValues([row]);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}

function validateAnswer(q, value) {
  if (typeof value !== 'string' && typeof value !== 'number') throw userError('Please enter an answer.');
  let a = String(value).replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  if (!a) throw userError('Please enter an answer.');

  if (q.type === 'mc') {
    if (q.choices.indexOf(a) === -1) throw userError('Please pick one of the choices.');
    return a;
  }
  if (q.type === 'number') {
    a = a.replace(/[,\s]/g, '');
    if (a.length > LIMITS.number || !/^-?(\d+(\.\d+)?|\.\d+)$/.test(a)) {
      throw userError('Please enter a number, like 12 or -3.5.');
    }
    return a;
  }
  // text
  if (a.length > LIMITS.text) throw userError('Please keep your answer to ' + LIMITS.text + ' characters or less.');
  return a;
}

/* ------------------------------------------------------------------ */
/* Teacher actions (PIN already checked)                               */
/* ------------------------------------------------------------------ */

function getResponses(req) {
  const date = req.date ? dateStr(req.date) : todayStr();
  if (!date) throw userError('Bad date.');
  const workshop = parseWorkshop(req.workshop);

  const fullRoster = getRoster();
  const roster = fullRoster.filter(function (r) { return !workshop || r.workshop === workshop; });
  const q = scheduledQuestion(date, true);
  const responses = readResponses(date, date, workshop, fullRoster).map(function (r) {
    return {
      alias: r.alias,
      workshop: r.workshop,
      questionId: r.questionId,
      questionText: r.questionText,
      answer: r.answer,
      timestamp: r.timestamp ? r.timestamp.toISOString() : '',
    };
  });

  return {
    ok: true,
    date: date,
    workshop: workshop,
    question: q ? publicQuestion(q) : null,
    roster: roster,
    responses: responses,
  };
}

function exportCsv(req) {
  const from = dateStr(req.from);
  const to = dateStr(req.to);
  if (!from || !to) throw userError('Please choose a start and end date.');
  if (from > to) throw userError('The start date must be before the end date.');
  const days = (new Date(to + 'T00:00:00') - new Date(from + 'T00:00:00')) / 86400000;
  if (days > MAX_EXPORT_DAYS) throw userError('Please export ' + MAX_EXPORT_DAYS + ' days or fewer at a time.');
  const workshop = parseWorkshop(req.workshop);

  const lines = [['timestamp', 'date', 'workshop', 'alias', 'questionId', 'questionText', 'answer']];
  readResponses(from, to, workshop, getRoster()).forEach(function (r) {
    lines.push([
      r.timestamp ? Utilities.formatDate(r.timestamp, TZ, 'yyyy-MM-dd HH:mm:ss') : '',
      r.date,
      r.workshop,
      r.alias,
      r.questionId,
      r.questionText,
      r.answer,
    ]);
  });

  const csv = lines.map(function (l) { return l.map(csvCell).join(','); }).join('\r\n');
  const filename = 'opener_' + from + '_to_' + to + (workshop ? '_workshop-' + workshop : '') + '.csv';
  return { ok: true, filename: filename, count: lines.length - 1, csv: csv };
}

/* ------------------------------------------------------------------ */
/* PIN check with lockout                                              */
/* ------------------------------------------------------------------ */

function checkPin(pin) {
  const cache = CacheService.getScriptCache();
  if (cache.get('pinLocked')) {
    throw userError('Too many wrong PIN attempts. Try again in 10 minutes.', 'LOCKED');
  }
  const real = PropertiesService.getScriptProperties().getProperty('TEACHER_PIN');
  if (!real) throw userError('The teacher PIN has not been set up yet. See the README.', 'NO_PIN');

  if (typeof pin === 'string' && pin.length <= LIMITS.pin && pin === real) {
    cache.remove('pinFails');
    return;
  }
  const fails = Number(cache.get('pinFails') || 0) + 1;
  if (fails >= PIN_MAX_FAILS) {
    cache.put('pinLocked', '1', PIN_LOCK_SECONDS);
    cache.remove('pinFails');
  } else {
    cache.put('pinFails', String(fails), PIN_LOCK_SECONDS);
  }
  throw userError('Wrong PIN.', 'BAD_PIN');
}

/* ------------------------------------------------------------------ */
/* Sheet helpers                                                       */
/* ------------------------------------------------------------------ */

function sheet(name) {
  const s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!s) throw new Error('Missing tab: ' + name + '. Run setup() once.');
  return s;
}

function rows(name) {
  const s = sheet(name);
  const last = s.getLastRow();
  if (last < 2) return [];
  return s.getRange(2, 1, last - 1, HEADERS[name].length).getValues();
}

function getRoster() {
  return rows(SHEETS.roster)
    .map(function (r) {
      return { alias: String(r[0]).trim(), workshop: String(r[1]).trim().toUpperCase() };
    })
    .filter(function (r) { return r.alias && r.workshop && r.alias.length <= LIMITS.alias; });
}

function parseQuestion(r) {
  const type = String(r[1]).trim().toLowerCase();
  const activeRaw = String(r[4]).trim();
  return {
    id: String(r[0]).trim(),
    type: type,
    prompt: String(r[2]).trim(),
    choices: type === 'mc'
      ? String(r[3]).split('|').map(function (c) { return c.trim(); }).filter(Boolean)
      : [],
    // Blank counts as active. FALSE / no / 0 retires a question.
    active: !/^(false|no|n|0)$/i.test(activeRaw),
  };
}

function getQuestionById(id) {
  const all = rows(SHEETS.questions);
  for (let i = 0; i < all.length; i++) {
    if (String(all[i][0]).trim() === id) return parseQuestion(all[i]);
  }
  return null;
}

/** The question scheduled for a date (yyyy-MM-dd), or null. Later Schedule rows win. */
function scheduledQuestion(date, includeInactive) {
  let qid = '';
  rows(SHEETS.schedule).forEach(function (r) {
    if (dateStr(r[0]) === date && String(r[1]).trim()) qid = String(r[1]).trim();
  });
  if (!qid) return null;
  const q = getQuestionById(qid);
  if (!q || !q.prompt || TYPES.indexOf(q.type) === -1) return null;
  if (q.type === 'mc' && q.choices.length < 2) return null;
  if (!q.active && !includeInactive) return null;
  return q;
}

function publicQuestion(q) {
  return { id: q.id, type: q.type, prompt: q.prompt, choices: q.choices };
}

function readResponses(from, to, workshop, roster) {
  const wsByAlias = {};
  roster.forEach(function (r) { wsByAlias[r.alias] = r.workshop; });
  const out = [];
  rows(SHEETS.responses).forEach(function (r) {
    const d = dateStr(r[1]);
    if (!d || d < from || d > to) return;
    const alias = String(r[4]).trim();
    const ws = wsByAlias[alias] || '';
    if (workshop && ws !== workshop) return;
    out.push({
      timestamp: r[0] instanceof Date ? r[0] : null,
      date: d,
      workshop: ws,
      alias: alias,
      questionId: String(r[2]).trim(),
      questionText: String(r[3]),
      answer: String(r[5]),
    });
  });
  return out;
}

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function userError(message, code) {
  const e = new Error(message);
  e.isUserError = true;
  e.code = code || '';
  return e;
}

function todayStr() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
}

/** Normalizes a Sheet date cell or a 'yyyy-MM-dd' string. Returns '' if invalid. */
function dateStr(v) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  const s = String(v == null ? '' : v).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function cleanStr(v, max) {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  return s.length > 0 && s.length <= max ? s : '';
}

function parseWorkshop(v) {
  const s = String(v == null ? '' : v).trim().toUpperCase();
  if (!s || s === 'ALL') return '';
  if (!/^[A-Z0-9]{1,5}$/.test(s)) throw userError('Bad workshop.');
  return s;
}

/**
 * Leading apostrophe = store as plain text. Stops Sheets from turning answers
 * into formulas ("=..."), dates ("1/2"), percents ("50%"), or booleans.
 * Sheets hides the apostrophe and getValues() returns the original text.
 */
function asText(v) {
  return "'" + String(v);
}

/** CSV cell, quoted, with spreadsheet-formula protection. */
function csvCell(v) {
  let s = String(v == null ? '' : v);
  const isPlainNumber = /^-?(\d+(\.\d+)?|\.\d+)$/.test(s);
  if (!isPlainNumber && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

/* ------------------------------------------------------------------ */
/* One-time setup: run this from the editor once                       */
/* ------------------------------------------------------------------ */

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(TZ);

  Object.keys(HEADERS).forEach(function (name) {
    let s = ss.getSheetByName(name);
    if (!s) s = ss.insertSheet(name);
    if (s.getLastRow() === 0) {
      s.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]).setFontWeight('bold');
      s.setFrozenRows(1);
    }
  });

  // Roster: aliases only. Never real names.
  const roster = sheet(SHEETS.roster);
  if (roster.getLastRow() < 2) {
    const r = [];
    for (let i = 1; i <= 8; i++) r.push(['A' + i, 'A']);
    for (let i = 1; i <= 7; i++) r.push(['B' + i, 'B']);
    roster.getRange(2, 1, r.length, 2).setValues(r);
  }

  // Sample questions so you can test right away.
  const questions = sheet(SHEETS.questions);
  if (questions.getLastRow() < 2) {
    questions.getRange(2, 1, 3, 5).setValues([
      ['q001', 'mc', 'How are you feeling about today?', 'Ready to go | Okay | Tired | Need a minute', 'TRUE'],
      ['q002', 'number', 'What is 7 × 8?', '', 'TRUE'],
      ['q003', 'text', 'What is one thing you did well this week?', '', 'TRUE'],
    ]);
  }
  questions.getRange('B2:B').setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(TYPES, true).setAllowInvalid(false).build()
  );
  questions.setColumnWidth(3, 380);
  questions.setColumnWidth(4, 320);

  // Schedule: today's date -> first sample question.
  const schedule = sheet(SHEETS.schedule);
  schedule.getRange('A2:A').setNumberFormat('yyyy-mm-dd');
  schedule.getRange('B2:B').setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInRange(questions.getRange('A2:A'), true).setAllowInvalid(false).build()
  );
  if (schedule.getLastRow() < 2) {
    schedule.getRange(2, 1, 1, 2).setValues([[todayStr(), 'q001']]);
  }

  const responses = sheet(SHEETS.responses);
  responses.getRange('A2:A').setNumberFormat('yyyy-mm-dd hh:mm:ss');
  responses.setColumnWidth(4, 320);
  responses.setColumnWidth(6, 320);

  // Remove the default empty tab if present.
  const blank = ss.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(blank);

  console.log('Setup complete. Next: set TEACHER_PIN in Project Settings > Script Properties.');
}
