import { useEffect, useState, type ReactNode } from 'react';
import { Activity, DatabaseBackup, FolderLock, KeyRound, Sparkles, ShieldCheck } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { call } from '../api';
import { useApp } from '../context';
import { Badge, Card, Button, EmptyState, Spinner } from '../components/ui';
import { formatDateTime } from '../format';
import { ACTIVITY_LABELS, type Summary } from '../types';

function StatCard({ label, value, icon: Icon, hint }: { label: string; value: ReactNode; icon: LucideIcon; hint?: string }) {
  return (
    <div className="rounded-lg border border-line bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <span className="text-sm text-slate-600">{label}</span>
        <Icon size={18} className="text-accent" />
      </div>
      <div className="mt-3 text-2xl font-semibold text-navy">{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
    </div>
  );
}

export function DashboardView() {
  const { session, navigate, handleError } = useApp();
  const [s, setS] = useState<Summary | null>(null);

  useEffect(() => {
    call<Summary>('dashboard:summary').then(setS).catch(handleError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!s) return <Spinner />;
  const securityGood = s.security.recoveryKeyEnabled && s.security.autoLockMinutes <= 15;
  const firstName = (session.fullName ?? s.fullName).split(' ')[0];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold text-navy">Welcome back, {firstName}</h2>
        <p className="text-sm text-slate-600">Everything here is encrypted with a key that only your account can unlock.</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Passwords Stored" value={s.passwordCount} icon={KeyRound} />
        <StatCard label="Files Protected" value={s.fileCount} icon={FolderLock} />
        <StatCard label="Recent Activities" value={s.recentActivity.length} icon={Activity} hint="Latest entries below" />
        <StatCard
          label="Vault Security"
          value={<Badge tone={securityGood ? 'good' : 'warn'}>{securityGood ? 'Good' : 'Review'}</Badge>}
          icon={ShieldCheck}
          hint={`Auto-lock after ${s.security.autoLockMinutes} min`}
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card title="Quick actions">
          <div className="grid gap-2">
            <Button variant="secondary" icon={<KeyRound size={16} />} onClick={() => navigate('passwords')} className="justify-start">Manage passwords</Button>
            <Button variant="secondary" icon={<FolderLock size={16} />} onClick={() => navigate('files')} className="justify-start">Upload a file</Button>
            <Button variant="secondary" icon={<Sparkles size={16} />} onClick={() => navigate('generator')} className="justify-start">Generate a password</Button>
            <Button variant="secondary" icon={<DatabaseBackup size={16} />} onClick={() => navigate('backup')} className="justify-start">Create a backup</Button>
          </div>
        </Card>

        <Card title="Security status" className="xl:col-span-2">
          <ul className="divide-y divide-line text-sm">
            <li className="flex justify-between py-2"><span>Encryption</span><span className="text-navy">AES-256-GCM</span></li>
            <li className="flex justify-between py-2"><span>Key derivation</span><span className="text-navy">PBKDF2-SHA256, {s.security.pbkdf2Iterations.toLocaleString()} iterations</span></li>
            <li className="flex justify-between py-2"><span>Recovery key</span><span>{s.security.recoveryKeyEnabled ? <Badge tone="good">Enabled</Badge> : <Badge tone="warn">Not set up</Badge>}</span></li>
            <li className="flex justify-between py-2"><span>Last backup</span><span className="text-navy">{s.lastBackupAt ? formatDateTime(s.lastBackupAt) : 'No backup yet'}</span></li>
          </ul>
        </Card>

        <Card title="Recent activity" className="xl:col-span-3">
          {s.recentActivity.length === 0 ? (
            <EmptyState icon={<Activity size={20} />} title="No activity yet" text="Actions you take in the vault will appear here." />
          ) : (
            <ul className="divide-y divide-line">
              {s.recentActivity.map((a) => (
                <li key={a.id} className="flex items-center justify-between py-2.5 text-sm">
                  <div>
                    <span className="text-navy">{ACTIVITY_LABELS[a.type] ?? a.description}</span>
                    {a.detail && <span className="text-slate-500"> · {a.detail}</span>}
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge tone={a.success ? 'good' : 'bad'}>{a.success ? 'Success' : 'Failed'}</Badge>
                    <span className="text-xs text-slate-500">{formatDateTime(a.timestamp)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
