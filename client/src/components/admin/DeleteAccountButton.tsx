import { useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Button } from './ui';

type Props = {
  userId: number;
  name: string;
  onDeleted: () => void;
};

export function DeleteAccountButton({ userId, name, onDeleted }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function deleteAccount() {
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/api/admin/users/${userId}`, { method: 'DELETE' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete account.');
      return;
    } finally {
      setBusy(false);
    }
    dialog.current?.close();
    onDeleted();
  }

  return (
    <>
      <Button type="button" variant="danger" onClick={() => {
        setError('');
        dialog.current?.showModal();
      }}>
        <Trash2 className="w-3.5 h-3.5" /> Delete
      </Button>
      <dialog
        ref={dialog}
        aria-label="Delete account"
        onCancel={(event) => { if (busy) event.preventDefault(); }}
        className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4] p-5 text-[#17151B] backdrop:bg-black/40"
      >
        <h2 className="text-base font-bold">Delete account?</h2>
        <p className="my-3 text-sm">
          {name} will lose access and their account details will be anonymized. Historical records will be retained.
        </p>
        {error && <p role="alert" className="mb-3 text-sm text-rose-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" autoFocus disabled={busy} onClick={() => dialog.current?.close()} className="rounded-lg px-3 py-2 text-sm">
            Cancel
          </button>
          <Button type="button" variant="danger" busy={busy} onClick={deleteAccount}>Delete account</Button>
        </div>
      </dialog>
    </>
  );
}
