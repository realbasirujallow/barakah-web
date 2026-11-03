import { describe, expect, it } from 'vitest';
import { bankCountryForLink, normalizeBankCountry, PLAID_COUNTRY_CODES, supportsPlaid } from '../lib/bankCoverage';

describe('bank coverage shared by setup and import', () => {
  it.each(PLAID_COUNTRY_CODES)('allows configured country %s', country => {
    expect(supportsPlaid(country)).toBe(true);
    expect(bankCountryForLink(country)).toBe(country);
  });
  it.each([
    [' usa ', 'US'], ['Canada', 'CA'], ['UK', 'GB'], ['gbr', 'GB'],
    ['Austria', 'AT'], ['Belgium', 'BE'], ['Denmark', 'DK'], ['Estonia', 'EE'],
    ['Finland', 'FI'], ['France', 'FR'], ['Germany', 'DE'], ['Ireland', 'IE'],
    ['Italy', 'IT'], ['Latvia', 'LV'], ['Lithuania', 'LT'], ['Netherlands', 'NL'],
    ['Norway', 'NO'], ['Poland', 'PL'], ['Portugal', 'PT'], ['Spain', 'ES'], ['Sweden', 'SE'],
    ['Great Britain', 'GB'], ['England', 'GB'], ['Scotland', 'GB'], ['Wales', 'GB'],
    ['Northern Ireland', 'GB'], ['Holland', 'NL'],
  ])('normalizes %s', (input, expected) => {
    expect(normalizeBankCountry(input)).toBe(expected);
    expect(bankCountryForLink(input)).toBe(expected);
  });
  it.each(['IN', 'PK', 'SA', 'GM', 'AU', 'ZZ', '', null, undefined])('never falls back to US for %s', country => {
    expect(supportsPlaid(country)).toBe(false);
    expect(() => bankCountryForLink(country)).toThrow();
  });
});
