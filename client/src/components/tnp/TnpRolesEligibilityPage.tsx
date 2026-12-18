import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  ShieldAlert,
  Play,
  FileSearch,
  CheckCircle2,
  Plus,
} from 'lucide-react';
import { TnpCommonProps } from './types';
import { apiRequest } from '../../lib/api';

export const TnpRolesEligibilityPage: React.FC<TnpCommonProps> = ({
  workspace,
  onRefresh,
  showToast,
}) => {
  const [subTab, setSubTab] = useState<'roles' | 'rules' | 'simulator' | 'jd_intel'>('roles');

  // Policy / Rule Builder state
  const [roleTitle, setRoleTitle] = useState('');
  const [minCgpa, setMinCgpa] = useState('7.0');
  const [maxBacklogs, setMaxBacklogs] = useState('0');
  const [branches, setBranches] = useState('CSE,IT,AIDS');
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Simulator state
  const [simMinCgpa, setSimMinCgpa] = useState('6.5');
  const [simMaxBacklogs, setSimMaxBacklogs] = useState('0');
  const [simBranches, setSimBranches] = useState('CSE,IT,AIDS,EXTC');
  const [simSkills, setSimSkills] = useState('');
  const [simRequireVerified, setSimRequireVerified] = useState(false);
  const [simRequireMock, setSimRequireMock] = useState(false);
  const [simResult, setSimResult] = useState<any>(null);
  const [simLoading, setSimLoading] = useState(false);

  // JD Sources state
  const [jdSources, setJdSources] = useState<any[]>([]);
  const [jdCompany, setJdCompany] = useState('');
  const [jdRole, setJdRole] = useState('');
  const [jdUrl, setJdUrl] = useState('');
  const [scanningJds, setScanningJds] = useState(false);

  const loadJdSources = async () => {
    try {
      const res = await apiRequest('/api/tnp/jd-sources');
      setJdSources(res?.sources || []);
    } catch {
      setJdSources([]);
    }
  };

  useEffect(() => {
    loadJdSources();
  }, []);

  const createPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleTitle.trim()) return;
    setSavingPolicy(true);
    try {
      await apiRequest('/api/tnp/policies', {
        method: 'POST',
        body: JSON.stringify({
          roleTitle: roleTitle.trim(),
          minCgpa: Number(minCgpa),
          maxBacklogs: Number(maxBacklogs),
          allowedBranches: branches.split(',').map((b) => b.trim()).filter(Boolean),
        }),
      });
      showToast(`Immutable eligibility policy created for ${roleTitle}.`);
      setRoleTitle('');
      await onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Failed to save eligibility policy.', true);
    } finally {
      setSavingPolicy(false);
    }
  };

  const runSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimLoading(true);
    try {
      const res = await apiRequest('/api/tnp/eligibility/simulate', {
        method: 'POST',
        body: JSON.stringify({
          minCgpa: Number(simMinCgpa),
          maxBacklogs: Number(simMaxBacklogs),
          allowedBranches: simBranches.split(',').map((b) => b.trim()).filter(Boolean),
          requiredSkills: simSkills.split(',').map((s) => s.trim()).filter(Boolean),
          requireVerifiedSkills: simRequireVerified,
          requireMockPass: simRequireMock,
        }),
      });
      setSimResult(res);
    } catch (err: any) {
      showToast(err?.message || 'Simulation failed.', true);
    } finally {
      setSimLoading(false);
    }
  };

  const addJdSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jdCompany.trim() || !jdUrl.trim()) return;
    try {
      await apiRequest('/api/tnp/jd-sources', {
        method: 'POST',
        body: JSON.stringify({
          companyName: jdCompany.trim(),
          roleTitle: jdRole.trim() || 'Software Engineer',
          sourceUrl: jdUrl.trim(),
        }),
      });
      showToast('JD source registered.');
      setJdCompany('');
      setJdRole('');
      setJdUrl('');
      await loadJdSources();
    } catch (err: any) {
      showToast(err?.message || 'Failed to add JD source.', true);
    }
  };

  const scanJds = async () => {
    setScanningJds(true);
    try {
      await apiRequest('/api/tnp/jd-sources/scan', { method: 'POST', body: JSON.stringify({}) });
      showToast('JD intelligence scan completed.');
      await loadJdSources();
      await onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'JD scan failed.', true);
    } finally {
      setScanningJds(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-3">
        {[
          { id: 'roles', label: 'Role Requirements & Drives', icon: Briefcase },
          { id: 'rules', label: 'Eligibility Rule Builder & Versions', icon: ShieldAlert },
          { id: 'simulator', label: 'Cohort Eligibility Simulator (Dry-Run)', icon: Play },
          { id: 'jd_intel', label: 'JD Intelligence & Auto-Scanner', icon: FileSearch },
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

      {subTab === 'roles' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {(workspace.drives || []).map((d) => (
            <div key={d.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-[var(--text-main)]">
                  {d.company_name} — {d.role_title}
                </span>
                <span className="rounded bg-blue-500/15 px-2 py-0.5 font-semibold text-blue-400">
                  {d.computedStatus || d.status}
                </span>
              </div>
              <div className="mt-1 text-[var(--text-muted)]">
                Package: {d.package_lpa || '—'} LPA • Min CGPA: {d.min_cgpa ?? 6.5} • Max Backlogs: {d.max_backlogs ?? 0}
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {(d.mustHaveSkills || []).map((sk: string) => (
                  <span key={sk} className="rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-400">
                    {sk}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {subTab === 'rules' && (
        <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3 text-xs">
          <span className="text-[var(--text-muted)]">Every rule is versioned and can be dry-run against the cohort before it is used.</span>
          <button type="button" onClick={() => setSubTab('simulator')} className="rounded-lg bg-[var(--accent)] px-3 py-1.5 font-semibold text-white">Preview dry-run impact</button>
        </div>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form
            onSubmit={createPolicy}
            className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs lg:col-span-5"
          >
            <h3 className="text-sm font-semibold text-[var(--text-main)]">
              Create Immutable Eligibility Policy Version
            </h3>
            <input
              value={roleTitle}
              onChange={(e) => setRoleTitle(e.target.value)}
              placeholder="Role / Policy Title (e.g. Dream Tier Backend)"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <div className="grid grid-cols-2 gap-2">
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
            <input
              value={branches}
              onChange={(e) => setBranches(e.target.value)}
              placeholder="Allowed Branches (comma-separated)"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <button
              disabled={savingPolicy}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Publish New Policy Version
            </button>
          </form>

          <div className="space-y-2 lg:col-span-7">
            {(workspace.policies || []).map((p) => (
              <div key={p.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[var(--text-main)]">{p.role_title}</span>
                  <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
                    v{p.version || 1} • Immutable
                  </span>
                </div>
                <div className="mt-1 text-[var(--text-muted)]">
                  Min CGPA: {p.min_cgpa} • Max Backlogs: {p.max_backlogs} • Branches:{' '}
                  {(p.allowedBranches || []).join(', ') || 'All'}
                </div>
              </div>
            ))}
          </div>
        </div>
        </div>
      )}

      {subTab === 'simulator' && (
        <div className="space-y-4">
          <form
            onSubmit={runSimulation}
            className="grid grid-cols-1 gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs md:grid-cols-6"
          >
            <input
              type="number"
              step="0.1"
              value={simMinCgpa}
              onChange={(e) => setSimMinCgpa(e.target.value)}
              placeholder="Min CGPA"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <input
              type="number"
              value={simMaxBacklogs}
              onChange={(e) => setSimMaxBacklogs(e.target.value)}
              placeholder="Max Backlogs"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <input
              value={simBranches}
              onChange={(e) => setSimBranches(e.target.value)}
              placeholder="Branches (CSE,IT)"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <input
              value={simSkills}
              onChange={(e) => setSimSkills(e.target.value)}
              placeholder="Required Skills (Python,SQL)"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)] md:col-span-2"
            />
            <button
              disabled={simLoading}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 font-semibold text-white"
            >
              <Play className="h-3.5 w-3.5" /> {simLoading ? 'Simulating...' : 'Run Dry-Run'}
            </button>
            <label className="flex items-center gap-2 text-[var(--text-muted)] md:col-span-3">
              <input
                type="checkbox"
                checked={simRequireVerified}
                onChange={(e) => setSimRequireVerified(e.target.checked)}
              />
              Require Verified Skills Only
            </label>
            <label className="flex items-center gap-2 text-[var(--text-muted)] md:col-span-3">
              <input
                type="checkbox"
                checked={simRequireMock}
                onChange={(e) => setSimRequireMock(e.target.checked)}
              />
              Require Mock Readiness ≥ 60%
            </label>
          </form>

          {simResult && (
            <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold text-[var(--text-main)]">
                  Dry-Run Cohort Impact (Live eligibility NOT modified)
                </span>
                <span className="rounded bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-400">
                  {simResult.eligibleCount} / {simResult.totalStudents} Eligible ({simResult.eligibleRatePct}%)
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                {Object.entries(simResult.exclusionReasons || {}).map(([reason, count]) => (
                  <div key={reason} className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-3">
                    <div className="text-[var(--text-muted)]">Excluded by {reason}</div>
                    <div className="mt-1 text-lg font-bold text-rose-400">{String(count)}</div>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <div className="mb-2 font-semibold text-emerald-400">Sample Eligible Students</div>
                  <div className="space-y-1">
                    {(simResult.sampleEligible || []).slice(0, 8).map((s: any) => (
                      <div key={s.id} className="flex justify-between rounded bg-[var(--bg-main)] px-2.5 py-1.5">
                        <span>{s.name} ({s.branch})</span>
                        <span>CGPA {s.cgpa}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-2 font-semibold text-rose-400">Sample Excluded Students</div>
                  <div className="space-y-1">
                    {(simResult.sampleIneligible || []).slice(0, 8).map((s: any) => (
                      <div key={s.id} className="flex justify-between rounded bg-[var(--bg-main)] px-2.5 py-1.5">
                        <span>{s.name} ({s.branch})</span>
                        <span className="text-rose-400">{(s.reasons || []).join(' • ')}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'jd_intel' && (
        <div className="space-y-4">
          <form
            onSubmit={addJdSource}
            className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs md:grid-cols-5"
          >
            <input
              value={jdCompany}
              onChange={(e) => setJdCompany(e.target.value)}
              placeholder="Company Name"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <input
              value={jdRole}
              onChange={(e) => setJdRole(e.target.value)}
              placeholder="Role Title"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <input
              value={jdUrl}
              onChange={(e) => setJdUrl(e.target.value)}
              placeholder="JD / Careers URL"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)] md:col-span-2"
            />
            <div className="flex gap-2">
              <button className="flex-1 rounded-lg bg-[var(--accent)] px-3 py-2 font-semibold text-white">
                Add Source
              </button>
              <button
                type="button"
                disabled={scanningJds}
                onClick={scanJds}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 font-semibold text-[var(--text-main)]"
              >
                {scanningJds ? 'Scanning...' : 'Scan All'}
              </button>
            </div>
          </form>

          <div className="space-y-2">
            {jdSources.map((src) => (
              <div key={src.id} className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3 text-xs">
                <div>
                  <span className="font-bold text-[var(--text-main)]">{src.company_name}</span>
                  <span className="ml-2 text-[var(--text-muted)]">{src.role_title}</span>
                </div>
                <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" /> {src.status || 'Active'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
