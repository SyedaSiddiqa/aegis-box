import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Copy, Eye, EyeOff, KeyRound, Pencil, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import { call } from '../api';
import { useApp } from '../context';
import { Badge, Button, ConfirmModal, EmptyState, Field, Modal, PasswordInput, Select, Spinner, StrengthMeter, TextArea, TextInput } from '../components/ui';
import { formatDate } from '../format';
import { ENTRY_CATEGORIES, type Entry, type EntryInput } from '../types';

const EMPTY: EntryInput = { siteName: '', url: '', login: '', password: '', notes: '', category: 'General' };
const MASK = '••••••••••';

export function PasswordsView() {
  const { notify, handleError } = useApp();
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [editor, setEditor] = useState<Entry | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Entry | null>(null);
  const [busy, setBusy] = useState(false);
  // Plaintext is held only for rows the user has revealed in this view.
  const [revealed, setRevealed] = useState<Record<string, string>>({});

  const load = async () => {
    try { setEntries(await call<Entry[]>('passwords:list')); } catch (e) { handleError(e); }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const categories = useMemo(
    () => ['All', ...Array.from(new Set((entries ?? []).map((e) => e.category || 'General')))],
    [entries],
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (entries ?? []).filter((e) =>
      (category === 'All' || (e.category || 'General') === category) &&
      (!q || [e.siteName, e.url, e.login, e.category].join(' ').toLowerCase().includes(q)),
    );
  }, [entries, query, category]);

  const toggleReveal = async (id: string) => {
    if (id in revealed) {
      setRevealed(({ [id]: _removed, ...rest }) => rest);
      return;
    }
    try {
      const r = await call<{ password: string }>('passwords:reveal', { id });
      setRevealed((prev) => ({ ...prev, [id]: r.password }));
    } catch (e) { handleError(e); }
  };

  const copy = async (id: string, field: 'password' | 'login') => {
    try {
      const r = await call<{ clearsInSeconds: number }>('clipboard:copyField', { id, field });
      notify(`${field === 'password' ? 'Password' : 'Username'} copied. The clipboard clears in ${r.clearsInSeconds} seconds.`, 'success');
    } catch (e) { handleError(e); }
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await call('passwords:delete', { id: deleting.id });
      notify('Password entry deleted', 'success');
      setDeleting(null);
      setRevealed(({ [deleting.id]: _removed, ...rest }) => rest);
      await load();
    } catch (e) { handleError(e); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[240px] flex-1">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <TextInput aria-label="Search passwords" placeholder="Search by site, URL, or username" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
        </div>
        <Select aria-label="Filter by category" value={category} onChange={(e) => setCategory(e.target.value)} className="w-44">
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
        <Button icon={<Plus size={16} />} onClick={() => setEditor('new')}>Add password</Button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line bg-white shadow-sm">
        {entries === null ? (
          <Spinner />
        ) : entries.length === 0 ? (
          <EmptyState
            icon={<KeyRound size={20} />}
            title="No passwords saved yet"
            text="Add your first entry. Every password is encrypted with your vault key before it is stored."
            action={<Button icon={<Plus size={16} />} onClick={() => setEditor('new')}>Add password</Button>}
          />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Search size={20} />} title="No matches" text="Try a different search or category." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-cream text-xs uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-medium">Site</th>
                  <th className="px-4 py-3 font-medium">Username</th>
                  <th className="px-4 py-3 font-medium">Password</th>
                  <th className="px-4 py-3 font-medium">Strength</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">Updated</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((e) => {
                  const isRevealed = e.id in revealed;
                  const tone = e.strength.score >= 3 ? 'good' : e.strength.score >= 2 ? 'warn' : 'bad';
                  return (
                    <tr key={e.id} className="hover:bg-cream/50">
                      <td className="px-4 py-3">
                        <div className="font-medium text-navy">{e.siteName}</div>
                        {e.url && <div className="max-w-[220px] truncate text-xs text-slate-500">{e.url}</div>}
                      </td>
                      <td className="px-4 py-3 text-charcoal">{e.login || <span className="text-slate-400">—</span>}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-mono">{isRevealed ? revealed[e.id] : MASK}</span>
                          <button
                            type="button"
                            aria-label={isRevealed ? `Hide password for ${e.siteName}` : `Show password for ${e.siteName}`}
                            onClick={() => toggleReveal(e.id)}
                            className="text-slate-500 hover:text-navy"
                          >
                            {isRevealed ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-3"><Badge tone={tone}>{e.strength.label}</Badge></td>
                      <td className="px-4 py-3 text-charcoal">{e.category || 'General'}</td>
                      <td className="px-4 py-3 text-slate-600">{formatDate(e.updatedAt)}</td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" small disabled={!e.login} onClick={() => copy(e.id, 'login')} icon={<Copy size={14} />}>User</Button>
                          <Button variant="ghost" small onClick={() => copy(e.id, 'password')} icon={<Copy size={14} />}>Pass</Button>
                          <Button variant="ghost" small onClick={() => setEditor(e)} icon={<Pencil size={14} />} aria-label={`Edit ${e.siteName}`}>Edit</Button>
                          <Button variant="ghost" small onClick={() => setDeleting(e)} icon={<Trash2 size={14} />} aria-label={`Delete ${e.siteName}`}>Delete</Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editor && (
        <EntryForm
          initial={editor === 'new' ? null : editor}
          onClose={() => setEditor(null)}
          onSaved={async () => { setEditor(null); await load(); }}
        />
      )}

      {deleting && (
        <ConfirmModal
          title="Delete password entry?"
          message={`“${deleting.siteName}” will be permanently removed from your vault. This cannot be undone.`}
          confirmLabel="Delete entry"
          busy={busy}
          onConfirm={remove}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

function EntryForm({ initial, onClose, onSaved }: { initial: Entry | null; onClose: () => void; onSaved: () => void }) {
  const { notify, handleError } = useApp();
  const [form, setForm] = useState<EntryInput>(initial ? {
    siteName: initial.siteName, url: initial.url, login: initial.login, password: '',
    notes: initial.notes, category: initial.category || 'General',
  } : EMPTY);
  const [loadingPassword, setLoadingPassword] = useState(Boolean(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof EntryInput>(k: K) => (v: EntryInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  // Editing needs the current password; it is fetched only when the editor opens.
  useEffect(() => {
    if (!initial) return;
    call<{ password: string }>('passwords:reveal', { id: initial.id })
      .then((r) => setForm((f) => ({ ...f, password: r.password })))
      .catch(handleError)
      .finally(() => setLoadingPassword(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const generate = async () => {
    try {
      const r = await call<{ password: string }>('passwords:generate', { length: 20 });
      set('password')(r.password);
    } catch (e) { handleError(e); }
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!form.siteName.trim()) { setError('Website / application name is required.'); return; }
    if (!form.password) { setError('Password is required.'); return; }
    setBusy(true);
    try {
      if (initial) await call('passwords:update', { id: initial.id, ...form });
      else await call('passwords:add', { ...form });
      notify(initial ? 'Password updated' : 'Password saved', 'success');
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the entry');
    } finally { setBusy(false); }
  }

  return (
    <Modal
      title={initial ? 'Edit password entry' : 'Add password entry'}
      onClose={onClose}
      wide
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="entry-form" disabled={busy || loadingPassword}>{busy ? 'Saving…' : 'Save entry'}</Button>
        </>
      }
    >
      <form id="entry-form" onSubmit={save} className="grid gap-4 md:grid-cols-2" noValidate>
        <Field label="Website / application"><TextInput value={form.siteName} onChange={(e) => set('siteName')(e.target.value)} /></Field>
        <Field label="Website URL"><TextInput type="url" value={form.url} onChange={(e) => set('url')(e.target.value)} placeholder="https://" /></Field>
        <Field label="Username / email"><TextInput autoComplete="off" value={form.login} onChange={(e) => set('login')(e.target.value)} /></Field>
        <Field label="Category">
          <Select value={form.category} onChange={(e) => set('category')(e.target.value)}>
            {ENTRY_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </Field>
        <div className="md:col-span-2">
          <Field label="Password">
            <div className="flex gap-2">
              <div className="flex-1">
                <PasswordInput value={form.password} onChange={set('password')} placeholder={loadingPassword ? 'Loading…' : ''} />
              </div>
              <Button variant="secondary" icon={<Sparkles size={16} />} onClick={generate}>Generate</Button>
            </div>
          </Field>
          <StrengthMeter password={form.password} />
        </div>
        <div className="md:col-span-2">
          <Field label="Notes"><TextArea rows={3} value={form.notes} onChange={(e) => set('notes')(e.target.value)} /></Field>
        </div>
        {error && <p role="alert" className="text-sm text-danger md:col-span-2">{error}</p>}
      </form>
    </Modal>
  );
}
