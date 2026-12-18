import { useEffect, useState } from 'react';
import { Copy, RefreshCw } from 'lucide-react';
import { call } from '../api';
import { useApp } from '../context';
import { Button, Card, Field, Spinner, StrengthMeter } from '../components/ui';
import type { Strength } from '../types';

interface Generated { password: string; strength: Strength }

export function GeneratorView() {
  const { notify, handleError } = useApp();
  const [length, setLength] = useState(20);
  const [upper, setUpper] = useState(true);
  const [lower, setLower] = useState(true);
  const [digits, setDigits] = useState(true);
  const [symbols, setSymbols] = useState(true);
  const [result, setResult] = useState<Generated | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    setError(null);
    try {
      setResult(await call<Generated>('passwords:generate', { length, upper, lower, digits, symbols }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate a password');
    }
  }

  useEffect(() => { void generate(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const copy = async () => {
    if (!result) return;
    try {
      const r = await call<{ clearsInSeconds: number }>('clipboard:copyText', { text: result.password });
      notify(`Password copied. The clipboard clears in ${r.clearsInSeconds} seconds.`, 'success');
    } catch (e) { handleError(e); }
  };

  const noSets = !upper && !lower && !digits && !symbols;

  return (
    <div className="grid gap-6 xl:grid-cols-5">
      <Card title="Options" className="xl:col-span-2">
        <div className="space-y-5">
          <Field label={`Length: ${length}`}>
            <input type="range" min={8} max={128} value={length} onChange={(e) => setLength(Number(e.target.value))} className="w-full accent-navy" aria-label="Password length" />
          </Field>
          <fieldset className="space-y-2 text-sm text-charcoal">
            <legend className="mb-1 text-sm font-medium text-navy">Character sets</legend>
            <label className="flex items-center gap-2"><input type="checkbox" checked={upper} onChange={(e) => setUpper(e.target.checked)} className="accent-navy" />Uppercase letters (A–Z)</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={lower} onChange={(e) => setLower(e.target.checked)} className="accent-navy" />Lowercase letters (a–z)</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={digits} onChange={(e) => setDigits(e.target.checked)} className="accent-navy" />Numbers (0–9)</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={symbols} onChange={(e) => setSymbols(e.target.checked)} className="accent-navy" />Special characters</label>
          </fieldset>
          {noSets && <p role="alert" className="text-sm text-danger">Select at least one character set.</p>}
          <Button icon={<RefreshCw size={16} />} onClick={generate} disabled={noSets} className="w-full">Regenerate</Button>
        </div>
      </Card>

      <Card title="Generated password" className="xl:col-span-3">
        {error ? (
          <p role="alert" className="text-sm text-danger">{error}</p>
        ) : !result ? (
          <Spinner />
        ) : (
          <div className="space-y-4">
            <div className="select-all break-all rounded-md border border-line bg-cream p-4 font-mono text-lg text-navy">{result.password}</div>
            <StrengthMeter password={result.password} />
            <p className="text-xs text-slate-500">Generated with the operating system’s cryptographic random number generator.</p>
            <div className="flex gap-3">
              <Button variant="secondary" icon={<Copy size={16} />} onClick={copy}>Copy</Button>
              <Button variant="ghost" onClick={generate} disabled={noSets}>Generate another</Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
