import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Search, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, formatTime, inputClass, useApi } from './ui';

const PAGE = 50;
const REASONS: Record<string, string> = {
  seq_gap: 'An entry is missing (sequence gap).',
  prev_hash_mismatch: 'An entry no longer links to the one before it.',
  hash_mismatch: 'An entry was altered after it was written.',
  timestamp_invalid: 'An entry has an unreadable timestamp.',
  timestamp_out_of_order: 'An entry is dated earlier than the entry before it.',
  timestamp_in_future: 'An entry is dated in the future.',
};

/** Searchable audit trail with hash-chain integrity verification. */
export const AuditPage: React.FC<{ colleges: any[] }> = ({ colleges }) => {
  const [filters, setFilters] = useState({ q: '', category: '', action: '', actorRole: '', collegeId: '', dateFrom: '', dateTo: '' });
  const [applied, setApplied] = useState(filters);
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState<number | null>(null);

  const params = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
  Object.entries(applied).forEach(([k, v]) => v && params.set(k, v));
  const audit = useApi<any>(() => apiRequest(`/api/main-admin/audit?${params.toString()}`), [JSON.stringify(applied), offset]);

  const set = (key: keyof typeof filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFilters({ ...filters, [key]: e.target.value });

  return (
    <div className="space-y-5">
      <IntegrityPanel />

      <Panel title={<><Search className="w-4 h-4 text-brand-ink" /> Audit trail & configuration history</>}>
        <form
          className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setOffset(0);
            setApplied(filters);
          }}
        >
          <input value={filters.q} onChange={set('q')} placeholder="Search action, actor, target, details" aria-label="Search" className={`${inputClass} col-span-2`} />
          <select value={filters.category} onChange={set('category')} aria-label="Category" className={inputClass}>
            <option value="">All categories</option>
            <option value="configuration">Configuration changes</option>
            <option value="assessment">Assessments & attestations</option>
            <option value="security">Security</option>
            <option value="support">Support tickets</option>
          </select>
          <select value={filters.action} onChange={set('action')} aria-label="Action" className={inputClass}>
            <option value="">All actions</option>
            {(audit.data?.actions || []).map((a: string) => (
              <option key={a}>{a}</option>
            ))}
          </select>
          <select value={filters.collegeId} onChange={set('collegeId')} aria-label="College" className={inputClass}>
            <option value="">All tenants</option>
            <option value="0">Platform (no college)</option>
            {colleges.map((c: any) => (
              <option key={c.id} value={c.id}>
                {c.code} (#{c.id})
              </option>
            ))}
          </select>
          <input type="date" value={filters.dateFrom} onChange={set('dateFrom')} aria-label="From date" className={inputClass} />
          <input type="date" value={filters.dateTo} onChange={set('dateTo')} aria-label="To date" className={inputClass} />
          <select value={filters.actorRole} onChange={set('actorRole')} aria-label="Actor role" className={inputClass}>
            <option value="">Any role</option>
            {['main_admin', 'university_admin', 'college_admin', 'tnp_officer', 'dept_coordinator', 'mentor', 'recruiter', 'student', 'system'].map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
          <Button type="submit" variant="primary" className="justify-center">
            Apply
          </Button>
          <Button
            type="button"
            className="justify-center"
            onClick={() => {
              const empty = { q: '', category: '', action: '', actorRole: '', collegeId: '', dateFrom: '', dateTo: '' };
              setFilters(empty);
              setApplied(empty);
              setOffset(0);
            }}
          >
            Clear
          </Button>
        </form>

        {audit.error && <ErrorNote message={audit.error} onRetry={audit.reload} />}
        {audit.loading && !audit.data && <Loading label="Searching audit trail..." />}
        {audit.data && audit.data.entries.length === 0 && <Empty>No audit entries match these filters.</Empty>}
        {audit.data && audit.data.entries.length > 0 && (
          <>
            <div className="overflow-x-auto rounded-xl border border-[#DFD7C8]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F3EFE7] text-[#6A6158]">
                  <tr>
                    <th className="px-3 py-2" />
                    <th className="px-3 py-2">When</th>
                    <th className="px-3 py-2">Action</th>
                    <th className="px-3 py-2">Who</th>
                    <th className="px-3 py-2">Tenant</th>
                    <th className="px-3 py-2">Target</th>
                    <th className="px-3 py-2">Chain</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DFD7C8]">
                  {audit.data.entries.map((e: any) => (
                    <React.Fragment key={e.id}>
                      <tr className="cursor-pointer hover:bg-[var(--primary)]" onClick={() => setExpanded(expanded === e.id ? null : e.id)}>
                        <td className="px-3 py-2">{expanded === e.id ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{formatTime(e.ts || e.created_at)}</td>
                        <td className="px-3 py-2 font-semibold text-brand-ink">{e.action}</td>
                        <td className="px-3 py-2">
                          {e.actor_name} <span className="text-[#6A6158]">({e.actor_role})</span>
                        </td>
                        <td className="px-3 py-2">{e.college_code ? `${e.college_code} (#${e.college_id})` : 'Platform'}</td>
                        <td className="px-3 py-2">
                          {e.target_type}
                          {e.target_id ? ` #${e.target_id}` : ''}
                        </td>
                        <td className="px-3 py-2 font-mono text-[10px] text-[#6A6158]">
                          {e.seq != null ? `seq ${e.seq} • ${String(e.entry_hash).slice(0, 10)}…` : 'legacy (unchained)'}
                        </td>
                      </tr>
                      {expanded === e.id && (
                        <tr>
                          <td />
                          <td colSpan={6} className="px-3 py-2 bg-[#F3EFE7]">
                            <AuditDetails details={e.details} />
                            <div className="mt-1 font-mono text-[10px] text-[#6A6158] break-all">
                              hash {e.entry_hash} • prev {e.prev_hash}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between text-xs text-[#6A6158]">
              <span>
                {offset + 1}–{offset + audit.data.entries.length} of {audit.data.total}
              </span>
              <span className="flex gap-2">
                <Button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                  Previous
                </Button>
                <Button disabled={offset + PAGE >= audit.data.total} onClick={() => setOffset(offset + PAGE)}>
                  Next
                </Button>
              </span>
            </div>
          </>
        )}
      </Panel>
    </div>
  );
};

/** Configuration changes are stored as {field: {from, to}}; render them as before → after. */
const AuditDetails: React.FC<{ details: Record<string, any> }> = ({ details }) => {
  const entries = Object.entries(details || {});
  if (entries.length === 0) return <div className="text-[11px] text-[#6A6158]">No additional details recorded.</div>;
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-[11px]">
      {entries.map(([key, value]) => (
        <React.Fragment key={key}>
          <dt className="text-[#6A6158]">{key}</dt>
          <dd className="text-[#17151B] break-all">
            {value && typeof value === 'object' && 'to' in value ? (
              <>
                <span className="line-through text-[#6A6158]">{JSON.stringify(value.from)}</span> → <strong>{JSON.stringify(value.to)}</strong>
              </>
            ) : (
              JSON.stringify(value)
            )}
          </dd>
        </React.Fragment>
      ))}
    </dl>
  );
};

const IntegrityPanel: React.FC = () => {
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const verify = async () => {
    setBusy(true);
    setError('');
    try {
      setResult(await apiRequest('/api/main-admin/audit/integrity'));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title={<><ShieldCheck className="w-4 h-4 text-brand-ink" /> Audit integrity (tamper detection)</>}
      actions={
        <Button variant="primary" onClick={verify} busy={busy}>
          Verify all chains
        </Button>
      }
    >
      <p className="text-[11px] text-[#6A6158]">
        Recomputes every hash chain from the stored entries and checks sequence, links, timestamps and the head recorded at
        the previous verification. A hash value on its own proves nothing; this check does.
      </p>
      {error && <ErrorNote message={error} />}
      {result && (
        <>
          <div
            className={`text-xs font-semibold px-3 py-2 rounded-lg ${
              result.overall === 'intact' ? 'bg-brand-accent/10 text-brand-accent-ink' : 'bg-rose-600/10 text-rose-700'
            }`}
          >
            {result.overall === 'intact' ? 'All chains intact' : 'Tampering detected'} • verified {formatTime(result.checkedAt)}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[#6A6158]">
                <tr>
                  <th className="py-1.5 pr-3">Chain</th>
                  <th className="py-1.5 pr-3">Result</th>
                  <th className="py-1.5 pr-3">Entries checked</th>
                  <th className="py-1.5 pr-3">Head</th>
                  <th className="py-1.5 pr-3">Previous anchor</th>
                  <th className="py-1.5 pr-3">Unchained legacy rows</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DFD7C8]">
                {result.chains.map((c: any) => (
                  <tr key={c.chainKey}>
                    <td className="py-1.5 pr-3 font-semibold">{c.label}</td>
                    <td className="py-1.5 pr-3">
                      {c.tamperStatus === 'intact' ? (
                        <span className="text-brand-accent-ink font-semibold">Intact</span>
                      ) : c.tamperStatus === 'anchor_mismatch' ? (
                        <span className="text-rose-700 font-semibold">Newest entries rewritten or deleted since seq {c.anchor.anchoredSeq}</span>
                      ) : (
                        <span className="text-rose-700 font-semibold">
                          Broken at seq {c.firstBadSeq}: {REASONS[c.reason] || c.reason}
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 pr-3">{c.entriesChecked}</td>
                    <td className="py-1.5 pr-3 font-mono text-[10px]">{c.headSeq ? `seq ${c.headSeq} • ${String(c.headHash).slice(0, 12)}…` : '—'}</td>
                    <td className="py-1.5 pr-3 text-[11px]">
                      {c.anchor.anchoredSeq ? `seq ${c.anchor.anchoredSeq} (${formatTime(c.anchor.anchoredAt)})` : 'First verification'}
                    </td>
                    <td className="py-1.5 pr-3">{c.legacyUnverifiedRows}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-[#6A6158]">{result.note}</p>
        </>
      )}
    </Panel>
  );
};
