import { useState, type FormEvent } from 'react';
import { DatabaseBackup, ShieldCheck, Upload } from 'lucide-react';
import { call } from '../api';
import { useApp } from '../context';
import { Button, Card, ConfirmModal, Field, PasswordInput, StrengthMeter } from '../components/ui';
import { formatBytes, formatDateTime } from '../format';

export function BackupView() {
  const { session, notify, handleError, lockNow } = useApp();
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastResult, setLastResult] = useState<{ path: string; sizeBytes: number; createdAt: string } | null>(null);
  const [restorePass, setRestorePass] = useState('');
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  async function createBackup(e: FormEvent) {
    e.preventDefault();
    if (passphrase.length < 12) { notify('Backup passphrase must be at least 12 characters.', 'error'); return; }
    if (passphrase !== confirm) { notify('Backup passphrases do not match.', 'error'); return; }
    setBusy(true);
    try {
      const r = await call<{ saved: boolean; path?: string; sizeBytes?: number; createdAt?: string }>('backup:create', { passphrase });
      if (r.saved && r.path && r.sizeBytes !== undefined && r.createdAt) {
        setLastResult({ path: r.path, sizeBytes: r.sizeBytes, createdAt: r.createdAt });
        notify('Encrypted backup created', 'success');
        setPassphrase('');
        setConfirm('');
      }
    } catch (err) { handleError(err); } finally { setBusy(false); }
  }

  async function restore() {
    setBusy(true);
    setRestoreError(null);
    try {
      const r = await call<{ restored: boolean }>('backup:restore', { passphrase: restorePass, confirmOverwrite: true });
      setConfirmRestore(false);
      if (r.restored) {
        setRestorePass('');
        // Restoring replaces key material; the main process has locked the session.
        await lockNow('Backup restored. Sign in again with the account password that was current when the backup was made.');
      }
    } catch (err) {
      setConfirmRestore(false);
      setRestoreError(err instanceof Error ? err.message : 'Restore failed');
    } finally { setBusy(false); }
  }

  function startRestore(e: FormEvent) {
    e.preventDefault();
    setRestoreError(null);
    if (restorePass.length < 12) { setRestoreError('Enter the backup passphrase.'); return; }
    setConfirmRestore(true);
  }

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card title="Create encrypted backup">
        <form onSubmit={createBackup} className="space-y-4" noValidate>
          <p className="text-sm text-slate-600">Saves your entire vault, including passwords, files, and account data, as one encrypted file. Choose a passphrase you will remember. It is needed to restore the backup.</p>
          <Field label="Backup passphrase" hint="At least 12 characters. Different from your master password is recommended.">
            <PasswordInput autoComplete="new-password" value={passphrase} onChange={setPassphrase} />
          </Field>
          <StrengthMeter password={passphrase} />
          <Field label="Confirm backup passphrase"><PasswordInput autoComplete="new-password" value={confirm} onChange={setConfirm} /></Field>
          <Button type="submit" icon={<DatabaseBackup size={16} />} disabled={busy}>Choose location and back up</Button>
        </form>
        {lastResult && (
          <div className="mt-5 rounded-md border border-line bg-cream p-4 text-sm">
            <div className="flex items-center gap-2 font-medium text-navy"><ShieldCheck size={16} /> Backup saved</div>
            <div className="mt-2 break-all text-slate-600">{lastResult.path}</div>
            <div className="mt-1 text-slate-600">{formatBytes(lastResult.sizeBytes)} · {formatDateTime(lastResult.createdAt)}</div>
          </div>
        )}
      </Card>

      <Card title="Restore from backup">
        <form onSubmit={startRestore} className="space-y-4" noValidate>
          <p className="text-sm text-slate-600">Choose a backup file and enter its passphrase. The backup must belong to this account (<span className="font-medium">{session.username}</span>). Restoring replaces the current vault contents.</p>
          <Field label="Backup passphrase"><PasswordInput autoComplete="off" value={restorePass} onChange={setRestorePass} /></Field>
          {restoreError && <p role="alert" className="text-sm text-danger">{restoreError}</p>}
          <Button type="submit" variant="secondary" icon={<Upload size={16} />} disabled={busy}>Choose backup file and restore</Button>
        </form>
      </Card>

      {confirmRestore && (
        <ConfirmModal
          title="Replace current vault contents?"
          message="Restoring overwrites every password entry and file in this vault with the contents of the backup. Changes made since the backup will be lost. You will be signed out afterward."
          confirmLabel="Restore backup"
          busy={busy}
          onConfirm={restore}
          onCancel={() => setConfirmRestore(false)}
        />
      )}
    </div>
  );
}
