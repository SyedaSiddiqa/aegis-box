import { useEffect, useState, type FormEvent } from 'react';
import { KeyRound, Lock, LogOut, ShieldCheck } from 'lucide-react';
import { call } from '../api';
import { useApp } from '../context';
import { Button, Card, Field, Modal, PasswordInput, Select, StrengthMeter, TextInput } from '../components/ui';
import { RecoveryKeyPanel } from './Auth';
import { formatDate } from '../format';
import type { Settings, Summary } from '../types';

const AUTO_LOCK_OPTIONS = [1, 2, 5, 10, 15, 30, 60];

export function SettingsView() {
  const { session, notify, handleError, lockNow, logout } = useApp();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [autoLock, setAutoLock] = useState(5);
  const [backupDir, setBackupDir] = useState('');

  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  const [askRecovery, setAskRecovery] = useState(false);
  const [recoveryPw, setRecoveryPw] = useState('');
  const [newRecoveryKey, setNewRecoveryKey] = useState<string | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  useEffect(() => {
    call<Settings>('settings:get').then((s) => { setSettings(s); setAutoLock(s.autoLockMinutes); setBackupDir(s.defaultBackupDir ?? ''); }).catch(handleError);
    call<Summary>('dashboard:summary').then(setSummary).catch(handleError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveSecurity = async () => {
    try {
      const s = await call<Settings>('settings:update', { autoLockMinutes: autoLock });
      setSettings(s);
      notify(`Auto-lock set to ${autoLock} minute${autoLock === 1 ? '' : 's'}`, 'success');
    } catch (e) { handleError(e); }
  };

  const saveBackupDir = async () => {
    try {
      const s = await call<Settings>('settings:update', { defaultBackupDir: backupDir.trim() });
      setSettings(s);
      notify('Default backup location saved', 'success');
    } catch (e) { handleError(e); }
  };

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    setPwError(null);
    if (newPw.length < 12) { setPwError('New master password must be at least 12 characters.'); return; }
    if (newPw !== confirmPw) { setPwError('New passwords do not match.'); return; }
    setPwBusy(true);
    try {
      await call('auth:changePassword', { currentPassword: currentPw, newPassword: newPw, confirmPassword: confirmPw });
      setCurrentPw(''); setNewPw(''); setConfirmPw('');
      notify('Master password changed. Your vault data was not re-encrypted.', 'success');
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Could not change the password');
    } finally { setPwBusy(false); }
  }

  async function regenerateRecovery(e: FormEvent) {
    e.preventDefault();
    setRecoveryBusy(true);
    try {
      const r = await call<{ recoveryKey: string }>('recovery:regenerate', { currentPassword: recoveryPw });
      setRecoveryPw('');
      setAskRecovery(false);
      setNewRecoveryKey(r.recoveryKey);
    } catch (err) {
      handleError(err);
    } finally { setRecoveryBusy(false); }
  }

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card title="Security">
        <div className="space-y-4">
          <Field label="Auto-lock after inactivity">
            <Select aria-label="Auto-lock duration" value={autoLock} onChange={(e) => setAutoLock(Number(e.target.value))}>
              {AUTO_LOCK_OPTIONS.map((m) => <option key={m} value={m}>{m} minute{m === 1 ? '' : 's'}</option>)}
            </Select>
          </Field>
          <Button variant="secondary" onClick={saveSecurity} disabled={!settings || autoLock === settings.autoLockMinutes}>Save auto-lock</Button>
        </div>
      </Card>

      <Card title="Default backup location">
        <div className="space-y-4">
          <Field label="Folder" hint="Pre-selected when you create a backup. You can still choose a different location each time.">
            <TextInput value={backupDir} onChange={(e) => setBackupDir(e.target.value)} placeholder="/path/to/folder" />
          </Field>
          <Button variant="secondary" onClick={saveBackupDir}>Save location</Button>
        </div>
      </Card>

      <Card title="Change master password">
        <form onSubmit={changePassword} className="space-y-4" noValidate>
          <Field label="Current master password"><PasswordInput autoComplete="current-password" value={currentPw} onChange={setCurrentPw} /></Field>
          <Field label="New master password"><PasswordInput autoComplete="new-password" value={newPw} onChange={setNewPw} /></Field>
          <StrengthMeter password={newPw} />
          <Field label="Confirm new master password"><PasswordInput autoComplete="new-password" value={confirmPw} onChange={setConfirmPw} /></Field>
          {pwError && <p role="alert" className="text-sm text-danger">{pwError}</p>}
          <p className="text-xs text-slate-500">Only the key protecting your vault is re-wrapped. Your stored data is not re-encrypted.</p>
          <Button type="submit" disabled={pwBusy}>{pwBusy ? 'Updating…' : 'Update master password'}</Button>
        </form>
      </Card>

      <Card title="Recovery key">
        <div className="space-y-4 text-sm text-charcoal">
          <p>
            Recovery key status:{' '}
            <span className="font-medium text-navy">{summary?.security.recoveryKeyEnabled ? 'Enabled' : 'Not set up'}</span>
          </p>
          <p className="text-slate-600">Generating a new key makes the previous one invalid. The new key is shown once.</p>
          <Button variant="secondary" icon={<KeyRound size={16} />} onClick={() => setAskRecovery(true)}>Generate new recovery key</Button>
        </div>
      </Card>

      <Card title="Vault information">
        <dl className="grid grid-cols-2 gap-y-3 text-sm">
          <dt className="text-slate-600">Account</dt><dd className="text-navy">{session.username}</dd>
          <dt className="text-slate-600">Name</dt><dd className="text-navy">{session.fullName}</dd>
          <dt className="text-slate-600">Created</dt><dd className="text-navy">{formatDate(summary?.createdAt)}</dd>
          <dt className="text-slate-600">Passwords stored</dt><dd className="text-navy">{summary?.passwordCount ?? '—'}</dd>
          <dt className="text-slate-600">Files stored</dt><dd className="text-navy">{summary?.fileCount ?? '—'}</dd>
          <dt className="text-slate-600">Last backup</dt><dd className="text-navy">{settings?.lastBackupAt && session.username ? formatDate(settings.lastBackupAt[session.username]) : 'Never'}</dd>
        </dl>
      </Card>

      <Card title="Application">
        <div className="space-y-2 text-sm text-charcoal">
          <div className="flex items-center gap-2 text-navy"><ShieldCheck size={16} /> Aegis Box 0.1.0</div>
          <p className="text-slate-600">AES-256-GCM authenticated encryption · PBKDF2-SHA256 (600,000 iterations) · Node.js crypto · SQLite (better-sqlite3) · Electron with context isolation and sandboxed renderer.</p>
          <div className="flex flex-wrap gap-2 pt-3">
            <Button variant="secondary" icon={<Lock size={16} />} onClick={() => lockNow()}>Lock vault</Button>
            <Button variant="secondary" icon={<LogOut size={16} />} onClick={() => logout()}>Log out</Button>
          </div>
        </div>
      </Card>

      {askRecovery && (
        <Modal
          title="Confirm your master password"
          onClose={() => setAskRecovery(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setAskRecovery(false)}>Cancel</Button>
              <Button type="submit" form="recovery-form" disabled={recoveryBusy || !recoveryPw}>{recoveryBusy ? 'Generating…' : 'Generate key'}</Button>
            </>
          }
        >
          <form id="recovery-form" onSubmit={regenerateRecovery} className="space-y-3">
            <p className="text-sm text-slate-600">For security, enter your current master password before a new recovery key is created.</p>
            <Field label="Current master password"><PasswordInput autoComplete="current-password" value={recoveryPw} onChange={setRecoveryPw} /></Field>
          </form>
        </Modal>
      )}

      {newRecoveryKey && (
        <Modal title="New recovery key" onClose={() => setNewRecoveryKey(null)} wide>
          <RecoveryKeyPanel
            recoveryKey={newRecoveryKey}
            username={session.username ?? 'vault'}
            doneLabel="Done"
            embedded
            onDone={() => { setNewRecoveryKey(null); notify('New recovery key generated. The previous key no longer works.', 'success'); }}
          />
        </Modal>
      )}
    </div>
  );
}
