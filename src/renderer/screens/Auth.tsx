import { useState, type FormEvent, type ReactNode } from 'react';
import { Shield, AlertTriangle } from 'lucide-react';
import { call } from '../api';
import { useApp } from '../context';
import { Button, Field, PasswordInput, StrengthMeter, TextInput } from '../components/ui';

const REMEMBER_KEY = 'aegis.rememberedUsername';

function AuthFrame({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="grid h-full place-items-center overflow-y-auto p-6">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3 text-navy">
          <Shield size={30} />
          <div>
            <div className="text-xl font-semibold leading-tight">Aegis Box</div>
            <div className="text-xs text-slate-600">Secure Multi-User Encrypted Vault</div>
          </div>
        </div>
        <div className="rounded-lg border border-line bg-white p-6 shadow-sm">
          <h1 className="text-lg font-semibold text-navy">{title}</h1>
          <p className="mb-5 mt-1 text-sm text-slate-600">{subtitle}</p>
          {children}
        </div>
      </div>
    </div>
  );
}

function ErrorText({ message }: { message: string | null }) {
  if (!message) return null;
  return <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-danger">{message}</p>;
}

export function LoginScreen({
  notice, onSignedIn, onRegister, onRecover,
}: {
  notice: string | null;
  onSignedIn: (username: string, fullName: string) => void;
  onRegister: () => void;
  onRecover: () => void;
}) {
  const remembered = localStorage.getItem(REMEMBER_KEY) ?? '';
  const [username, setUsername] = useState(remembered);
  const [remember, setRemember] = useState(Boolean(remembered));
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError('Enter your username and master password.');
      return;
    }
    setBusy(true);
    try {
      const res = await call<{ username: string; fullName: string }>('auth:login', { username: username.trim(), password });
      // Only the username is remembered, never the master password.
      if (remember) localStorage.setItem(REMEMBER_KEY, res.username);
      else localStorage.removeItem(REMEMBER_KEY);
      setPassword('');
      onSignedIn(res.username, res.fullName);
    } catch (err) {
      setPassword('');
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title="Sign in" subtitle="Use your username and master password to unlock your vault.">
      {notice && (
        <p className="mb-4 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {notice}
        </p>
      )}
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Username">
          <TextInput id="login-username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <Field label="Master password">
          <PasswordInput id="login-password" autoComplete="current-password" value={password} onChange={setPassword} />
        </Field>
        <label className="flex items-center gap-2 text-sm text-charcoal">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="accent-navy" />
          Remember username on this device
        </label>
        <ErrorText message={error} />
        <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Unlocking…' : 'Unlock vault'}</Button>
      </form>
      <div className="mt-5 flex justify-between text-sm">
        <button type="button" onClick={onRecover} className="text-navy underline-offset-2 hover:underline">Forgot master password?</button>
        <button type="button" onClick={onRegister} className="text-navy underline-offset-2 hover:underline">Create an account</button>
      </div>
    </AuthFrame>
  );
}

export function RegisterScreen({
  onBack, onRegistered,
}: {
  onBack: () => void;
  onRegistered: (r: { username: string; fullName: string; recoveryKey: string | null }) => void;
}) {
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [withKey, setWithKey] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 12) { setError('Master password must be at least 12 characters.'); return; }
    if (password !== confirm) { setError('Master passwords do not match.'); return; }
    setBusy(true);
    try {
      const res = await call<{ username: string; fullName: string; recoveryKey: string | null }>('auth:register', {
        fullName, username: username.trim(), password, confirmPassword: confirm, withRecoveryKey: withKey,
      });
      setPassword('');
      setConfirm('');
      onRegistered(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title="Create your vault" subtitle="Your master password unlocks your private vault. Only you can access it.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Full name"><TextInput value={fullName} onChange={(e) => setFullName(e.target.value)} /></Field>
        <Field label="Username" hint="3–32 characters: letters, digits, _ . -">
          <TextInput autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <Field label="Master password" hint="At least 12 characters. Use a passphrase you can remember.">
          <PasswordInput autoComplete="new-password" value={password} onChange={setPassword} />
          <StrengthMeter password={password} />
        </Field>
        <Field label="Confirm master password">
          <PasswordInput autoComplete="new-password" value={confirm} onChange={setConfirm} />
        </Field>
        <label className="flex items-start gap-2 text-sm text-charcoal">
          <input type="checkbox" checked={withKey} onChange={(e) => setWithKey(e.target.checked)} className="mt-1 accent-navy" />
          <span>Generate a recovery key (recommended)<span className="block text-xs text-slate-500">Without it, a forgotten master password permanently prevents access to this vault.</span></span>
        </label>
        <ErrorText message={error} />
        <div className="flex gap-3">
          <Button variant="secondary" onClick={onBack} className="flex-1">Back</Button>
          <Button type="submit" className="flex-1" disabled={busy}>{busy ? 'Creating…' : 'Create vault'}</Button>
        </div>
      </form>
    </AuthFrame>
  );
}

