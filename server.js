import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import crypto from 'crypto';
import {
  initDb,
  getDbInfo,
  addLoginEvent,
  getLogins,
  insertUser,
  getAllSafeUsers,
  findUserByIdentifier,
  updateUserPasswordByIdentifier,
  saveMarksState,
  getMarksState,
  getMarksByStudent,
  getMarksByCourse,
  saveSeniorsState,
  getSeniorsState,
  getAuthorizedPinsList,
  replaceAuthorizedPin,
  getSecurityPinRecords,
  upsertSecurityPinRecord,
  getNoticesList,
  addNotice,
  deleteNoticeById,
  exportFullBackup,
  restoreFullBackup,
  getRemedialActions,
  addRemedialAction,
  updateRemedialStatus,
  getMarksApprovals,
  setMarksApproval,
  getMarksAuditLog,
  getMarksQueries,
  createMarksQuery,
  replyMarksQuery,
  saveImportBatch,
  getImportBatches,
  rollbackImportBatch,
  getSchemeConfigs,
  saveSchemeConfig
} from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json());
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  next();
});

// In-Memory Rate Limiter / Throttling & CSRF Origin Guard
const rateBuckets = new Map();
function rateLimit(maxRequests = 120, windowMs = 60000) {
  return (req, res, next) => {
    const key = `${req.ip || 'local'}:${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key) || { count: 0, resetAt: now + windowMs };
    if (now > bucket.resetAt) {
      bucket.count = 0;
      bucket.resetAt = now + windowMs;
    }
    bucket.count += 1;
    rateBuckets.set(key, bucket);
    if (bucket.count > maxRequests) {
      return res.status(429).json({ success: false, error: 'Too many requests. Please slow down.' });
    }
    next();
  };
}
app.use('/api/realtime', rateLimit(150, 60000));

function getCookie(req, name) {
  const cookieHdr = req.headers.cookie || '';
  const prefix = `${name}=`;
  const match = cookieHdr.split(';').map(s => s.trim()).find(s => s.startsWith(prefix));
  return match ? decodeURIComponent(match.slice(prefix.length)) : '';
}

function getTokenFromReq(req) {
  const headerTok = (req.headers['x-cbit-auth-token'] || '').trim();
  if (headerTok) return headerTok;
  return getCookie(req, 'cbit_session');
}

function setSessionCookie(res, token) {
  const csrfToken = crypto.randomBytes(24).toString('hex');
  res.setHeader('Set-Cookie', [
    `cbit_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400`,
    `cbit_csrf=${encodeURIComponent(csrfToken)}; SameSite=Lax; Path=/; Max-Age=86400`
  ]);
  return csrfToken;
}

const CSRF_EXEMPT_PATHS = new Set([
  '/login',
  '/verify-login',
  '/register',
  '/logout',
  '/reset-password',
  '/update-pin'
]);

function requireCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (CSRF_EXEMPT_PATHS.has(req.path)) return next();
  const adminKey = (req.headers['x-cbit-admin-key'] || '').trim();
  if (adminKey && adminKey === ADMIN_DB_KEY) return next();

  const cookieCsrf = getCookie(req, 'cbit_csrf');
  const headerCsrf = String(req.headers['x-csrf-token'] || '').trim();
  if (
    !cookieCsrf ||
    !headerCsrf ||
    cookieCsrf.length !== headerCsrf.length ||
    !crypto.timingSafeEqual(Buffer.from(cookieCsrf), Buffer.from(headerCsrf))
  ) {
    return res.status(403).json({
      success: false,
      error: '⛔ Forbidden: Invalid or missing CSRF token.'
    });
  }
  next();
}

app.use('/api/realtime', requireCsrf);

app.get('/api/realtime/csrf-token', (req, res) => {
  let csrfToken = getCookie(req, 'cbit_csrf');
  if (!csrfToken) {
    csrfToken = crypto.randomBytes(24).toString('hex');
    res.setHeader('Set-Cookie', `cbit_csrf=${encodeURIComponent(csrfToken)}; SameSite=Lax; Path=/; Max-Age=86400`);
  }
  res.json({ success: true, csrfToken });
});

function requireAuth(req, res, next) {
  const adminKey = (req.headers['x-cbit-admin-key'] || '').trim();
  if (adminKey && adminKey === ADMIN_DB_KEY) {
    req.authUser = { id: 'admin', role: 'admin', name: 'HoD / Admin', email: 'admin@cbit.ac.in', isHod: true };
    return next();
  }
  const decoded = verifyAuthToken(getTokenFromReq(req));
  if (!decoded) {
    return res.status(401).json({ success: false, error: '⛔ Unauthorized: Please sign in to access this endpoint.' });
  }
  req.authUser = decoded;
  next();
}

function requireFacultyOrAdmin(req, res, next) {
  const adminKey = (req.headers['x-cbit-admin-key'] || '').trim();
  if (adminKey && adminKey === ADMIN_DB_KEY) {
    req.authUser = { id: 'admin', role: 'admin', name: 'HoD / Admin', email: 'admin@cbit.ac.in', isHod: true };
    return next();
  }
  const decoded = verifyAuthToken(getTokenFromReq(req));
  if (!decoded || !['faculty', 'hod', 'admin'].includes(decoded.role)) {
    return res.status(403).json({
      success: false,
      error: '⛔ Forbidden: Valid Faculty session or Admin key required.'
    });
  }
  req.authUser = decoded;
  next();
}

function requireHodOrAdmin(req, res, next) {
  const adminKey = (req.headers['x-cbit-admin-key'] || '').trim();
  if (adminKey && adminKey === ADMIN_DB_KEY) {
    req.authUser = { id: 'admin', role: 'admin', name: 'HoD / Admin', email: 'admin@cbit.ac.in', isHod: true };
    return next();
  }
  const decoded = verifyAuthToken(getTokenFromReq(req));
  if (!decoded || !(decoded.isHod || decoded.role === 'hod' || decoded.role === 'admin')) {
    return res.status(403).json({
      success: false,
      error: '⛔ Forbidden: Head of Department (HoD) or Admin privileges required.'
    });
  }
  req.authUser = decoded;
  next();
}

// Password Hashing Utilities (Salted scrypt)
function hashPassword(plainText) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(String(plainText), salt, 64).toString('hex');
  return `${salt}:${derivedKey}`;
}

function verifyPassword(plainText, storedValue) {
  if (!storedValue) return false;
  if (!storedValue.includes(':')) {
    return String(plainText) === String(storedValue);
  }
  const [salt, keyHex] = storedValue.split(':');
  if (!salt || !keyHex) return false;
  const keyBuffer = Buffer.from(keyHex, 'hex');
  const derivedBuffer = crypto.scryptSync(String(plainText), salt, 64);
  if (keyBuffer.length !== derivedBuffer.length) return false;
  return crypto.timingSafeEqual(keyBuffer, derivedBuffer);
}

const ADMIN_DB_KEY = process.env.ADMIN_DB_KEY || 'CBIT-HOD-ADMIN';
const AUTH_SECRET = process.env.AUTH_SECRET || 'CBIT-MCA-R25-HMAC-SECRET';

function signAuthToken(user) {
  const isHod = Boolean(
    user.isHod ||
    user.role === 'hod' ||
    user.role === 'admin' ||
    /\b(hod|head of the department)\b/i.test(user.designation || '')
  );
  const payload = {
    id: user.id || user.email || user.rollNo,
    role: user.role || 'student',
    name: user.name || user.userName || '',
    email: user.email || '',
    isHod,
    exp: Date.now() + 24 * 60 * 60 * 1000
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyAuthToken(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', AUTH_SECRET).update(body).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (!parsed || (parsed.exp && Date.now() > parsed.exp)) return null;
  return parsed;
}

// 1. Health endpoint
app.get('/api/health', (req, res) => {
  const dbInfo = getDbInfo();
  res.json({
    status: 'online',
    app: 'CBIT CampX-Plus MCA Performance Ecosystem',
    institution: 'Chaitanya Bharathi Institute of Technology (Autonomous)',
    department: 'MCA',
    regulation: 'R-25 Autonomous Syllabus (25MCC Series)',
    realtimeDb: dbInfo.engine,
    timestamp: new Date().toISOString()
  });
});

// 2. Real-Time Database: Store Login Event
app.post('/api/realtime/login', async (req, res) => {
  try {
    const loginEvent = req.body;
    const totalLoginsRecorded = await addLoginEvent(loginEvent);
    const token = signAuthToken({
      id: loginEvent.id || loginEvent.identifier,
      role: loginEvent.role || 'student',
      name: loginEvent.userName || loginEvent.name || '',
      email: loginEvent.identifier || '',
      designation: loginEvent.designation || '',
      isHod: loginEvent.isHod
    });
    setSessionCookie(res, token);
    res.json({
      success: true,
      message: 'Login successfully written to CBIT SQL Database',
      loginId: loginEvent.id,
      totalLoginsRecorded
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/realtime/logout', (req, res) => {
  res.setHeader('Set-Cookie', [
    'cbit_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0',
    'cbit_csrf=; SameSite=Lax; Path=/; Max-Age=0'
  ]);
  res.json({ success: true });
});

// 3. Real-Time Database: Store New User Account Registration (Salted scrypt password hash + Role escalation guard)
app.post('/api/realtime/register', async (req, res) => {
  try {
    const newUser = { ...req.body };
    const requestedRole = String(newUser.role || 'student').toLowerCase();
    const enteredPin = String(newUser.facultyStaffPin || '').trim();
    delete newUser.facultyStaffPin;

    if (requestedRole !== 'student') {
      const caller = verifyAuthToken(getTokenFromReq(req));
      const adminKey = (req.headers['x-cbit-admin-key'] || '').trim();
      const isHodCaller = (adminKey && adminKey === ADMIN_DB_KEY) || Boolean(caller && (caller.isHod || caller.role === 'hod' || caller.role === 'admin'));
      const envPins = new Set((process.env.CBIT_STAFF_PINS || '').split(',').map(s => s.trim()).filter(Boolean));
      const existingPins = await getSecurityPinRecords();
      const isKnownPin = enteredPin && (envPins.has(enteredPin) || existingPins.some(p => String(p.pin || '').trim() === enteredPin));
      if (!isHodCaller && !isKnownPin) {
        return res.status(403).json({
          success: false,
          error: '⛔ Forbidden: Valid Staff Security PIN or HoD authorization required to register Faculty/HoD accounts.'
        });
      }
      if (!isHodCaller) {
        newUser.isHod = false;
        if (requestedRole === 'hod' || requestedRole === 'admin') {
          return res.status(403).json({
            success: false,
            error: '⛔ Forbidden: Only an existing HoD or Admin can create HoD/Admin accounts.'
          });
        }
      }
    }

    if (newUser.password) {
      newUser.passwordHash = hashPassword(newUser.password);
      delete newUser.password;
    }
    if (enteredPin) {
      await upsertSecurityPinRecord({
        facultyName: newUser.name,
        facultyEmail: newUser.email,
        pin: enteredPin,
        role: newUser.role || 'Faculty',
        updatedBy: newUser.name || 'Faculty Registration',
        action: 'Registration PIN Entered'
      });
    }
    const totalRegistered = await insertUser(newUser);
    const token = signAuthToken(newUser);
    setSessionCookie(res, token);
    res.json({
      success: true,
      message: 'New user account successfully accepted and registered in SQL Database',
      userId: newUser.id,
      totalRegistered
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 4. Retrieve All Logins (Faculty/Admin Only)
app.get('/api/realtime/logins', requireFacultyOrAdmin, async (req, res) => {
  try {
    const logins = await getLogins(200);
    res.json({ success: true, count: logins.length, logins });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 5. Retrieve All Registered Users (Faculty/Admin Only — sanitized)
app.get('/api/realtime/users', requireFacultyOrAdmin, async (req, res) => {
  try {
    const users = await getAllSafeUsers();
    res.json({ success: true, count: users.length, users });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 6. Real-Time Marks Sync: Save marks (Faculty/Admin Only + Deep HoD Lock Enforcement)
app.post('/api/realtime/marks', requireFacultyOrAdmin, async (req, res) => {
  try {
    const { marksData, updatedBy, facultyTitle, courseCode, updateSource } = req.body;
    const touchedCourses = new Set();
    if (courseCode) touchedCourses.add(String(courseCode).trim().toUpperCase());
    if (marksData && typeof marksData === 'object') {
      for (const studentCourses of Object.values(marksData)) {
        if (studentCourses && typeof studentCourses === 'object') {
          for (const code of Object.keys(studentCourses)) {
            if (code) touchedCourses.add(String(code).trim().toUpperCase());
          }
        }
      }
    }
    if (touchedCourses.size > 0) {
      const approvals = await getMarksApprovals();
      const locked = approvals.find(
        a => a.status === 'Approved & Locked' && touchedCourses.has(String(a.courseCode || '').trim().toUpperCase())
      );
      if (locked) {
        return res.status(423).json({
          success: false,
          locked: true,
          courseCode: locked.courseCode,
          error: `🔒 Locked: ${locked.courseCode} is Approved & Locked by HoD. Unlock with a mandatory reason in HoD Governance before editing.`
        });
      }
    }
    const meta = {
      updatedBy: req.authUser?.name || updatedBy || 'Faculty Member',
      facultyTitle: facultyTitle || 'Sir',
      courseCode: courseCode || 'R25 Course',
      updateSource: updateSource || 'Web Portal',
      serverTimestamp: new Date().toISOString()
    };
    await saveMarksState(marksData || {}, meta);
    res.json({
      success: true,
      message: `Marks successfully synchronized with SQL DB by ${meta.updatedBy}`,
      meta
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 7. Real-Time Marks Sync: Retrieve current synchronized marks (Auth Protected, Student Scoped)
app.get('/api/realtime/marks', requireAuth, async (req, res) => {
  try {
    const data = await getMarksState();
    let marks = data.marks || {};
    if (req.authUser.role === 'student') {
      const ownRoll = req.authUser.id;
      marks = ownRoll && marks[ownRoll] ? { [ownRoll]: marks[ownRoll] } : {};
    }
    res.json({ success: true, meta: data.meta, marks });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 7b. Indexed SQL Queries for Student & Course Marks (Auth & Role Protected)
app.get('/api/realtime/marks/student/:rollNo', requireAuth, async (req, res) => {
  try {
    if (req.authUser.role === 'student' && req.authUser.id !== req.params.rollNo) {
      return res.status(403).json({ success: false, error: '⛔ Forbidden: Students can only view their own marks.' });
    }
    const courses = await getMarksByStudent(req.params.rollNo);
    res.json({ success: true, rollNo: req.params.rollNo, courses });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get('/api/realtime/marks/course/:courseCode', requireFacultyOrAdmin, async (req, res) => {
  try {
    const students = await getMarksByCourse(req.params.courseCode);
    res.json({ success: true, courseCode: req.params.courseCode, students });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 8. Password Reset via Email / Roll (Staff Security PIN Required + Salted scrypt hashing)
app.post('/api/realtime/reset-password', async (req, res) => {
  try {
    const { email, generatedPassword, role, facultyStaffPin } = req.body;
    if (!email || !generatedPassword) {
      return res.status(400).json({ success: false, error: 'Identifier and new password are required.' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const isFaculty = cleanEmail.includes('cbit.ac.in') || role === 'faculty';

    const authPins = await getAuthorizedPinsList();
    const secPinRecords = await getSecurityPinRecords();
    const authorizedPins = Array.from(new Set([
      ...authPins.map(p => String(p).trim().toUpperCase()),
      ...secPinRecords.map(r => String(r.pin || '').trim().toUpperCase())
    ]));

    if (!facultyStaffPin || !authorizedPins.includes(facultyStaffPin.trim().toUpperCase())) {
      return res.status(403).json({
        success: false,
        error: '⛔ Access Denied: Valid Faculty Staff Security PIN is required.'
      });
    }

    await upsertSecurityPinRecord({
      facultyName: cleanEmail.split('@')[0],
      facultyEmail: cleanEmail,
      pin: facultyStaffPin,
      role: isFaculty ? 'Faculty' : 'Student (Staff-Authorized)',
      updatedBy: 'Password Reset Gateway',
      action: 'Reset PIN Verified & Stored'
    });

    const hashed = hashPassword(generatedPassword);
    await updateUserPasswordByIdentifier(cleanEmail, hashed, role || (isFaculty ? 'faculty' : 'student'));

    res.json({
      success: true,
      message: `Security credentials hashed & updated for ${cleanEmail}`,
      email: cleanEmail
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 8b. Server-Side Salted Password Verification
app.post('/api/realtime/verify-login', async (req, res) => {
  try {
    const { identifier, password } = req.body;
    if (!identifier || !password) {
      return res.status(400).json({ success: false, error: 'Identifier and password are required.' });
    }
    const match = await findUserByIdentifier(identifier);
    if (!match) {
      return res.json({ success: true, found: false });
    }

    const valid = verifyPassword(password, match.passwordHash || match.password);
    if (!valid) {
      return res.status(401).json({ success: true, found: true, valid: false });
    }

    const { password: _p, passwordHash: _ph, ...safeUser } = match;
    const token = signAuthToken(safeUser);
    setSessionCookie(res, token);
    return res.json({ success: true, found: true, valid: true, user: safeUser });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get('/api/realtime/verify-token', (req, res) => {
  const token = getTokenFromReq(req);
  const decoded = verifyAuthToken(token);
  if (!decoded) {
    return res.status(401).json({ success: false, valid: false, error: 'Invalid or expired session token.' });
  }
  res.json({ success: true, valid: true, session: decoded });
});

// 9. Staff Security PIN Management (Persisted in SQL + CSV)
app.post('/api/realtime/update-pin', async (req, res) => {
  try {
    const { currentPin, newPin, updatedBy, facultyEmail } = req.body;
    if (!newPin || String(newPin).trim().length < 4) {
      return res.status(400).json({ success: false, error: 'New PIN must be at least 4 characters.' });
    }

    const masterKeys = ['CBIT-HOD-RECOVERY', 'CBIT-MCA-CHAIR', 'CBIT-DEAN-ACADEMICS', 'HOD-INDIRA-2025'];
    const currentPins = (await getAuthorizedPinsList()).map(p => p.toUpperCase());
    const cleanCurrent = (currentPin || '').trim().toUpperCase();
    const cleanNew = String(newPin).trim().toUpperCase();

    if (!currentPins.includes(cleanCurrent) && !masterKeys.includes(cleanCurrent)) {
      return res.status(403).json({ success: false, error: 'Current PIN or Master Recovery Key is invalid.' });
    }

    await replaceAuthorizedPin(cleanCurrent, cleanNew);
    await upsertSecurityPinRecord({
      facultyName: updatedBy || 'Faculty',
      facultyEmail: facultyEmail || 'faculty@cbit.ac.in',
      pin: cleanNew,
      role: 'Faculty',
      updatedBy: updatedBy || 'Faculty',
      action: 'Changed Staff PIN'
    });

    console.log(`[CBIT Security Vault] Staff PIN updated by ${updatedBy || 'Faculty'}`);
    res.json({
      success: true,
      message: 'Staff PIN securely updated in SQL database & CSV',
      updatedBy: updatedBy || 'Faculty'
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 9b. Dedicated Security PIN Database (Admin/HoD-only — blocked from public/student browsers)
app.get('/api/realtime/security-pins', async (req, res) => {
  try {
    const providedKey = (req.headers['x-cbit-admin-key'] || '').trim();
    if (providedKey !== ADMIN_DB_KEY) {
      return res.status(403).json({
        success: false,
        error: '⛔ Access Denied: Security PIN database is restricted to HoD / Admin only and cannot be viewed by students.'
      });
    }
    const records = await getSecurityPinRecords();
    res.json({
      success: true,
      count: records.length,
      databaseEngine: getDbInfo().engine,
      csvFile: 'data/realtime_security_pins.csv',
      pins: records
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/realtime/security-pins', async (req, res) => {
  try {
    const providedKey = (req.headers['x-cbit-admin-key'] || '').trim();
    if (providedKey !== ADMIN_DB_KEY) {
      return res.status(403).json({
        success: false,
        error: '⛔ Access Denied: Only HoD / Admin can write to the Security PIN database.'
      });
    }
    const { facultyName, facultyEmail, pin, role, updatedBy } = req.body;
    if (!facultyEmail || !pin) {
      return res.status(400).json({ success: false, error: 'facultyEmail and pin are required.' });
    }
    const record = await upsertSecurityPinRecord({
      facultyName,
      facultyEmail,
      pin,
      role: role || 'Faculty',
      updatedBy: updatedBy || 'Admin',
      action: 'Admin Entry'
    });
    const all = await getSecurityPinRecords();
    res.json({
      success: true,
      message: `Security PIN stored in SQL database & CSV for ${record.facultyEmail}`,
      record,
      totalRecords: all.length
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 10. Real-Time Seniors Sync: Save or bulk update senior batch dataset (Faculty/Admin Only)
app.post('/api/realtime/seniors', requireFacultyOrAdmin, async (req, res) => {
  try {
    const { seniors, updatedBy } = req.body;
    if (!Array.isArray(seniors)) {
      return res.status(400).json({ success: false, error: 'Seniors array is required.' });
    }
    const serverTimestamp = await saveSeniorsState(seniors, updatedBy || 'Faculty');
    res.json({
      success: true,
      message: `Successfully synchronized ${seniors.length} senior records with SQL DB`,
      count: seniors.length,
      updatedBy: updatedBy || 'Faculty',
      serverTimestamp
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 11. Real-Time Seniors Sync: Retrieve senior batch dataset (Auth Protected)
app.get('/api/realtime/seniors', requireAuth, async (req, res) => {
  try {
    const seniors = await getSeniorsState();
    res.json({ success: true, count: seniors.length, seniors });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 12. Real-Time Noticeboard (Slip Tests, Mid Exams, Assignments, Quick Revision Reminders)
app.get('/api/realtime/notices', requireAuth, async (req, res) => {
  try {
    const notices = await getNoticesList();
    res.json({ success: true, count: notices.length, notices });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/realtime/notices', requireFacultyOrAdmin, async (req, res) => {
  try {
    const notice = req.body;
    if (!notice || !notice.title) {
      return res.status(400).json({ success: false, error: 'Notice title is required.' });
    }
    const count = await addNotice(notice);
    res.json({ success: true, count, notice });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.delete('/api/realtime/notices/:id', requireFacultyOrAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const count = await deleteNoticeById(id);
    res.json({ success: true, count });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 13. Full SQL Database Backup & Restore (Admin/HoD Only)
app.get('/api/realtime/backup', async (req, res) => {
  try {
    const providedKey = (req.headers['x-cbit-admin-key'] || '').trim();
    if (providedKey !== ADMIN_DB_KEY) {
      return res.status(403).json({ success: false, error: '⛔ Access Denied: Admin key required for full DB backup.' });
    }
    const backup = await exportFullBackup();
    res.json({ success: true, backup });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/realtime/restore', async (req, res) => {
  try {
    const providedKey = (req.headers['x-cbit-admin-key'] || '').trim();
    if (providedKey !== ADMIN_DB_KEY) {
      return res.status(403).json({ success: false, error: '⛔ Access Denied: Admin key required for DB restore.' });
    }
    await restoreFullBackup(req.body.backup || req.body);
    res.json({ success: true, message: 'Full SQL database restored successfully.' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 14. EWS Mentoring & Remedial Action Tracker (Auth Protected)
app.get('/api/realtime/remedial', requireAuth, async (req, res) => {
  try {
    const requestedRoll = (req.query.rollNo || '').toString();
    const roll = req.authUser.role === 'student' ? (req.authUser.id || requestedRoll) : requestedRoll;
    const actions = await getRemedialActions(roll);
    res.json({ success: true, count: actions.length, actions });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/realtime/remedial', requireFacultyOrAdmin, async (req, res) => {
  try {
    const { studentRoll, studentName, courseCode, actionType, targetShortfall, notes, assignedBy } = req.body;
    if (!studentRoll) {
      return res.status(400).json({ success: false, error: 'studentRoll is required.' });
    }
    const record = await addRemedialAction({ studentRoll, studentName, courseCode, actionType, targetShortfall, notes, assignedBy });
    res.json({ success: true, record });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.patch('/api/realtime/remedial/:id', requireFacultyOrAdmin, async (req, res) => {
  try {
    const { status } = req.body;
    await updateRemedialStatus(req.params.id, status || 'Completed');
    res.json({ success: true, id: req.params.id, status: status || 'Completed' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 15. Marks Approval, Lock & Audit Log (Faculty/Admin Only)
app.get('/api/realtime/marks-approval', requireFacultyOrAdmin, async (req, res) => {
  try {
    const approvals = await getMarksApprovals();
    const auditLog = await getMarksAuditLog(50);
    res.json({ success: true, approvals, auditLog });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/realtime/marks-approval', requireFacultyOrAdmin, async (req, res) => {
  try {
    const { courseCode, status, reason } = req.body;
    if (!courseCode || !status) {
      return res.status(400).json({ success: false, error: 'courseCode and status are required.' });
    }
    const hodOnlyStatuses = new Set(['Approved & Locked', 'Unlocked']);
    if (hodOnlyStatuses.has(status) && !(req.authUser?.isHod || req.authUser?.role === 'hod' || req.authUser?.role === 'admin')) {
      return res.status(403).json({
        success: false,
        error: '⛔ Forbidden: Only Head of Department (HoD) or Admin can lock or unlock course marks.'
      });
    }
    const serverActor = req.authUser?.name || req.authUser?.email || req.authUser?.id || 'Authenticated Faculty';
    const approval = await setMarksApproval({ courseCode, status, actor: serverActor, reason });
    res.json({ success: true, approval });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 16. Student Marks Re-Check Query Workflow (Auth Protected)
app.get('/api/realtime/marks-queries', requireAuth, async (req, res) => {
  try {
    const requestedRoll = (req.query.rollNo || '').toString();
    const rollNo = req.authUser.role === 'student' ? (req.authUser.id || requestedRoll) : requestedRoll;
    const queries = await getMarksQueries(rollNo);
    res.json({ success: true, count: queries.length, queries });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/realtime/marks-queries', requireAuth, async (req, res) => {
  try {
    const { studentRoll, studentName, courseCode, queryText } = req.body;
    if (!studentRoll || !queryText) {
      return res.status(400).json({ success: false, error: 'studentRoll and queryText are required.' });
    }
    const query = await createMarksQuery({ studentRoll, studentName, courseCode, queryText });
    res.json({ success: true, query });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.patch('/api/realtime/marks-queries/:id', requireFacultyOrAdmin, async (req, res) => {
  try {
    const { facultyReply, status } = req.body;
    const updated = await replyMarksQuery(req.params.id, { facultyReply: facultyReply || '', status: status || 'Resolved' });
    res.json({ success: true, query: updated });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 17. Excel Import Batch History & Rollback (Faculty/Admin Only)
app.get('/api/realtime/import-batches', requireFacultyOrAdmin, async (req, res) => {
  try {
    const batches = await getImportBatches(20);
    res.json({ success: true, batches });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/realtime/import-batches', requireFacultyOrAdmin, async (req, res) => {
  try {
    const batch = await saveImportBatch(req.body);
    res.json({ success: true, batch });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/realtime/import-batches/:id/rollback', requireFacultyOrAdmin, async (req, res) => {
  try {
    const result = await rollbackImportBatch(req.params.id);
    if (!result) return res.status(404).json({ success: false, error: 'Import batch not found.' });
    res.json({ success: true, ...result });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 18. Editable Regulation Scheme Config & Security Headers Check
app.get('/api/realtime/schemes', requireAuth, async (req, res) => {
  try {
    const schemes = await getSchemeConfigs();
    res.json({ success: true, schemes });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/realtime/schemes', requireFacultyOrAdmin, async (req, res) => {
  try {
    const scheme = await saveSchemeConfig(req.body);
    res.json({ success: true, scheme });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get('/api/realtime/security-check', (req, res) => {
  res.json({
    success: true,
    headersActive: ['X-Content-Type-Options: nosniff', 'X-Frame-Options: SAMEORIGIN', 'Referrer-Policy', 'X-XSS-Protection'],
    passwordHashing: 'Salted scrypt (16-byte random salt, 64-byte derived key, timingSafeEqual)',
    sessionTokens: 'HMAC-SHA256 Signed Tokens',
    adminGuard: 'x-cbit-admin-key (HTTP 403 for students)'
  });
});

// Serve frontend build if available
const distPath = path.join(__dirname, 'dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get('*', (req, res) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

// Resilient port listener with automatic Windows port fallback
const PORTS_TO_TRY = [
  process.env.PORT ? parseInt(process.env.PORT, 10) : 5000,
  5001,
  3000,
  8080,
  8000
];

function startServer(portIndex = 0) {
  if (portIndex >= PORTS_TO_TRY.length) {
    console.error('[CBIT CampX-Plus] Failed to bind to any candidate port.');
    process.exit(1);
  }

  const candidatePort = PORTS_TO_TRY[portIndex];
  const server = app.listen(candidatePort, '0.0.0.0', () => {
    const dbInfo = getDbInfo();
    console.log(`\n==================================================`);
    console.log(`  🎓 CBIT CampX+ MCA R-25 Autonomous Portal`);
    console.log(`  🌐 Web App Active: http://localhost:${candidatePort}`);
    console.log(`  📡 Alternative URL: http://127.0.0.1:${candidatePort}`);
    console.log(`  🗄️ Database Engine: ${dbInfo.engine}`);
    console.log(`  📁 DB Location:     ${dbInfo.location}`);
    console.log(`==================================================\n`);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' || err.code === 'EACCES') {
      console.warn(`[Port ${candidatePort} unavailable (${err.code}). Trying port ${PORTS_TO_TRY[portIndex + 1]}...]`);
      startServer(portIndex + 1);
    } else {
      console.error('[Server Error]:', err);
    }
  });
}

export { app, initDb, signAuthToken };

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMainModule) {
  initDb()
    .then(() => startServer(0))
    .catch((err) => {
      console.error('[CBIT DB Init Error]:', err);
      process.exit(1);
    });
}
