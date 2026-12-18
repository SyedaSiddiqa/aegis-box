import type { ReactNode } from 'react';
import { Activity, DatabaseBackup, FolderLock, KeyRound, Lock, LayoutDashboard, LogOut, Settings, Shield, Sparkles } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useApp } from '../context';
import type { View } from '../types';

const NAV: { view: View; label: string; icon: LucideIcon }[] = [
  { view: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { view: 'passwords', label: 'Password Manager', icon: KeyRound },
  { view: 'files', label: 'File Vault', icon: FolderLock },
  { view: 'generator', label: 'Password Generator', icon: Sparkles },
  { view: 'activity', label: 'Activity Log', icon: Activity },
  { view: 'backup', label: 'Backup & Recovery', icon: DatabaseBackup },
  { view: 'settings', label: 'Settings', icon: Settings },
];

export function Shell({ children }: { children: ReactNode }) {
  const { session, view, navigate, lockNow, logout } = useApp();
  const current = NAV.find((n) => n.view === view);
  const itemCls = 'flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent';

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col bg-navy text-white">
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-5">
          <Shield size={22} />
          <div>
            <div className="font-semibold leading-tight">Aegis Box</div>
            <div className="text-xs text-white/60">Encrypted Vault</div>
          </div>
        </div>
        <nav className="flex-1 space-y-1 p-3" aria-label="Main navigation">
          {NAV.map(({ view: v, label, icon: Icon }) => (
            <button
              key={v}
              type="button"
              onClick={() => navigate(v)}
              aria-current={v === view ? 'page' : undefined}
              className={`${itemCls} ${v === view ? 'bg-white/15 text-white' : 'text-white/75'}`}
            >
              <Icon size={17} />
              {label}
            </button>
          ))}
        </nav>
        <div className="space-y-1 border-t border-white/10 p-3">
          <button type="button" onClick={() => lockNow()} className={`${itemCls} text-white/75`}>
            <Lock size={17} /> Lock Vault
          </button>
          <button type="button" onClick={() => logout()} className={`${itemCls} text-white/75`}>
            <LogOut size={17} /> Log out
          </button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-line bg-white px-8 py-4">
          <h1 className="text-lg font-semibold text-navy">{current?.label}</h1>
          <div className="text-sm text-slate-600">
            Signed in as <span className="font-medium text-navy">{session.fullName}</span>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto p-8">{children}</main>
      </div>
    </div>
  );
}
