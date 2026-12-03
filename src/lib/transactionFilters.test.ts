import {describe, it, expect} from 'vitest';
import {EMPTY_TRANSACTION_FILTERS, transactionFilterParams} from './transactionFilters';
import {sanitizeWorkspace} from '../components/dashboard/DailyWorkspace';

describe('ledger filters', () => {
  it('keeps filters together for server pagination, including zero amounts', () => {
    expect(transactionFilterParams({...EMPTY_TRANSACTION_FILTERS, accountId: '13', category: 'food', minAmount: '0', maxAmount: '25', currency: 'PKR'}))
      .toEqual({accountId: '13', category: 'food', minAmount: '0', maxAmount: '25', currency: 'PKR'});
  });
  it('uses inclusive local-day boundaries', () => {
    const p = transactionFilterParams({...EMPTY_TRANSACTION_FILTERS, from: '2026-11-01', to: '2026-11-30'});
    expect(Number(p.from)).toBe(new Date('2026-11-01T00:00:00').getTime());
    expect(Number(p.to)).toBe(new Date('2026-11-30T23:59:59.999').getTime());
  });
});
describe('dashboard preferences', () => {
  it('removes invalid and duplicate blocks while preserving order', () => {
    expect(sanitizeWorkspace(['bills', 'unknown', 'budget', 'bills'])).toEqual(['bills', 'budget']);
  });
  it('preserves an intentionally empty layout and recovers malformed preferences', () => {
    expect(sanitizeWorkspace([])).toEqual([]);
    expect(sanitizeWorkspace(null)).toEqual(['spending', 'budget', 'transactions', 'bills']);
  });
});
