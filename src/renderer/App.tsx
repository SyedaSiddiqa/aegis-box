import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { call, ApiError } from './api';
import { AppContext, type AppCtx } from './context';
import type { Session, Tone, View } from './types';
import { Shell } from './screens/Shell';
import { DashboardView } from './screens/Dashboard';
import { PasswordsView } from './screens/Passwords';
import { FilesView } from './screens/Files';
import { GeneratorView } from './screens/Generator';
import { ActivityView } from './screens/Activity';
import { BackupView } from './screens/Backup';
import { SettingsView } from './screens/Settings';
import { LoginScreen, RegisterScreen, RecoverScreen, RecoveryKeyPanel } from './screens/Auth';
import { Spinner, Toasts, type ToastItem } from './components/ui';

type AuthMode = 'login' | 'register' | 'recover';
const SIGNED_OUT: Session = { unlocked: false, username: null, fullName: null };
const INACTIVITY_NOTICE = 'Vault locked after a period of inactivity.';

function renderView(view: View): ReactElement {
  switch (view) {
    case 'dashboard': return <DashboardView />;
    case 'passwords': return <PasswordsView />;
    case 'files': return <FilesView />;
    case 'generator': return <GeneratorView />;
    case 'activity': return <ActivityView />;
    case 'backup': return <BackupView />;
    case 'settings': return <SettingsView />;
  }
}

export default function App() {
  const [booted, setBooted] = useState(false);
  const [session, setSession] = useState<Session>(SIGNED_OUT);
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingKey, setPendingKey] = useState<{ recoveryKey: string; username: string; fullName: string } | null>(null);
  const [view, setView] = useState<View>('dashboard');
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeq = useRef(1);

  const notify = useCallback((message: string, tone: Tone = 'info') => {
    const id = toastSeq.current++;
    setToasts((t) => [...t.slice(-4), { id, message, tone }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  const markLocked = useCallback((message: string) => {
    setSession((s) => ({ ...s, unlocked: false }));
    setNotice(message);
    setView('dashboard');
  }, []);

  const handleError = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.code === 'LOCKED') {
      markLocked('Your vault is locked. Sign in to continue.');
      return;
    }
    notify(e instanceof Error ? e.message : 'Something went wrong. Please try again.', 'error');
  }, [markLocked, notify]);

  // Boot: read session state; listen for auto-lock events from the main process.
  useEffect(() => {
    call<Session>('session:status')
      .then((s) => setSession({ unlocked: s.unlocked, username: s.username, fullName: s.fullName }))
      .catch(handleError)
      .finally(() => setBooted(true));
    return window.aegis.onSessionLocked(() => markLocked(INACTIVITY_NOTICE));
  }, [handleError, markLocked]);

  // Activity tracking: throttled touch keeps the session alive while the user is active.
  useEffect(() => {
    if (!session.unlocked) return;
    let last = 0;
    const touch = () => {
      const now = Date.now();
      if (now - last < 20000) return;
      last = now;
      call<{ unlocked: boolean }>('session:touch')
        .then((r) => { if (!r.unlocked) markLocked(INACTIVITY_NOTICE); })
        .catch(() => undefined);
    };
    const events = ['pointerdown', 'keydown', 'scroll'] as const;
    events.forEach((ev) => window.addEventListener(ev, touch, { passive: true }));
    return () => events.forEach((ev) => window.removeEventListener(ev, touch));
  }, [session.unlocked, markLocked]);

  const onSignedIn = (username: string, fullName: string) => {
    setSession({ unlocked: true, username, fullName });
    setNotice(null);
    setPendingKey(null);
    setView('dashboard');
    notify(`Welcome, ${fullName}`, 'success');
  };

  const lockNow = async (message = 'Vault locked.') => {
    try {
      await call('session:lock');
    } catch {
      // locking is best-effort in the renderer; the main process is authoritative
    }
    markLocked(message);
  };

  const logout = async () => {
    try {
      await call('auth:logout');
    } catch (e) {
      handleError(e);
    }
    setSession(SIGNED_OUT);
    setNotice(null);
    setAuthMode('login');
    setView('dashboard');
  };

  const ctx: AppCtx = {
    session, view, navigate: setView, notify, handleError, lockNow, logout,
  };

  let body: ReactElement;
  if (!booted) {
    body = <div className="grid h-full place-items-center"><Spinner label="Starting Aegis Box…" /></div>;
  } else if (session.unlocked) {
    body = <Shell>{renderView(view)}</Shell>;
  } else if (pendingKey) {
    body = (
      <RecoveryKeyPanel
        recoveryKey={pendingKey.recoveryKey}
        username={pendingKey.username}
        onDone={() => onSignedIn(pendingKey.username, pendingKey.fullName)}
      />
    );
  } else if (authMode === 'register') {
    body = (
      <RegisterScreen
        onBack={() => setAuthMode('login')}
        onRegistered={(r) => {
          if (r.recoveryKey) setPendingKey({ recoveryKey: r.recoveryKey, username: r.username, fullName: r.fullName });
          else onSignedIn(r.username, r.fullName);
        }}
      />
    );
  } else if (authMode === 'recover') {
    body = <RecoverScreen onBack={() => setAuthMode('login')} onRecovered={onSignedIn} />;
  } else {
    body = (
      <LoginScreen
        notice={notice}
        onSignedIn={onSignedIn}
        onRegister={() => setAuthMode('register')}
        onRecover={() => setAuthMode('recover')}
      />
    );
  }

  return (
    <AppContext.Provider value={ctx}>
      <div className="h-screen bg-cream text-charcoal">{body}</div>
      <Toasts items={toasts} />
    </AppContext.Provider>
  );
}
