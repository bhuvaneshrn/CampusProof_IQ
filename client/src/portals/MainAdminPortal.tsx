import React, { useState } from 'react';
import { Activity, Building2, CheckCircle2, GitBranch, Lock, MonitorSmartphone, Palette, Plug, Server, ShieldAlert, Ticket, Trash2, UserPlus } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { AuditPage } from '../components/admin/AuditPage';
import { BrowserChecksPage } from '../components/admin/BrowserChecksPage';
import { ConnectorsPage } from '../components/admin/ConnectorsPage';
import { HealthPage } from '../components/admin/HealthPage';
import { SecurityPage } from '../components/admin/SecurityPage';
import { RolloutPanel } from '../components/RolloutPanel';
import { Button, ErrorNote, Loading, Panel, formatTime, inputClass, LiveIndicator, useApi } from '../components/admin/ui';
import { BrandingEditor } from '../components/BrandingEditor';
import { GitHubInspector } from '../components/GitHubInspector';
import { PortalPreview } from '../components/BrandScope';
import { DEFAULT_ACCENT, DEFAULT_PRIMARY, brandReport, brandTokens } from '../lib/brand';
import { TicketList } from '../components/support/TicketList';

export const MAIN_ADMIN_NAV = [
  { id: 'dashboard', label: 'Platform Health', icon: Server },
  { id: 'tenants', label: 'Colleges & Global Users', icon: Building2 },
  { id: 'branding', label: 'College Branding', icon: Palette },
  { id: 'health', label: 'System Health & DB', icon: Activity },
  { id: 'connectors', label: 'API Connectors', icon: Plug },
  { id: 'browsers', label: 'Browser Compatibility', icon: MonitorSmartphone },
  { id: 'tickets', label: 'Support Tickets', icon: Ticket },
  { id: 'security', label: 'Security & Tenancy', icon: ShieldAlert },
  { id: 'git_verify', label: 'Git Verification', icon: GitBranch },
  { id: 'audit', label: 'Audit & Config History', icon: Lock },
];

export const MainAdminPortal: React.FC<{ activePage: string; onNavigate?: (page: string) => void }> = ({ activePage, onNavigate }) => {
  const workspace = useApi<any>(() => apiRequest('/api/main-admin/workspace'), [], 60000);
  const colleges = (workspace.data?.colleges || []).map((c: any) => c.college);

  switch (activePage) {
    case 'health':
      return <HealthPage onOpenConnectors={() => onNavigate?.('connectors')} />;
    case 'connectors':
      return <ConnectorsPage />;
    case 'git_verify':
      return <GitHubInspector title="Main Admin — Git Repository & Profile Verification" />;
    case 'tickets':
      return <TicketList admin />;
    case 'security':
      return <div className="space-y-4"><SecurityPage /><RolloutPanel platform /></div>;
    case 'audit':
      return <AuditPage colleges={colleges} />;
    case 'branding':
      return <BrandingOverview />;
    case 'browsers':
      return <BrowserChecksPage />;
    case 'tenants':
      if (workspace.loading && !workspace.data) return <Loading label="Loading tenants..." />;
      if (workspace.error && !workspace.data) return <ErrorNote message={workspace.error} onRetry={workspace.reload} />;
      return <TenantsPage data={workspace.data} reload={workspace.reload} />;
    default:
      return (
        <div className="space-y-5">
          {workspace.data && (
            <>
            <div className="flex justify-end"><LiveIndicator updatedAt={workspace.updatedAt} everySeconds={60} /></div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Stat label="College tenants" value={colleges.length} />
              <Stat label="Accounts" value={workspace.data.users.length} />
              <Stat label="Open support tickets" value={workspace.data.openTicketCount} onClick={() => onNavigate?.('tickets')} />
              <Stat
                label="Students"
                value={workspace.data.colleges.reduce((sum: number, c: any) => sum + (c.kpis?.totalStudents || 0), 0)}
              />
            </div>
            </>
          )}
          <HealthPage compact onOpenConnectors={() => onNavigate?.('connectors')} />
        </div>
      );
  }
};

