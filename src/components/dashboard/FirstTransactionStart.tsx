'use client';

import Link from 'next/link';
import { Landmark, Upload, Plus } from 'lucide-react';
import { supportsPlaid } from '../../lib/bankCoverage';
import { useI18n } from '../../lib/i18n';
import { trackEvent } from '../../lib/analytics';

export function FirstTransactionStart({ country }: { country?: string }) {
  const { t } = useI18n();
  const bankSupported = supportsPlaid(country);
  const choose = (route: string) => trackEvent('activation_route_selected', {
    route, bank_supported: bankSupported, source: 'dashboard_first_transaction',
  });
  return <section aria-label={t('countrySetupHeading')} className="mb-6 border-y border-border py-5">
    <h2 className="font-semibold text-lg">{t('countrySetupHeading')}</h2>
    <p className="text-sm text-muted-foreground mt-1 mb-4">{t(bankSupported ? 'countrySetupSupportedIntro' : 'countrySetupManualIntro')}</p>
    <div className="flex flex-wrap gap-3">
      {bankSupported && <Link onClick={() => choose('bank')} href="/dashboard/import" className="inline-flex items-center gap-2 rounded-md border border-border px-4 py-2 text-sm"><Landmark size={16}/>{t('dashSetupConnectBank')}</Link>}
      <Link onClick={() => choose('statement')} href="/dashboard/import#statement-import" className="inline-flex items-center gap-2 rounded-md border border-border px-4 py-2 text-sm"><Upload size={16}/>{t('countryStatementImportAction')}</Link>
      <Link onClick={() => choose('manual')} href="/dashboard/transactions?add=1" className="inline-flex items-center gap-2 rounded-md bg-primary text-primary-foreground px-4 py-2 text-sm"><Plus size={16}/>{t('countryManualTransactionAction')}</Link>
    </div>
  </section>;
}
