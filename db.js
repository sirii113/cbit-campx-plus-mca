import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbSecurityPinsCsvPath = path.join(dataDir, 'realtime_security_pins.csv');
const sqlitePath = path.join(dataDir, 'cbit_campx.db');

const isPostgres = Boolean(process.env.DATABASE_URL);
let sqliteDb = null;
let pgPool = null;

function escapeCsvCell(value) {
  const str = value === undefined || value === null ? '' : String(value);
  return `"${str.replace(/"/g, '""')}"`;
}

export function writeSecurityPinsCsv(records) {
  const headers = ['id', 'facultyName', 'facultyEmail', 'pin', 'role', 'action', 'updatedBy', 'updatedAt'];
  const lines = [headers.join(',')];
  for (const rec of records) {
    lines.push(headers.map(h => escapeCsvCell(rec[h] || '')).join(','));
  }
  fs.writeFileSync(dbSecurityPinsCsvPath, lines.join('\n') + '\n', 'utf8');
}

async function queryAll(sql, params = []) {
  if (isPostgres) {
    let idx = 0;
    const pgSql = sql.replace(/\?/g, () => `$${++idx}`);
    const res = await pgPool.query(pgSql, params);
    return res.rows;
  }
  return sqliteDb.prepare(sql).all(...params);
}

async function queryOne(sql, params = []) {
  const rows = await queryAll(sql, params);
  return rows[0] || null;
}

async function execute(sql, params = []) {
  if (isPostgres) {
    let idx = 0;
    const pgSql = sql.replace(/\?/g, () => `$${++idx}`);
    return await pgPool.query(pgSql, params);
  }
  return sqliteDb.prepare(sql).run(...params);
}

export function getDbInfo() {
  return {
    engine: isPostgres ? 'PostgreSQL (Cloud Persistent DB)' : 'SQLite WAL (ACID Relational DB)',
    location: isPostgres ? 'DATABASE_URL (Cloud)' : sqlitePath,
    csvBackup: dbSecurityPinsCsvPath
  };
}

