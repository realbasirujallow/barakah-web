'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlaidLink } from 'react-plaid-link';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../lib/api';
import {
  trackPaywallViewed,
  trackSetupComplete,
  trackSetupSkipped,
  trackUpgradeStarted,
  trackFirstAccountLink,
  trackOnce,
  trackTrialStarted,
} from '../../lib/analytics';
import { DEFAULT_ONBOARDING_TRIAL_DAYS } from '../../lib/trial';
import {
  clearPendingPlaidLinkToken,
  getPlaidUiErrorMessage,
  savePendingPlaidLinkToken,
} from '../../lib/plaid';
import { PRICING } from '../../lib/pricing';
import { isSetupComplete, markGuidedSetupComplete } from '../../lib/setup';
import { hasPaidSyncAccess } from '../../lib/subscription';
import { validateStripeUrl } from '../../lib/validateUrl';
import { useI18n } from '../../lib/i18n';
import { bankCountryForLink, normalizeBankCountry, PLAID_COUNTRY_CODES, supportsPlaid } from '../../lib/bankCoverage';
import { useCurrency } from '../../lib/useCurrency';

type BillingCycle = 'monthly' | 'yearly';

interface SubscriptionStatus {
  plan: 'free' | 'plus' | 'family';
  status: string;
  hasSubscription: boolean;
}

interface PlaidAccount {
  id: number;
  institutionName: string;
  accountName: string;
  accountMask: string;
  accountType: string;
  accountSubtype?: string;
  accountRole?: string;
  currentBalance: number | null;
  availableBalance: number | null;
  currencyCode: string;
  lastSyncedAt: number | null;
}

// 2026-05-19 (audit Bug #20): STEP_LABELS removed — replaced by the locale-
// aware stepLabelsI18n local in SetupPageInner, fed by t('setupStep1..3').

function formatPlaidBalance(value: number | null | undefined, currencyCode = 'USD') {
  if (value == null || Number.isNaN(Number(value))) return null;
  // Round 24: undefined locale → browser default. Matches the R23
  // useCurrency + NotificationBell / dashboard layout pattern.
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currencyCode || 'USD',
    }).format(value);
  } catch {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: 'USD',
    }).format(value);
  }
}

// Titles/descriptions are i18n keys (resolved via t() in render) so the
// "choose your destination" step localizes for ar/ur/fr (QA 2026-06-05 LOC-2).
const focusOptions = [
  { titleKey: 'setupFocusDashboardTitle', descKey: 'setupFocusDashboardDesc', href: '/dashboard', icon: '🏠' },
  { titleKey: 'setupFocusImportTitle', descKey: 'setupFocusImportDesc', href: '/dashboard/import', icon: '🏦' },
  { titleKey: 'setupFocusZakatTitle', descKey: 'setupFocusZakatDesc', href: '/dashboard/zakat', icon: '🕌' },
  { titleKey: 'setupFocusBudgetTitle', descKey: 'setupFocusBudgetDesc', href: '/dashboard/budget', icon: '📊' },
  { titleKey: 'setupFocusDebtsTitle', descKey: 'setupFocusDebtsDesc', href: '/dashboard/debts', icon: '💳' },
];

function SetupPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, isLoading, refreshPlan } = useAuth();
  const { currency } = useCurrency();
  const [selectedBankCountry, setSelectedBankCountry] = useState('');
  const country = selectedBankCountry || (user?.country || '').trim();
  const plaidAvailable = supportsPlaid(country);
  // 2026-05-19 (audit Bug #20): wire wizard chrome to locale-aware strings.
  const { t, tFmt } = useI18n();
  const stepLabelsI18n = [t('setupStep1'), t('setupStep2'), t('setupStep3')] as const;

  // Connect is step 0, including ?step=connect and checkout returns.
  // A checkout query alone never grants access; subscriptionStatus does.
  const initialStep = 0;

  const [step, setStep] = useState(initialStep);
  const [billing, setBilling] = useState<BillingCycle>('monthly');
  const [error, setError] = useState('');
  // Round 18: banner starts empty; the "Your plan is active" success
  // banner is only set AFTER we confirm via the real subscriptionStatus
  // call (see loadSubscriptionStatus effect below). Previously the
  // banner was shown purely on `?checkout=success` which any attacker
  // could craft — spoofing "your plan is active" on a still-free user.
  const [banner, setBanner] = useState(() => {
    const checkout = searchParams.get('checkout');
    if (checkout === 'canceled') {
      return 'Checkout was canceled. You can continue with Free or try upgrading again anytime.';
    }
    return '';
  });
  const [status, setStatus] = useState<SubscriptionStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [planLoading, setPlanLoading] = useState<'plus' | 'family' | null>(null);
  const [plaidAccounts, setPlaidAccounts] = useState<PlaidAccount[]>([]);
  const [plaidLinkToken, setPlaidLinkToken] = useState<string | null>(null);
  const [plaidLoading, setPlaidLoading] = useState(false);
  const [plaidMessage, setPlaidMessage] = useState('');

  const loadSubscriptionStatus = useCallback(async () => {
    try {
      const data = await api.subscriptionStatus();
      setStatus(data as SubscriptionStatus);
      // Round 18: only NOW show the "plan is active" success banner,
      // after the backend confirms subscription is real. This prevents
      // `?checkout=success` URL spoofing from falsely telling a free
      // user they've upgraded.
      //
      // Round 20: read searchParams directly inside the success handler
      // rather than including it as a useCallback dep. Prior code
      // re-created the callback (and re-fired the API call) every time
      // searchParams changed — including the router.replace that strips
      // the ?checkout=success param. Reading non-reactively here keeps
      // the callback stable across URL mutations.
      const typed = data as SubscriptionStatus;
      const currentCheckout = typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('checkout')
        : null;
      if (currentCheckout === 'success' && typed?.status === 'active') {
        setBanner(t('setupBannerPlanActive'));
      }
    } catch {
      setStatus({ plan: 'free', status: 'inactive', hasSubscription: false });
      // Round 20: clear a stale success banner on load failure so users
      // aren't misled into thinking their plan is active while the
      // status fetch is broken.
      setBanner('');
    } finally {
      setStatusLoading(false);
    }
    // searchParams intentionally NOT in deps — see comment above.
     
  }, [t]);

  // Round 21: shared mountedRef so both loadSubscriptionStatus and
  // loadPlaidAccounts can bail out after unmount without spamming
  // setState warnings or leaking setPlaidAccounts calls into React's
  // dev-mode warning bucket.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const loadPlaidAccounts = useCallback(async () => {
    try {
      const data = await api.plaidGetAccounts();
      if (!mountedRef.current) return;
      setPlaidAccounts((data?.accounts || []) as PlaidAccount[]);
    } catch {
      if (!mountedRef.current) return;
      setPlaidAccounts([]);
    }
  }, []);

  useEffect(() => {
    if (isLoading) return;
    if (!user) {
      router.replace('/login');
      return;
    }
    // Round 23: prefer server-side `setupCompletedAt`; falls back to
    // the legacy per-device localStorage flag for pre-migration accounts.
    if (isSetupComplete(user.id, user.setupCompletedAt)) {
      router.replace('/dashboard');
      return;
    }
    loadSubscriptionStatus();
    loadPlaidAccounts();
  }, [isLoading, loadPlaidAccounts, loadSubscriptionStatus, router, user]);

  // Fire paywall_viewed when user lands on the plan-selection step.
  // Only fire once per step entry — the useEffect dependency on `step`
  // will rerun when the user moves between steps.
  useEffect(() => {
    if (step !== 1) return;
    try { trackPaywallViewed('setup_wizard'); } catch { /* GA4 unavailable */ }
  }, [step]);

  const onPlaidSuccess = useCallback(async (publicToken: string, metadata: { institution: { name: string } | null }) => {
    try {
      const result = await api.plaidExchangeToken(publicToken, metadata?.institution?.name);
      clearPendingPlaidLinkToken();
      setPlaidLinkToken(null);
      setPlaidLoading(false);
      // First-ever bank link is a top-of-funnel activation milestone. Fire
      // the GA4 event once per browser so paid-acquisition attribution can
      // join "Facebook ad → signup → first bank link" properly. Subsequent
      // links on the same browser are silent (trackOnce).
      try {
        trackOnce('first_account_link', () =>
          trackFirstAccountLink(metadata?.institution?.name || 'unknown'));
      } catch { /* GA4 unavailable */ }
      const imported = Number(result?.transactionsImported || 0);
      setPlaidMessage(
        imported > 0
          ? `Accounts connected and ${imported} transaction(s) imported. You can review them below or continue to your setup focus.`
          : 'Accounts connected successfully. Balances now appear in Assets or Debts, and you can review them below.',
      );
      await loadPlaidAccounts();
    } catch (err) {
      clearPendingPlaidLinkToken();
      setPlaidLinkToken(null);
      setPlaidLoading(false);
      setError(getPlaidUiErrorMessage(err, 'exchange'));
    }
  }, [loadPlaidAccounts]);

  const onPlaidExit = useCallback((exitError: { display_message?: string | null } | null) => {
    clearPendingPlaidLinkToken();
    setPlaidLinkToken(null);
    setPlaidLoading(false);
    if (exitError?.display_message) {
      setError(exitError.display_message);
    } else if (exitError) {
      setError(getPlaidUiErrorMessage(exitError, 'start'));
    }
  }, []);

  const { open, ready } = usePlaidLink({
    token: plaidLinkToken ?? '',
    onSuccess: onPlaidSuccess,
    onExit: onPlaidExit,
  });

  useEffect(() => {
    if (!plaidLinkToken || !ready) return;
    open();
  }, [open, plaidLinkToken, ready]);

  const currentPlan = status?.plan || user?.plan || 'free';
  const plaidAccess = hasPaidSyncAccess(status);

  const handlePlanChoice = async (plan: 'free' | 'plus' | 'family') => {
    if (plan === 'free') {
      setStep(2);
      return;
    }

    if (currentPlan === plan || (currentPlan === 'family' && plan === 'plus')) {
      setBanner(tFmt('setupBannerAlreadyOnFmt', [currentPlan === 'family' ? 'Barakah Family' : 'Barakah Plus']));
      setStep(1);
      return;
    }

    setPlanLoading(plan);
    setError('');
    // Fire upgrade_started on click intent (before Stripe redirect).
    // The final 'purchase' GA4 event only fires after Stripe confirms,
    // so this click→checkout drop-off is essential for funnel analysis.
    try { trackUpgradeStarted(plan, billing, 'setup_wizard'); } catch { /* GA4 unavailable */ }
    try {
      const result = await api.upgradeSubscription(plan, billing, {
        successPath: '/setup?checkout=success&step=connect',
        cancelPath: '/setup?checkout=canceled',
      });

      if (result?.url) {
        if (!validateStripeUrl(result.url as string)) {
          throw new Error('Invalid Stripe URL returned from checkout.');
        }
        window.location.href = result.url as string;
        return;
      }

      if (result?.success) {
        await refreshPlan();
        await loadSubscriptionStatus();
        setBanner(tFmt('setupBannerNowOnFmt', [plan === 'family' ? 'Barakah Family' : 'Barakah Plus']));
        setStep(1);
        return;
      }

      throw new Error('We could not update your plan. Please try again.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not update your plan.');
    } finally {
      setPlanLoading(null);
    }
  };

  const handlePlaidConnect = async () => {
    if (!plaidAccess) {
      setError('Plaid bank sync is available on Plus and Family. Upgrade to connect accounts.');
      return;
    }
    clearPendingPlaidLinkToken();
    setPlaidLinkToken(null);
    setPlaidLoading(true);
    setError('');
    setPlaidMessage('');
    try {
      // 2026-05-13 (EU Plaid fix): defensive same prompt as
      // /dashboard/import — setup flow already collects country during
      // onboarding, but if a legacy account got to /setup without it
      // we still need a country hint to avoid the silent US fallback.
      let countryHint: string | undefined;
      const storedCountry = country.toUpperCase();
      if (!storedCountry) {
        const supported = PLAID_COUNTRY_CODES.join(', ');
        const answer = window.prompt(
          tFmt('importCountryPromptFmt', [supported]),
          '',
        );
        if (answer === null) {
          setPlaidLoading(false);
          return;
        }
        const cleaned = answer.trim().toUpperCase();
        if (!/^[A-Z]{2}$/.test(cleaned)) {
          setError(t('importInvalidCountry'));
          setPlaidLoading(false);
          return;
        }
        countryHint = cleaned;
      }
      const data = await api.plaidCreateLinkToken(bankCountryForLink(countryHint || storedCountry));
      if (data?.linkToken) {
        savePendingPlaidLinkToken(data.linkToken as string);
        setPlaidLinkToken(data.linkToken as string);
      } else {
        throw new Error("We couldn't start secure bank linking right now. Please try again in a few minutes.");
      }
    } catch (err) {
      clearPendingPlaidLinkToken();
      setPlaidLinkToken(null);
      setError(getPlaidUiErrorMessage(err, 'start'));
    } finally {
      setPlaidLoading(false);
    }
  };

  const chooseBankCountry = () => {
    const answer = window.prompt(tFmt('importCountryPromptFmt', [PLAID_COUNTRY_CODES.join(', ')]), '');
    if (answer === null) return;
    const cleaned = normalizeBankCountry(answer);
    if (!/^[A-Z]{2}$/.test(cleaned)) {
      setError(t('importInvalidCountry'));
      return;
    }
    setError('');
    setSelectedBankCountry(cleaned);
  };

  const finishSetup = async (href: string, options?: { skipped?: boolean; skipFromStep?: string }) => {
    if (!user) return;
    try {
      await api.lifecycleTrackEvent(options?.skipped ? 'setup_skipped' : 'setup_completed', {
        destination: href,
        plan: currentPlan,
        linkedAccounts: plaidAccounts.length,
        skipped: options?.skipped ?? false,
      }, 'web_setup');
    } catch {
      // Local completion still keeps the user moving if the tracking call fails.
    }
    // Client-side GA4 events — pair with backend SETUP_COMPLETED.
    try {
      if (options?.skipped) {
        trackSetupSkipped(options.skipFromStep ?? 'unknown');
      } else {
        trackSetupComplete(currentPlan);
      }
    } catch { /* GA4 unavailable */ }
    try {
      const result = await api.markSetupComplete({ skipped: options?.skipped ?? false });
      markGuidedSetupComplete(user.id);
      if (result.trialGranted) {
        trackOnce('trial_started', () =>
          trackTrialStarted(result.plan ?? 'family', DEFAULT_ONBOARDING_TRIAL_DAYS));
      }
      await refreshPlan();
    } catch {
      setError("We couldn't finish setup right now. Please try again so your trial starts correctly.");
      return;
    }
    router.replace(href);
  };

  const planCards = useMemo(() => [
    {
      id: 'free' as const,
      title: t('setupPlanFreeTitle'),
      price: '$0',
      period: 'forever',
      badge: currentPlan === 'free' ? t('setupPlanBadgeCurrent') : null,
      description: t('setupPlanFreeDesc'),
      features: [
        t('setupPlanFreeFeat1'),
        t('setupPlanFreeFeat2'),
        t('setupPlanFreeFeat3'),
      ],
      cta: t('setupPlanFreeCta'),
      ctaStyle: 'border border-green-200 text-[#1B5E20] bg-white hover:bg-green-50',
    },
    {
      id: 'plus' as const,
      title: 'Barakah Plus',
      price: billing === 'yearly' ? PRICING.plus.yearly : PRICING.plus.monthly,
      period: billing === 'yearly' ? PRICING.plus.yearlyPeriod : PRICING.plus.monthlyPeriod,
      badge: currentPlan === 'plus' ? t('setupPlanBadgeCurrent') : t('setupPlanBadgePopular'),
      description: t('setupPlanPlusDesc'),
      features: [
        t('setupPlanPlusFeat1'),
        t('setupPlanPlusFeat2'),
        t('setupPlanPlusFeat3'),
      ],
      cta: currentPlan === 'plus' || currentPlan === 'family' ? t('setupPlanPlusCtaContinue') : t('setupPlanPlusCtaUpgrade'),
      ctaStyle: 'bg-[#1B5E20] text-white hover:bg-[#2E7D32]',
    },
    {
      id: 'family' as const,
      title: 'Barakah Family',
      price: billing === 'yearly' ? PRICING.family.yearly : PRICING.family.monthly,
      period: billing === 'yearly' ? PRICING.family.yearlyPeriod : PRICING.family.monthlyPeriod,
      badge: currentPlan === 'family' ? t('setupPlanBadgeCurrent') : t('setupPlanBadgeHouseholds'),
      description: t('setupPlanFamilyDesc'),
      features: [
        t('setupPlanFamilyFeat1'),
        t('setupPlanFamilyFeat2'),
        t('setupPlanFamilyFeat3'),
      ],
      cta: currentPlan === 'family' ? t('setupPlanFamilyCtaContinue') : t('setupPlanFamilyCtaUpgrade'),
      ctaStyle: 'bg-blue-600 text-white hover:bg-blue-700',
    },
  ], [billing, currentPlan, t]);

  if (isLoading || !user) {
    return (
      <div className="min-h-screen bg-[#F7FAF7] flex items-center justify-center text-[#1B5E20]">
        Preparing your setup...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7FAF7]">
      <div className="max-w-6xl mx-auto px-6 py-10">
        <div className="flex items-center justify-between mb-8">
          <Link href="/" className="text-2xl font-bold text-[#1B5E20]">
            🌙 Barakah
          </Link>
          <button
            onClick={() => finishSetup('/dashboard', { skipped: true, skipFromStep: `step_${step}` })}
            className="text-sm font-medium text-gray-500 hover:text-[#1B5E20]"
          >
            {t('setupBack')}
          </button>
        </div>

        <div className="bg-white border border-green-100 rounded-[32px] shadow-sm overflow-hidden">
          <div className="bg-gradient-to-r from-[#1B5E20] via-[#2E7D32] to-[#3C9B55] text-white px-8 py-10">
            <div className="max-w-3xl">
              <p className="text-sm uppercase tracking-[0.25em] text-green-100 mb-3">{t('setupGuidedEyebrow')}</p>
              <h1 className="text-4xl font-bold leading-tight">{t('setupTitle')}</h1>
              <p className="text-green-100 mt-4 max-w-2xl">
                {t('setupIntro')}
              </p>
            </div>
            <div className="grid sm:grid-cols-3 gap-3 mt-8">
              {stepLabelsI18n.map((label, index) => {
                const active = index === step;
                const completed = index < step;
                return (
                  <div
                    key={label}
                    className={`rounded-2xl px-4 py-4 border ${
                      active
                        ? 'bg-white text-[#1B5E20] border-white'
                        : completed
                          ? 'bg-white/15 border-white/20 text-white'
                          : 'bg-black/10 border-white/10 text-green-100'
                    }`}
                  >
                    <p className="text-xs uppercase tracking-wide opacity-80">{t('setupStepLabel')} {index + 1}</p>
                    <p className="font-semibold mt-1">{label}</p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="px-8 py-8">
            {banner && (
              <div className="mb-6 rounded-2xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
                {banner}
              </div>
            )}

            {error && (
              <div className="mb-6 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                {error}
              </div>
            )}

            {step === 1 && ( /* Plan selection — now step 1 */
              <div className="space-y-8">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-[#1B5E20]">{t('setupPlanChooseLabel')}</p>
                    <h2 className="text-3xl font-bold text-gray-900 mt-1">{t('setupPlanStartHeadline')}</h2>
                    <p className="text-gray-600 mt-3 max-w-2xl">
                      {t('setupPlanWhyBody')}
                    </p>
                  </div>

                  <div className="inline-flex items-center gap-3 bg-[#F7FAF7] rounded-full px-4 py-2 border border-green-100">
                    <span className={`text-sm font-medium ${billing === 'monthly' ? 'text-[#1B5E20]' : 'text-gray-400'}`}>{t('setupBillingMonthly')}</span>
                    <button
                      onClick={() => setBilling(prev => prev === 'monthly' ? 'yearly' : 'monthly')}
                      className={`relative h-7 w-14 rounded-full transition-colors ${billing === 'yearly' ? 'bg-[#1B5E20]' : 'bg-gray-300'}`}
                    >
                      <span className={`absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform ${billing === 'yearly' ? 'translate-x-7' : ''}`} />
                    </button>
                    <span className={`text-sm font-medium ${billing === 'yearly' ? 'text-[#1B5E20]' : 'text-gray-400'}`}>{t('setupBillingYearly')}</span>
                  </div>
                </div>

                <div className="grid gap-5 lg:grid-cols-3">
                  {planCards.map(plan => (
                    <div
                      key={plan.id}
                      className={`rounded-3xl border p-6 flex flex-col ${
                        plan.id === currentPlan
                          ? 'border-[#1B5E20] shadow-lg shadow-green-100'
                          : 'border-gray-200'
                      }`}
                    >
                      {plan.badge && (
                        <div className="mb-4">
                          <span className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${
                            plan.id === 'family'
                              ? 'bg-blue-100 text-blue-700'
                              : 'bg-green-100 text-[#1B5E20]'
                          }`}>
                            {plan.badge}
                          </span>
                        </div>
                      )}
                      <h3 className="text-xl font-bold text-gray-900">{plan.title}</h3>
                      <div className="mt-3 flex items-end gap-2">
                        <span className="text-4xl font-extrabold text-[#1B5E20]">{plan.price}</span>
                        <span className="text-gray-400 pb-1">{plan.period}</span>
                      </div>
                      <p className="mt-4 text-sm leading-6 text-gray-600">{plan.description}</p>
                      <ul className="space-y-3 mt-6 flex-1">
                        {plan.features.map(feature => (
                          <li key={feature} className="flex items-start gap-3 text-sm text-gray-700">
                            <span className="mt-0.5 text-[#1B5E20] font-bold">✓</span>
                            <span>{feature}</span>
                          </li>
                        ))}
                      </ul>
                      <button
                        onClick={() => handlePlanChoice(plan.id)}
                        disabled={planLoading === plan.id || statusLoading}
                        className={`mt-8 rounded-2xl px-4 py-3 text-sm font-semibold transition ${plan.ctaStyle} disabled:opacity-50`}
                      >
                        {planLoading === plan.id
                          ? 'Preparing checkout...'
                          : plan.cta}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {step === 0 && ( /* Connect accounts — first step */
              <div className="grid gap-8 lg:grid-cols-[1.15fr_0.85fr]">
                <div className="rounded-3xl border border-green-100 bg-[#F9FCF9] p-6">
                  <p className="text-sm font-semibold text-[#1B5E20]">{t('setupStep1')}</p>
                  <h2 className="text-3xl font-bold text-gray-900 mt-1">{plaidAvailable ? t('setupConnectHeading') : t('countrySetupHeading')}</h2>
                  <p className="text-gray-600 mt-3 max-w-xl">
                    {t(plaidAvailable ? 'countrySetupSupportedIntro' : 'countrySetupManualIntro')}
                  </p>
                  {country && !plaidAvailable && (
                    <div className="mt-5 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
                      <p className="font-semibold">{t('countryStatementStartTitle')}</p>
                      <p className="mt-1">{t('countryStatementUnavailableBody')}</p>
                      <button type="button" onClick={chooseBankCountry} className="mt-3 underline">{t('countryChooseAction')}</button>
                      {String(user.country).toUpperCase() === 'IN' && <p className="mt-1">{t('countryIndiaStatementHint')}</p>}
                    </div>
                  )}

                  {(plaidAvailable || !country) && <div className="grid gap-3 sm:grid-cols-3 mt-6">
                    <div className="rounded-2xl bg-white border border-green-100 px-4 py-4">
                      <p className="text-sm font-semibold text-gray-900">{t('setupReadOnly')}</p>
                      <p className="text-xs text-gray-500 mt-1">{t('setupReadOnlyBody')}</p>
                    </div>
                    <div className="rounded-2xl bg-white border border-green-100 px-4 py-4">
                      <p className="text-sm font-semibold text-gray-900">{t('setupPoweredByPlaid')}</p>
                      <p className="text-xs text-gray-500 mt-1">{t('setupPoweredByPlaidBody')}</p>
                    </div>
                    <div className="rounded-2xl bg-white border border-green-100 px-4 py-4">
                      <p className="text-sm font-semibold text-gray-900">{t('setupFlexibleLater')}</p>
                      <p className="text-xs text-gray-500 mt-1">{t('setupFlexibleLaterBody')}</p>
                    </div>
                  </div>}

                  {plaidMessage && (
                    <div className="mt-6 rounded-2xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
                      {plaidMessage}
                    </div>
                  )}

                  <div className="mt-6 flex flex-wrap gap-3">
                    {(plaidAvailable || !country) && (statusLoading ? (
                      <button
                        disabled
                        className="rounded-2xl bg-gray-200 px-5 py-3 text-sm font-semibold text-gray-500 cursor-not-allowed"
                      >
                        Checking access...
                      </button>
                    ) : plaidAccess ? (
                      <button
                        onClick={handlePlaidConnect}
                        disabled={plaidLoading}
                        className="rounded-2xl bg-[#1B5E20] px-5 py-3 text-sm font-semibold text-white hover:bg-[#2E7D32] disabled:opacity-50"
                      >
                        {plaidLoading ? t('setupOpeningPlaid') : t('setupConnectPlaid')}
                      </button>
                    ) : !country ? (
                      <button type="button" onClick={chooseBankCountry} className="rounded-2xl border border-[#1B5E20] px-5 py-3 text-sm font-semibold text-[#1B5E20] hover:bg-green-50">
                        {t('countryChooseAction')}
                      </button>
                    ) : (
                      <button
                        onClick={() => setStep(1)}
                        className="rounded-2xl border border-[#1B5E20] px-5 py-3 text-sm font-semibold text-[#1B5E20] hover:bg-green-50"
                      >
                        {t('setupUpgradeToConnect')}
                      </button>
                    ))}
                    <button
                      onClick={() => setStep(2)}
                      className="rounded-2xl border border-gray-200 px-5 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50"
                    >
                      {plaidAccounts.length > 0 ? t('setupContinueLinked') : t('setupSkipForNow')}
                    </button>
                  </div>

                  {plaidAvailable && !statusLoading && !plaidAccess && (
                    <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                      {t('setupBankSyncUpgradeNote')}
                    </div>
                  )}

                  {plaidAvailable && plaidAccess && currentPlan === 'family' && status?.status === 'trialing' && (
                    <div className="mt-6 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
                      {t('setupTrialSyncNote')}
                    </div>
                  )}

                  <div className="mt-6 border-t border-green-100 pt-5">
                    <p className="text-sm font-semibold text-gray-900">{t('setupManualStartTitle')}</p>
                    <p className="mt-1 text-xs leading-5 text-gray-500">{t('setupManualStartDesc')}</p>
                    <p className="mt-2 text-sm text-gray-700">{tFmt('countryTransactionCurrencyFmt', [user.preferredCurrency || currency])} <Link href="/onboarding/locale-confirm" className="underline">{t('countryChangeCurrency')}</Link></p>
                    {!country && <p className="mt-2 text-sm text-gray-600">{t('countryUnknownHelp')}</p>}
                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => finishSetup('/dashboard/import')}
                        className="rounded-xl border border-green-200 bg-[#F7FAF7] px-4 py-3 text-left transition hover:border-[#1B5E20] hover:bg-green-50"
                      >
                        <span className="block text-sm font-semibold text-[#1B5E20]">{t('countryStatementImportTitle')}</span>
                        <span className="mt-1 block text-xs leading-5 text-gray-600">{t('countryStatementFormatsBody')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => finishSetup('/dashboard/transactions?add=1')}
                        className="rounded-xl border border-green-200 bg-[#F7FAF7] px-4 py-3 text-left transition hover:border-[#1B5E20] hover:bg-green-50"
                      >
                        <span className="block text-sm font-semibold text-[#1B5E20]">{t('setupManualTxnTitle')}</span>
                        <span className="mt-1 block text-xs leading-5 text-gray-600">{t('setupManualTxnDesc')}</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="rounded-3xl border border-gray-200 p-6">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-[#1B5E20]">{t('setupConnectionStatus')}</p>
                      <h3 className="text-2xl font-bold text-gray-900 mt-1">
                        {plaidAccounts.length === 0
                          ? t('setupNoAccountsLinked')
                          : `${plaidAccounts.length} account${plaidAccounts.length === 1 ? '' : 's'} linked`}
                      </h3>
                    </div>
                    <span className="text-4xl">🏦</span>
                  </div>

                  <div className="mt-6 space-y-3">
                    {plaidAccounts.length === 0 && (
                      <div className="rounded-2xl bg-[#F7FAF7] border border-dashed border-green-200 px-4 py-5 text-sm text-gray-500">
                        {t('setupNoAccountsBody')}
                      </div>
                    )}

                    {plaidAccounts.map(account => (
                      <div key={account.id} className="rounded-2xl border border-gray-200 px-4 py-4">
                        <p className="font-semibold text-gray-900">{account.accountName}</p>
                        <p className="text-sm text-gray-500 mt-1">
                          {account.institutionName} • {account.accountType}{account.accountSubtype ? `/${account.accountSubtype}` : ''}
                          {account.accountMask ? ` •••• ${account.accountMask}` : ''}
                        </p>
                        {account.accountRole && (
                          <p className="text-xs text-emerald-700 mt-1 font-medium capitalize">
                            Shows up as a linked {account.accountRole === 'debt' ? 'debt' : 'asset'} in Barakah
                          </p>
                        )}
                        <p className="text-sm font-semibold text-gray-900 mt-2">
                          Current balance {formatPlaidBalance(account.currentBalance, account.currencyCode) ?? 'Unavailable'}
                        </p>
                        {account.availableBalance != null && (
                          <p className="text-xs text-gray-500 mt-1">
                            Available {formatPlaidBalance(account.availableBalance, account.currencyCode)}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>

                  <p className="mt-6 text-xs leading-6 text-gray-500">
                    {t('setupImportLater')}
                  </p>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-6">
                <div className="max-w-3xl">
                  <p className="text-sm font-semibold text-[#1B5E20]">{t('setupChooseDestinationLabel')}</p>
                  <h2 className="text-3xl font-bold text-gray-900 mt-1">{t('setupWhereFirst')}</h2>
                  <p className="text-gray-600 mt-3">
                    {t('setupPickArea')}
                  </p>
                </div>

                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {focusOptions.map(option => (
                    <button
                      key={option.href}
                      onClick={() => finishSetup(option.href)}
                      className="rounded-3xl border border-gray-200 bg-white p-6 text-left hover:border-[#1B5E20] hover:shadow-lg hover:shadow-green-100 transition"
                    >
                      <div className="text-3xl">{option.icon}</div>
                      <h3 className="mt-4 text-xl font-bold text-gray-900">{t(option.titleKey)}</h3>
                      <p className="mt-3 text-sm leading-6 text-gray-600">{t(option.descKey)}</p>
                      <span className="mt-6 inline-flex text-sm font-semibold text-[#1B5E20]">
                        {t('setupOpenThisNext')} →
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function SetupPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F5F9F5] animate-pulse" />}>
      <SetupPageInner />
    </Suspense>
  );
}