const Stat: React.FC<{ label: string; value: React.ReactNode; onClick?: () => void }> = ({ label, value, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={!onClick}
    className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-left enabled:cursor-pointer enabled:hover:border-brand"
  >
    <div className="text-xs text-[#6A6158]">{label}</div>
    <div className="dashboard-metric text-[#17151B] mt-1">{value}</div>
  </button>
);

const ROLES: [string, string][] = [
  ['university_admin', 'University Admin'],
  ['college_admin', 'College Admin'],
  ['tnp_officer', 'T&P Officer'],
  ['dept_coordinator', 'Department Coordinator'],
  ['mentor', 'Mentor / Assessor'],
  ['recruiter', 'Recruiter'],
  ['student', 'Student'],
  ['main_admin', 'Main Admin'],
];

const TenantsPage: React.FC<{ data: any; reload: () => void }> = ({ data, reload }) => {
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [colName, setColName] = useState('');
  const [colCode, setColCode] = useState('');
  const [colCity, setColCity] = useState('Mumbai');
  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPass, setUPass] = useState('');
  const [uRole, setURole] = useState('college_admin');
  const [uColId, setUColId] = useState(String(data.colleges[0]?.college.id ?? ''));
  const [busy, setBusy] = useState('');

  const notify = (ok: boolean, text: string) => {
    setToast({ ok, text });
    setTimeout(() => setToast(null), 5000);
  };

  const attempt = async (label: string, action: () => Promise<unknown>, success: string) => {
    setBusy(label);
    try {
      await action();
      notify(true, success);
      reload();
      return true;
    } catch (err: any) {
      notify(false, err.message);
      return false;
    } finally {
      setBusy('');
    }
  };

  const platformRole = ['university_admin', 'main_admin'].includes(uRole);

  return (
    <div className="space-y-5">
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl text-brand-accent-on text-xs font-semibold flex items-center gap-2 ${toast.ok ? 'bg-brand-accent' : 'bg-rose-700'}`}
        >
          <CheckCircle2 className="w-4 h-4" /> {toast.text}
        </div>
      )}

      <Panel title={<><Building2 className="w-4 h-4 text-brand-ink" /> Onboard a college tenant</>}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (await attempt('college', () => apiRequest('/api/main-admin/colleges', { method: 'POST', body: JSON.stringify({ name: colName, code: colCode, city: colCity }) }), 'College tenant onboarded.')) {
              setColName('');
              setColCode('');
            }
          }}
          className="grid grid-cols-1 md:grid-cols-5 gap-3"
        >
          <input required placeholder="College name" value={colName} onChange={(e) => setColName(e.target.value)} className={`${inputClass} md:col-span-2`} />
          <input required placeholder="Code (e.g. VJTI)" pattern="[A-Za-z0-9_\-]{2,20}" title="2-20 letters, digits, - or _" value={colCode} onChange={(e) => setColCode(e.target.value)} className={inputClass} />
          <input placeholder="City" value={colCity} onChange={(e) => setColCity(e.target.value)} className={inputClass} />
          <Button type="submit" variant="primary" busy={busy === 'college'} className="justify-center">
            Onboard college
          </Button>
        </form>
      </Panel>

      <Panel title={<><UserPlus className="w-4 h-4 text-brand-ink" /> Create an account (any role)</>}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const body = { name: uName, email: uEmail, password: uPass, role: uRole, collegeId: platformRole ? null : uColId };
            if (await attempt('user', () => apiRequest('/api/admin/users', { method: 'POST', body: JSON.stringify(body) }), `Created ${uRole} account.`)) {
              setUName('');
              setUEmail('');
              setUPass('');
            }
          }}
          className="grid grid-cols-1 md:grid-cols-6 gap-3"
        >
          <input required placeholder="Name" value={uName} onChange={(e) => setUName(e.target.value)} className={inputClass} />
          <input required type="email" placeholder="Email" value={uEmail} onChange={(e) => setUEmail(e.target.value)} className={inputClass} />
          <input required type="password" minLength={8} autoComplete="new-password" placeholder="Initial password" value={uPass} onChange={(e) => setUPass(e.target.value)} className={inputClass} />
          <select value={uRole} onChange={(e) => setURole(e.target.value)} aria-label="Role" className={inputClass}>
            {ROLES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <select value={uColId} disabled={platformRole} onChange={(e) => setUColId(e.target.value)} aria-label="College" className={inputClass}>
            {platformRole && <option>Platform scope</option>}
            {data.colleges.map((c: any) => (
              <option key={c.college.id} value={c.college.id}>
                {c.college.code} (#{c.college.id})
              </option>
            ))}
          </select>
          <Button type="submit" variant="primary" busy={busy === 'user'} className="justify-center">
            Create account
          </Button>
        </form>
      </Panel>

      <div className="overflow-x-auto rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4]">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F3EFE7] text-[#6A6158]">
            <tr>
              <th className="px-4 py-3">Name</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Tenant</th>
              <th className="px-4 py-3">MFA</th>
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DFD7C8]">
            {data.users.map((u: any) => (
              <tr key={u.id}>
                <td className="px-4 py-3 text-[#17151B] font-semibold">{u.name}</td>
                <td className="px-4 py-3 text-[#4A433C]">{u.email}</td>
                <td className="px-4 py-3 uppercase text-brand-ink">{u.role}</td>
                <td className="px-4 py-3 text-[#6A6158]">{u.college_code ? `${u.college_code} (#${u.college_id})` : 'Platform / University'}</td>
                <td className="px-4 py-3">{u.mfa_enabled ? 'On' : <span className="text-[#6A6158]">Off</span>}</td>
                <td className="px-4 py-3">
                  <Button
                    variant="danger"
                    busy={busy === `del-${u.id}`}
                    onClick={() => {
                      if (!window.confirm(`Deactivate ${u.name} (${u.email})? Their personal data is anonymised and audit records are kept.`)) return;
                      attempt(`del-${u.id}`, () => apiRequest(`/api/admin/users/${u.id}`, { method: 'DELETE' }), 'Account deactivated.');
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/** Platform-wide oversight of college branding: every college drawn in its own colours, with readability checks. */
const BrandingOverview: React.FC = () => {
  const overview = useApi<any>(() => apiRequest('/api/main-admin/branding'));
  const [editing, setEditing] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  if (overview.loading && !overview.data) return <Loading label="Loading branding..." />;
  if (overview.error && !overview.data) return <ErrorNote message={overview.error} onRetry={overview.reload} />;

  const colleges = overview.data.colleges.map((c: any) => ({ ...c, report: brandReport(c) }));
  const customised = colleges.filter((c: any) => c.primaryColor !== DEFAULT_PRIMARY || c.accentColor !== DEFAULT_ACCENT || c.logoUrl).length;
  const flagged = colleges.filter((c: any) => c.report.notes.length).length;
  const term = search.trim().toLowerCase();
  const shown = colleges.filter(
    (c: any) => (!onlyFlagged || c.report.notes.length) && (!term || `${c.name} ${c.code}`.toLowerCase().includes(term)),
  );
  const editingCollege = colleges.find((c: any) => c.collegeId === editing);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Colleges" value={colleges.length} />
        <Stat label="Custom branding" value={customised} />
        <Stat label="With a logo" value={colleges.filter((c: any) => c.logoUrl).length} />
        <Stat label="Readability notes" value={flagged} onClick={flagged ? () => setOnlyFlagged(true) : undefined} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          placeholder="Search colleges"
          aria-label="Search colleges"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={`${inputClass} w-full sm:w-64`}
        />
        <label className="inline-flex items-center gap-2 text-xs text-[#4A433C] cursor-pointer">
          <input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} />
          Only colleges with readability notes
        </label>
        <span className="text-[11px] text-[#6A6158]">
          Each preview is drawn with that college&apos;s own colours, exactly as its users see their portal.
        </span>
      </div>

      {shown.length === 0 && <div className="text-xs text-[#6A6158]">No colleges match.</div>}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {shown.map((c: any) => (
          <div key={c.collegeId} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3" data-college-branding={c.code}>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-bold text-[#17151B] truncate">{c.name}</div>
                <div className="text-[11px] text-[#6A6158]">
                  {c.code} • tenant #{c.collegeId}
                </div>
              </div>
              <div className="flex gap-1.5 text-[10px] shrink-0">
                {[c.primaryColor, c.accentColor].map((hex: string, i: number) => (
                  <span key={i} className="px-1.5 py-0.5 rounded font-mono border border-black/10" style={{ background: hex, color: brandTokens({ primaryColor: hex })['--brand-on'] }}>
                    {hex}
                  </span>
                ))}
              </div>
            </div>
            <PortalPreview colors={c} name={c.name} code={c.code} logoUrl={c.logoUrl} />
            {c.report.notes.length > 0 && (
              <ul className="text-[11px] text-[#8A4B0B] bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 list-disc pl-6 space-y-0.5">
                {c.report.notes.map((n: string) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
            <div className="text-[11px] text-[#6A6158]">
              {c.lastChange ? `${c.lastChange.action.replace('BRANDING_', '').replace(/_/g, ' ').toLowerCase()} by ${c.lastChange.actorName}, ${formatTime(c.lastChange.at)}` : 'Default branding (never changed)'}
            </div>
            <Button onClick={() => setEditing(editing === c.collegeId ? null : c.collegeId)}>{editing === c.collegeId ? 'Close editor' : 'Edit branding'}</Button>
          </div>
        ))}
      </div>
      {editing !== null && (
        <Panel title={`Edit branding: ${editingCollege?.name ?? `college #${editing}`}`}>
          <BrandingEditor collegeId={editing} onSaved={() => overview.reload()} />
        </Panel>
      )}
    </div>
  );
};
