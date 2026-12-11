'use client';

import React, { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

const LABEL: Record<string, { text: string; cls: string }> = {
  verified_improvement: { text: 'Skill verified', cls: 'text-[#1F7A4D]' },
  done_not_verified: { text: 'Task done, skill not verified yet', cls: 'text-[#8A5A00]' },
  in_progress: { text: 'In progress', cls: 'text-[#6A6158]' },
};

/** Did the learning path work? A finished task is shown apart from a skill a reviewer has actually verified. */
export const LearningOutcomesPanel: React.FC = () => {
  const [data, setData] = useState<any>(null);
  useEffect(() => { apiRequest<any>('/api/student/learning-path/outcomes').then(setData).catch(() => setData(null)); }, []);
  if (!data || data.items.length === 0) return null;
  const s = data.summary;
  return (
    <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2">
      <div className="text-sm font-semibold text-[#17151B]">Did my learning path work?</div>
      <div className="text-[#6A6158]">{s.tasksDone} of {s.tasks} tasks done · {s.verifiedImprovements} skill(s) now verified · {s.doneButNotVerified} done but not verified yet</div>
      <ul className="space-y-1">
        {data.items.map((i: any) => (
          <li key={i.taskId}>
            <b>{i.skill}</b>{i.topic ? ` (from mock: ${i.topic})` : ''} · <span className={LABEL[i.result].cls}>{LABEL[i.result].text}</span>
            <span className="text-[#9A8F80]"> · skill was {i.skillBefore}, now {i.skillNow}{i.mockChange != null ? ` · next mock ${i.mockChange >= 0 ? '+' : ''}${i.mockChange} points` : ''}</span>
          </li>
        ))}
      </ul>
      <div className="text-[10px] text-[#9A8F80]">{data.note}</div>
    </div>
  );
};