export function RecoverScreen({ onBack, onRecovered }: { onBack: () => void; onRecovered: (u: string, f: string) => void }) {
  const [username, setUsername] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 12) { setError('New master password must be at least 12 characters.'); return; }
    if (password !== confirm) { setError('Passwords do not match.'); return; }
    setBusy(true);
    try {
      const res = await call<{ username: string; fullName: string }>('auth:recover', {
        username: username.trim(), recoveryKey, newPassword: password, confirmPassword: confirm,
      });
      onRecovered(res.username, res.fullName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recovery failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title="Recover your vault" subtitle="Enter your recovery key, then choose a new master password.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Username"><TextInput value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
        <Field label="Recovery key" hint="Shown once when you created the vault. Dashes and capitals are optional.">
          <TextInput className="font-mono" spellCheck={false} value={recoveryKey} onChange={(e) => setRecoveryKey(e.target.value)} placeholder="XXXXXXXX-XXXXXXXX-…" />
        </Field>
        <Field label="New master password"><PasswordInput autoComplete="new-password" value={password} onChange={setPassword} /></Field>
        <StrengthMeter password={password} />
        <Field label="Confirm new master password"><PasswordInput autoComplete="new-password" value={confirm} onChange={setConfirm} /></Field>
        <ErrorText message={error} />
        <div className="flex gap-3">
          <Button variant="secondary" onClick={onBack} className="flex-1">Back</Button>
          <Button type="submit" className="flex-1" disabled={busy}>{busy ? 'Recovering…' : 'Reset and unlock'}</Button>
        </div>
      </form>
    </AuthFrame>
  );
}

/** Shows a recovery key exactly once: copy, save, and an explicit acknowledgement before continuing. */
export function RecoveryKeyPanel({
  recoveryKey, username, onDone, doneLabel = 'Continue', embedded = false,
}: { recoveryKey: string; username: string; onDone: () => void; doneLabel?: string; embedded?: boolean }) {
  const { notify, handleError } = useApp();
  const [acknowledged, setAcknowledged] = useState(false);

  const copy = async () => {
    try {
      const r = await call<{ clearsInSeconds: number }>('clipboard:copyText', { text: recoveryKey });
      notify(`Recovery key copied. The clipboard clears in ${r.clearsInSeconds} seconds.`, 'success');
    } catch (e) { handleError(e); }
  };

  const save = async () => {
    try {
      const text = [
        'Aegis Box recovery key',
        `Account: ${username}`,
        '',
        recoveryKey,
        '',
        'Keep this file private and offline. Anyone with this key can reset the master password for this vault.',
        '',
      ].join('\n');
      const r = await call<{ saved: boolean }>('system:saveText', {
        suggestedName: `aegis-box-recovery-key-${username}.txt`,
        text,
      });
      if (r.saved) notify('Recovery key saved', 'success');
    } catch (e) { handleError(e); }
  };

  const content = (
    <div className="space-y-4">
      <p className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
        <AlertTriangle size={16} className="mt-0.5 shrink-0" />
        If you lose your master password and this key, your vault cannot be opened again.
      </p>
      <div className="select-all break-all rounded-md border border-line bg-cream p-4 text-center font-mono text-sm tracking-wide text-navy">
        {recoveryKey}
      </div>
      <div className="flex gap-3">
        <Button variant="secondary" onClick={copy} className="flex-1">Copy</Button>
        <Button variant="secondary" onClick={save} className="flex-1">Save to file</Button>
      </div>
      <label className="flex items-start gap-2 text-sm text-charcoal">
        <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} className="mt-1 accent-navy" />
        I have saved this recovery key somewhere safe.
      </label>
      <Button className="w-full" disabled={!acknowledged} onClick={onDone}>{doneLabel}</Button>
    </div>
  );

  if (embedded) return content;
  return (
    <AuthFrame title="Save your recovery key" subtitle="This key is shown only once. Store it somewhere safe and offline.">
      {content}
    </AuthFrame>
  );
}
