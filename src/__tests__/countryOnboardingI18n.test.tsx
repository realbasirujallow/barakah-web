import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { en } from '../lib/i18n/dictionaries/en';
import { ar } from '../lib/i18n/dictionaries/ar';
import { fr } from '../lib/i18n/dictionaries/fr';
import { ur } from '../lib/i18n/dictionaries/ur';
import { setLocale, t } from '../lib/i18n';
import { bankCountryForLink } from '../lib/bankCoverage';
import { api } from '../lib/api';
import GenericCsvImport from '../app/dashboard/import/GenericCsvImport';

vi.mock('../lib/useCurrency', () => ({ useCurrency: () => ({ currency: 'PKR' }) }));
beforeEach(() => vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() }));
afterEach(() => { cleanup(); setLocale('en'); vi.unstubAllGlobals(); });

describe('country onboarding localization', () => {
  it.each([['ar', ar], ['fr', fr], ['ur', ur]] as const)('%s has every new key and preserves placeholders', (_locale, dictionary) => {
    const keys = Object.keys(en).filter(key => key.startsWith('country'));
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) {
      expect(dictionary[key], key).toBeTruthy();
      expect(dictionary[key], key).not.toBe(en[key]);
      expect(dictionary[key].match(/\{\d+\}/g) || [], key).toEqual(en[key].match(/\{\d+\}/g) || []);
    }
  });
  it('renders Urdu CSV heading, currency, and preference action through the real i18n hook', () => {
    setLocale('ur');
    render(<GenericCsvImport />);
    expect(screen.getByRole('heading', { name: ur.countryCsvImportTitle })).toBeInTheDocument();
    expect(screen.getByText(ur.countryImportCurrencyFmt.replace('{0}', 'PKR'), { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: ur.countryChangePreferredCurrency })).toBeInTheDocument();
    expect(screen.queryByText(en.countryCsvImportTitle)).not.toBeInTheDocument();
  });
  it.each(['en', 'ar', 'fr', 'ur'])('uses active %s locale for local validation and backend country errors', async locale => {
    setLocale(locale);
    expect(() => bankCountryForLink('')).toThrow(t('countryBankRequiredError'));
    expect(() => bankCountryForLink('PK')).toThrow(t('countryBankUnavailableError'));
    for (const [code, key] of [['country_required', 'countryBankRequiredError'], ['bank_linking_unavailable', 'countryBankUnavailableError']]) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code }), { status: 400 })));
      await expect(api.plaidCreateLinkToken('PK')).rejects.toThrow(t(key));
    }
  });
});
