'use client';
import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../../lib/api';

interface Audit {
  status: string; running?: boolean; checkedAt?: number; checked?: number;
  failed?: number; notConfigured?: number; partial?: boolean; scope?: string;
  providerProblems?: string[];
  historicalPayersVerified?: number;
  findings: {userId: number; provider: string; kind: string; localPlan?: string; providerPlan?: string; providerStatus?: string}[];
}
export function BillingProviderAudit() {
  const [report, setReport] = useState<Audit | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const result = await api.getBillingProviderAudit() as Audit;
        if (!alive) return;
        setReport(result);
        if (result.running) timer = setTimeout(load, 5000);
      } catch { if (alive) setError('Unable to load the provider audit.'); }
    };
    void load();
    return () => { alive = false; clearTimeout(timer); };
  }, [busy]);
  const run = async () => {
    setBusy(true); setError('');
    try { await api.runBillingProviderAudit(); setReport(old => old ? {...old, running: true} : null); }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to start provider checks.'); }
    finally { setBusy(false); }
  };
  return <section className="border-y py-5 my-5" aria-label="Billing provider reconciliation">
    <header className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">Billing provider reconciliation</h2>
      <button onClick={run} disabled={busy || report?.running} className="inline-flex items-center gap-2 border rounded-md px-3 py-2 text-sm disabled:opacity-50"><RefreshCw size={16}/>{busy || report?.running ? 'Checking providers...' : 'Check providers'}</button></header>
    {error && <p role="alert" className="text-red-700 mt-2">{error}</p>}
    {report && <><p className="text-sm mt-2">{report.status.replaceAll('_', ' ')}{report.checkedAt ? ` · ${new Date(report.checkedAt).toLocaleString()}` : ''}</p>
      <p className="text-sm text-gray-600">Checked {report.checked ?? 0} · Failed {report.failed ?? 0} · Not checked {report.notConfigured ?? 0}{report.partial ? ' · Partial coverage' : ''}</p>
      {report.historicalPayersVerified !== undefined && <p className="text-sm text-gray-600">Historical paid accounts verified: {report.historicalPayersVerified} · Not a current subscriber count</p>}
      {report.providerProblems?.map(problem => <p key={problem} role="status" className="text-sm text-amber-800 mt-2">{problem}</p>)}
      <p className="text-xs text-gray-500 mt-1">{report.scope || 'Daily comparison of provider subscriptions and local access. No subscription or access changes.'}</p>
      {report.findings.length > 0 && <div className="overflow-x-auto mt-3"><table className="w-full text-sm text-left"><thead><tr><th className="p-2">User ID</th><th>Provider</th><th>Finding</th><th>Local / provider plan</th></tr></thead><tbody>{report.findings.map((f, i) => <tr key={`${f.userId}-${f.provider}-${i}`} className="border-t"><td className="p-2">{f.userId}</td><td>{f.provider}</td><td>{f.kind.replaceAll('_', ' ')}</td><td>{f.localPlan ?? '-'} / {f.providerPlan ?? '-'}</td></tr>)}</tbody></table></div>}
    </>}
  </section>;
}
