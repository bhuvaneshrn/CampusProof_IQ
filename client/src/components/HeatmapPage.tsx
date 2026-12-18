import React, { useState } from 'react';
import { Segmented } from '../portals/mentor/ui';
import { CohortHeatmapPanel } from './CohortHeatmapPanel';
import { IndustryProfilerPanel } from './IndustryProfilerPanel';

/** T&P officer Cohort Heatmap: the skill-category heatmap, and the job-description sources that feed its industry demand. */
export const HeatmapPage: React.FC<{ onMessage: (m: string, kind?: 'ok' | 'error') => void; onOpenStudent?: (id: number) => void }> = ({ onMessage, onOpenStudent }) => {
  const [tab, setTab] = useState('heatmap');
  return (
    <div className="space-y-4">
      <Segmented value={tab} onChange={setTab} options={[{ id: 'heatmap', label: 'Skill heatmap' }, { id: 'jd', label: 'Job descriptions & demand sources' }]} />
      {tab === 'heatmap' ? <CohortHeatmapPanel onMessage={onMessage} onOpenStudent={onOpenStudent} /> : <IndustryProfilerPanel onMessage={(m) => onMessage(m)} />}
    </div>
  );
};
