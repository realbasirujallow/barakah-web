export function bankFreshness(account: {
  accountType?: string; lastTransactionSyncAt?: number | null; latestTransactionAt?: number | null;
}, now = Date.now()): string | null {
  if (!['credit', 'credit_card', 'depository', 'checking', 'savings'].includes((account.accountType ?? '').toLowerCase())) return null;
  if (!account.lastTransactionSyncAt) return 'Transaction history has not been checked yet. Sync this account to check for updates.';
  if (now - account.lastTransactionSyncAt > 2 * 86400000) return 'Transaction checks are over 48 hours old. Sync this account; reconnect if your bank requests it.';
  if (account.latestTransactionAt && now - account.latestTransactionAt > 14 * 86400000) return 'No imported activity in the last 14 days. This may be normal for an inactive account. If your bank shows newer posted transactions, use Repair missing transactions.';
  return null;
}
