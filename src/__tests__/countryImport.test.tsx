import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ImportPage from '../app/dashboard/import/page';
import { ur } from '../lib/i18n/dictionaries/ur';

const mocks = vi.hoisted(() => ({
  country: 'IN', token: vi.fn(), linked: false, locale: 'en', preview: vi.fn(), execute: vi.fn(), plan: 'family',
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock('react-plaid-link', () => ({ usePlaidLink: () => ({ open: vi.fn(), ready: false }) }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { country: mocks.country, plan: mocks.plan } }) }));
vi.mock('../lib/useCurrency', () => ({ useCurrency: () => ({ currency: 'INR', fmt: (n: number) => `INR ${n}` }) }));
vi.mock('../lib/i18n', async importOriginal => {
  const actual = await importOriginal<typeof import('../lib/i18n')>();
  const t = (s: string) => s.startsWith('country') ? actual.t(s, mocks.locale) : s;
  const i18n = { t, tFmt: (s: string, args: ReadonlyArray<string | number>) => s.startsWith('country') ? actual.tFmt(s, args, mocks.locale) : s };
  return { ...actual, useI18n: () => i18n };
});
vi.mock('../lib/toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('../lib/api', () => ({ api: {
  subscriptionStatus: async () => ({ plan: mocks.plan, status: mocks.plan === 'free' ? 'inactive' : 'active', hasSubscription: mocks.plan !== 'free' }),
  plaidGetAccounts: async () => ({ accounts: mocks.linked ? [{ id: 1, accountName: 'Existing account abroad', institutionName: 'Existing bank', accountType: 'checking', currencyCode: 'GBP', currentBalance: 10 }] : [] }),
  getAssets: async () => [], getDebts: async () => [], plaidDisconnectedAccounts: async () => ({ accounts: [] }),
  plaidCreateLinkToken: mocks.token,
  monarchPreview: mocks.preview, monarchExecuteChunked: mocks.execute,
} }));
beforeEach(() => {
  mocks.country = 'IN'; mocks.linked = false; mocks.locale = 'en'; mocks.plan = 'family';
  mocks.execute.mockResolvedValue({ format: 'transactions', transactionsCreated: 2 });
  vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); mocks.token.mockClear(); });

