import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { getCsrfHeaders } from '../../utils/csrf';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import {
  Lock,
  Unlock,
  CheckCircle2,
  MessageSquare,
  FileWarning,
  Settings,
  ShieldCheck,
  Download,
  History,
  Printer,
  Send
} from 'lucide-react';

export const HodGovernancePanel = () => {
  const { students, marksData, allCourses, selectedCourseCode, currentUser, showToast } = useApp();

  const [approvals, setApprovals] = useState([]);
  const [auditLog, setAuditLog] = useState([]);
  const [queries, setQueries] = useState([]);
  const [schemes, setSchemes] = useState([]);
  const [batches, setBatches] = useState([]);
  const [replyText, setReplyText] = useState({});
  const [unlockReason, setUnlockReason] = useState('');
  const [shortageStudent, setShortageStudent] = useState(null);
  const [securityInfo, setSecurityInfo] = useState(null);

  const loadAll = () => {
    fetch('/api/realtime/marks-approval', { credentials: 'include' }).then(r => r.json()).then(d => {
      if (d?.success) {
        setApprovals(d.approvals || []);
        setAuditLog(d.auditLog || []);
      }
    }).catch(() => {});
    fetch('/api/realtime/marks-queries', { credentials: 'include' }).then(r => r.json()).then(d => {
      if (d?.success) setQueries(d.queries || []);
    }).catch(() => {});
    fetch('/api/realtime/schemes', { credentials: 'include' }).then(r => r.json()).then(d => {
      if (d?.success) setSchemes(d.schemes || []);
    }).catch(() => {});
    fetch('/api/realtime/import-batches', { credentials: 'include' }).then(r => r.json()).then(d => {
      if (d?.success) setBatches(d.batches || []);
    }).catch(() => {});
  };

  useEffect(() => {
    loadAll();
  }, []);

  const currentApproval = approvals.find(a => a.courseCode === selectedCourseCode) || { status: 'Draft' };

  const getAuthHeaders = async () => getCsrfHeaders({
    'Content-Type': 'application/json'
  });

  const handleApprovalAction = async (status) => {
    if (status === 'Unlocked' && !unlockReason.trim()) {
      showToast('Please enter a mandatory reason to unlock approved marks.', 'error');
      return;
    }
    const res = await fetch('/api/realtime/marks-approval', {
      method: 'POST',
      credentials: 'include',
      headers: await getAuthHeaders(),
      body: JSON.stringify({
        courseCode: selectedCourseCode,
        status,
        reason: status === 'Unlocked' ? unlockReason.trim() : `${status} for ${selectedCourseCode}`
      })
    }).then(r => r.json()).catch(() => null);
    if (res?.success) {
      setUnlockReason('');
      loadAll();
      showToast(`Course ${selectedCourseCode} marked as ${status} (Audit Logged).`, 'success');
    } else if (res?.error) {
      showToast(res.error, 'error');
    }
  };

  const handleReplyQuery = async (id) => {
    const text = (replyText[id] || '').trim();
    if (!text) return;
    await fetch(`/api/realtime/marks-queries/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: await getAuthHeaders(),
      body: JSON.stringify({ facultyReply: text, status: 'Resolved' })
    });
    setReplyText(prev => ({ ...prev, [id]: '' }));
    loadAll();
    showToast('Re-check reply saved to SQL DB.', 'success');
  };

  const handleSaveScheme = async (scheme) => {
    const total = Number(scheme.midMax) + Number(scheme.assignMax) + Number(scheme.slipMax) + Number(scheme.attMax);
    const updated = { ...scheme, totalCie: total };
    await fetch('/api/realtime/schemes', {
      method: 'POST',
      credentials: 'include',
      headers: await getAuthHeaders(),
      body: JSON.stringify(updated)
    });
    loadAll();
    showToast(`Saved ${scheme.regulation} scheme (${total}M Total CIE).`, 'success');
  };

  const handleRollbackBatch = async (id) => {
    const res = await fetch(`/api/realtime/import-batches/${encodeURIComponent(id)}/rollback`, {
      method: 'POST',
      credentials: 'include',
      headers: await getAuthHeaders()
    }).then(r => r.json()).catch(() => null);
    if (res?.success) {
      loadAll();
      showToast('Excel import batch rolled back cleanly!', 'success');
    }
  };

  const handleSecurityCheck = async () => {
    const res = await fetch('/api/realtime/security-check').then(r => r.json()).catch(() => null);
    if (res?.success) setSecurityInfo(res);
  };

  const handleDownloadBackup = async () => {
    const res = await fetch('/api/realtime/backup', {
      headers: { 'x-cbit-admin-key': 'CBIT-HOD-ADMIN' }
    }).then(r => r.json()).catch(() => null);
    if (res?.success) {
      const blob = new Blob([JSON.stringify(res.backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cbit_campx_sql_backup_${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Full SQL DB backup downloaded.', 'success');
    }
  };

  // Cross-course analytics for HoD dashboard
  const courseStats = (allCourses || []).filter(c => c.type === 'Theory').slice(0, 8).map(c => {
    const cm = marksData?.[c.code] || {};
    const vals = Object.values(cm).map(m => Number(m?.finalCie ?? 34));
    const avg = vals.length > 0 ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)) : 34;
    return { code: c.code, avgCie: avg };
  });

  const lowAttendanceStudents = students.filter(s => Number(s.attendance) < 75);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-6 shadow-lg border border-indigo-800/40 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <span className="text-[10px] font-mono uppercase tracking-widest bg-amber-400 text-slate-950 px-2.5 py-0.5 rounded-full font-black">
            CampX-Plus Governance &amp; Workflow
          </span>
          <h2 className="text-xl font-bold mt-2">HoD Approval, Audit Log, Re-Check Queries &amp; Scheme Control</h2>
          <p className="text-xs text-slate-300 mt-1">
            Capabilities standard CampX lacks: Faculty Submit → HoD Lock, Mandatory-Reason Unlock, Student Queries, Import Undo &amp; Shortage Letters.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={handleSecurityCheck} className="px-3 py-2 rounded-xl bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center gap-1.5 hover:bg-emerald-600/30">
            <ShieldCheck className="w-4 h-4" />
            <span>Security Headers Check</span>
          </button>
          <button onClick={handleDownloadBackup} className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5">
            <Download className="w-4 h-4" />
            <span>SQL DB Backup</span>
          </button>
        </div>
      </div>

      {securityInfo && (
        <div className="bg-emerald-950/90 text-emerald-100 rounded-2xl p-4 border border-emerald-600/40 text-xs space-y-1">
          <div className="font-bold text-emerald-300">Live Security Audit Passed:</div>
          <div>Headers: {securityInfo.headersActive.join(' · ')}</div>
          <div>Auth: {securityInfo.passwordHashing} · {securityInfo.sessionTokens} · {securityInfo.adminGuard}</div>
        </div>
      )}

      {/* 1. Marks Approval & Lock + Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              {currentApproval.status === 'Approved & Locked' ? <Lock className="w-4 h-4 text-emerald-600" /> : <Unlock className="w-4 h-4 text-amber-600" />}
              <span>Marks Approval &amp; Lock ({selectedCourseCode})</span>
            </h3>
            <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
              currentApproval.status === 'Approved & Locked' ? 'bg-emerald-100 text-emerald-800' :
              currentApproval.status === 'Submitted' ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'
            }`}>
              {currentApproval.status}
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            <button onClick={() => handleApprovalAction('Submitted')} className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold">
              1. Faculty Submit
            </button>
            <button onClick={() => handleApprovalAction('Approved & Locked')} className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">
              2. HoD Approve &amp; Lock
            </button>
          </div>

          <div className="flex gap-2 pt-2 border-t border-slate-100">
            <input
              type="text"
              value={unlockReason}
              onChange={(e) => setUnlockReason(e.target.value)}
              placeholder="Mandatory reason to unlock/edit locked marks..."
              className="flex-1 px-3 py-2 border border-slate-300 rounded-xl text-xs"
            />
            <button onClick={() => handleApprovalAction('Unlocked')} className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold">
              Unlock with Reason
            </button>
          </div>

          <div className="pt-2">
            <div className="text-xs font-bold text-slate-700 mb-2 flex items-center gap-1.5">
              <History className="w-3.5 h-3.5 text-indigo-600" />
              <span>Audit Log ({auditLog.length})</span>
            </div>
            <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 text-xs">
              {auditLog.length === 0 ? <p className="text-slate-400 italic">No approval events logged yet.</p> : auditLog.map(a => (
                <div key={a.id} className="py-1.5 flex justify-between gap-2">
                  <span><strong>{a.courseCode}</strong> · {a.action} — <span className="text-slate-600">{a.reason}</span></span>
                  <span className="text-[10px] text-slate-400 font-mono shrink-0">{a.actor}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 2. HoD Cross-Course Analytics */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <h3 className="font-bold text-slate-900 text-sm mb-1">HoD Cross-Course Average CIE Trend (45M Scale)</h3>
          <p className="text-xs text-slate-500 mb-3">Live comparison across MCA Theory courses</p>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={courseStats}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="code" tick={{ fontSize: 10 }} />
                <YAxis domain={[0, 45]} tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar dataKey="avgCie" fill="#4338ca" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* 3. Marks Re-Check Queries & Attendance Shortage Letters */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-indigo-600" />
            <span>Student Marks Re-Check Queries ({queries.length})</span>
          </h3>
          {queries.length === 0 ? (
            <p className="text-xs text-slate-400 italic">No re-check queries raised by students yet.</p>
          ) : (
            <div className="space-y-3 max-h-60 overflow-y-auto">
              {queries.map(q => (
                <div key={q.id} className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-2">
                  <div className="flex justify-between">
                    <span className="font-bold text-slate-900">{q.studentName} ({q.studentRoll}) · {q.courseCode}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${q.status === 'Resolved' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>{q.status}</span>
                  </div>
                  <p className="text-slate-700">&ldquo;{q.queryText}&rdquo;</p>
                  {q.facultyReply ? (
                    <p className="text-emerald-700 font-semibold">Faculty Reply: {q.facultyReply}</p>
                  ) : (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={replyText[q.id] || ''}
                        onChange={(e) => setReplyText(prev => ({ ...prev, [q.id]: e.target.value }))}
                        placeholder="Write verification reply..."
                        className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                      />
                      <button onClick={() => handleReplyQuery(q.id)} className="px-3 py-1.5 bg-indigo-600 text-white rounded-lg font-semibold flex items-center gap-1">
                        <Send className="w-3 h-3" /> Reply
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 4. Attendance Shortage (<75%) PDF Letter Generator */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
            <FileWarning className="w-4 h-4 text-rose-600" />
            <span>Attendance Shortage Letters (&lt;75% Attendance: {lowAttendanceStudents.length})</span>
          </h3>
          {lowAttendanceStudents.length === 0 ? (
            <p className="text-xs text-emerald-700 font-medium">All enrolled MCA scholars currently meet the &ge; 75% attendance threshold.</p>
          ) : (
            <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto text-xs">
              {lowAttendanceStudents.map(s => (
                <div key={s.rollNo} className="py-2 flex items-center justify-between">
                  <div>
                    <span className="font-bold text-slate-900">{s.name}</span> ({s.rollNo}) —{' '}
                    <span className="text-rose-600 font-bold">{s.attendance}%</span>
                  </div>
                  <button
                    onClick={() => setShortageStudent(s)}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold flex items-center gap-1"
                  >
                    <Printer className="w-3 h-3" /> Generate Letter
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 5. Editable Regulation Scheme + Import Rollback */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
            <Settings className="w-4 h-4 text-indigo-600" />
            <span>Editable Evaluation Scheme Config (Admin)</span>
          </h3>
          <div className="space-y-2">
            {schemes.map((sc, idx) => (
              <div key={sc.regulation} className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-indigo-900">{sc.regulation}</span>
                <span>Mid: {sc.midMax}M · Assign: {sc.assignMax}M · Slip: {sc.slipMax}M · Att: {sc.attMax}M</span>
                <span className="font-black text-emerald-700">Total: {sc.totalCie}M (Pass: {sc.passMin}M)</span>
                <button
                  onClick={() => {
                    const next = [...schemes];
                    next[idx] = { ...sc, passMin: sc.passMin };
                    handleSaveScheme(next[idx]);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-semibold"
                >
                  Sync SQL
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>Excel Import Batch Undo / Rollback ({batches.length})</span>
          </h3>
          {batches.length === 0 ? (
            <p className="text-xs text-slate-400 italic">No recent Excel import batches recorded.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {batches.map(b => (
                <div key={b.id} className="py-2 flex items-center justify-between">
                  <span><strong>{b.courseCode}</strong> · {b.rowCount} rows ({b.duplicateCount} duplicates skipped)</span>
                  <button onClick={() => handleRollbackBatch(b.id)} className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold">
                    Undo Import
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Printable Shortage Letter Modal */}
      {shortageStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 text-slate-900 shadow-2xl">
            <div className="text-center border-b pb-3">
              <h4 className="font-bold text-sm">CHAITANYA BHARATHI INSTITUTE OF TECHNOLOGY (AUTONOMOUS)</h4>
              <p className="text-xs text-slate-500">Department of Computer Applications (MCA) · Gandipet, Hyderabad</p>
              <p className="text-xs font-bold text-rose-700 mt-1">ATTENDANCE SHORTAGE INTIMATION LETTER</p>
            </div>
            <p className="text-xs leading-relaxed">
              Dear Parent / Guardian,<br /><br />
              This is to inform you that your ward <strong>{shortageStudent.name}</strong> (Hall Ticket No: <strong>{shortageStudent.rollNo}</strong>)
              currently has <strong>{shortageStudent.attendance}%</strong> attendance in MCA R-25 coursework, which is below the mandatory <strong>75%</strong> CBIT Autonomous threshold.
              Immediate attendance improvement and mentor consultation are required to avoid Semester-End Examination detention.
            </p>
            <div className="flex justify-end gap-2 pt-2 no-print">
              <button onClick={() => setShortageStudent(null)} className="px-3 py-1.5 border rounded-lg text-xs">Close</button>
              <button onClick={() => window.print()} className="px-4 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-bold flex items-center gap-1">
                <Printer className="w-3.5 h-3.5" /> Print / Save PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
