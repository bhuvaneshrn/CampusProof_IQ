import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Briefcase,
  Search,
  Star,
  Calendar,
  CheckCircle,
  Eye,
  Loader2,
  Mail,
  GitBranch,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { GitHubInspector } from '../components/GitHubInspector';
import { StudentOverviewModal } from '../components/StudentOverviewModal';

// Navigation configs (the Department Coordinator portal lives in ./dept/DeptPortal)
export const RECRUITER_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'post', label: 'Post Requirement', icon: Briefcase },
  { id: 'search', label: 'Candidate Search', icon: Search },
  { id: 'shortlist', label: 'Shortlist', icon: Star },
  { id: 'interviews', label: 'Interviews & Schedule', icon: Calendar },
  { id: 'offers', label: 'Offers & Outcomes', icon: CheckCircle },
  { id: 'git_verify', label: 'Git Verification', icon: GitBranch },
];

// =====================================================================
// 3. RECRUITER PORTAL (7 Pages)
// =====================================================================
export const RecruiterPortal: React.FC<{ activePage: string }> = ({ activePage }) => {
  const [data, setData] = useState<any>(null);
  const [roleFilter, setRoleFilter] = useState('');
  const [skillFilter, setSkillFilter] = useState('');
  const [minCgpaFilter, setMinCgpaFilter] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [roleTitle, setRoleTitle] = useState('');
  const [reqSkills, setReqSkills] = useState('Node.js, SQL');
  const [toast, setToast] = useState('');

  const load = () => {
    apiRequest('/api/recruiter/workspace').then(setData);
  };
  useEffect(() => {
    load();
  }, []);

  if (!data) {
    return (
      <div className="p-12 flex justify-center text-[#6A6158]">
        <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading Recruiter Portal...
      </div>
    );
  }

  const showToast = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(''), 3000);
  };

  return (
    <div className="space-y-6">
      {toast && <div className="fixed bottom-5 right-5 z-50 px-4 py-2 rounded-xl bg-brand-accent text-brand-accent-on text-xs">{toast}</div>}

      {activePage === 'dashboard' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
            <div className="text-xs text-[#6A6158]">Open Requirements</div>
            <div className="dashboard-metric text-[#17151B] mt-1">{data.drives.length}</div>
          </div>
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
            <div className="text-xs text-[#6A6158]">Shortlisted Candidates</div>
            <div className="dashboard-metric text-brand-accent-ink mt-1">{data.shortlist.length}</div>
          </div>
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
            <div className="text-xs text-[#6A6158]">Consented Verified Pool</div>
            <div className="dashboard-metric text-brand-ink mt-1">{data.candidates.length}</div>
          </div>
        </div>
      )}

      {selectedStudentId && (
        <StudentOverviewModal studentId={selectedStudentId} onClose={() => setSelectedStudentId(null)} />
      )}

      {(activePage === 'search' || activePage === 'dashboard') && (
        <div className="space-y-4">
          <div className="glass-card p-4 rounded-2xl grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              placeholder="Search by desired Role (e.g. Backend Developer, Full Stack)..."
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
            />
            <input
              placeholder="Filter by verified skill (e.g. Python, Node.js, SQL)..."
              value={skillFilter}
              onChange={(e) => setSkillFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
            />
            <input
              type="number"
              step="0.1"
              placeholder="Min CGPA (e.g. 7.5)"
              value={minCgpaFilter}
              onChange={(e) => setMinCgpaFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {data.candidates
              .filter((c: any) => {
                const matchRole =
                  !roleFilter.trim() ||
                  (c.targetRoles || []).some((r: string) => r.toLowerCase().includes(roleFilter.trim().toLowerCase()));
                const matchSkill =
                  !skillFilter.trim() ||
                  (c.verifiedSkills || []).some((v: any) => v.name.toLowerCase().includes(skillFilter.trim().toLowerCase()));
                const matchCgpa = !minCgpaFilter.trim() || Number(c.cgpa || 0) >= Number(minCgpaFilter);
                return matchRole && matchSkill && matchCgpa;
              })
              .map((c: any) => (
                <div key={c.id} className="glass-card p-4 rounded-2xl space-y-2.5 text-xs">
                  <div className="flex flex-wrap justify-between items-start gap-2">
                    <div>
                      <div className="text-sm font-bold text-[#17151B]">
                        {c.name} <span className="text-[11px] font-normal text-[#6A6158]">({c.roll_no})</span>
                      </div>
                      <div className="text-[11px] text-[#6A6158]">
                        {c.branch} • Div {c.division || 'A'} • Batch {c.batch_year} • CGPA <b>{c.cgpa}</b> • 12th <b>{c.twelfth_pct ?? 78}%</b> • Readiness <b className="text-brand-accent-ink">{c.readiness_score ?? 0}%</b>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(c.targetRoles || []).map((r: string) => (
                      <span key={r} className="px-2 py-0.5 rounded-full bg-brand/15 text-brand-ink text-[10px] font-semibold">
                        Role: {r}
                      </span>
                    ))}
                    {(c.verifiedSkills || []).map((v: any) => (
                      <span key={v.name} className="px-2 py-0.5 rounded-full bg-brand-accent/12 text-brand-accent-ink text-[10px] font-semibold">
                        ✓ {v.name}
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      onClick={() => setSelectedStudentId(c.id)}
                      className="px-3 py-1.5 rounded-lg glass-option font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> Student Overview
                    </button>
                    <button
                      onClick={async () => {
                        await apiRequest('/api/recruiter/shortlist', {
                          method: 'POST',
                          body: JSON.stringify({ studentId: c.id, matchReasons: c.matchReasons }),
                        });
                        showToast(`Shortlisted ${c.name}!`);
                        load();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-brand-accent text-brand-accent-on font-semibold cursor-pointer"
                    >
                      Shortlist
                    </button>
                    {c.email && (
                      <a
                        href={`mailto:${c.email}?subject=${encodeURIComponent(`Recruitment Opportunity — ${roleFilter || 'CampusProof IQ'}`)}`}
                        className="px-3 py-1.5 rounded-lg bg-brand text-brand-on font-semibold flex items-center gap-1"
                      >
                        <Mail className="w-3.5 h-3.5" /> Contact ({c.email})
                      </a>
                    )}
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {activePage === 'post' && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await apiRequest('/api/recruiter/requirements', {
              method: 'POST',
              body: JSON.stringify({
                roleTitle,
                mustHaveSkills: reqSkills.split(',').map((s) => s.trim()),
              }),
            });
            setRoleTitle('');
            showToast('Requirement submitted to T&P Officer for approval!');
            load();
          }}
          className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3"
        >
          <h3 className="text-sm font-bold text-[#17151B]">Post Job Requirement (Goes to T&P Officer for Review)</h3>
          <input required placeholder="Role Title (e.g. Cloud Backend Engineer)" value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
          <input placeholder="Must-Have Verified Skills (comma-separated)" value={reqSkills} onChange={(e) => setReqSkills(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
          <button type="submit" className="px-4 py-2 rounded-xl bg-brand text-brand-on text-xs font-semibold cursor-pointer">
            Submit to T&P
          </button>
        </form>
      )}

      {activePage === 'shortlist' && (
        <div className="space-y-3">
          {data.shortlist.map((s: any) => (
            <div key={s.id} className="p-4 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs flex justify-between">
              <div>
                <strong className="text-[#17151B]">{s.student_name}</strong> ({s.branch}, CGPA {s.cgpa})
                <div className="text-[#6A6158]">{(s.matchReasons || []).join(' • ')}</div>
              </div>
              <span className="text-brand-accent-ink uppercase font-semibold">{s.status}</span>
            </div>
          ))}
        </div>
      )}

      {(activePage === 'interviews' || activePage === 'offers') && (
        <div className="space-y-3">
          {data.interviews.map((iv: any) => (
            <div key={iv.id} className="p-4 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs flex flex-wrap justify-between gap-2 items-center">
              <div>
                <strong className="text-[#17151B]">{iv.student_name}</strong> — {iv.company_name} ({iv.role_title})
                <div className="text-[#6A6158]">Stage: {iv.stage} • {iv.interview_feedback}</div>
              </div>
              <button
                onClick={async () => {
                  await apiRequest(`/api/recruiter/interviews/${iv.id}/feedback`, {
                    method: 'POST',
                    body: JSON.stringify({ stage: 'Offered', offerPackageLpa: 12.5, offerStatus: 'extended', feedback: 'Strong verified engineering skills; offer extended.' }),
                  });
                  showToast('Offer recorded!');
                  load();
                }}
                className="px-3 py-1.5 rounded-lg bg-brand-accent text-brand-accent-on cursor-pointer"
              >
                Record Offer
              </button>
            </div>
          ))}
        </div>
      )}

      {activePage === 'git_verify' && (
        <GitHubInspector title="Recruiter — Git Repository & Profile Verification" />
      )}
    </div>
  );
};
