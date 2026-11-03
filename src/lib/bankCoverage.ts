import { t } from './i18n';

// Shared coverage from the import flow. A country is not a bank guarantee.
export const PLAID_COUNTRY_CODES = [
  'US', 'CA', 'GB', 'AT', 'BE', 'DK', 'EE', 'FI', 'FR', 'DE', 'IE',
  'IT', 'LV', 'LT', 'NL', 'NO', 'PL', 'PT', 'ES', 'SE',
] as const;

const aliases: Record<string, string> = {
  USA: 'US', 'UNITED STATES': 'US', 'UNITED STATES OF AMERICA': 'US',
  CAN: 'CA', CANADA: 'CA', GBR: 'GB', UK: 'GB', 'UNITED KINGDOM': 'GB',
  AUSTRIA: 'AT', BELGIUM: 'BE', DENMARK: 'DK', ESTONIA: 'EE', FINLAND: 'FI',
  FRANCE: 'FR', GERMANY: 'DE', IRELAND: 'IE', ITALY: 'IT', LATVIA: 'LV',
  LITHUANIA: 'LT', NETHERLANDS: 'NL', NORWAY: 'NO', POLAND: 'PL',
  PORTUGAL: 'PT', SPAIN: 'ES', SWEDEN: 'SE',
  'GREAT BRITAIN': 'GB', ENGLAND: 'GB', SCOTLAND: 'GB', WALES: 'GB',
  'NORTHERN IRELAND': 'GB', HOLLAND: 'NL',
};

export function normalizeBankCountry(country?: string | null): string {
  const value = (country || '').trim().toUpperCase();
  return aliases[value] || value;
}

export function supportsPlaid(country?: string | null): boolean {
  return (PLAID_COUNTRY_CODES as readonly string[]).includes(normalizeBankCountry(country));
}

export function bankCountryForLink(country?: string | null): string {
  const normalized = normalizeBankCountry(country);
  if (!supportsPlaid(normalized)) {
    throw new Error(t(normalized ? 'countryBankUnavailableError' : 'countryBankRequiredError'));
  }
  return normalized;
}
