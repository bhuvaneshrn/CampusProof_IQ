import { todayISO } from '../lib/dates';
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
  Download,
  ExternalLink,
} from 'lucide-react';
import { apiRequest, downloadFile } from '../lib/api';
import { RecruiterSearchPanel } from '../components/RecruiterSearchPanel';
import { GitHubInspector } from '../components/GitHubInspector';
import { ProtectedFileLink } from '../components/ProtectedFileLink';
import { useHideLostFiles } from '../lib/demoMode';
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
  const hideLost = useHideLostFiles();
  const [data, setData] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [searchText, setSearchText] = useState('');
  const [deptFilter, setDeptFilter] = useState('All');
  const [batchFilter, setBatchFilter] = useState('All');
  const [placementFilter, setPlacementFilter] = useState('All');
  const [skillFilter, setSkillFilter] = useState('');
  const [minReadiness, setMinReadiness] = useState('');
  const [minCgpaFilter, setMinCgpaFilter] = useState('');
  const [sortBy, setSortBy] = useState<'readiness' | 'cgpa' | 'name'>('readiness');
  const [page, setPage] = useState(1);
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [roleTitle, setRoleTitle] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [driveDate, setDriveDate] = useState(todayISO(7));
  const [packageLpa, setPackageLpa] = useState('');
  const [reqSkills, setReqSkills] = useState('');
  const [toast, setToast] = useState('');

  const load = () => {
    setLoadError('');
    apiRequest('/api/recruiter/workspace')
      .then(setData)
      .catch((err) => setLoadError(err?.message || 'Failed to load recruiter workspace.'));
  };
  useEffect(() => {
    load();
  }, []);

  if (loadError) {
    return (
      <div className="p-6 rounded-2xl bg-rose-600/10 border border-rose-600/30 text-rose-700 text-sm">
        {loadError}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="p-12 flex justify-center text-[#6A6158]">
        <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading Recruiter Portal...
      </div>
    );
  }

  const showToast = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(''), 3500);
  };

  const candidates = data.candidates || [];
  const drives = data.drives || [];
  const depts = Array.from(new Set(candidates.map((c: any) => String(c.branch || '')).filter(Boolean)));
  const batches = Array.from(new Set(candidates.map((c: any) => String(c.batch_year || '')).filter(Boolean)));

  const filteredCandidates = candidates
    .filter((c: any) => {
      const q = searchText.trim().toLowerCase();
      const matchSearch =
        !q ||
        [
          c.name,
          c.roll_no,
          c.branch,
          ...(c.targetRoles || []),
          ...(c.verifiedSkills || []).map((s: any) => s.name),
          ...(c.evidenceLinkedSkills || []).map((s: any) => s.name),
          ...(c.projects || []).map((p: any) => `${p.title} ${(p.technologies || []).join(' ')}`),
        ]
          .join(' ')
          .toLowerCase()
          .includes(q);
      const matchDept = deptFilter === 'All' || String(c.branch || '') === deptFilter;
      const matchBatch = batchFilter === 'All' || String(c.batch_year || '') === batchFilter;
      const matchPlacement = placementFilter === 'All' || String(c.placement_status || '') === placementFilter;
      const matchSkill =
        !skillFilter.trim() ||
        (c.verifiedSkills || []).some((v: any) => v.name.toLowerCase().includes(skillFilter.trim().toLowerCase()));
      const matchReadiness = !minReadiness.trim() || Number(c.readiness_score || 0) >= Number(minReadiness);
      const matchCgpa = !minCgpaFilter.trim() || Number(c.cgpa || 0) >= Number(minCgpaFilter);
      return matchSearch && matchDept && matchBatch && matchPlacement && matchSkill && matchReadiness && matchCgpa;
    })
    .sort((a: any, b: any) => {
      if (sortBy === 'cgpa') return Number(b.cgpa || 0) - Number(a.cgpa || 0);
      if (sortBy === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
      return Number(b.readiness_score || 0) - Number(a.readiness_score || 0);
    });

  const pageSize = 6;
  const totalPages = Math.max(1, Math.ceil(filteredCandidates.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pagedCandidates = filteredCandidates.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return (
    <div className="space-y-6">
      {toast && <div className="fixed bottom-5 right-5 z-50 px-4 py-2 rounded-xl bg-brand-accent text-brand-accent-on text-xs shadow-lg">{toast}</div>}

      {activePage === 'dashboard' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Consented Verified Pool</div>
              <div className="dashboard-metric text-brand-ink mt-1">{candidates.length}</div>
              <div className="text-[11px] text-[#6A6158] mt-0.5">Authorized candidates</div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Placement Drives</div>
              <div className="dashboard-metric text-[#17151B] mt-1">{drives.length}</div>
              <div className="text-[11px] text-[#6A6158] mt-0.5">
                Upcoming: {drives.filter((d: any) => d.computedStatus === 'Upcoming').length} • Ongoing: {drives.filter((d: any) => d.computedStatus === 'Ongoing').length} • Completed: {drives.filter((d: any) => d.computedStatus === 'Completed').length}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Shortlisted Candidates</div>
              <div className="dashboard-metric text-brand-accent-ink mt-1">{data.shortlist.length}</div>
              <div className="text-[11px] text-[#6A6158] mt-0.5">Active shortlist</div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Interviews &amp; Offers</div>
              <div className="dashboard-metric text-brand-ink mt-1">{data.interviews.length}</div>
              <div className="text-[11px] text-[#6A6158] mt-0.5">Pipeline outcomes</div>
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
            <h3 className="text-sm font-bold text-[#17151B]">Placement Drives &amp; Schedule Accuracy</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F3EFE7] text-[#6A6158]">
                  <tr>
                    <th className="px-3 py-2">Company</th>
                    <th className="px-3 py-2">Role</th>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Package</th>
                    <th className="px-3 py-2">Schedule Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DFD7C8]">
                  {drives.map((d: any) => (
                    <tr key={d.id}>
                      <td className="px-3 py-2 font-semibold text-[#17151B]">{d.company_name}</td>
                      <td className="px-3 py-2">{d.role_title}</td>
                      <td className="px-3 py-2 text-[#6A6158]">{d.drive_date}</td>
                      <td className="px-3 py-2">{d.package_lpa} LPA</td>
                      <td className="px-3 py-2">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            d.computedStatus === 'Completed'
                              ? 'bg-slate-500/15 text-slate-600'
                              : d.computedStatus === 'Ongoing'
                              ? 'bg-emerald-600/12 text-emerald-700'
                              : d.computedStatus === 'Upcoming'
                              ? 'bg-brand-accent/12 text-brand-accent-ink'
                              : 'bg-amber-500/15 text-amber-800'
                          }`}
                        >
                          {d.computedStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {drives.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-3 py-4 text-center text-[#6A6158]">No placement drives found.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {selectedStudentId && (
        <StudentOverviewModal studentId={selectedStudentId} onClose={() => setSelectedStudentId(null)} />
      )}

      {activePage === 'search' && <RecruiterSearchPanel />}
      {(activePage === 'search' || activePage === 'dashboard') && (
        <div className="space-y-4">
          <div className="glass-card p-4 rounded-2xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <input
              placeholder="Search name, roll, skill, project, tech..."
              value={searchText}
              onChange={(e) => { setSearchText(e.target.value); setPage(1); }}
              className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2]"
            />
            <input
              placeholder="Filter verified skill (e.g. Python, SQL)..."
              value={skillFilter}
              onChange={(e) => { setSkillFilter(e.target.value); setPage(1); }}
              className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2]"
            />
            <select value={deptFilter} onChange={(e) => { setDeptFilter(e.target.value); setPage(1); }} className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2]">
              <option value="All">All Departments</option>
              {depts.map((d: any) => <option key={d} value={d}>{d}</option>)}
            </select>
            <select value={batchFilter} onChange={(e) => { setBatchFilter(e.target.value); setPage(1); }} className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2]">
              <option value="All">All Batches / Years</option>
              {batches.map((b: any) => <option key={b} value={b}>Batch {b}</option>)}
            </select>
            <select value={placementFilter} onChange={(e) => { setPlacementFilter(e.target.value); setPage(1); }} className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2]">
              <option value="All">All Placement Statuses</option>
              <option value="unplaced">Unplaced</option>
              <option value="interviewing">Interviewing</option>
              <option value="placed">Placed</option>
            </select>
            <input
              type="number"
              placeholder="Min Readiness % (e.g. 70)"
              value={minReadiness}
              onChange={(e) => { setMinReadiness(e.target.value); setPage(1); }}
              className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2]"
            />
            <input
              type="number"
              step="0.1"
              placeholder="Min CGPA (e.g. 7.5)"
              value={minCgpaFilter}
              onChange={(e) => { setMinCgpaFilter(e.target.value); setPage(1); }}
              className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2]"
            />
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value as any)} className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2]">
              <option value="readiness">Sort: Readiness (High → Low)</option>
              <option value="cgpa">Sort: CGPA (High → Low)</option>
              <option value="name">Sort: Name (A → Z)</option>
            </select>
          </div>

          <div className="flex items-center justify-between text-xs text-[#6A6158]">
            <span>Showing {pagedCandidates.length} of {filteredCandidates.length} authorized candidates</span>
            {totalPages > 1 && (
              <div className="flex items-center gap-2">
                <button type="button" disabled={currentPage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="px-2.5 py-1 rounded-lg border cursor-pointer disabled:opacity-50">Prev</button>
                <span>Page {currentPage} / {totalPages}</span>
                <button type="button" disabled={currentPage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} className="px-2.5 py-1 rounded-lg border cursor-pointer disabled:opacity-50">Next</button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {pagedCandidates.map((c: any) => (
              <div key={c.id} className="glass-card p-4 rounded-2xl space-y-3 text-xs">
                <div className="flex flex-wrap justify-between items-start gap-2">
                  <div>
                    <div className="text-sm font-bold text-[#17151B]">
                      {c.name} <span className="text-[11px] font-normal text-[#6A6158]">({c.roll_no})</span>
                    </div>
                    <div className="text-[11px] text-[#6A6158]">
                      {c.branch} • Div {c.division || 'A'} • Graduating Batch {c.batch_year} • CGPA <b>{c.cgpa}</b>
                    </div>
                  </div>
                  <div className="text-right">
                    <span
                      title={c.readinessExplanation}
                      className="px-2.5 py-1 rounded-full bg-brand-accent/12 text-brand-accent-ink font-semibold"
                    >
                      Readiness: {c.readiness_score ?? 0}%
                    </span>
                    <div className="text-[10px] text-[#6A6158] mt-1 capitalize">
                      Status: <strong>{c.placement_status}</strong>
                      {c.placed_company ? ` @ ${c.placed_company}` : ''}
                    </div>
                  </div>
                </div>

                {/* Distinct Skill Categories (Verified vs Evidence-linked vs AI-Inferred vs Self-Declared) */}
                <div className="space-y-1.5">
                  {(c.verifiedSkills?.length || 0) > 0 && (
                    <div className="flex flex-wrap gap-1 items-center">
                      <span className="text-[10px] font-bold uppercase text-emerald-700 mr-1">Verified:</span>
                      {c.verifiedSkills.map((v: any) => (
                        <span key={v.name} className="px-2 py-0.5 rounded-full bg-emerald-600/12 text-emerald-700 text-[10px] font-semibold">
                          ✓ {v.name} {v.confidence != null ? `(${v.confidence}%)` : ''}
                        </span>
                      ))}
                    </div>
                  )}
                  {(c.evidenceLinkedSkills?.length || 0) > 0 && (
                    <div className="flex flex-wrap gap-1 items-center">
                      <span className="text-[10px] font-bold uppercase text-brand-ink mr-1">Evidence-Linked:</span>
                      {c.evidenceLinkedSkills.map((v: any) => (
                        <span key={v.name} className="px-2 py-0.5 rounded-full bg-brand/12 text-brand-ink text-[10px]">
                          {v.name} {v.confidence != null ? `(${v.confidence}%)` : ''}
                        </span>
                      ))}
                    </div>
                  )}
                  {((c.aiInferredSkills?.length || 0) > 0 || (c.selfDeclaredSkills?.length || 0) > 0) && (
                    <div className="flex flex-wrap gap-1 items-center">
                      <span className="text-[10px] font-bold uppercase text-[#6A6158] mr-1">Unverified:</span>
                      {(c.aiInferredSkills || []).map((v: any) => (
                        <span key={`ai-${v.name}`} className="px-2 py-0.5 rounded-full bg-[#EAE3D5] text-[#4A433C] text-[10px]">
                          AI-Inferred: {v.name}
                        </span>
                      ))}
                      {(c.selfDeclaredSkills || []).map((v: any) => (
                        <span key={`sd-${v.name}`} className="px-2 py-0.5 rounded-full bg-[#EAE3D5] text-[#6A6158] text-[10px]">
                          Self-Declared: {v.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Assessment Performance */}
                {c.assessmentSummary && (
                  <div className="p-2 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] text-[11px] flex flex-wrap justify-between gap-2">
                    <span>
                      <strong>Assessment ({c.assessmentSummary.targetRole}):</strong> Apt {c.assessmentSummary.aptitude} • Machine {c.assessmentSummary.machine} • Interview {c.assessmentSummary.interview}
                    </span>
                    <span className="font-bold text-brand-ink">{c.assessmentSummary.totalPct}%</span>
                  </div>
                )}

                {/* Projects & GitHub Verification Status */}
                {(c.projects?.length || 0) > 0 && (
                  <div className="space-y-1">
                    {c.projects.slice(0, 2).map((p: any) => (
                      <div key={p.id} className="p-2 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="min-w-0">
                          <span className="font-semibold text-[#17151B]">{p.title}</span>
                          {p.isGroupProject && (
                            <span className="ml-1.5 text-[#6A6158]">
                              (Team of {p.totalMembers}{p.contributionPercent != null ? ` • ${p.contributionPercent}% contribution` : ''})
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${p.verificationStatus === 'Verified' ? 'bg-emerald-600/12 text-emerald-700' : 'bg-amber-500/15 text-amber-800'}`}>
                            {p.verificationStatus}
                          </span>
                          {p.sourceUrl && (
                            <a href={p.sourceUrl} target="_blank" rel="noreferrer" className="text-brand-ink hover:underline inline-flex items-center gap-0.5">
                              Repo <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    onClick={() => setSelectedStudentId(c.id)}
                    className="px-3 py-1.5 rounded-lg glass-option font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" /> Student Overview
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadFile(
                        `/api/recruiter/candidates/${c.id}/resume.pdf`,
                        `${(c.name || 'Candidate').replace(/\s+/g, '_')}_CampusProof_Resume.pdf`
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[#17151B] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> AI Resume PDF
                  </button>
                  {c.resume_file_url && (
                    String(c.resume_file_url).startsWith('http') ? (
                      <a
                        href={c.resume_file_url}
                        target="_blank"
                        rel="noreferrer"
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> Uploaded Resume
                      </a>
                    ) : (
                      <ProtectedFileLink
                        fileUrl={c.resume_file_url}
                        fileAvailable={c.resumeAvailable}
                        hideIfMissing={hideLost}
                        label="Uploaded Resume"
                      />
                    )
                  )}
                  <button
                    onClick={async () => {
                      try {
                        await apiRequest('/api/recruiter/shortlist', {
                          method: 'POST',
                          body: JSON.stringify({ studentId: c.id, matchReasons: c.matchReasons }),
                        });
                        showToast(`Shortlisted ${c.name}!`);
                        load();
                      } catch (err: any) {
                        showToast(err.message || 'Could not shortlist candidate.');
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-brand-accent text-brand-accent-on font-semibold cursor-pointer"
                  >
                    Shortlist
                  </button>
                  {c.email && (
                    <a
                      href={`mailto:${c.email}?subject=${encodeURIComponent(`Recruitment Opportunity — ${roleTitle || 'CampusProof IQ'}`)}`}
                      className="px-3 py-1.5 rounded-lg bg-brand text-brand-on font-semibold flex items-center gap-1"
                    >
                      <Mail className="w-3.5 h-3.5" /> Contact
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
          {pagedCandidates.length === 0 && (
            <div className="p-8 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-center text-xs text-[#6A6158]">
              No candidates match the selected filters.
            </div>
          )}
        </div>
      )}

      {activePage === 'post' && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiRequest('/api/recruiter/requirements', {
                method: 'POST',
                body: JSON.stringify({
                  companyName,
                  roleTitle,
                  driveDate,
                  packageLpa: packageLpa === '' ? undefined : Number(packageLpa),
                  mustHaveSkills: reqSkills.split(',').map((s) => s.trim()).filter(Boolean),
                }),
              });
              setRoleTitle('');
              showToast('Requirement submitted to T&P Officer for approval!');
              load();
            } catch (err: any) {
              showToast(err.message || 'Could not submit requirement.');
            }
          }}
          className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3"
        >
          <h3 className="text-sm font-bold text-[#17151B]">Post Job Requirement (Goes to T&amp;P Officer for Review)</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input required placeholder="Company Name (e.g. TechCorp Global)" value={companyName} onChange={(e) => setCompanyName(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs" />
            <input required placeholder="Role Title (e.g. Cloud Backend Engineer)" value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs" />
            <input required type="date" value={driveDate} onChange={(e) => setDriveDate(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs" />
            <input type="number" step="0.5" placeholder="Package (LPA)" value={packageLpa} onChange={(e) => setPackageLpa(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs" />
          </div>
          <input placeholder="Must-Have Verified Skills (comma-separated)" value={reqSkills} onChange={(e) => setReqSkills(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs" />
          <button type="submit" className="px-4 py-2 rounded-xl bg-brand text-brand-on text-xs font-semibold cursor-pointer">
            Submit to T&amp;P
          </button>
        </form>
      )}

      {activePage === 'shortlist' && (
        <div className="space-y-3">
          {data.shortlist.length === 0 && (
            <div className="p-6 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-center text-xs text-[#6A6158]">
              No candidates shortlisted yet.
            </div>
          )}
          {data.shortlist.map((s: any) => (
            <div key={s.id} className="p-4 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs flex flex-wrap justify-between items-center gap-2">
              <div>
                <strong className="text-[#17151B]">{s.student_name}</strong> ({s.branch}, Batch {s.batch_year || '—'}, CGPA {s.cgpa})
                <div className="text-[#6A6158]">{(s.matchReasons || []).join(' • ')}</div>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => setSelectedStudentId(s.student_id)} className="px-2.5 py-1 rounded-lg border text-xs cursor-pointer">
                  Overview
                </button>
                <span className="px-2.5 py-1 rounded-full bg-brand-accent/12 text-brand-accent-ink uppercase font-semibold">{s.status}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {(activePage === 'interviews' || activePage === 'offers') && (
        <div className="space-y-3">
          {data.interviews.length === 0 && (
            <div className="p-6 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-center text-xs text-[#6A6158]">
              No interview or offer records yet.
            </div>
          )}
          {data.interviews.map((iv: any) => (
            <div key={iv.id} className="p-4 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs flex flex-wrap justify-between gap-2 items-center">
              <div>
                <strong className="text-[#17151B]">{iv.student_name}</strong> ({iv.branch}) — {iv.company_name} ({iv.role_title})
                <div className="text-[#6A6158]">
                  Stage: <strong>{iv.stage}</strong> {iv.drive_date ? `• Drive: ${iv.drive_date}` : ''} {iv.interview_feedback ? `• ${iv.interview_feedback}` : ''}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(({ Registered: ['Shortlisted', 'Rejected'], Shortlisted: ['Interviewing', 'Offered', 'Rejected'], Interviewing: ['Offered', 'Rejected'], Offered: ['Rejected'] } as Record<string, string[]>)[iv.stage || 'Registered'] || []).map((to) => (
                  <button
                    key={to}
                    onClick={async () => {
                      const payload: any = { stage: to };
                      const note = (window.prompt(to === 'Offered' ? 'Feedback for the record (optional):' : to === 'Rejected' ? 'Why is the student not continuing? (required)' : 'Feedback for the record (optional):') || '').trim();
                      if (to === 'Rejected' && note.length < 5) return;
                      if (note) payload.feedback = note;
                      if (to === 'Offered') {
                        const pkg = Number(window.prompt('Offer package in LPA:'));
                        if (!(pkg > 0)) return;
                        payload.offerPackageLpa = pkg;
                      }
                      try {
                        await apiRequest(`/api/recruiter/interviews/${iv.id}/feedback`, { method: 'POST', body: JSON.stringify(payload) });
                        showToast(`Recorded: ${to}.`);
                        load();
                      } catch (err: any) {
                        showToast(err.message);
                      }
                    }}
                    className={`px-3 py-1.5 rounded-lg cursor-pointer ${to === 'Rejected' ? 'bg-rose-600 text-white' : 'bg-brand-accent text-brand-accent-on'}`}
                  >
                    {to === 'Offered' ? 'Record Offer' : to === 'Rejected' ? 'Reject' : to === 'Shortlisted' ? 'Shortlist' : 'Move to interview'}
                  </button>
                ))}
              </div>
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
