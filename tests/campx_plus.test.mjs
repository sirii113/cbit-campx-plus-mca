import './setup_env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import { app, signAuthToken } from '../server.js';

function getCbitAttendanceMarks(attendancePct = 90) {
  const pct = Number(attendancePct) || 0;
  if (pct >= 85) return 5;
  if (pct >= 80) return 4;
  if (pct >= 75) return 3;
  if (pct >= 70) return 2;
  if (pct >= 65) return 1;
  return 0;
}

function calculateR25Cie(mid1Total, mid2Total, slip1, slip2, slip3, assign1, assign2, attendancePct = 90) {
  const midAvg = Number((((Number(mid1Total) || 0) + (Number(mid2Total) || 0)) / 2).toFixed(1));
  const best2 = [Number(slip1) || 0, Number(slip2) || 0, Number(slip3) || 0].sort((a, b) => b - a).slice(0, 2);
  const slipTotal = Number((best2[0] + best2[1]).toFixed(1));
  const assignAvg = Number((((Number(assign1) || 0) + (Number(assign2) || 0)) / 2).toFixed(1));
  const attendanceMarks = getCbitAttendanceMarks(attendancePct);
  const finalCie = Math.min(45, Math.round(midAvg + slipTotal + assignAvg + attendanceMarks));
  return { midAvg, slipTotal, assignAvg, attendanceMarks, finalCie, maxCie: 45, status: finalCie >= 18 ? 'Pass' : 'Remedial Needed' };
}
import {
  initDb,
  getDbInfo,
  addLoginEvent,
  getLogins,
  insertUser,
  findUserByIdentifier,
  saveMarksState,
  getMarksByCourse,
  getMarksByStudent,
  upsertSecurityPinRecord,
  getSecurityPinRecords,
  addNotice,
  getNoticesList,
  deleteNoticeById,
  addRemedialAction,
  getRemedialActions,
  updateRemedialStatus,
  setMarksApproval,
  getMarksApprovals,
  getMarksAuditLog,
  createMarksQuery,
  getMarksQueries,
  replyMarksQuery,
  saveImportBatch,
  getImportBatches,
  rollbackImportBatch,
  getSchemeConfigs,
  saveSchemeConfig,
  exportFullBackup
} from '../db.js';

await initDb();

test('01. Attendance 85%+ yields 5 marks', () => assert.equal(getCbitAttendanceMarks(90), 5));
test('02. Attendance 80-84% yields 4 marks', () => assert.equal(getCbitAttendanceMarks(82), 4));
test('03. Attendance 75-79% yields 3 marks', () => assert.equal(getCbitAttendanceMarks(76), 3));
test('04. Attendance <65% yields 0 marks', () => assert.equal(getCbitAttendanceMarks(60), 0));

test('05. R-25 CIE 45M calculates Mid(20) + Best2Slip(10) + Assign(10) + Att(5) = 45M', () => {
  const res = calculateR25Cie(20, 20, 5, 5, 2, 10, 10, 90);
  assert.equal(res.midAvg, 20);
  assert.equal(res.slipTotal, 10);
  assert.equal(res.assignAvg, 10);
  assert.equal(res.attendanceMarks, 5);
  assert.equal(res.finalCie, 45);
  assert.equal(res.maxCie, 45);
  assert.equal(res.status, 'Pass');
});

test('06. R-25 CIE Best-2 Slip picks top 2 out of 3 slip tests', () => {
  const res = calculateR25Cie(10, 10, 1, 5, 4, 5, 5, 75);
  assert.equal(res.slipTotal, 9);
});

test('07. R-25 CIE below 18/45 marks flags Remedial Needed', () => {
  const res = calculateR25Cie(5, 5, 2, 2, 1, 3, 2, 70);
  assert.equal(res.finalCie < 18, true);
  assert.equal(res.status, 'Remedial Needed');
});