describe('country-aware import', () => {
  it('uses an explicitly selected foreign bank country without changing residence', async () => {
    mocks.country = 'IN';
    mocks.token.mockResolvedValue({ linkToken: 'test-token' });
    vi.spyOn(window, 'prompt').mockReturnValue('GB');
    render(<ImportPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Choose country to check bank availability' }));
    fireEvent.click(await screen.findByRole('button', { name: 'importLinkBankAccount' }));
    const { waitFor } = await import('@testing-library/react');
    await waitFor(() => expect(mocks.token).toHaveBeenCalledWith('GB'));
    expect(mocks.country).toBe('IN');
  });
  it.each(['GB', 'PK'])('checks unknown Free country %s before showing bank upgrade', async selected => {
    mocks.country = ''; mocks.plan = 'free';
    vi.spyOn(window, 'prompt').mockReturnValue(selected);
    render(<ImportPage />);
    const choose = await screen.findByRole('button', { name: 'Choose country to check bank availability' });
    expect(screen.queryByText('importUpgradeForPlaid')).not.toBeInTheDocument();
    expect(screen.queryByText('importUpgradePromptTitle')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add a transaction manually' })).toBeInTheDocument();
    fireEvent.click(choose);
    if (selected === 'GB') expect(await screen.findByText('importUpgradeForPlaid')).toBeInTheDocument();
    else {
      expect(await screen.findByText('Automatic bank connection is not available in PK yet.')).toBeInTheDocument();
      expect(screen.queryByText('importUpgradeForPlaid')).not.toBeInTheDocument();
    }
    expect(mocks.country).toBe('');
    expect(mocks.token).not.toHaveBeenCalled();
  });
  it('shows Urdu manual and import onboarding for a PK user', () => {
    mocks.country = 'PK'; mocks.locale = 'ur';
    render(<ImportPage />);
    expect(screen.getByRole('link', { name: ur.countryManualTransactionAction })).toBeInTheDocument();
    expect(screen.getByText(ur.countryBankUnavailableFmt.replace('{0}', 'PK'))).toBeInTheDocument();
    expect(screen.getByText(ur.countryManualStartBody)).toBeInTheDocument();
    expect(screen.getByText(ur.countryCsvImportTitle)).toBeInTheDocument();
    expect(screen.getByText(ur.countryStatementImportTitle)).toBeInTheDocument();
    expect(screen.queryByText('Add a transaction manually')).not.toBeInTheDocument();
  });
  it('sends preferred preview currency and preserves mixed native transaction currencies through execute', async () => {
    mocks.preview.mockResolvedValue({ format: 'transactions', totalTransactions: 2, transactions: [
      { date: '2026-10-01', merchant: 'EUR purchase', amount: -25, currency: 'EUR' },
      { date: '2026-10-02', merchant: 'GBP purchase', amount: -30, currency: 'GBP' },
    ] });
    render(<ImportPage />);
    const file = new File([], 'monarch.csv');
    fireEvent.change(screen.getByLabelText('importAriaUploadCsv'), { target: { files: [file] } });
    const importButton = await screen.findByRole('button', { name: 'importImportNTxnFmt' });
    expect(screen.getAllByText('Multiple currencies')).toHaveLength(2);
    expect(screen.getByText(/€25/)).toBeInTheDocument();
    expect(screen.getByText(/£30/)).toBeInTheDocument();
    fireEvent.click(importButton);
    const { waitFor } = await import('@testing-library/react');
    await waitFor(() => expect(mocks.execute).toHaveBeenCalledWith(expect.objectContaining({
      currency: 'INR', transactions: [expect.objectContaining({ currency: 'EUR' }), expect.objectContaining({ currency: 'GBP' })],
    })));
    expect(mocks.preview).toHaveBeenCalledWith(file, 'INR');
  });
  it('preserves mixed native balance-account and raw-row currencies through execute', async () => {
    mocks.preview.mockResolvedValue({ format: 'balances', totalAccounts: 2, totalRecords: 2,
      accounts: [
        { accountName: 'Euro account', currency: 'EUR', latestBalance: 25, suggestedType: 'cash', isDebt: false, skip: false },
        { accountName: 'Pound account', currency: 'GBP', latestBalance: 30, suggestedType: 'cash', isDebt: false, skip: false },
      ], balanceRows: [
        { date: '2026-10-01', account: 'Euro account', balance: 25, currency: 'EUR' },
        { date: '2026-10-01', account: 'Pound account', balance: 30, currency: 'GBP' },
      ],
    });
    render(<ImportPage />);
    fireEvent.change(screen.getByLabelText('importAriaUploadCsv'), { target: { files: [new File([], 'balances.csv')] } });
    fireEvent.click(await screen.findByRole('button', { name: 'importImportNAccountsFmt' }));
    const { waitFor } = await import('@testing-library/react');
    await waitFor(() => expect(mocks.execute).toHaveBeenCalledWith(expect.objectContaining({
      accounts: [expect.objectContaining({ currency: 'EUR' }), expect.objectContaining({ currency: 'GBP' })],
      balanceRows: [expect.objectContaining({ currency: 'EUR' }), expect.objectContaining({ currency: 'GBP' })],
    })));
  });
  it('offers statement, CSV, and manual paths without unsupported new-link or upgrade controls', async () => {
    render(<ImportPage />);
    expect(await screen.findByText('Automatic bank connection is not available in IN yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add a transaction manually' })).toHaveAttribute('href', '/dashboard/transactions?add=1');
    expect(screen.getByText('Import a bank or payment-app CSV')).toBeInTheDocument();
    expect(screen.getByText('Import a bank or payment-app statement')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'importLinkBankAccount' })).not.toBeInTheDocument();
    expect(screen.queryByText('importUpgradeForPlaid')).not.toBeInTheDocument();
  });
  it('keeps existing linked accounts visible abroad without offering a new connection', async () => {
    mocks.linked = true;
    render(<ImportPage />);
    expect(await screen.findByRole('button', { name: /importRepairHistory.*Existing account abroad/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'importUnlink' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'importLinkBankAccount' })).not.toBeInTheDocument();
  });
  it('requires an explicit country for a new link, without blocking manual import', async () => {
    mocks.country = '';
    vi.spyOn(window, 'prompt').mockReturnValue('GB');
    mocks.token.mockResolvedValue({ linkToken: 'test-token' });
    render(<ImportPage />);
    expect(screen.getByRole('link', { name: 'Add a transaction manually' })).toBeInTheDocument();
    expect(screen.getByText('Import a bank or payment-app CSV')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'importLinkBankAccount' }));
    expect(window.prompt).toHaveBeenCalled();
    const { waitFor } = await import('@testing-library/react');
    await waitFor(() => expect(mocks.token).toHaveBeenCalledWith('GB'));
  });
});
