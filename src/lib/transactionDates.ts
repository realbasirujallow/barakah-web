export function localDateKey(timestamp: number): string {
  const d = new Date(timestamp);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function transactionDateKey(tx: {timestamp: number; importSource?: string | null}): string {
  // Plaid encodes a bank calendar date as UTC midnight, not a local instant.
  return tx.importSource === 'plaid' && tx.timestamp % 86400000 === 0
    ? new Date(tx.timestamp).toISOString().slice(0, 10) : localDateKey(tx.timestamp);
}
export function transactionDisplayDate(tx: {timestamp: number; importSource?: string | null}): Date {
  return new Date(`${transactionDateKey(tx)}T12:00:00`);
}
