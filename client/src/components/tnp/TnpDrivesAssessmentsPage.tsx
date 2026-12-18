import React, { useEffect, useState } from 'react';
import {
  CalendarDays,
  Plus,
  ClipboardList,
  BookOpen,
  Sparkles,
  MailCheck,
  AlertTriangle,
  Download,
  Eye,
  Trash2,
} from 'lucide-react';
import { TnpCommonProps } from './types';
import { apiRequest } from '../../lib/api';
import { DriveHierarchyPanel } from '../PlacementOpsPanels';
import { MockDriveBuilder, MockDriveReportModal, downloadMockDrivePdf } from '../MockDriveBuilder';
import { MockRegistrationRoster } from '../MockRegistration';

export const TnpDrivesAssessmentsPage: React.FC<TnpCommonProps> = ({
  workspace,
  onRefresh,
  showToast,
}) => {
  const [subTab, setSubTab] = useState<'calendar' | 'create' | 'mock_setup' | 'question_bank' | 'ai_interview'>('calendar');

  // Guided Create Drive state
  const [company, setCompany] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [driveDate, setDriveDate] = useState('2026-12-22');
  const [packageLpa, setPackageLpa] = useState('8.5');
  const [minCgpa, setMinCgpa] = useState('6.5');
  const [maxBacklogs, setMaxBacklogs] = useState('0');
  const [pollingMail, setPollingMail] = useState(false);

  // Mock Drive & Reports
  const [mockReport, setMockReport] = useState<any>(null);

  // Question Bank state
  const [questions, setQuestions] = useState<any[]>([]);
  const [qCategory, setQCategory] = useState('Aptitude');
  const [qDifficulty, setQDifficulty] = useState('Medium');
  const [qTopic, setQTopic] = useState('');
  const [qText, setQText] = useState('');

  // AI Mock Interview Creator
  const [miTitle, setMiTitle] = useState('');
  const [miRole, setMiRole] = useState('Software Engineer');
  const [miDuration, setMiDuration] = useState('30');

  const drives = workspace.drives || [];
  const clashDrives = drives.filter((d) => String(d.drive_date || '').slice(0, 10) === driveDate);

  const loadQuestions = async () => {
    try {
      const res = await apiRequest('/api/tnp/question-bank');
      setQuestions(res?.questions || []);
    } catch {
      setQuestions([]);
    }
  };

  useEffect(() => {
    loadQuestions();
  }, []);

  const createDrive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company.trim() || !roleTitle.trim()) return;
    try {
      await apiRequest('/api/tnp/drives', {
        method: 'POST',
        body: JSON.stringify({
          companyName: company.trim(),
          roleTitle: roleTitle.trim(),
          driveDate,
          packageLpa: Number(packageLpa),
          minCgpa: Number(minCgpa),
          maxBacklogs: Number(maxBacklogs),
        }),
      });
      showToast(`Placement drive scheduled for ${company} (${roleTitle}).`);
      setCompany('');
      setRoleTitle('');
      await onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Failed to schedule drive.', true);
    }
  };

  const pollInboundMail = async () => {
    setPollingMail(true);
    try {
      const res = await apiRequest('/api/tnp/drives/inbound-email/poll', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      showToast(res?.message || 'Inbound drive email poll completed.');
      await onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Inbound email poll failed.', true);
    } finally {
      setPollingMail(false);
    }
  };

  const addQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qText.trim()) return;
    try {
      await apiRequest('/api/tnp/question-bank', {
        method: 'POST',
        body: JSON.stringify({
          category: qCategory,
          difficulty: qDifficulty,
          topic: qTopic || 'General',
          questionText: qText.trim(),
        }),
      });
      showToast('Question added to college Question Bank.');
      setQText('');
      setQTopic('');
      await loadQuestions();
    } catch (err: any) {
      showToast(err?.message || 'Failed to add question.', true);
    }
  };

  const createMockInterview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!miTitle.trim()) return;
    try {
      await apiRequest('/api/tnp/mock-interviews', {
        method: 'POST',
        body: JSON.stringify({
          title: miTitle.trim(),
          targetRole: miRole.trim(),
          durationMinutes: Number(miDuration),
          assignmentScope: 'all',
        }),
      });
      showToast(`AI Mock Interview "${miTitle}" published to cohort.`);
      setMiTitle('');
      await onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Failed to create AI mock interview.', true);
    }
  };

  const deleteMockInterview = async (id: number) => {
    try {
      await apiRequest(`/api/tnp/mock-interviews/${id}`, { method: 'DELETE' });
      showToast('Mock interview removed.');
      await onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Delete failed.', true);
    }
  };

  const openMockReport = async (mockId: number) => {
    try {
      const res = await apiRequest(`/api/tnp/mock-drives/${mockId}/report`);
      setMockReport(res);
    } catch (err: any) {
      showToast(err?.message || 'Failed to load mock drive report.', true);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-3">
        {[
          { id: 'calendar', label: 'Drive Calendar & Hierarchy', icon: CalendarDays },
          { id: 'create', label: 'Guided Create Drive & Auto-Agent', icon: Plus },
          { id: 'mock_setup', label: 'Mock Drive Setup & Rosters', icon: ClipboardList },
          { id: 'question_bank', label: 'Question Bank', icon: BookOpen },
          { id: 'ai_interview', label: 'AI Mock Interview & Monitoring', icon: Sparkles },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as any)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                subTab === t.id
                  ? 'bg-[var(--accent)] text-white'
                  : 'border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-muted)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {subTab === 'calendar' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
            <DriveHierarchyPanel />
          </div>
        </div>
      )}

      {subTab === 'create' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form
            onSubmit={createDrive}
            className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 text-xs lg:col-span-7"
          >
            <h3 className="text-sm font-bold text-[var(--text-main)]">Guided Placement Drive Scheduling</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="Company Name"
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
              />
              <input
                value={roleTitle}
                onChange={(e) => setRoleTitle(e.target.value)}
                placeholder="Role Title"
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
              />
              <input
                type="date"
                value={driveDate}
                onChange={(e) => setDriveDate(e.target.value)}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
              />
              <input
                type="number"
                step="0.1"
                value={packageLpa}
                onChange={(e) => setPackageLpa(e.target.value)}
                placeholder="Package (LPA)"
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
              />
              <input
                type="number"
                step="0.1"
                value={minCgpa}
                onChange={(e) => setMinCgpa(e.target.value)}
                placeholder="Min CGPA"
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
              />
              <input
                type="number"
                value={maxBacklogs}
                onChange={(e) => setMaxBacklogs(e.target.value)}
                placeholder="Max Backlogs"
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
              />
            </div>

            {clashDrives.length > 0 && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-amber-400">
                <AlertTriangle className="mr-1.5 inline h-3.5 w-3.5" />
                Schedule Conflict Warning: {clashDrives.length} drive(s) already scheduled on {driveDate} (
                {clashDrives.map((c) => c.company_name).join(', ')}).
              </div>
            )}

            <button className="rounded-lg bg-[var(--accent)] px-4 py-2 font-semibold text-white">
              Schedule Placement Drive
            </button>
          </form>

          <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 text-xs lg:col-span-5">
            <h3 className="text-sm font-bold text-[var(--text-main)]">Automated Scheduling Agent (IMAP)</h3>
            <p className="text-[var(--text-muted)]">
              Polls the configured T&amp;P inbox for recruiter drive proposals, parses dates &amp; JDs, and flags schedule clashes automatically.
            </p>
            <button
              disabled={pollingMail}
              onClick={pollInboundMail}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <MailCheck className="h-4 w-4" />
              {pollingMail ? 'Polling T&P Inbox...' : 'Poll Inbound Drive Emails'}
            </button>
          </div>
        </div>
      )}

      {subTab === 'mock_setup' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
            <MockDriveBuilder
              mode="tnp"
              recruiters={workspace.recruiters || []}
              onCreated={async (msg) => {
                showToast(msg);
                await onRefresh();
              }}
            />
          </div>

          <div className="space-y-3">
            {(workspace.mockDrives || []).map((md) => (
              <div key={md.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-bold text-[var(--text-main)]">
                      {md.company_name || 'Campus Mock'} — {md.title || md.role_title}
                    </span>
                    <div className="text-[var(--text-muted)]">
                      Date: {md.scheduled_date} • Status: {md.computedStatus || md.status}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => openMockReport(md.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[var(--text-main)]"
                    >
                      <Eye className="h-3.5 w-3.5" /> Report
                    </button>
                    <button
                      onClick={() => downloadMockDrivePdf(md.id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1 font-semibold text-white"
                    >
                      <Download className="h-3.5 w-3.5" /> PDF
                    </button>
                  </div>
                </div>
                <div className="mt-3">
                  <MockRegistrationRoster kind="drive" eventId={md.id} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'question_bank' && (
        <div className="space-y-4">
          <form
            onSubmit={addQuestion}
            className="grid grid-cols-1 gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs md:grid-cols-4"
          >
            <select
              value={qCategory}
              onChange={(e) => setQCategory(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            >
              <option value="Aptitude">Aptitude</option>
              <option value="Coding">Coding</option>
              <option value="Technical">Technical</option>
              <option value="Behavioral">Behavioral</option>
            </select>
            <select
              value={qDifficulty}
              onChange={(e) => setQDifficulty(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            >
              <option value="Easy">Easy</option>
              <option value="Medium">Medium</option>
              <option value="Hard">Hard</option>
            </select>
            <input
              value={qTopic}
              onChange={(e) => setQTopic(e.target.value)}
              placeholder="Topic (e.g. Graphs, SQL Joins)"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <button className="rounded-lg bg-[var(--accent)] px-3 py-2 font-semibold text-white">
              + Add to Question Bank
            </button>
            <textarea
              rows={2}
              value={qText}
              onChange={(e) => setQText(e.target.value)}
              placeholder="Enter question prompt..."
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-2.5 text-[var(--text-main)] md:col-span-4"
            />
          </form>

          <div className="space-y-2">
            {questions.map((q) => (
              <div key={q.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--accent)]">
                    {q.category} • {q.topic} ({q.difficulty})
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">Added by {q.created_by}</span>
                </div>
                <p className="mt-1 text-[var(--text-main)]">{q.question_text}</p>
              </div>
            ))}
            {questions.length === 0 && (
              <p className="text-xs text-[var(--text-muted)]">No custom questions in bank yet.</p>
            )}
          </div>
        </div>
      )}

      {subTab === 'ai_interview' && (
        <div className="space-y-4">
          <form
            onSubmit={createMockInterview}
            className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs md:grid-cols-4"
          >
            <input
              value={miTitle}
              onChange={(e) => setMiTitle(e.target.value)}
              placeholder="AI Mock Interview Title"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <input
              value={miRole}
              onChange={(e) => setMiRole(e.target.value)}
              placeholder="Target Role"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <input
              type="number"
              value={miDuration}
              onChange={(e) => setMiDuration(e.target.value)}
              placeholder="Duration (mins)"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <button className="rounded-lg bg-[var(--accent)] px-3 py-2 font-semibold text-white">
              Publish AI Mock Interview
            </button>
          </form>

          <div className="space-y-3">
            {(workspace.mockInterviewTests || []).map((mt) => (
              <div key={mt.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-sm font-bold text-[var(--text-main)]">{mt.title}</span>
                    <div className="text-[var(--text-muted)]">
                      Role: {mt.target_role || mt.targetRole} • Appeared: {mt.overallReport?.appearedCount ?? 0} / {mt.assignedCount ?? 0} • Avg Score: {mt.overallReport?.avgScore ?? 0}%
                    </div>
                  </div>
                  <button
                    onClick={() => deleteMockInterview(mt.id)}
                    className="rounded border border-rose-500/40 p-1.5 text-rose-400 hover:bg-rose-500/10"
                    title="Delete AI Mock Interview"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {mockReport && <MockDriveReportModal report={mockReport} onClose={() => setMockReport(null)} />}
    </div>
  );
};
