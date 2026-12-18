import React, { useEffect, useState } from 'react';
import { Save, Settings, ShieldCheck, CheckCircle2 } from 'lucide-react';
import { TnpCommonProps } from './types';
import { apiRequest } from '../../lib/api';

export const TnpSettingsPoliciesPage: React.FC<TnpCommonProps> = ({
  showToast,
}) => {
  const [settings, setSettings] = useState<any>(null);
  const [meta, setMeta] = useState<{ updatedBy?: string; updatedAt?: string }>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiRequest('/api/tnp/settings')
      .then((res) => {
        setSettings(res?.settings || null);
        setMeta({ updatedBy: res?.updatedBy, updatedAt: res?.updatedAt });
      })
      .catch(() => setSettings(null));
  }, []);

  const updateField = (section: string, key: string, value: any) => {
    setSettings((prev: any) => ({
      ...prev,
      [section]: {
        ...(prev?.[section] || {}),
        [key]: value,
      },
    }));
  };

  const saveSettings = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      const res = await apiRequest('/api/tnp/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setMeta({ updatedBy: res?.updatedBy, updatedAt: res?.updatedAt });
      showToast('College T&P settings & policies saved to database.');
    } catch (err: any) {
      showToast(err?.message || 'Failed to save settings.', true);
    } finally {
      setSaving(false);
    }
  };

  if (!settings) {
    return (
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-6 text-xs text-[var(--text-muted)]">
        Loading college T&amp;P configuration...
      </div>
    );
  }

  return (
    <div className="space-y-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-main)]">
            <Settings className="h-4 w-4 text-[var(--accent)]" />
            College T&amp;P Settings, Taxonomy &amp; Evidence Policies
          </div>
          {meta.updatedAt && (
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              Last updated by {meta.updatedBy} at {meta.updatedAt}
            </p>
          )}
        </div>
        <button
          disabled={saving}
          onClick={saveSettings}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 font-semibold text-white disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" /> {saving ? 'Saving...' : 'Save All Settings'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* Institution Configuration */}
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
          <h3 className="text-sm font-semibold text-[var(--text-main)]">Institution &amp; Season Config</h3>
          <label className="block">
            <span className="text-[var(--text-muted)]">Academic Year</span>
            <input
              value={settings.institutionConfig?.academicYear || ''}
              onChange={(e) => updateField('institutionConfig', 'academicYear', e.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-1.5 text-[var(--text-main)]"
            />
          </label>
          <label className="block">
            <span className="text-[var(--text-muted)]">Placement Season Label</span>
            <input
              value={settings.institutionConfig?.placementSeason || ''}
              onChange={(e) => updateField('institutionConfig', 'placementSeason', e.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-1.5 text-[var(--text-main)]"
            />
          </label>
          <label className="block">
            <span className="text-[var(--text-muted)]">Default Min CGPA Baseline</span>
            <input
              type="number"
              step="0.1"
              value={settings.institutionConfig?.defaultMinCgpa ?? 6.5}
              onChange={(e) => updateField('institutionConfig', 'defaultMinCgpa', Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-1.5 text-[var(--text-main)]"
            />
          </label>
        </div>

        {/* Taxonomy & Evidence Policies */}
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
          <h3 className="text-sm font-semibold text-[var(--text-main)]">Taxonomy &amp; Evidence Expiry Policies</h3>
          <label className="block">
            <span className="text-[var(--text-muted)]">Skill Taxonomy Standard</span>
            <input
              value={settings.taxonomyConfig?.framework || ''}
              onChange={(e) => updateField('taxonomyConfig', 'framework', e.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-1.5 text-[var(--text-main)]"
            />
          </label>
          <label className="block">
            <span className="text-[var(--text-muted)]">Certificate Expiry (Days)</span>
            <input
              type="number"
              value={settings.evidencePolicies?.certificateExpiryDays ?? 365}
              onChange={(e) => updateField('evidencePolicies', 'certificateExpiryDays', Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-1.5 text-[var(--text-main)]"
            />
          </label>
          <label className="block">
            <span className="text-[var(--text-muted)]">GitHub Re-verification Interval (Days)</span>
            <input
              type="number"
              value={settings.evidencePolicies?.githubReverifyDays ?? 90}
              onChange={(e) => updateField('evidencePolicies', 'githubReverifyDays', Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-1.5 text-[var(--text-main)]"
            />
          </label>
        </div>

        {/* Assessment & AI Governance Preferences */}
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
          <h3 className="text-sm font-semibold text-[var(--text-main)]">Assessment &amp; AI Guardrails</h3>
          <label className="block">
            <span className="text-[var(--text-muted)]">Mock Drive Pass Threshold (%)</span>
            <input
              type="number"
              value={settings.assessmentConfig?.mockPassThresholdPct ?? 60}
              onChange={(e) => updateField('assessmentConfig', 'mockPassThresholdPct', Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-1.5 text-[var(--text-main)]"
            />
          </label>
          <label className="flex items-center gap-2 text-[var(--text-main)]">
            <input
              type="checkbox"
              checked={Boolean(settings.platformPreferences?.requireOfficerApprovalForAi)}
              onChange={(e) => updateField('platformPreferences', 'requireOfficerApprovalForAi', e.target.checked)}
            />
            Require T&amp;P Officer Approval for AI Recommendations
          </label>
          <label className="flex items-center gap-2 text-[var(--text-main)]">
            <input
              type="checkbox"
              checked={Boolean(settings.platformPreferences?.showAiConfidenceDisclaimers)}
              onChange={(e) => updateField('platformPreferences', 'showAiConfidenceDisclaimers', e.target.checked)}
            />
            Show AI Confidence &amp; Advisory Disclaimers
          </label>
        </div>

        {/* Integration Health */}
        <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-[var(--text-main)]">Integration Health</h3>
          </div>
          {[
            { name: 'GitHub REST API Inspector', status: 'Active' },
            { name: 'Groq LLM Intelligence', status: 'Active' },
            { name: 'PostgreSQL Tenant RLS', status: 'Active' },
            { name: 'IMAP Inbound Drive Poller', status: 'Configurable' },
          ].map((item) => (
            <div
              key={item.name}
              className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2"
            >
              <span className="text-[var(--text-main)]">{item.name}</span>
              <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-400">
                <CheckCircle2 className="h-3 w-3" /> {item.status}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
