import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';

afterEach(() => vi.unstubAllGlobals());
describe('Monarch currency wire contract', () => {
  it('sends selected currencyCode in multipart preview without setting a multipart boundary', async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, _options?: RequestInit) => new Response(JSON.stringify({ format: 'transactions' }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const file = new File(['Date,Amount'], 'monarch.csv');
    await api.monarchPreview(file, 'PKR');
    const request = fetch.mock.calls.find(([url]) => String(url).includes('/api/import/monarch/preview'))!;
    const options = request[1] as RequestInit;
    const form = options.body as FormData;
    expect(form.get('currencyCode')).toBe('PKR');
    expect((form.get('file') as File).name).toBe(file.name);
    expect(new Headers(options.headers).has('Content-Type')).toBe(false);
  });
  it('keeps row-native currencies and fallback currency across execute chunks', async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, _options?: RequestInit) => new Response(JSON.stringify({ transactionsCreated: 1 }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const transactions = [{ amount: 25, currency: 'EUR' }, { amount: 30, currency: 'GBP' }];
    await api.monarchExecuteChunked({ format: 'transactions', currency: 'PKR', transactions }, 1);
    const requests = fetch.mock.calls.filter(([url]) => String(url).includes('/api/import/monarch/execute'));
    expect(requests).toHaveLength(2);
    const bodies = requests.map(([, options]) => JSON.parse((options as RequestInit).body as string));
    expect(bodies).toEqual(transactions.map(row => ({ format: 'transactions', currency: 'PKR', transactions: [row] })));
  });
});