export async function initDb() {
  if (isPostgres) {
    pgPool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false }
    });
  } else {
    sqliteDb = new DatabaseSync(sqlitePath);
    sqliteDb.exec('PRAGMA journal_mode = WAL;');
    sqliteDb.exec('PRAGMA busy_timeout = 5000;');
  }

  const ddl = [
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      name TEXT,
      email TEXT,
      roll_no TEXT,
      roll_no_compact TEXT,
      password_hash TEXT,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_users_email ON users (email)`,
    `CREATE INDEX IF NOT EXISTS idx_users_roll ON users (roll_no)`,
    `CREATE INDEX IF NOT EXISTS idx_users_roll_compact ON users (roll_no_compact)`,
    `CREATE TABLE IF NOT EXISTS logins (
      id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      server_received_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS marks_state (
      id TEXT PRIMARY KEY,
      meta_json TEXT NOT NULL,
      marks_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS student_marks (
      student_roll TEXT NOT NULL,
      course_code TEXT NOT NULL,
      data_json TEXT NOT NULL,
      updated_by TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (student_roll, course_code)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_student_marks_roll ON student_marks (student_roll)`,
    `CREATE INDEX IF NOT EXISTS idx_student_marks_course ON student_marks (course_code)`,
    `CREATE TABLE IF NOT EXISTS seniors_state (
      id TEXT PRIMARY KEY,
      seniors_json TEXT NOT NULL,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS notices (
      id TEXT PRIMARY KEY,
      category TEXT,
      course_code TEXT,
      title TEXT NOT NULL,
      exam_date TEXT,
      payload_json TEXT NOT NULL,
      server_received_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS authorized_pins (
      pin TEXT PRIMARY KEY,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS security_pins (
      id TEXT PRIMARY KEY,
      faculty_name TEXT,
      faculty_email TEXT UNIQUE,
      pin TEXT NOT NULL,
      role TEXT,
      action TEXT,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS remedial_actions (
      id TEXT PRIMARY KEY,
      student_roll TEXT NOT NULL,
      student_name TEXT NOT NULL,
      course_code TEXT NOT NULL,
      action_type TEXT NOT NULL,
      target_shortfall TEXT,
      notes TEXT,
      assigned_by TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_remedial_roll ON remedial_actions (student_roll)`
  ];

  for (const stmt of ddl) {
    if (isPostgres) {
      await pgPool.query(stmt);
    } else {
      sqliteDb.exec(stmt);
    }
  }

  await seedFromLegacyJson();
}

function readJsonSafe(filename, fallback) {
  const full = path.join(dataDir, filename);
  if (!fs.existsSync(full)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch {
    return fallback;
  }
}

async function seedFromLegacyJson() {
  const now = new Date().toISOString();

  // Seed authorized pins
  const pinCount = await queryOne('SELECT COUNT(*) AS cnt FROM authorized_pins');
  if (Number(pinCount?.cnt || 0) === 0) {
    const legacyPins = readJsonSafe('realtime_pins.json', ['CBIT-FAC-2025', '1601-FAC', 'MCA-FAC-2025']);
    for (const p of legacyPins) {
      const clean = String(p).trim().toUpperCase();
      if (clean) {
        await execute('INSERT INTO authorized_pins (pin, created_at) VALUES (?, ?) ON CONFLICT (pin) DO NOTHING', [clean, now]);
      }
    }
  }

  // Seed security pins
  const secCount = await queryOne('SELECT COUNT(*) AS cnt FROM security_pins');
  if (Number(secCount?.cnt || 0) === 0) {
    const legacySec = readJsonSafe('realtime_security_pins.json', [
      {
        id: 'sec_pin_01',
        facultyName: 'Dr. B. Indira (HoD)',
        facultyEmail: 'b.indira@cbit.ac.in',
        pin: 'CBIT-FAC-2025',
        role: 'HoD / Admin',
        action: 'System Init',
        updatedBy: 'System Init',
        updatedAt: now
      },
      {
        id: 'sec_pin_02',
        facultyName: 'CBIT MCA Department Staff',
        facultyEmail: 'mca_dept@cbit.ac.in',
        pin: '1601-FAC',
        role: 'Faculty',
        action: 'System Init',
        updatedBy: 'System Init',
        updatedAt: now
      }
    ]);
    for (const rec of legacySec) {
      await upsertSecurityPinRecord(rec, false);
    }
  }
  const allSec = await getSecurityPinRecords();
  writeSecurityPinsCsv(allSec);

  // Seed users
  const userCount = await queryOne('SELECT COUNT(*) AS cnt FROM users');
  if (Number(userCount?.cnt || 0) === 0) {
    const legacyUsers = readJsonSafe('realtime_users.json', []);
    for (const u of legacyUsers) {
      if (u && (u.email || u.rollNo || u.id)) {
        await insertUser(u);
      }
    }
  }

  // Seed marks
  const marksCount = await queryOne('SELECT COUNT(*) AS cnt FROM marks_state');
  if (Number(marksCount?.cnt || 0) === 0) {
    const legacyMarks = readJsonSafe('realtime_marks.json', { meta: { lastUpdated: now }, marks: {} });
    await saveMarksState(legacyMarks.marks || {}, legacyMarks.meta || { serverTimestamp: now });
  }

  // Seed seniors
  const seniorsCount = await queryOne('SELECT COUNT(*) AS cnt FROM seniors_state');
  if (Number(seniorsCount?.cnt || 0) === 0) {
    const legacySeniors = readJsonSafe('realtime_seniors.json', []);
    if (Array.isArray(legacySeniors) && legacySeniors.length > 0) {
      await saveSeniorsState(legacySeniors, 'System Init');
    }
  }

  // Seed notices
  const noticesCount = await queryOne('SELECT COUNT(*) AS cnt FROM notices');
  if (Number(noticesCount?.cnt || 0) === 0) {
    const legacyNotices = readJsonSafe('realtime_notices.json', [
      {
        id: 'notice_slip_1',
        category: 'Slip Test',
        courseCode: '25MCC101',
        title: 'Slip Test-1: Data Structures Using C++ (5 Marks)',
        examDate: '2026-12-02 · 10:00 AM',
        syllabusFocus: 'Linked Lists, Stacks, Queues & Binary Tree Traversals',
        postedBy: 'Dr. B. Indira (HoD)',
        createdAt: now
      },
      {
        id: 'notice_mid_1',
        category: 'Mid Exam',
        courseCode: 'ALL R-25',
        title: 'Mid-Term Examination - I (20 Marks)',
        examDate: '2026-12-14 · 09:30 AM',
        syllabusFocus: 'Units I & II across all 25MCC Theory Courses',
        postedBy: 'Examination Cell · MCA',
        createdAt: now
      }
    ]);
    for (const n of legacyNotices) {
      await addNotice(n);
    }
  }

  // Seed logins
  const loginsCount = await queryOne('SELECT COUNT(*) AS cnt FROM logins');
  if (Number(loginsCount?.cnt || 0) === 0) {
    const legacyLogins = readJsonSafe('realtime_logins.json', []);
    for (const l of legacyLogins.slice(0, 200)) {
      await addLoginEvent(l);
    }
  }
}

export async function addLoginEvent(loginEvent) {
  const id = String(loginEvent.id || `login_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const serverReceivedAt = loginEvent.serverReceivedAt || new Date().toISOString();
  const payload = { ...loginEvent, id, serverReceivedAt };
  await execute(
    `INSERT INTO logins (id, payload_json, server_received_at) VALUES (?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET payload_json = excluded.payload_json, server_received_at = excluded.server_received_at`,
    [id, JSON.stringify(payload), serverReceivedAt]
  );
  const row = await queryOne('SELECT COUNT(*) AS cnt FROM logins');
  return Number(row?.cnt || 0);
}

export async function getLogins(limit = 200) {
  const rows = await queryAll('SELECT payload_json FROM logins ORDER BY server_received_at DESC LIMIT ?', [limit]);
  return rows.map(r => JSON.parse(r.payload_json));
}

export async function insertUser(user) {
  const id = String(user.id || `user_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const email = user.email ? String(user.email).trim().toLowerCase() : null;
  const rollNo = user.rollNo ? String(user.rollNo).trim().toLowerCase() : null;
  const rollCompact = rollNo ? rollNo.replace(/-/g, '') : null;
  const createdAt = user.serverRegisteredAt || user.createdAt || new Date().toISOString();
  const payload = { ...user, id, serverRegisteredAt: createdAt };

  await execute(
    `INSERT INTO users (id, role, name, email, roll_no, roll_no_compact, password_hash, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       role = excluded.role,
       name = excluded.name,
       email = excluded.email,
       roll_no = excluded.roll_no,
       roll_no_compact = excluded.roll_no_compact,
       password_hash = excluded.password_hash,
       payload_json = excluded.payload_json`,
    [id, user.role || 'student', user.name || '', email, rollNo, rollCompact, user.passwordHash || null, JSON.stringify(payload), createdAt]
  );
  const cnt = await queryOne('SELECT COUNT(*) AS cnt FROM users');
  return Number(cnt?.cnt || 0);
}

export async function getAllSafeUsers() {
  const rows = await queryAll('SELECT payload_json FROM users ORDER BY created_at DESC');
  return rows.map(r => {
    const { password, passwordHash, ...safe } = JSON.parse(r.payload_json);
    return safe;
  });
}

export async function findUserByIdentifier(identifier) {
  const cleanId = String(identifier).trim().toLowerCase();
  const cleanNoDash = cleanId.replace(/-/g, '');
  const row = await queryOne(
    `SELECT payload_json, password_hash FROM users
     WHERE email = ? OR roll_no = ? OR roll_no_compact = ?
     ORDER BY created_at DESC LIMIT 1`,
    [cleanId, cleanId, cleanNoDash]
  );
  if (!row) return null;
  const parsed = JSON.parse(row.payload_json);
  if (row.password_hash && !parsed.passwordHash) parsed.passwordHash = row.password_hash;
  return parsed;
}

export async function updateUserPasswordByIdentifier(cleanEmail, hashedPassword, roleFallback) {
  const existing = await findUserByIdentifier(cleanEmail);
  const now = new Date().toISOString();
  if (existing) {
    existing.passwordHash = hashedPassword;
    delete existing.password;
    existing.passwordResetAt = now;
    await insertUser(existing);
    return;
  }
  await insertUser({
    id: `user_${Date.now()}`,
    email: cleanEmail,
    passwordHash: hashedPassword,
    role: roleFallback,
    passwordResetAt: now,
    createdAt: now
  });
}

export async function saveMarksState(marksData, meta) {
  const now = meta?.serverTimestamp || new Date().toISOString();
  const updatedBy = meta?.updatedBy || 'Faculty Member';
  const safeMarks = marksData || {};

  if (isPostgres) {
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO marks_state (id, meta_json, marks_json, updated_at) VALUES ('current', $1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET meta_json = excluded.meta_json, marks_json = excluded.marks_json, updated_at = excluded.updated_at`,
        [JSON.stringify(meta || { serverTimestamp: now }), JSON.stringify(safeMarks), now]
      );
      for (const [roll, coursesMap] of Object.entries(safeMarks)) {
        if (!coursesMap || typeof coursesMap !== 'object') continue;
        for (const [courseCode, rowObj] of Object.entries(coursesMap)) {
          await client.query(
            `INSERT INTO student_marks (student_roll, course_code, data_json, updated_by, updated_at)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (student_roll, course_code) DO UPDATE SET
               data_json = excluded.data_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
            [roll, courseCode, JSON.stringify(rowObj), updatedBy, now]
          );
        }
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    return;
  }

  sqliteDb.exec('BEGIN');
  try {
    await execute(
      `INSERT INTO marks_state (id, meta_json, marks_json, updated_at) VALUES ('current', ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET meta_json = excluded.meta_json, marks_json = excluded.marks_json, updated_at = excluded.updated_at`,
      [JSON.stringify(meta || { serverTimestamp: now }), JSON.stringify(safeMarks), now]
    );
    const stmt = sqliteDb.prepare(
      `INSERT INTO student_marks (student_roll, course_code, data_json, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (student_roll, course_code) DO UPDATE SET
         data_json = excluded.data_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    );
    for (const [roll, coursesMap] of Object.entries(safeMarks)) {
      if (!coursesMap || typeof coursesMap !== 'object') continue;
      for (const [courseCode, rowObj] of Object.entries(coursesMap)) {
        stmt.run(roll, courseCode, JSON.stringify(rowObj), updatedBy, now);
      }
    }
    sqliteDb.exec('COMMIT');
  } catch (err) {
    sqliteDb.exec('ROLLBACK');
    throw err;
  }
}

export async function getMarksByStudent(rollNo) {
  const rows = await queryAll(
    'SELECT course_code AS "courseCode", data_json AS "dataJson", updated_by AS "updatedBy", updated_at AS "updatedAt" FROM student_marks WHERE UPPER(student_roll) = ?',
    [String(rollNo).trim().toUpperCase()]
  );
  const courses = {};
  for (const r of rows) {
    courses[r.courseCode] = JSON.parse(r.dataJson);
  }
  return courses;
}

export async function getMarksByCourse(courseCode) {
  const rows = await queryAll(
    'SELECT student_roll AS "studentRoll", data_json AS "dataJson", updated_by AS "updatedBy", updated_at AS "updatedAt" FROM student_marks WHERE UPPER(course_code) = ?',
    [String(courseCode).trim().toUpperCase()]
  );
  const students = {};
  for (const r of rows) {
    students[r.studentRoll] = JSON.parse(r.dataJson);
  }
  return students;
}

export async function getMarksState() {
  const row = await queryOne(`SELECT meta_json, marks_json FROM marks_state WHERE id = 'current'`);
  if (!row) return { meta: { serverTimestamp: new Date().toISOString() }, marks: {} };
  return { meta: JSON.parse(row.meta_json), marks: JSON.parse(row.marks_json) };
}

export async function saveSeniorsState(seniors, updatedBy = 'Faculty') {
  const now = new Date().toISOString();
  await execute(
    `INSERT INTO seniors_state (id, seniors_json, updated_by, updated_at) VALUES ('current', ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET seniors_json = excluded.seniors_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    [JSON.stringify(seniors || []), updatedBy, now]
  );
  return now;
}

export async function getSeniorsState() {
  const row = await queryOne(`SELECT seniors_json FROM seniors_state WHERE id = 'current'`);
  return row ? JSON.parse(row.seniors_json) : [];
}

export async function getAuthorizedPinsList() {
  const rows = await queryAll('SELECT pin FROM authorized_pins ORDER BY created_at DESC');
  const pins = rows.map(r => r.pin);
  return pins.length > 0 ? pins : ['CBIT-FAC-2025', '1601-FAC', 'MCA-FAC-2025'];
}

export async function replaceAuthorizedPin(cleanCurrent, cleanNew) {
  const now = new Date().toISOString();
  await execute('DELETE FROM authorized_pins WHERE UPPER(pin) = ?', [cleanCurrent.toUpperCase()]);
  await execute('INSERT INTO authorized_pins (pin, created_at) VALUES (?, ?) ON CONFLICT (pin) DO NOTHING', [cleanNew.toUpperCase(), now]);
}

export async function getSecurityPinRecords() {
  const rows = await queryAll(
    'SELECT id, faculty_name AS "facultyName", faculty_email AS "facultyEmail", pin, role, action, updated_by AS "updatedBy", updated_at AS "updatedAt" FROM security_pins ORDER BY updated_at DESC'
  );
  return rows;
}

export async function upsertSecurityPinRecord({ id, facultyName, facultyEmail, pin, role = 'Faculty', updatedBy = 'System', action = 'Entered', updatedAt }, syncCsv = true) {
  if (!pin) return null;
  const cleanEmail = (facultyEmail || 'faculty@cbit.ac.in').trim().toLowerCase();
  const cleanPin = String(pin).trim().toUpperCase();
  const now = updatedAt || new Date().toISOString();
  const recId = id || `sec_pin_${Date.now()}`;
  const cleanName = facultyName || cleanEmail.split('@')[0];

  await execute(
    `INSERT INTO security_pins (id, faculty_name, faculty_email, pin, role, action, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (faculty_email) DO UPDATE SET
       faculty_name = excluded.faculty_name,
       pin = excluded.pin,
       role = excluded.role,
       action = excluded.action,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`,
    [recId, cleanName, cleanEmail, cleanPin, role, action, updatedBy, now]
  );

  const all = await getSecurityPinRecords();
  if (syncCsv) {
    writeSecurityPinsCsv(all);
  }
  return all.find(r => r.facultyEmail === cleanEmail) || { id: recId, facultyName: cleanName, facultyEmail: cleanEmail, pin: cleanPin, role, action, updatedBy, updatedAt: now };
}

export async function getNoticesList() {
  const rows = await queryAll('SELECT payload_json FROM notices ORDER BY server_received_at DESC LIMIT 100');
  return rows.map(r => JSON.parse(r.payload_json));
}

export async function addNotice(notice) {
  const id = String(notice.id || `notice_${Date.now()}`);
  const now = notice.serverReceivedAt || new Date().toISOString();
  const payload = { ...notice, id, serverReceivedAt: now };
  await execute(
    `INSERT INTO notices (id, category, course_code, title, exam_date, payload_json, server_received_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       category = excluded.category,
       course_code = excluded.course_code,
       title = excluded.title,
       exam_date = excluded.exam_date,
       payload_json = excluded.payload_json,
       server_received_at = excluded.server_received_at`,
    [id, notice.category || 'General', notice.courseCode || 'ALL', notice.title, notice.examDate || '', JSON.stringify(payload), now]
  );
  const cnt = await queryOne('SELECT COUNT(*) AS cnt FROM notices');
  return Number(cnt?.cnt || 0);
}

export async function deleteNoticeById(id) {
  await execute('DELETE FROM notices WHERE id = ?', [id]);
  const cnt = await queryOne('SELECT COUNT(*) AS cnt FROM notices');
  return Number(cnt?.cnt || 0);
}

export async function exportFullBackup() {
  return {
    exportedAt: new Date().toISOString(),
    engine: getDbInfo().engine,
    users: await getAllSafeUsers(),
    marks: await getMarksState(),
    seniors: await getSeniorsState(),
    notices: await getNoticesList(),
    logins: await getLogins(200),
    authorizedPins: await getAuthorizedPinsList(),
    securityPins: await getSecurityPinRecords()
  };
}

export async function restoreFullBackup(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') {
    throw new Error('Invalid backup payload.');
  }
  if (snapshot.marks?.marks) {
    await saveMarksState(snapshot.marks.marks, snapshot.marks.meta || {});
  }
  if (Array.isArray(snapshot.seniors)) {
    await saveSeniorsState(snapshot.seniors, 'Admin Restore');
  }
  if (Array.isArray(snapshot.notices)) {
    for (const n of snapshot.notices) {
      if (n?.title) await addNotice(n);
    }
  }
  if (Array.isArray(snapshot.securityPins)) {
    for (const sp of snapshot.securityPins) {
      if (sp?.pin) await upsertSecurityPinRecord(sp, false);
    }
    writeSecurityPinsCsv(await getSecurityPinRecords());
  }
  return true;
}

export async function getRemedialActions(studentRoll = '') {
  if (studentRoll) {
    return await queryAll(
      `SELECT id, student_roll AS "studentRoll", student_name AS "studentName", course_code AS "courseCode",
              action_type AS "actionType", target_shortfall AS "targetShortfall", notes, assigned_by AS "assignedBy",
              status, created_at AS "createdAt"
       FROM remedial_actions WHERE UPPER(student_roll) = ? ORDER BY created_at DESC LIMIT 100`,
      [String(studentRoll).trim().toUpperCase()]
    );
  }
  return await queryAll(
    `SELECT id, student_roll AS "studentRoll", student_name AS "studentName", course_code AS "courseCode",
            action_type AS "actionType", target_shortfall AS "targetShortfall", notes, assigned_by AS "assignedBy",
            status, created_at AS "createdAt"
     FROM remedial_actions ORDER BY created_at DESC LIMIT 100`
  );
}

export async function addRemedialAction(entry) {
  const id = String(entry.id || `rem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const createdAt = new Date().toISOString();
  await execute(
    `INSERT INTO remedial_actions (id, student_roll, student_name, course_code, action_type, target_shortfall, notes, assigned_by, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      String(entry.studentRoll || '').trim().toUpperCase(),
      entry.studentName || 'MCA Scholar',
      entry.courseCode || '25MCC101',
      entry.actionType || 'remedial',
      entry.targetShortfall || 'Target 16/40 CIE',
      entry.notes || '',
      entry.assignedBy || 'Faculty Mentor',
      entry.status || 'Pending',
      createdAt
    ]
  );
  return { id, ...entry, status: entry.status || 'Pending', createdAt };
}

export async function updateRemedialStatus(id, status = 'Completed') {
  await execute('UPDATE remedial_actions SET status = ? WHERE id = ?', [status, id]);
  return true;
}
