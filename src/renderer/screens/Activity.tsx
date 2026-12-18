import { useEffect, useState } from 'react';
import { Activity as ActivityIcon, Search } from 'lucide-react';
import { call } from '../api';
import { useApp } from '../context';
import { Badge, Card, EmptyState, Field, Select, Spinner, TextInput } from '../components/ui';
import { formatDateTime } from '../format';
import { ACTIVITY_LABELS, type ActivityItem } from '../types';

export function ActivityView() {
  const { handleError } = useApp();
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState<'all' | 'success' | 'failure'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  useEffect(() => {
    let cancelled = false;
    const t = window.setTimeout(() => {
      call<ActivityItem[]>('activity:list', {
        search: search.trim() || undefined,
        type: type || undefined,
        status,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      })
        .then((r) => { if (!cancelled) setItems(r); })
        .catch((e) => { if (!cancelled) handleError(e); });
    }, 200);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [search, type, status, dateFrom, dateTo, handleError]);

  const [integrity, setIntegrity] = useState<{ valid: boolean; checked: number } | null>(null);
  useEffect(() => {
    call<{ valid: boolean; checked: number }>('activity:verify').then(setIntegrity).catch(() => setIntegrity(null));
  }, [items]);

  const recent = (items ?? []).slice(0, 5);

  return (
    <div className="space-y-6">
      <Card title="Filters">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          <Field label="Search">
            <div className="relative">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <TextInput aria-label="Search activity" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Description, user, or file" />
            </div>
          </Field>
          <Field label="Activity type">
            <Select aria-label="Filter by activity type" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All types</option>
              {Object.entries(ACTIVITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label="Result">
            <Select aria-label="Filter by result" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="all">Success and failure</option>
              <option value="success">Success only</option>
              <option value="failure">Failures only</option>
            </Select>
          </Field>
          <Field label="From">
            <TextInput type="date" aria-label="From date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </Field>
          <Field label="To">
            <TextInput type="date" aria-label="To date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </Field>
        </div>
      </Card>

      <Card title="Log integrity">
        {integrity === null ? (
          <p className="text-sm text-slate-500">Checking…</p>
        ) : integrity.valid ? (
          <p className="text-sm text-navy">
            <Badge tone="good">Verified</Badge> <span className="ml-2">All {integrity.checked} records match the recorded chain. Any edit or deletion would be detected.</span>
          </p>
        ) : (
          <p role="alert" className="text-sm text-danger">
            <Badge tone="bad">Tampered</Badge> <span className="ml-2">The activity log does not match its recorded chain. Entries may have been changed.</span>
          </p>
        )}
      </Card>

      <Card title="Recent activity">
        {recent.length === 0 ? <p className="text-sm text-slate-500">Nothing recent.</p> : (
          <div className="flex flex-wrap gap-2 text-sm">
            {recent.map((a) => (
              <span key={a.id} className="rounded-md border border-line bg-cream px-3 py-1.5 text-navy">
                {ACTIVITY_LABELS[a.type] ?? a.description} · {formatDateTime(a.timestamp)}
              </span>
            ))}
          </div>
        )}
      </Card>

      <div className="overflow-hidden rounded-lg border border-line bg-white shadow-sm">
        {items === null ? <Spinner /> : items.length === 0 ? (
          <EmptyState icon={<ActivityIcon size={20} />} title="No matching activity" text="Logins, password and file changes, backups, and lockouts are recorded here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-cream text-xs uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Time (UTC)</th>
                  <th className="px-4 py-3 font-medium">Activity</th>
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">Detail</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5 text-charcoal">{a.date}</td>
                    <td className="px-4 py-2.5 text-slate-600">{a.time}</td>
                    <td className="px-4 py-2.5 text-navy">{ACTIVITY_LABELS[a.type] ?? a.description}</td>
                    <td className="px-4 py-2.5 text-charcoal">{a.username ?? '—'}</td>
                    <td className="px-4 py-2.5 text-slate-600">{a.detail ?? ''}</td>
                    <td className="px-4 py-2.5"><Badge tone={a.success ? 'good' : 'bad'}>{a.success ? 'Success' : 'Failed'}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
