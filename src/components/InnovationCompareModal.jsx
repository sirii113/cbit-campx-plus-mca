import React from 'react';
import { X, Zap, ShieldCheck, CheckCircle2, XCircle, Sparkles } from 'lucide-react';

const COMPARISONS = [
  {
    feature: 'R-25 CIE Best-2 Slip Test Auto-Engine',
    campx: 'Static manual marks display only',
    campxPlus: 'Live auto-calculation of Mid (20M) + Assign (10M) + Best-2 Slip (10M) + Att (5M) = 45M'
  },
  {
    feature: 'Early Warning & SQL Remedial Tracker',
    campx: 'No backlog prediction or mentoring log',
    campxPlus: 'Flags <18M / <75% risk tiers & persists Faculty Remedial Plans in SQLite/Postgres'
  },
  {
    feature: 'Student 360° & What-If SGPA Simulator',
    campx: 'Read-only semester marks table',
    campxPlus: 'Interactive What-If score simulator, AI Performance Mentor & Digital Campus ID'
  },
  {
    feature: 'OBE CO-PO & Bloom’s Attainment Matrix',
    campx: 'Separate manual NBA/NAAC spreadsheets',
    campxPlus: 'Automated CO1–CO5 × PO1–PO7 articulation matrix & attainment heatmaps'
  },
  {
    feature: 'Faculty Security & Staff PIN Vault',
    campx: 'Basic login without PIN CSV/SQL vault',
    campxPlus: 'Salted scrypt + HMAC-SHA256 tokens + Admin-gated SQL/CSV Staff PIN Vault (HTTP 403)'
  },
  {
    feature: 'Marks Approval, Lock & Audit Log',
    campx: 'No HoD approval or post-lock reason log',
    campxPlus: 'Faculty Submit → HoD Approve & Lock → Mandatory-reason unlock logged to SQL'
  },
  {
    feature: 'Student Re-Check Query & Shortage Letters',
    campx: 'Manual offline paper/email follow-ups',
    campxPlus: 'In-app Student Mark Re-Check workflow + 1-click <75% Attendance Shortage PDF'
  },
  {
    feature: 'Excel Import Undo & Editable Scheme',
    campx: 'No batch rollback; hard-coded grading rules',
    campxPlus: 'Import batch rollback + duplicate check + Admin-editable R-25/R-22 scheme'
  },
  {
    feature: 'Live Slip/Mid Revision Noticeboard & Voice/CSV Entry',
    campx: 'No quick-revision board or voice entry',
    campxPlus: 'Real-time Exam & Quick Revision Noticeboard + Voice & Bulk Excel/CSV Marks Import'
  }
];

export const InnovationCompareModal = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
      <div className="relative w-full max-w-4xl bg-slate-900 border border-indigo-500/40 rounded-3xl shadow-2xl overflow-hidden text-white flex flex-col max-h-[88vh]">
        <div className="px-6 py-5 bg-gradient-to-r from-indigo-950 via-slate-900 to-emerald-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold tracking-wide flex items-center gap-2">
                <span>Why CBIT CampX-Plus?</span>
                <span className="text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-2 py-0.5 rounded-full font-mono">
                  6 Major Innovations Over Standard CampX
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Side-by-side comparison of Standard CampX vs. CBIT CampX-Plus MCA R-25 Ecosystem
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-4">
          <div className="grid grid-cols-1 gap-3">
            {COMPARISONS.map((row) => (
              <div key={row.feature} className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
                <div className="font-bold text-xs text-amber-300 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 shrink-0 text-amber-400" />
                  <span>{row.feature}</span>
                </div>
                <div className="text-xs text-rose-300/90 flex items-start gap-2 bg-rose-950/30 border border-rose-900/40 rounded-xl p-2.5">
                  <XCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                  <span><strong>Standard CampX:</strong> {row.campx}</span>
                </div>
                <div className="text-xs text-emerald-200 flex items-start gap-2 bg-emerald-950/30 border border-emerald-800/40 rounded-xl p-2.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
                  <span><strong>CampX-Plus:</strong> {row.campxPlus}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="px-6 py-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between text-xs">
          <span className="text-slate-400 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>Powered by ACID SQLite WAL / PostgreSQL · Salted scrypt · HMAC-SHA256</span>
          </span>
          <button onClick={onClose} className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl">
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
