import React, { useState } from 'react';
import { Eye } from 'lucide-react';
import { MockResultModal, pctTone } from '../../components/MockResultDetail';
import { Btn, Card, Empty, PageState, Pill, StudentPageProps, Table, Td, Th, fmtDate, pct, useStudentApi } from './shared';

/** Mock Drive History: every mock drive the student registered for or attempted. Read from /api/student/mock-history, which
 *  serves only this student's attempts from the same records the T&P Results tab reads. */
export const MockDriveHistory: React.FC<Pick<StudentPageProps, 'onNavigate'>> = ({ onNavigate }) => {
  const { data: d, error, loading, reload } = useStudentApi<any>('/api/student/mock-history');
  const [openId, setOpenId] = useState<number | null>(null);
  if (!d) return <PageState loading={loading} error={error} onRetry={reload} label="your mock drive history" />;
  const items: any[] = d.items || [];
  const s = d.summary || {};
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
        {[['Attempted', s.attempted], ['Completed', s.completed], ['Average score', pct(s.avgPct)], ['Best score', pct(s.bestPct)]].map(([k, v]) => (
          <div key={String(k)} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
            <div className="text-[11px] text-[#6A6158]">{k}</div>
            <div className="text-base font-bold text-[#17151B]">{v ?? '—'}</div>
          </div>
        ))}
      </div>
      {items.length === 0 ? (
        <Empty action={<Btn onClick={() => onNavigate('mock')}>Open mock drives</Btn>}>You have not registered for or attempted any mock drive yet.</Empty>
      ) : (
        <Card title="Mock Drive History" subtitle="Newest first. View Result opens your section-wise scores and AI interview feedback.">
          <Table head={<><Th>Mock drive</Th><Th>Attempt date</Th><Th>Status</Th><Th>Overall score</Th><Th>Result</Th></>}>
            {items.map((m) => (
              <tr key={m.id ?? `d${m.driveId}`}>
                <Td className="font-semibold">{m.driveName}{m.company && <div className="text-[10.5px] font-normal text-[#7E746A]">{m.company}</div>}</Td>
                <Td>{m.date ? fmtDate(m.date, false) : '—'}</Td>
                <Td><Pill tone={m.completed ? 'good' : 'warn'}>{m.status}</Pill></Td>
                <Td>
                  {m.id ? <>{m.score}/{m.max} <Pill tone={pctTone(m.pct)}>{pct(m.pct)}</Pill></> : '—'}
                  {m.id && m.proctoring !== 'CLEAN' && <div className="text-[10px] text-rose-700">proctoring: {m.proctoring}</div>}
                </Td>
                <Td>
                  {m.id && m.completed ? (
                    <Btn onClick={() => setOpenId(m.id)}><Eye className="w-3.5 h-3.5" /> View Result</Btn>
                  ) : m.id ? <span className="text-[#7E746A]">Not available</span> : <Btn onClick={() => onNavigate('mock')}>Open</Btn>}
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      {openId !== null && <MockResultModal path={`/api/student/mock-history/${openId}`} title="My mock drive result" onClose={() => setOpenId(null)} />}
    </div>
  );
};
