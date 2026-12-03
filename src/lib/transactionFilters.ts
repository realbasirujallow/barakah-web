export interface TransactionFilters {
  accountId: string; category: string; from: string; to: string;
  minAmount: string; maxAmount: string; currency: string;
}
export const EMPTY_TRANSACTION_FILTERS: TransactionFilters = {
  accountId: '', category: '', from: '', to: '', minAmount: '', maxAmount: '', currency: '',
};
export function transactionFilterParams(filters: TransactionFilters): Record<string, string> {
  const params: Record<string, string> = {};
  for (const key of ['accountId', 'category', 'currency', 'minAmount', 'maxAmount'] as const) {
    if (filters[key]) params[key] = filters[key];
  }
  if (filters.from) {
    params.from = String(new Date(`${filters.from}T00:00:00`).getTime());
    params.bankFrom = String(Date.parse(`${filters.from}T00:00:00Z`));
  }
  if (filters.to) {
    params.to = String(new Date(`${filters.to}T23:59:59.999`).getTime());
    params.bankTo = String(Date.parse(`${filters.to}T23:59:59.999Z`));
  }
  return params;
}
