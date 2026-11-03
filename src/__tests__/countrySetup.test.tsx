import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import SetupPage from '../app/setup/page';

const mocks = vi.hoisted(() => ({
  user: { id: 'country-setup', country: 'IN', preferredCurrency: 'GBP', plan: 'family' },
  token: vi.fn(), push: vi.fn(),
  query: '', status: 'active',
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: mocks.push }), useSearchParams: () => new URLSearchParams(mocks.query) }));
vi.mock('react-plaid-link', () => ({ usePlaidLink: () => ({ open: vi.fn(), ready: false }) }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: mocks.user, isLoading: false, refreshPlan: vi.fn() }) }));
vi.mock('../lib/useCurrency', () => ({ useCurrency: () => ({ currency: 'GBP' }) }));
vi.mock('../lib/i18n', async importOriginal => {
  const actual = await importOriginal<typeof import('../lib/i18n')>();
  const i18n = {
    t: (s: string) => s.startsWith('country') ? actual.t(s, 'en') : s,
    tFmt: (s: string, args: ReadonlyArray<string | number>) => s.startsWith('country') ? actual.tFmt(s, args, 'en') : s,
  };
  return { ...actual, useI18n: () => i18n };
});
vi.mock('../lib/analytics', () => ({ trackPaywallViewed: vi.fn(), trackSetupComplete: vi.fn(), trackSetupSkipped: vi.fn(), trackUpgradeStarted: vi.fn(), trackFirstAccountLink: vi.fn(), trackOnce: vi.fn(), trackTrialStarted: vi.fn() }));
vi.mock('../lib/api', () => ({ api: {
  subscriptionStatus: async () => ({ plan: mocks.status === 'active' ? 'family' : 'free', status: mocks.status, hasSubscription: mocks.status === 'active' }),
  plaidGetAccounts: async () => ({ accounts: [] }), plaidCreateLinkToken: mocks.token,
  lifecycleTrackEvent: vi.fn(), markSetupComplete: async () => ({ trialGranted: false }),
} }));
beforeEach(() => { mocks.query = ''; mocks.status = 'active'; window.history.replaceState({}, '', '/setup'); vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); mocks.token.mockClear(); mocks.push.mockClear(); });
describe('country-aware setup', () => {
  it('allows an explicit supported bank country without changing residence or currency', async () => {
    mocks.user.country = 'IN';
    mocks.token.mockResolvedValue({ linkToken: 'test-token' });
    vi.spyOn(window, 'prompt').mockReturnValue('US');
    render(<SetupPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Choose country to check bank availability' }));
    fireEvent.click(await screen.findByRole('button', { name: 'setupConnectPlaid' }));
    expect(mocks.token).toHaveBeenCalledWith('US');
    expect(mocks.user.country).toBe('IN');
    expect(mocks.user.preferredCurrency).toBe('GBP');
  });
  it.each(['GB', 'PK'])('checks unknown Free country %s before offering bank upgrade without changing profile', async selected => {
    mocks.user.country = ''; mocks.status = 'inactive';
    vi.spyOn(window, 'prompt').mockReturnValue(selected);
    render(<SetupPage />);
    const choose = await screen.findByRole('button', { name: 'Choose country to check bank availability' });
    expect(screen.queryByRole('button', { name: 'setupUpgradeToConnect' })).not.toBeInTheDocument();
    expect(screen.queryByText('setupBankSyncUpgradeNote')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Import a bank or payment-app statement/ })).toBeEnabled();
    fireEvent.click(choose);
    if (selected === 'GB') expect(await screen.findByRole('button', { name: 'setupUpgradeToConnect' })).toBeInTheDocument();
    else expect(screen.queryByRole('button', { name: 'setupUpgradeToConnect' })).not.toBeInTheDocument();
    expect(mocks.user.country).toBe('');
    expect(mocks.token).not.toHaveBeenCalled();
  });
  it.each(['step=connect', 'checkout=success&step=connect'])('lands on connect for %s, not plan selection', async query => {
    mocks.query = query;
    mocks.user.country = 'GB';
    render(<SetupPage />);
    expect(await screen.findByRole('button', { name: 'setupConnectPlaid' })).toBeInTheDocument();
    expect(screen.queryByText('setupPlanStartHeadline')).not.toBeInTheDocument();
  });
  it('does not grant bank access or show plan-active banner for a spoofed checkout query', async () => {
    mocks.query = 'checkout=success&step=connect';
    window.history.replaceState({}, '', `/setup?${mocks.query}`);
    mocks.status = 'inactive';
    mocks.user.country = 'GB';
    render(<SetupPage />);
    expect(await screen.findByRole('button', { name: 'setupUpgradeToConnect' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'setupConnectPlaid' })).not.toBeInTheDocument();
    expect(screen.queryByText('setupBannerPlanActive')).not.toBeInTheDocument();
  });
  it('shows checkout success only with confirmed active subscription and retains connect', async () => {
    mocks.query = 'checkout=success&step=connect';
    window.history.replaceState({}, '', `/setup?${mocks.query}`);
    mocks.user.country = 'GB';
    render(<SetupPage />);
    expect(await screen.findByText('setupBannerPlanActive')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'setupConnectPlaid' })).toBeInTheDocument();
    expect(screen.queryByText('setupPlanStartHeadline')).not.toBeInTheDocument();
  });
  it('offers manual and import routes without selling unsupported bank sync, preserving currency', async () => {
    mocks.user.country = 'IN';
    render(<SetupPage />);
    expect(await screen.findByText('Use a statement from your bank or payment app')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'setupConnectPlaid' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'setupUpgradeToConnect' })).not.toBeInTheDocument();
    expect(screen.getByText(/Transaction currency: GBP/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Import a bank or payment-app statement/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /setupManualTxnTitle/ })).toBeEnabled();
  });
  it('prompts unknown users and refuses unsupported answers before the API', async () => {
    mocks.user.country = '';
    vi.spyOn(window, 'prompt').mockReturnValue('IN');
    render(<SetupPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'setupConnectPlaid' }));
    expect(await screen.findByText(/Automatic bank connection is not available in your country\. Import/)).toBeInTheDocument();
    expect(mocks.token).not.toHaveBeenCalled();
  });
  it('passes normalized supported country explicitly to the API', async () => {
    mocks.user.country = 'UK';
    mocks.token.mockResolvedValue({ linkToken: 'test-token' });
    render(<SetupPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'setupConnectPlaid' }));
    expect(mocks.token).toHaveBeenCalledWith('GB');
  });
  it('cancels an unknown-country prompt without requesting a token', async () => {
    mocks.user.country = '';
    vi.spyOn(window, 'prompt').mockReturnValue(null);
    render(<SetupPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'setupConnectPlaid' }));
    expect(window.prompt).toHaveBeenCalled();
    expect(mocks.token).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'setupConnectPlaid' })).toBeEnabled();
  });
  it.each([
    [/Import a bank or payment-app statement/, '/dashboard/import'],
    [/setupManualTxnTitle/, '/dashboard/transactions?add=1'],
  ])('completes setup through %s', async (name, destination) => {
    mocks.user.country = 'GM';
    render(<SetupPage />);
    fireEvent.click(await screen.findByRole('button', { name }));
    const { waitFor } = await import('@testing-library/react');
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith(destination));
    expect(mocks.token).not.toHaveBeenCalled();
  });
});
