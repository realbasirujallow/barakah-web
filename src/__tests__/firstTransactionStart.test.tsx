import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FirstTransactionStart } from '../components/dashboard/FirstTransactionStart';
const track = vi.hoisted(() => vi.fn());
vi.mock('../lib/i18n', () => ({useI18n: () => ({t: (key: string) => key}), t: (key: string) => key}));
vi.mock('../lib/analytics', () => ({trackEvent: track}));
afterEach(() => { cleanup(); track.mockClear(); });
describe('first transaction routes', () => {
  it('offers bank connection only in a supported country', () => {
    render(<FirstTransactionStart country="US"/>);
    expect(screen.getByRole('link', {name:'dashSetupConnectBank'}).getAttribute('href')).toBe('/dashboard/import');
  });
  for (const country of ['IN', 'NG', undefined]) it(`offers useful manual routes for ${country}`, () => {
    render(<FirstTransactionStart country={country}/>);
    expect(screen.queryByRole('link', {name:'dashSetupConnectBank'})).toBeNull();
    const manual = screen.getByRole('link', {name:'countryManualTransactionAction'});
    expect(manual.getAttribute('href')).toBe('/dashboard/transactions?add=1');
    fireEvent.click(manual);
    expect(track).toHaveBeenCalledWith('activation_route_selected', {route:'manual', bank_supported:false, source:'dashboard_first_transaction'});
    expect(screen.getByRole('link', {name:'countryStatementImportAction'}).getAttribute('href')).toContain('#statement-import');
  });
});
