// Run from server/ or the backend container after startup migrations. Preview by default.
// --apply <digest> backfills verified logins and retires remaining unprotected
// NULL accounts once. Never import DRDB here: startup patches can write data.
const path = require('node:path');
const fs = require('node:fs');
const { Op } = require('sequelize');
const { retirePersonnel, AUTO_RETIRE_EXEMPT_ROLES } = require('../api/services/personnelRetirement');
const marker = 'personnelLastLoginRecoveryV1';
const { createHash } = require('node:crypto');
const moment = require('moment-timezone');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });
const zone = process.env.TIMEZONE || 'America/Toronto';
const format = 'YYYY-MM-DD HH:mm:ss';
const normalize = value => (value || '').trim().toLowerCase();

// DRDB activity logs have seven fields. Reject malformed records before
// planning retirements, since skipping a login could leave an account NULL.
function parseActivityCsv(text, file = 'activity log') {
  const rows = [];
  let row = [], field = '', quoted = false, closed = false;
  function invalid(reason) {
    throw Error(file + ': record ' + (rows.length + 1) + ': ' + reason);
  }
  for (let i = text.startsWith('\uFEFF') ? 1 : 0; i <= text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === undefined) invalid('unterminated quoted field');
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
      continue;
    }

    const end = ch === undefined || ch === '\n' || ch === '\r';
    if (end || ch === ',') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (end && !row.length && !field && !closed) continue;
      row.push(field);
      field = '';
      closed = false;
      if (end) {
        if (row.length !== 7) invalid('expected 7 columns, got ' + row.length);
        rows.push(row);
        row = [];
      }
    } else if (closed) invalid('unexpected text after closing quote');
    else if (ch === '"') {
      if (field) invalid('unexpected quote');
      quoted = true;
    } else field += ch;
  }
  return rows;
}

const recoveryDays = 180;
function windowStart(now, days) {
  // Logs only record minutes. Include the entire boundary minute.
  return now.clone().subtract(days * 24, 'hours').startOf('minute');
}

function readLogs(dir, now = moment.tz(zone), days = recoveryDays) {
  const start = windowStart(now, days);
  const skipped = { metadata: 0, olderWeeks: 0 };
  const events = [];
  let files = 0;
  function scan(folder) {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      if (entry.name.startsWith('._') || entry.name === '__MACOSX') {
        skipped.metadata++;
        continue;
      }
      if (entry.isDirectory()) scan(file);
      if (!entry.isFile() || !/\.csv$/i.test(entry.name)) continue;
      // DRDB names weekly files for their first day. Always read an
      // overlapping week and nonstandard filenames, regardless of mtime.
      const weekly = /^Log_(\d{4}_\d{2}_\d{2})\.csv$/i.exec(entry.name);
      if (weekly) {
        const week = moment.tz(weekly[1], 'YYYY_MM_DD', true, zone);
        if (week.isValid() && week.add(7, 'days').isSameOrBefore(start)) {
          skipped.olderWeeks++;
          continue;
        }
      }
      const [header, ...rows] = parseActivityCsv(fs.readFileSync(file, 'utf8'), file);
      if (header?.join(',') !== 'Type,User,Email,Lab,Log,Date,Time') throw Error('Unexpected header: ' + file);
      files++;
      for (const [kind, name, email, , note, date, time] of rows) {
        if (['Log in', 'User Created', 'Personnel Deleted', 'Personnel Auto Retired'].includes(kind))
          events.push([kind, name, email, note, date, time]);
      }
    }
  }
  scan(dir);
  return [files, events, skipped];
}

