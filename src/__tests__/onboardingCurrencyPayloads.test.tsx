import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import GenericCsvImport from '../app/dashboard/import/GenericCsvImport';
import TransactionsPage from '../app/dashboard/transactions/page';
import StatementFileImport from '../app/dashboard/import/StatementFileImport';

const mocks = vi.hoisted(() => ({ currency: 'INR', bulk: vi.fn(), add: vi.fn(), savePreference: vi.fn(), statement: vi.fn() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('add=1') }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'local', country: '', plan: 'free', preferredCurrency: mocks.currency } }), hasAccess: () => false }));
vi.mock('../lib/useCurrency', () => ({
  useCurrency: () => ({ currency: mocks.currency, fmt: (n: number) => `${mocks.currency} ${n}`, locale: 'en' }),
  saveCurrencyPreference: mocks.savePreference,
}));
vi.mock('../lib/toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('../lib/i18n', () => {
  const t = (key: string) => key;
  return { t, useI18n: () => ({ t, tFmt: (key: string) => key }) };
});
vi.mock('../components/TransactionUsageMeter', () => ({ TransactionUsageMeter: () => null }));
vi.mock('../components/SyncBanksButton', () => ({ SyncBanksButton: () => null }));
vi.mock('../lib/api', () => ({ api: new Proxy({}, { get: (_target, key) => {
  if (key === 'bulkImportTransactions') return mocks.bulk;
  if (key === 'addTransaction') return mocks.add;
  if (key === 'statementPreview') return mocks.statement;
  return async () => ({ transactions: [], assets: [], totalElements: 0 });
} }) }));
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() });
  mocks.bulk.mockResolvedValue({ imported: 1, failed: 0 });
  mocks.add.mockResolvedValue({ id: 1 });
  mocks.statement.mockResolvedValue({ format: 'OFX', transactions: [{ date: '2026-10-01', amount: 25, type: 'expense', description: 'Groceries' }] });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('onboarding transaction currency payloads', () => {
  it('preserves native statement currencies instead of relabeling to the profile currency', async () => {
    mocks.currency = 'PKR';
    mocks.statement.mockResolvedValue({ format: 'CAMT', transactions: [
      { date: '2026-10-01', amount: 25, type: 'expense', description: 'Groceries', currency: 'INR' },
      { date: '2026-10-02', amount: 12, type: 'income', description: 'Refund', currency: 'USD' },
    ] });
    const { container } = render(<StatementFileImport />);
    const file = new File([], 'bank.xml');
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    const button = await screen.findByRole('button', { name: 'Import selected transactions' });
    expect(mocks.statement).toHaveBeenCalledWith(file, 'PKR');
    expect(screen.getByText(/INR/)).toBeInTheDocument();
    expect(screen.getByText(/USD/)).toBeInTheDocument();
    fireEvent.click(button);
    await waitFor(() => expect(mocks.bulk).toHaveBeenCalledWith([
      expect.objectContaining({ currency: 'INR', amount: 25 }),
      expect.objectContaining({ currency: 'USD', amount: 12 }),
    ]));
    expect(mocks.savePreference).not.toHaveBeenCalled();
  });
  it('hydrates async preferences without replacing a user currency selection', async () => {
    mocks.currency = 'USD';
    const { rerender } = render(<TransactionsPage />);
    expect(await screen.findByLabelText('txnFieldCurrency')).toHaveValue('USD');
    mocks.currency = 'INR';
    rerender(<TransactionsPage />);
    expect(screen.getByLabelText('txnFieldCurrency')).toHaveValue('INR');
    fireEvent.change(screen.getByLabelText('txnFieldCurrency'), { target: { value: 'GBP' } });
    mocks.currency = 'PKR';
    rerender(<TransactionsPage />);
    expect(screen.getByLabelText('txnFieldCurrency')).toHaveValue('GBP');
    fireEvent.change(screen.getByLabelText('txnFieldAmount'), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText(/txnFieldDescription/), { target: { value: 'Groceries' } });
    fireEvent.click(screen.getByRole('button', { name: 'txnAddBtn' }));
    await waitFor(() => expect(mocks.add).toHaveBeenCalledWith(expect.objectContaining({ currency: 'GBP' })));
    fireEvent.click(screen.getByRole('button', { name: 'txnAdd' }));
    expect(await screen.findByLabelText('txnFieldCurrency')).toHaveValue('PKR');
    expect(mocks.savePreference).not.toHaveBeenCalled();
  });
  it.each(['INR', 'GMD', 'GBP'])('imports statement rows in selected %s without country or preference changes', async currency => {
    mocks.currency = currency;
    const { container } = render(<StatementFileImport />);
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File([], 'bank.ofx')] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Import selected transactions' }));
    await waitFor(() => expect(mocks.bulk).toHaveBeenCalledWith([expect.objectContaining({ currency, amount: 25 })]));
    expect(localStorage.setItem).not.toHaveBeenCalled();
    expect(mocks.savePreference).not.toHaveBeenCalled();
  });
  it.each(['INR', 'PKR', 'GMD', 'GBP'])('imports CSV in selected %s without overwriting preference or requiring country', async currency => {
    mocks.currency = currency;
    const { container } = render(<GenericCsvImport />);
    const file = new File([], 'bank.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'text', { value: async () => 'date,amount,description\n2026-10-01,-25,Groceries' });
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    const button = await screen.findByRole('button', { name: 'genericCsvImportBtn' });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await waitFor(() => expect(mocks.bulk).toHaveBeenCalledWith([
      expect.objectContaining({ currency, amount: 25, type: 'expense', description: 'Groceries' }),
    ]));
    expect(mocks.savePreference).not.toHaveBeenCalled();
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });
  it.each(['INR', 'PKR', 'GMD', 'GBP'])('saves manual transaction in selected %s with no country', async currency => {
    mocks.currency = currency;
    render(<TransactionsPage />);
    const currencySelect = await screen.findByLabelText('txnFieldCurrency');
    expect(currencySelect).toHaveValue(currency);
    fireEvent.change(screen.getByLabelText('txnFieldAmount'), { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText(/txnFieldDescription/), { target: { value: 'Groceries' } });
    fireEvent.click(screen.getByRole('button', { name: 'txnAddBtn' }));
    await waitFor(() => expect(mocks.add).toHaveBeenCalledWith(expect.objectContaining({ currency, amount: 25 })));
    expect(mocks.savePreference).not.toHaveBeenCalled();
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });
  it('honors a manual currency choice without changing the profile preference', async () => {
    mocks.currency = 'INR';
    render(<TransactionsPage />);
    fireEvent.change(await screen.findByLabelText('txnFieldCurrency'), { target: { value: 'GBP' } });
    fireEvent.change(screen.getByLabelText('txnFieldAmount'), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText(/txnFieldDescription/), { target: { value: 'Groceries' } });
    fireEvent.click(screen.getByRole('button', { name: 'txnAddBtn' }));
    await waitFor(() => expect(mocks.add).toHaveBeenCalledWith(expect.objectContaining({ currency: 'GBP', amount: 30 })));
    expect(mocks.savePreference).not.toHaveBeenCalled();
  });
});
