import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Eye, FileText, FolderLock, Image as ImageIcon, Search, Trash2, Upload } from 'lucide-react';
import { call } from '../api';
import { useApp } from '../context';
import { Button, ConfirmModal, EmptyState, Modal, Spinner, TextInput } from '../components/ui';
import { formatBytes, formatDateTime, readFileAsBase64 } from '../format';
import { MAX_UPLOAD_BYTES, PREVIEWABLE, type FileMeta } from '../types';

export function FilesView() {
  const { notify, handleError } = useApp();
  const [files, setFiles] = useState<FileMeta[] | null>(null);
  const [query, setQuery] = useState('');
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<{ name: string; mime: string; dataUrl: string } | null>(null);
  const [deleting, setDeleting] = useState<FileMeta | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    try { setFiles(await call<FileMeta[]>('files:list')); } catch (e) { handleError(e); }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (files ?? []).filter((f) => !q || f.name.toLowerCase().includes(q));
  }, [files, query]);

  async function upload(list: FileList | null) {
    const file = list?.[0];
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) { notify('This file is larger than the 25 MB limit.', 'error'); return; }
    setUploading(true);
    try {
      const dataBase64 = await readFileAsBase64(file);
      await call('files:upload', { name: file.name, mime: file.type || 'application/octet-stream', dataBase64 });
      notify(`${file.name} encrypted and stored`, 'success');
      await load();
    } catch (e) { handleError(e); } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  const openPreview = async (f: FileMeta) => {
    try {
      const r = await call<{ mime: string; dataUrl: string }>('files:preview', { id: f.id });
      setPreview({ name: f.name, mime: r.mime, dataUrl: r.dataUrl });
    } catch (e) { handleError(e); }
  };

  const download = async (f: FileMeta) => {
    try {
      const r = await call<{ saved: boolean }>('files:download', { id: f.id });
      if (r.saved) notify('File decrypted and saved to the location you chose', 'success');
    } catch (e) { handleError(e); }
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await call('files:delete', { id: deleting.id });
      notify('File deleted', 'success');
      setDeleting(null);
      await load();
    } catch (e) { handleError(e); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[240px] flex-1">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <TextInput aria-label="Search files" placeholder="Search files by name" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
        </div>
        <input ref={inputRef} type="file" className="hidden" onChange={(e) => upload(e.target.files)} />
        <Button icon={<Upload size={16} />} onClick={() => inputRef.current?.click()} disabled={uploading}>
          {uploading ? 'Encrypting…' : 'Upload file'}
        </Button>
      </div>
      <p className="text-xs text-slate-500">Pictures, PDFs, Word documents, and other files up to 25 MB. Files are encrypted before they reach the disk.</p>

      <div className="overflow-hidden rounded-lg border border-line bg-white shadow-sm">
        {files === null ? (
          <Spinner />
        ) : files.length === 0 ? (
          <EmptyState icon={<FolderLock size={20} />} title="Your file vault is empty" text="Upload a document or picture to store it encrypted in your vault." />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Search size={20} />} title="No matching files" text="Try a different search." />
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="bg-cream text-xs uppercase tracking-wide text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Size</th>
                <th className="px-4 py-3 font-medium">Uploaded</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((f) => (
                <tr key={f.id} className="hover:bg-cream/50">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 font-medium text-navy">
                      {f.mime.startsWith('image/') ? <ImageIcon size={15} className="text-accent" /> : <FileText size={15} className="text-accent" />}
                      {f.name}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{f.mime}</td>
                  <td className="px-4 py-3 text-charcoal">{formatBytes(f.size)}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDateTime(f.uploadedAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      {PREVIEWABLE.includes(f.mime) && (
                        <Button variant="ghost" small icon={<Eye size={14} />} onClick={() => openPreview(f)}>Preview</Button>
                      )}
                      <Button variant="ghost" small icon={<Download size={14} />} onClick={() => download(f)}>Download</Button>
                      <Button variant="ghost" small icon={<Trash2 size={14} />} onClick={() => setDeleting(f)} aria-label={`Delete ${f.name}`}>Delete</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {preview && (
        <Modal title={preview.name} onClose={() => setPreview(null)} wide>
          {preview.mime === 'application/pdf' ? (
            <iframe src={preview.dataUrl} title={preview.name} className="h-[70vh] w-full rounded border border-line" />
          ) : (
            <img src={preview.dataUrl} alt={preview.name} className="mx-auto max-h-[70vh] max-w-full rounded" />
          )}
          <p className="mt-3 text-xs text-slate-500">Previewed in memory only. Nothing is written to disk unless you download it.</p>
        </Modal>
      )}

      {deleting && (
        <ConfirmModal
          title="Delete file?"
          message={`“${deleting.name}” will be permanently removed from your vault.`}
          confirmLabel="Delete file"
          busy={busy}
          onConfirm={remove}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
