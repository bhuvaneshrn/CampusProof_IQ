import React, { useMemo, useState } from 'react';
import { Layers } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import { Field, Filter, FormActions, FormError, ListView, Modal, Pill, SearchInput, SortTh, StatusPill, Table, Td, Th, fmtDate, useSubmit } from '../../mentor/ui';
import { BatchSelect, ExportButtons, Note, fmt, useDept } from '../shared';

/** Batch visibility for the department, plus audited corrections of a student's batch association.
 *  Creating / closing academic years and batches stays with the College Admin. */
export const BatchesPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { openStudent, refreshKey, navigate } = useDept();
  const [batch, setBatch] = useState<string>(filter.batch || 'ALL');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<any>(null);
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/dept/batches'), [refreshKey]);
  const students = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.students || []).filter((s: any) => (batch === 'ALL' || s.batchYear === batch) && (!t || `${s.name} ${s.rollNo}`.toLowerCase().includes(t)));
  }, [data, batch, q]);
  if (loading && !data) return <Loading label="Loading batches…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const registered = (data.batches as any[]).filter((b) => b.registered && (b.status == null || b.status === 'active'));
  const byId: Record<number, any> = Object.fromEntries((data.students as any[]).map((s) => [s.id, s]));
  const batchYears: string[] = Array.from(new Set<string>((data.students as any[]).map((s) => s.batchYear).filter(Boolean))).sort();
  return (
    <div className="space-y-4">
      <Panel title={<><Layers className="w-4 h-4 text-brand" /> {data.department} batches</>} actions={<ExportButtons report="students" params={{ batch }} label="Batch student list" />}>
        <Note>{data.note}</Note>
        {data.batches.length === 0 ? (
          <Empty>No batches registered for {data.department}. The College Admin creates academic years and batches.</Empty>
        ) : (
          <Table head={<><Th>Batch</Th><Th>Admission → graduation</Th><Th>Academic year</Th><Th>Status</Th><Th>Students</Th><Th>Avg readiness</Th><Th>Avg CGPA</Th><Th>Needs support</Th><Th>Placed</Th><Th></Th></>}>
            {data.batches.map((b: any) => (
              <tr key={`${b.id}-${b.graduationYear}`}>
                <Td className="font-semibold">{b.batchName}</Td>
                <Td>{fmt(b.admissionYear)} → {fmt(b.graduationYear)}</Td>
                <Td>{fmt(b.academicYear)}</Td>
                <Td>{b.registered ? <StatusPill status={b.status || 'active'} /> : <Pill tone="warn" title="Students carry this graduation year but no batch is registered for it.">not registered</Pill>}</Td>
                <Td>{b.students}</Td>
                <Td>{b.avgReadiness != null ? `${b.avgReadiness}%` : '—'}</Td>
                <Td>{fmt(b.avgCgpa)}</Td>
                <Td>{b.flagged}</Td>
                <Td>{b.placed}</Td>
                <Td>
                  <Button onClick={() => navigate('students', { batch: String(b.graduationYear) })} disabled={!b.students}>Students</Button>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>

      <Panel title="Student–batch associations" actions={<><SearchInput value={q} onChange={setQ} placeholder="Student or roll no…" /><BatchSelect value={batch} onChange={setBatch} batches={batchYears} /></>}>
        {students.length === 0 ? (
          <Empty>No students match.</Empty>
        ) : (
          <ListView items={students} accessors={{ name: (s: any) => s.name, roll: (s: any) => s.rollNo, batch: (s: any) => s.batchYear, readiness: (s: any) => s.readiness }} initialSort={{ key: 'roll', dir: 'asc' }} pageSize={20}>
            {({ items, pager, sort, toggle }) => (
              <>
                <Table head={<><SortTh label="Roll no" column="roll" sort={sort} onSort={toggle} /><SortTh label="Student" column="name" sort={sort} onSort={toggle} /><SortTh label="Batch" column="batch" sort={sort} onSort={toggle} /><Th>Division</Th><SortTh label="Readiness" column="readiness" sort={sort} onSort={toggle} /><Th>Placement</Th><Th></Th></>}>
                  {items.map((s: any) => (
                    <tr key={s.id}>
                      <Td>{s.rollNo}</Td>
                      <Td><button className="font-semibold hover:underline cursor-pointer" onClick={() => openStudent(s.id)}>{s.name}</button></Td>
                      <Td>{fmt(s.batchYear)}</Td>
                      <Td>{fmt(s.division)}</Td>
                      <Td>{s.readiness}%</Td>
                      <Td><StatusPill status={s.placementStatus} /></Td>
                      <Td>{data.canEditAssociations && <Button onClick={() => setEditing(s)} disabled={!registered.length}>Change batch</Button>}</Td>
                    </tr>
                  ))}
                </Table>
                {pager}
              </>
            )}
          </ListView>
        )}
      </Panel>

      <Panel title="Correction history">
        {data.history.length === 0 ? (
          <Empty>No batch corrections recorded for {data.department}.</Empty>
        ) : (
          <Table head={<><Th>When</Th><Th>Student</Th><Th>From</Th><Th>To</Th><Th>Reason</Th><Th>By</Th></>}>
            {data.history.map((h: any, i: number) => (
              <tr key={i}>
                <Td>{fmtDate(h.at)}</Td>
                <Td>{byId[h.studentId]?.name || `#${h.studentId}`}</Td>
                <Td>{fmt(h.details.from)}</Td>
                <Td>{fmt(h.details.batchName || h.details.to)}</Td>
                <Td className="max-w-[320px]">{fmt(h.details.reason)}</Td>
                <Td>{fmt(h.by)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
      {editing && <ChangeBatchModal student={editing} batches={registered} onClose={() => setEditing(null)} onDone={() => setEditing(null)} />}
    </div>
  );
};

const ChangeBatchModal: React.FC<{ student: any; batches: any[]; onClose: () => void; onDone: () => void }> = ({ student, batches, onClose, onDone }) => {
  const { bump } = useDept();
  const { busy, error, run } = useSubmit();
  const [target, setTarget] = useState(String(batches.find((b) => String(b.graduationYear) !== student.batchYear)?.graduationYear || ''));
  const [reason, setReason] = useState('');
  return (
    <Modal title={`Change batch — ${student.name}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await run(() => apiRequest(`/api/dept/students/${student.id}/batch`, { method: 'PUT', body: JSON.stringify({ batchYear: target, reason }) }));
          if (ok) {
            bump();
            onDone();
          }
        }}
      >
        <p className="text-[11.5px] text-[#4A433C]">Current batch: <b>{fmt(student.batchYear)}</b></p>
        <Field label="Move to batch">
          <select required value={target} onChange={(e) => setTarget(e.target.value)} className={inputClass}>
            <option value="">Choose…</option>
            {batches.map((b) => (
              <option key={b.id} value={b.graduationYear} disabled={String(b.graduationYear) === student.batchYear}>
                {b.batchName} (graduating {b.graduationYear})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Reason (required)" hint="Recorded in the audit log with your name.">
          <textarea required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} placeholder="e.g. Lateral entry; admission record corrected by the office" />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Save correction" />
      </form>
    </Modal>
  );
};