test('08. R-25 CIE at 18/45 boundary passes', () => {
  const res = calculateR25Cie(8, 8, 2, 2, 0, 3, 3, 75);
  assert.equal(res.finalCie, 18);
  assert.equal(res.status, 'Pass');
});

test('09. Database engine initializes SQLite WAL or PostgreSQL', () => {
  const info = getDbInfo();
  assert.ok(info.engine.includes('SQLite') || info.engine.includes('PostgreSQL'));
});

test('10. Login audit event persists to SQL', async () => {
  const count = await addLoginEvent({ id: 'test_log_1', userName: 'Test Faculty', role: 'faculty' });
  assert.ok(count >= 1);
  const logs = await getLogins(5);
  assert.ok(logs.some(l => l.id === 'test_log_1'));
});

test('11. User registration and indexed identifier lookup work', async () => {
  await insertUser({ id: 'test_u_1', role: 'student', name: 'Test Scholar', email: 'test1@cbit.org.in', rollNo: '1601-25-862-999' });
  const found = await findUserByIdentifier('160125862999');
  assert.equal(found?.name, 'Test Scholar');
});

test('12. Transactional marks save populates normalized student_marks table', async () => {
  await saveMarksState({ '1601-25-862-999': { '25MCC101': { finalCie: 41, status: 'Pass' } } }, { updatedBy: 'Test' });
  const byStudent = await getMarksByStudent('1601-25-862-999');
  assert.equal(byStudent['25MCC101']?.finalCie, 41);
});

test('13. Indexed course marks query returns student marks', async () => {
  const byCourse = await getMarksByCourse('25MCC101');
  assert.equal(byCourse['1601-25-862-999']?.finalCie, 41);
});

test('14. Staff Security PIN upserts to SQL and mirrors to CSV file', async () => {
  await upsertSecurityPinRecord({ facultyName: 'Test Prof', facultyEmail: 'testprof@cbit.ac.in', pin: 'TEST-45M', updatedBy: 'Test' });
  const pins = await getSecurityPinRecords();
  assert.ok(pins.some(p => p.facultyEmail === 'testprof@cbit.ac.in' && p.pin === 'TEST-45M'));
  assert.ok(fs.existsSync(path.join(process.cwd(), 'data', 'realtime_security_pins.csv')));
});

test('15. CSV PIN Vault contains updated PIN record', () => {
  const dataDir = process.env.CBIT_DATA_DIR || path.join(process.cwd(), 'data');
  const csv = fs.readFileSync(path.join(dataDir, 'realtime_security_pins.csv'), 'utf8');
  assert.ok(csv.includes('testprof@cbit.ac.in'));
});

test('16. Noticeboard create, list & delete CRUD', async () => {
  await addNotice({ id: 'test_not_1', category: 'Slip Test', courseCode: '25MCC101', title: 'Unit Test Notice' });
  let list = await getNoticesList();
  assert.ok(list.some(n => n.id === 'test_not_1'));
  await deleteNoticeById('test_not_1');
  list = await getNoticesList();
  assert.ok(!list.some(n => n.id === 'test_not_1'));
});

test('17. EWS Remedial action create & query by rollNo', async () => {
  const rec = await addRemedialAction({ studentRoll: '1601-25-862-999', studentName: 'Test Scholar', courseCode: '25MCC101', actionType: 'remedial', targetShortfall: 'Needs +2M' });
  const rows = await getRemedialActions('1601-25-862-999');
  assert.ok(rows.some(r => r.id === rec.id));
});

test('18. EWS Remedial action status updates to Completed', async () => {
  const rows = await getRemedialActions('1601-25-862-999');
  await updateRemedialStatus(rows[0].id, 'Completed');
  const updated = await getRemedialActions('1601-25-862-999');
  assert.equal(updated[0].status, 'Completed');
});

