import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';

afterEach(() => vi.unstubAllGlobals());
describe('bank-link country rejection contract', () => {
  it.each(['code', 'error'])('shows actionable country-required errors from %s without retry/fallback', async field => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ [field]: 'country_required' }), { status: 400 }));
    vi.stubGlobal('fetch', fetch);
    await expect(api.plaidCreateLinkToken()).rejects.toThrow('Choose your country');
    expect(fetch.mock.calls.filter(([url]) => String(url).includes('/api/plaid/create-link-token'))).toHaveLength(1);
  });
  it.each(['code', 'error'])('shows manual alternatives for unsupported-country errors from %s', async field => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ [field]: 'bank_linking_unavailable' }), { status: 400 }));
    vi.stubGlobal('fetch', fetch);
    await expect(api.plaidCreateLinkToken('IN')).rejects.toThrow('Import a statement or add transactions manually');
    const requests = fetch.mock.calls.filter(([url]) => String(url).includes('/api/plaid/create-link-token'));
    expect(requests).toHaveLength(1);
    expect(JSON.parse(requests[0][1].body)).toEqual({ country: 'IN' });
  });
});
