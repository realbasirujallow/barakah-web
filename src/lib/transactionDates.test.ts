import {describe, it, expect} from 'vitest';
import {transactionDateKey, transactionDisplayDate, localDateKey} from './transactionDates';
describe('bank calendar dates', () => {
  it('keeps a date-only Plaid transaction on the bank date in every timezone', () => {
    const row = {timestamp: Date.parse('2026-12-02T00:00:00Z'), importSource: 'plaid'};
    expect(transactionDateKey(row)).toBe('2026-12-02');
    expect(localDateKey(transactionDisplayDate(row).getTime())).toBe('2026-12-02');
  });
  it('retains a manually entered or edited local date', () => {
    const timestamp = new Date('2026-12-02T12:00:00').getTime();
    expect(transactionDateKey({timestamp})).toBe('2026-12-02');
    expect(transactionDateKey({timestamp, importSource: 'plaid'})).toBe('2026-12-02');
  });
});