test('19. Marks Approval Submit & HoD Lock workflow', async () => {
  await setMarksApproval({ courseCode: '25MCC101', status: 'Submitted', actor: 'Dr. Prasad' });
  const locked = await setMarksApproval({ courseCode: '25MCC101', status: 'Approved & Locked', actor: 'Dr. B. Indira' });
  assert.equal(locked.status, 'Approved & Locked');
  const all = await getMarksApprovals();
  assert.ok(all.some(a => a.courseCode === '25MCC101' && a.status === 'Approved & Locked'));
});

test('20. Unlocking locked marks records mandatory reason in audit log', async () => {
  await setMarksApproval({ courseCode: '25MCC101', status: 'Unlocked', actor: 'Dr. B. Indira', reason: 'Re-totalling correction' });
  const logs = await getMarksAuditLog(10);
  assert.ok(logs.some(l => l.reason === 'Re-totalling correction'));
});

test('21. Student raises marks re-check query', async () => {
  const q = await createMarksQuery({ studentRoll: '1601-25-862-999', studentName: 'Test Scholar', courseCode: '25MCC101', queryText: 'Slip-2 check' });
  assert.equal(q.status, 'Open');
  const list = await getMarksQueries('1601-25-862-999');
  assert.ok(list.some(item => item.id === q.id));
});

test('22. Faculty replies to student re-check query and resolves it', async () => {
  const list = await getMarksQueries('1601-25-862-999');
  const res = await replyMarksQuery(list[0].id, { facultyReply: 'Verified and updated to 4/5', status: 'Resolved' });
  assert.equal(res.status, 'Resolved');
});

test('23. Excel import batch saves snapshot and duplicate count', async () => {
  const batch = await saveImportBatch({ courseCode: '25MCC101', importedBy: 'Dr. B. Indira', rowCount: 60, duplicateCount: 2, snapshotMarks: { '1601-25-862-999': { '25MCC101': { finalCie: 35 } } } });
  const batches = await getImportBatches(5);
  assert.ok(batches.some(b => b.id === batch.id && b.duplicateCount === 2));
});

test('24. Excel import rollback restores pre-import marks snapshot', async () => {
  const batches = await getImportBatches(5);
  const rb = await rollbackImportBatch(batches[0].id);
  assert.equal(rb.courseCode, '25MCC101');
  const restored = await getMarksByStudent('1601-25-862-999');
  assert.equal(restored['25MCC101']?.finalCie, 35);
});

test('25. Default R-25 scheme config uses 45M Total CIE & 18M pass', async () => {
  const schemes = await getSchemeConfigs();
  const r25 = schemes.find(s => s.regulation === 'R-25');
  assert.equal(r25?.totalCie, 45);
  assert.equal(r25?.passMin, 18);
});

test('26. Editable scheme config persists updates to SQL', async () => {
  const saved = await saveSchemeConfig({ regulation: 'R-25', midMax: 20, assignMax: 10, slipMax: 10, attMax: 5, totalCie: 45, passMin: 18 });
  assert.equal(saved.totalCie, 45);
});

test('27. Full SQL DB export backup returns all core collections', async () => {
  const backup = await exportFullBackup();
  assert.ok(Array.isArray(backup.users));
  assert.ok(Array.isArray(backup.securityPins));
  assert.ok(backup.marks);
});

function invokeApp(expressApp, { method = 'GET', url = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const socket = new PassThrough();
    socket.remoteAddress = '127.0.0.1';
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    const payload = body !== null ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    if (payload) {
      req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(payload.length);
    }

    const res = new http.ServerResponse(req);
    const chunks = [];
    res.assignSocket(socket);
    res.write = (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      const raw = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try { json = JSON.parse(raw); } catch {}
      resolve({ status: res.statusCode, headers: res.getHeaders(), json, raw });
    };
    res.on('error', reject);

    expressApp(req, res);
    if (payload) req.push(payload);
    req.push(null);
  });
}