function plan([files, events, skipped], people, now, days = recoveryDays) {
  const start = windowStart(now, days);
  const cutoff = start.format(format);
  const logins = new Map(), created = new Map(), removed = new Map();
  const counts = new Map(), weeks = new Set();
  const latest = (map, key, date) => map.set(key, [map.get(key) || '', date].sort()[1]);
  let successes = 0, first = '', last = '';
  for (const [kind, name, address, note, date, time] of events) {
    const email = normalize(address);
    const stamp = moment.tz(date + ' ' + time, 'MM/DD/YYYY H:m', true, zone);
    if (!stamp.isValid() || stamp.isAfter(now)) throw Error('Invalid or future CSV timestamp: ' + date + ' ' + time);
    if (stamp.isBefore(start)) continue;
    const at = stamp.format(format);
    if (kind === 'User Created') {
      latest(created, normalize(note.replace(/^created /i, '')), at);
    } else if (kind !== 'Log in') {
      const id = note.match(/(?:removed \(|, id )(\d+)\)/i);
      if (!id) throw Error('Unrecognized retirement event on ' + date);
      latest(removed, Number(id[1]), at);
    } else {
      if (!email || note.trim() !== 'logged in successfully!') throw Error('Unexpected login on ' + date);
      successes++;
      weeks.add(stamp.clone().day(0).format('YYYY-MM-DD'));
      if (!first || at < first) first = at;
      if (at > last) last = at;
      if (!logins.has(email) || at > logins.get(email).at) logins.set(email, { at, name });
    }
  }
  if (!successes) throw Error('No successful logins found in the last ' + days + ' days across ' + files + ' CSV files');
  for (const p of people) {
    const key = normalize(p.Email);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const summary = {}, details = [], safe = [], retire = [];
  for (const p of people) {
    const key = normalize(p.Email), event = logins.get(key);
    const at = event?.at;
    const exempt = AUTO_RETIRE_EXEMPT_ROLES.includes(p.Role);
    let status;
    if (p.Retired) status = 'retired';
    else if (p.LastLogin) status = 'populated';
    else if (!event) status = 'noMatch';
    else if (counts.get(key) !== 1 || normalize(p.Name) !== normalize(event.name)) status = 'checkIdentity';
    else if (at < p.createdAt.slice(0, 16) || at <= created.get(key) || at <= removed.get(p.id) || p.temporaryPassword) status = 'checkAccountHistory';
    else {
      status = exempt ? 'protected' : 'recent';
      safe.push({ id: p.id, email: p.Email, name: p.Name, role: p.Role, updated: p.updatedAt, at });
    }
    if (!p.Retired && !p.LastLogin && !['recent', 'protected'].includes(status)) {
      if (exempt) status = 'protectedNull';
      else {
        retire.push({ id: p.id, email: p.Email, role: p.Role, updated: p.updatedAt, reason: status });
        status = 'retireNull:' + status;
      }
    }
    summary[status] = (summary[status] || 0) + 1;
    if (!p.Retired) details.push({ id: p.id, role: p.Role, csv: at, current: p.LastLogin, status });
  }
  const digest = createHash('sha256').update(JSON.stringify([process.env.DB_HOST, process.env.DB_NAME, zone, days, safe, retire, summary])).digest('hex');
  return { safe, retire, report: { zone, days, cutoff, files, skipped, successes, first, last, loginWeeks: [...weeks].sort(),
    distinctEmails: logins.size, unmatchedEmails: [...logins.keys()].filter(k => !counts.has(k)).length,
    people: people.length, populated: people.filter(p => p.LastLogin).length,
    summary, details, proposedUpdates: safe.length, immediateRetirements: retire.length, digest } };
}

async function applyPlan(model, transaction, { safe, retire, report }, digest) {
  if (digest !== report.digest) throw Error('Plan changed. Review a new dry run.');
  // Unique setting and all personnel changes commit or roll back together.
  await model.systemSetting.create({ SettingKey: marker, SettingValue: digest }, { transaction });
  for (const p of safe) {
    const [changed] = await model.personnel.update(
      { LastLogin: moment.tz(p.at, format, zone).toDate() },
      { where: { id: p.id, Retired: false, LastLogin: null }, transaction, silent: true });
    if (changed !== 1) throw Error('Account changed: ' + p.id);
  }
  for (const p of retire) {
    const result = await retirePersonnel(model, p.id, {
      transaction,
      eligibility: { Retired: false, LastLogin: null, Role: { [Op.notIn]: AUTO_RETIRE_EXEMPT_ROLES } },
    });
    if (!result) throw Error('Account changed: ' + p.id);
  }
}

async function main(args) {
  const apply = args[0] === '--apply' && args.length === 2;
  if (!apply && args.length && !(args.length === 1 && args[0] === '--dry-run')) throw Error('Use --dry-run or --apply <digest>');
  if (!moment.tz.zone(zone)) throw Error('Unknown TIMEZONE');
  process.chdir(path.resolve(__dirname, '..'));
  const now = moment.tz(zone);
  const logs = readLogs('api/logs', now);
  const { sequelize } = require('../config/general');
  const model = { sequelize };
  try {
    for (const key of ['personnel', 'personnelHistory', 'study', 'experimenter', 'systemSetting']) {
      model[key] = sequelize.import(path.resolve('api/models/SequelizeAuto', key[0].toUpperCase() + key.slice(1)));
    }
    const inspect = async transaction => {
      if (await model.systemSetting.findOne({ where: { SettingKey: marker }, transaction }))
        throw Error('One-time recovery already applied.');
      const people = await sequelize.query(
        'SELECT id, Name, Email, Role, Retired, temporaryPassword, CAST(createdAt AS CHAR) AS createdAt, ' +
        'CAST(updatedAt AS CHAR) AS updatedAt, CAST(LastLogin AS CHAR) AS LastLogin FROM Personnel ORDER BY id' +
        (apply ? ' FOR UPDATE' : ''), { type: 'SELECT', transaction });
      const result = plan(logs, people, now);
      console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...result.report }, null, 2));
      if (apply) await applyPlan(model, transaction, result, args[1]);
      return result;
    };
    if (!apply) return await inspect(undefined);
    const { safe, retire } = await sequelize.transaction(inspect);
    console.log('Committed. Backfilled:', safe.length, 'Retired:', retire.length);
    const log = require('../api/controllers/log');
    for (const p of retire) {
      await log.createLog('Personnel Auto Retired', {},
        'One-time recovery: no verified login (' + p.reason + ', id ' + p.id + ').');
    }
  } finally { await sequelize.close(); }
}

module.exports = { parseActivityCsv, readLogs, plan, applyPlan };
if (require.main === module) main(process.argv.slice(2)).catch(err => {
  console.error(err.code || err.message);
  process.exitCode = 1;
});
