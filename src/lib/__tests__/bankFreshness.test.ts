import { describe, it, expect } from 'vitest';
import { bankFreshness } from '../bankFreshness';
describe('bank evidence warnings', () => {
  const now = Date.UTC(2026, 11, 3);
  it('does not expect transaction data from investment-only accounts', () => {
    expect(bankFreshness({accountType: 'investment'}, now)).toBeNull();
  });
  it('never treats recent balances as transaction freshness', () => {
    expect(bankFreshness({accountType: 'credit'}, now)).toContain('not been checked');
  });
  it('distinguishes stale checks from an inactive account', () => {
    expect(bankFreshness({accountType: 'credit', lastTransactionSyncAt: now - 3 * 86400000}, now)).toContain('48 hours');
    expect(bankFreshness({accountType: 'credit', lastTransactionSyncAt: now, latestTransactionAt: now - 30 * 86400000}, now)).toContain('may be normal');
  });
});