test('28. Live HTTP enforcement: CSRF, HttpOnly cookies, no unauth /login, HoD-only lock & route guards', async () => {
  // 1. Unauthenticated /login must NEVER mint a session or allow role/isHod spoofing
  const spoofLoginRes = await invokeApp(app, {
    method: 'POST',
    url: '/api/realtime/login',
    body: { id: 'spoof', identifier: 'attacker@evil.com', role: 'faculty', isHod: true }
  });
  assert.ok([401, 403].includes(spoofLoginRes.status), `Expected 401/403 on unauth /login, got ${spoofLoginRes.status}`);
  assert.equal(spoofLoginRes.headers['set-cookie'], undefined, 'Unauthenticated /login must not set cookies');

  // 2. Register a student and verify password-checked /verify-login sets HttpOnly + CSRF cookies
  const regRes = await invokeApp(app, {
    method: 'POST',
    url: '/api/realtime/register',
    body: { id: '1601-25-862-888', rollNo: '1601-25-862-888', name: 'HTTP Scholar', email: 'scholar888@cbit.org.in', role: 'student', password: 'StrongPass#2025' }
  });
  assert.equal(regRes.status, 200);

  const badPassRes = await invokeApp(app, {
    method: 'POST',
    url: '/api/realtime/verify-login',
    body: { identifier: 'scholar888@cbit.org.in', password: 'WrongPassword' }
  });
  assert.equal(badPassRes.status, 401);

  const loginRes = await invokeApp(app, {
    method: 'POST',
    url: '/api/realtime/verify-login',
    body: { identifier: 'scholar888@cbit.org.in', password: 'StrongPass#2025' }
  });
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.headers['x-content-type-options'], 'nosniff');
  assert.equal(loginRes.headers['x-frame-options'], 'SAMEORIGIN');
  const setCookie = Array.isArray(loginRes.headers['set-cookie']) ? loginRes.headers['set-cookie'].join('; ') : String(loginRes.headers['set-cookie'] || '');
  assert.ok(setCookie.includes('cbit_session='), 'Expected cbit_session cookie');
  assert.ok(setCookie.toLowerCase().includes('httponly'), 'Expected HttpOnly cookie flag');
  assert.ok(setCookie.includes('cbit_csrf='), 'Expected cbit_csrf cookie');
  assert.equal(loginRes.json?.token, undefined, 'Token must not be exposed in JSON body');

  const csrfToken = 'test_csrf_token_1234567890abcdef';
  const hodCookie = `cbit_session=${signAuthToken({ id: 'fac_indira', role: 'faculty', name: 'Dr. B. Indira', isHod: true })}; cbit_csrf=${csrfToken}`;
  const facultyCookie = `cbit_session=${signAuthToken({ id: 'FAC02', role: 'faculty', name: 'Prof. Regular', isHod: false })}; cbit_csrf=${csrfToken}`;
  const studentCookie = `cbit_session=${signAuthToken({ id: '1601-25-862-999', role: 'student', name: 'Test Scholar' })}; cbit_csrf=${csrfToken}`;

  // 2. CSRF token required on mutating endpoints
  const missingCsrf = await invokeApp(app, {
    method: 'POST',
    url: '/api/realtime/marks-queries',
    headers: { cookie: studentCookie },
    body: { studentRoll: '1601-25-862-999', courseCode: '25MCC101', queryText: 'No CSRF' }
  });
  assert.equal(missingCsrf.status, 403);

  // 3. Unauthenticated reads must be refused on marks, notices, seniors & register escalation
  assert.equal((await invokeApp(app, { method: 'GET', url: '/api/realtime/marks' })).status, 401);
  assert.equal((await invokeApp(app, { method: 'GET', url: '/api/realtime/marks/student/1601-25-862-999' })).status, 401);
  assert.equal((await invokeApp(app, { method: 'GET', url: '/api/realtime/marks/course/25MCC101' })).status, 403);
  assert.equal((await invokeApp(app, { method: 'GET', url: '/api/realtime/notices' })).status, 401);
  assert.equal((await invokeApp(app, { method: 'GET', url: '/api/realtime/seniors' })).status, 401);
  assert.equal((await invokeApp(app, {
    method: 'POST',
    url: '/api/realtime/register',
    body: { id: 'evil_fac', name: 'Evil', email: 'evil@cbit.ac.in', role: 'faculty' }
  })).status, 403);

  // 4. Student refusals on faculty/other-student routes, allowed on own query with CSRF
  assert.equal((await invokeApp(app, {
    method: 'POST', url: '/api/realtime/marks',
    headers: { cookie: studentCookie, 'x-csrf-token': csrfToken },
    body: { courseCode: '25MCC101', marksData: {} }
  })).status, 403);
  assert.equal((await invokeApp(app, {
    method: 'GET', url: '/api/realtime/users',
    headers: { cookie: studentCookie }
  })).status, 403);
  assert.equal((await invokeApp(app, {
    method: 'GET', url: '/api/realtime/marks/student/1601-25-862-001',
    headers: { cookie: studentCookie }
  })).status, 403);
  assert.equal((await invokeApp(app, {
    method: 'GET', url: '/api/realtime/marks/course/25MCC101',
    headers: { cookie: studentCookie }
  })).status, 403);
  assert.equal((await invokeApp(app, {
    method: 'POST', url: '/api/realtime/marks-queries',
    headers: { cookie: studentCookie, 'x-csrf-token': csrfToken },
    body: { studentRoll: '1601-25-862-999', studentName: 'Test Scholar', courseCode: '25MCC101', queryText: 'HTTP check' }
  })).status, 200);

  // 5. HoD-only Lock/Unlock + Server-derived actor + Deep marksData lock enforcement
  const nonHodLock = await invokeApp(app, {
    method: 'POST', url: '/api/realtime/marks-approval',
    headers: { cookie: facultyCookie, 'x-csrf-token': csrfToken },
    body: { courseCode: '25MCC199', status: 'Approved & Locked', actor: 'Spoofed HoD', reason: 'Try lock' }
  });
  assert.equal(nonHodLock.status, 403);

  const hodLock = await invokeApp(app, {
    method: 'POST', url: '/api/realtime/marks-approval',
    headers: { cookie: hodCookie, 'x-csrf-token': csrfToken },
    body: { courseCode: '25MCC199', status: 'Approved & Locked', actor: 'Spoofed Name', reason: 'HTTP lock test' }
  });
  assert.equal(hodLock.status, 200);
  assert.equal(hodLock.json?.approval?.approvedBy, 'Dr. B. Indira');
  const auditCheck = await invokeApp(app, {
    method: 'GET', url: '/api/realtime/marks-approval',
    headers: { cookie: hodCookie }
  });
  assert.equal(auditCheck.json?.auditLog?.[0]?.actor, 'Dr. B. Indira');

  // Lock bypass attempt: omit courseCode or spoof a different courseCode while marksData contains locked 25MCC199
  const bypassSave = await invokeApp(app, {
    method: 'POST', url: '/api/realtime/marks',
    headers: { cookie: facultyCookie, 'x-csrf-token': csrfToken },
    body: { courseCode: '25MCC101', marksData: { '1601-25-862-999': { '25MCC199': { finalCie: 40 } } } }
  });
  assert.equal(bypassSave.status, 423);

  // HoD unlocks -> marks save succeeds
  const hodUnlock = await invokeApp(app, {
    method: 'POST', url: '/api/realtime/marks-approval',
    headers: { cookie: hodCookie, 'x-csrf-token': csrfToken },
    body: { courseCode: '25MCC199', status: 'Unlocked', reason: 'HTTP unlock test' }
  });
  assert.equal(hodUnlock.status, 200);

  const unlockedSave = await invokeApp(app, {
    method: 'POST', url: '/api/realtime/marks',
    headers: { cookie: facultyCookie, 'x-csrf-token': csrfToken },
    body: { courseCode: '25MCC199', marksData: { '1601-25-862-999': { '25MCC199': { finalCie: 40 } } } }
  });
  assert.equal(unlockedSave.status, 200);
});
