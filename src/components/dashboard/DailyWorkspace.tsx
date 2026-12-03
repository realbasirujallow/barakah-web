'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUp, ArrowDown, Settings2 } from 'lucide-react';
import { transactionDisplayDate } from '../../lib/transactionDates';

const BLOCKS = ['spending', 'budget', 'transactions', 'bills'] as const;
type Block = typeof BLOCKS[number];
const LABELS: Record<Block, string> = { spending: 'Spending', budget: 'Budget', transactions: 'Recent transactions', bills: 'Upcoming bills' };
export function sanitizeWorkspace(value: unknown): Block[] {
  return Array.isArray(value) ? [...new Set(value.filter((x): x is Block => BLOCKS.includes(x))) ] : [...BLOCKS];
}

interface Props {
  userId: string | number;
  loading: boolean;
  fmt: (n: number) => string;
  spending?: {thisMonth: number; lastMonth: number} | null;
  budget?: {totalBudgeted: number; totalSpent: number; totalRemaining: number} | null;
  transactions?: {id: number; description: string; timestamp: number; importSource?: string | null}[];
  bills?: {id: number; name: string; nextDueDate: number; linkedSource?: string}[];
}

export function DailyWorkspace({userId, loading, fmt, spending, budget, transactions = [], bills = []}: Props) {
  const [visible, setVisible] = useState<Block[]>([...BLOCKS]);
  const [editing, setEditing] = useState(false);
  const [loadedKey, setLoadedKey] = useState('');
  const key = `barakah-workspace-v1:${userId}`;
  useEffect(() => {
    let saved: Block[] = [...BLOCKS];
    try { const raw = localStorage.getItem(key); if (raw !== null) saved = sanitizeWorkspace(JSON.parse(raw)); } catch { /* storage may be unavailable */ }
    setVisible(saved); setLoadedKey(key);
  }, [key]);
  useEffect(() => {
    if (loadedKey !== key) return;
    try { localStorage.setItem(key, JSON.stringify(visible)); } catch { /* private mode */ }
  }, [visible, loadedKey, key]);
  const move = (index: number, direction: number) => setVisible(old => {
    const next = [...old]; const target = index + direction;
    if (target < 0 || target >= next.length) return old;
    [next[index], next[target]] = [next[target], next[index]]; return next;
  });
  return <section aria-label="Daily workspace" className="mb-6 border-y border-border py-4">
    <header className="flex items-center justify-between gap-3 mb-3">
      <h2 className="font-semibold text-lg">Your daily finances</h2>
      <button type="button" aria-label="Customize daily workspace" title="Customize daily workspace" aria-expanded={editing} onClick={() => setEditing(v => !v)} className="p-2 rounded hover:bg-accent"><Settings2 size={18} /></button>
    </header>
    {editing && <div className="flex flex-wrap items-center gap-4 mb-4">
      {BLOCKS.map(block => <label key={block} className="flex gap-2 items-center text-sm"><input type="checkbox" checked={visible.includes(block)} onChange={e => setVisible(old => e.target.checked ? [...old, block] : old.filter(b => b !== block))} />{LABELS[block]}</label>)}
      <button type="button" className="text-sm underline" onClick={() => setVisible([...BLOCKS])}>Reset</button>
    </div>}
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
      {visible.map((block, index) => <article key={block} className="min-w-0 border border-border rounded-lg p-4">
        <header className="flex justify-between gap-2 mb-3"><h3 className="font-medium text-sm">{LABELS[block]}</h3>
          {editing && <span className="flex"><button type="button" title="Move earlier" aria-label={`Move ${LABELS[block]} earlier`} disabled={index === 0} onClick={() => move(index, -1)} className="p-1 disabled:opacity-30"><ArrowUp size={14}/></button><button type="button" title="Move later" aria-label={`Move ${LABELS[block]} later`} disabled={index === visible.length - 1} onClick={() => move(index, 1)} className="p-1 disabled:opacity-30"><ArrowDown size={14}/></button></span>}
        </header>
        {loading ? <p role="status" className="text-sm text-muted-foreground">Loading...</p> : <>
          {block === 'spending' && <><p className="font-semibold text-xl tabular-nums">{spending ? fmt(spending.thisMonth) : 'Unavailable'}</p><p className="text-xs text-muted-foreground">This month{spending ? ` · ${fmt(spending.lastMonth)} last month` : ''}</p><Link href="/dashboard/analytics" className="text-sm underline">View spending</Link></>}
          {block === 'budget' && <>{budget && budget.totalBudgeted > 0 ? <><p className="font-semibold text-xl tabular-nums">{fmt(budget.totalRemaining)}</p><p className="text-xs text-muted-foreground">Remaining · {fmt(budget.totalSpent)} spent</p></> : <p className="text-sm text-muted-foreground">No budget configured</p>}<Link href="/dashboard/budget" className="text-sm underline">Open budget</Link></>}
{block === 'transactions' && <><ul className="space-y-2 text-sm">{transactions.slice(0, 3).map(t => <li key={t.id}><Link href="/dashboard/transactions" className="block truncate">{t.description}</Link><span className="text-xs text-muted-foreground">{transactionDisplayDate(t).toLocaleDateString()}</span></li>)}</ul>{transactions.length === 0 && <p className="text-sm text-muted-foreground">No recent activity</p>}<Link href="/dashboard/transactions" className="text-sm underline">Review transactions</Link></>}
          {block === 'bills' && <><ul className="space-y-2 text-sm">{bills.filter(b => b.linkedSource !== 'subscription_detector').slice(0, 3).map(b => <li key={b.id}>{b.name}<span className="block text-xs text-muted-foreground">{b.nextDueDate ? new Date(b.nextDueDate).toLocaleDateString(undefined, {timeZone: 'UTC'}) : 'Date not provided'}</span></li>)}</ul>{bills.filter(b => b.linkedSource !== 'subscription_detector').length === 0 && <p className="text-sm text-muted-foreground">No confirmed upcoming bills</p>}<Link href="/dashboard/bills" className="text-sm underline">Review bills</Link></>}
        </>}
      </article>)}
    </div>
  </section>;
}
