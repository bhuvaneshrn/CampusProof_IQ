import React, { useState } from 'react';
import { apiRequest, getToken } from '../lib/api';

export function RegistrationWindowFields() {
  return (
    <fieldset className="flex flex-wrap gap-3 text-xs">
      <legend className="mb-2 font-semibold">Registration window (IST)</legend>
      <label>
        Opens
        <input type="datetime-local" required name="registrationStartsAt" className="ml-2 rounded-lg border border-[#CFC4B2] p-2" />
      </label>
      <label>
        Closes
        <input type="datetime-local" required name="registrationEndsAt" className="ml-2 rounded-lg border border-[#CFC4B2] p-2" />
      </label>
    </fieldset>
  );
}

export function readRegistrationWindow(form: HTMLFormElement) {
  const data = new FormData(form);
  const timestamp = (name: string) => {
    const value = data.get(name);
    return value ? new Date(`${value}:00+05:30`).toISOString() : undefined;
  };
  return {
    registrationStartsAt: timestamp('registrationStartsAt'),
    registrationEndsAt: timestamp('registrationEndsAt'),
  };
}

export function RegistrationWindowText({ start, end }: { start?: string; end?: string }) {
  if (!start || !end) return null;
  const format = new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
  });
  return <p className="text-xs">Registration: {format.format(new Date(start))} to {format.format(new Date(end))} IST</p>;
}

type Registrant = {
  name: string;
  email: string;
  roll_no?: string;
  branch?: string;
};

export function MockRegistrationRoster({ kind, eventId }: { kind: 'drive' | 'interview'; eventId: number }) {
  const [students, setStudents] = useState<Registrant[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const path = `/api/tnp/mock-rosters/${kind}/${eventId}`;

  async function load() {
    setLoading(true);
    setError('');
    try {
      setStudents((await apiRequest<{ students: Registrant[] }>(path)).students);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load registered students.');
    } finally {
      setLoading(false);
    }
  }

  async function download() {
    setError('');
    try {
      const token = getToken();
      const response = await fetch(`${path}?format=xlsx`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!response.ok) throw new Error('Could not download the registration roster.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `mock-${kind}-${eventId}-registrations.xlsx`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not download the registration roster.');
    }
  }

  return (
    <details className="space-y-2 text-xs" onToggle={(event) => { if (event.currentTarget.open) void load(); }}>
      <summary className="cursor-pointer font-semibold">Registered students</summary>
      {loading && <p role="status">Loading registered students…</p>}
      {error && <p role="alert" className="text-rose-700">{error}</p>}
      {!loading && !error && students.length === 0 && <p>No students registered yet.</p>}
      {students.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead><tr>{['Name', 'Email', 'Roll number', 'Department'].map((label) =>
              <th key={label} scope="col" className="p-2">{label}</th>
            )}</tr></thead>
            <tbody>{students.map((student) => (
              <tr key={student.email} className="border-t border-[#DFD7C8]">
                <td className="p-2">{student.name}</td><td className="p-2">{student.email}</td>
                <td className="p-2">{student.roll_no}</td><td className="p-2">{student.branch}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <button type="button" onClick={download} className="rounded-lg bg-brand px-3 py-2 font-semibold text-brand-on">Download Excel</button>
    </details>
  );
}
