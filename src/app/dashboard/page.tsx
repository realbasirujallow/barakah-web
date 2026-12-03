'use client';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { trackDemoDataLoaded } from '../../lib/analytics';
import { useCurrency } from '../../lib/useCurrency';
// 2026-06-11 (i18n bug cluster): tStandalone/tFmtStandalone are the non-hook
// translate functions for module-level helpers (timeAgo, categoryLabel) —
// same pattern as transactions/page.tsx. Components re-render on locale
// change via useI18n, so render-path calls resolve the live locale.
import { useI18n, getLocale, t as tStandalone, tFmt as tFmtStandalone } from '../../lib/i18n';
import { formatHijriLocalized } from '../../lib/format';
import { useToast } from '../../lib/toast';
import { useAuth } from '../../context/AuthContext';
import Link from 'next/link';
import OnboardingWizard from '../../components/OnboardingWizard';
import ReferralPromptModal, { isReferralPromptEligible, useReferralPrompt } from '../../components/ReferralPromptModal';
import { TransactionUsageMeter } from '../../components/TransactionUsageMeter';
import { PRICING } from '../../lib/pricing';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { KpiCard, KpiChange, KpiSkeleton } from '../../components/dashboard/KpiCard';
import { SpendingDrillDown } from '../../components/dashboard/SpendingDrillDown';
import { NetWorthDrilldown } from '../../components/dashboard/NetWorthDrilldown';
import { PeriodPicker, type Period } from '../../components/dashboard/PeriodPicker';
import { GettingStartedChecklist, type GettingStartedItem } from '../../components/dashboard/GettingStartedChecklist';
import { DailyRitual, buildRitualItems } from '../../components/dashboard/DailyRitual';
import { HouseholdPromoBanner, type HouseholdBannerVariant } from '../../components/dashboard/HouseholdPromoBanner';
import { WeeklyRecap } from '../../components/dashboard/WeeklyRecap';
import { TopPriorities } from '../../components/dashboard/TopPriorities';
import { AdviceQueue } from '../../components/dashboard/AdviceQueue';
import { getLastVisit, labelForRoute, type LastVisit } from '../../lib/lastVisit';
import { Coins, ArrowLeftRight, Upload, PieChart, LineChart, type LucideIcon } from 'lucide-react';
import { CategoryIcon } from '../../lib/categoryIcon';
import { Badge } from '../../components/ui/badge';
import HeroLink from '../../components/HeroLink';
import { DailyWorkspace } from '../../components/dashboard/DailyWorkspace';

interface IslamicEvent { name: string; daysAway: number; hijriDate: string; approximateGregorianDate: string; }
interface HijriData { hijriDate: string; hijriMonthName: string; hijriDay?: number; hijriMonth?: number; hijriYear?: number; isRamadan: boolean; upcomingEvents: IslamicEvent[]; }
interface HawlDue { dueCount: number; upcomingCount: number; due: Array<{ assetName: string; zakatAmount: number }>; }
interface AssetTotal { netWorth?: number; netWorthWithLinked?: number; totalWealth?: number; totalWealthWithLinked?: number; zakatDue?: number; zakatRemaining?: number; zakatPaid?: number; zakatFullyPaid?: boolean; zakatEligible?: boolean; currentLunarYear?: number; }
interface PortfolioSummary { totalValue: number; totalGainLoss: number; totalGainLossPct: number; }
interface PortfolioHistorySnapshot { date: string; dayGainLoss: number; dayGainLossPercent: number; }

// Dashboard widget types
interface SpendingWidget { thisMonth: number; lastMonth: number; income: number; changePercent: number; topCategories: Array<{ category: string; amount: number }>; }
interface BudgetCategory { id: number; category: string; monthlyLimit: number; spent: number; remaining: number; percentage: number; overBudget: boolean; color?: string; }
interface BudgetWidget { month: number; year: number; totalBudgeted: number; totalSpent: number; totalRemaining: number; categories: BudgetCategory[]; }
interface MiniTransaction { id: number; description: string; merchantName: string | null; category: string; type: string; amount: number; timestamp: number; importSource: string | null; }
interface RecentTransactionsWidget { transactions: MiniTransaction[]; totalCount: number; }
interface BillItem { id: number; name: string; amount: number; category: string; dueDay: number; frequency: string; paid: boolean; nextDueDate: number; overdue: boolean; dueInDays: number; }
interface UpcomingBillsWidget { bills: BillItem[]; upcomingItems: Array<Record<string, unknown>>; totalMonthlyBills: number; upcomingCount: number; overdueCount: number; }
interface NetWorthHistoryPoint { date: number; netWorth: number; }
interface NetWorthMiniWidget { currentNetWorth: number; totalAssets: number; totalDebts: number; changeAmount: number; changePercent: number; dayChangeAmount?: number; dayChangePercent?: number; history: NetWorthHistoryPoint[]; }
interface InvestmentMover {
  symbol: string;
  name: string;
  currentPrice?: number;
  marketValue?: number;
  gainLossPercent?: number;
  dayChangePercent?: number;
  dayChange?: number;
  hasDayData?: boolean;
}
interface InvestmentsWidget {
  totalValue?: number;
  totalGainLoss?: number;
  totalGainLossPercent?: number;
  dayGainLoss?: number;
  dayGainLossPercent?: number;
  periodGainLoss?: number;
  periodGainLossPercent?: number;
  periodDays?: number;
  periodPreviousDate?: string;
  topMovers?: InvestmentMover[];
  topGainers?: InvestmentMover[];
  topLosers?: InvestmentMover[];
  marketOpen?: boolean;
  dayLabel?: string;
}
interface DashboardWidgets { spending: SpendingWidget | null; budgetOverview: BudgetWidget | null; recentTransactions: RecentTransactionsWidget | null; upcomingBills: UpcomingBillsWidget | null; netWorthMini: NetWorthMiniWidget | null; investments: InvestmentsWidget | null; }

// Safe localStorage helpers
const safeGetItem = (key: string): string | null => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const safeSetItem = (key: string, value: string): void => {
  try { localStorage.setItem(key, value); } catch { /* private browsing or quota exceeded */ }
};

// R37 (2026-04-30): emoji map removed in favour of the centralised
// <CategoryIcon /> Lucide component shipped in Phase 24f. Cross-platform
// consistent rendering, brand-coloured per category, no per-page
// duplication. The two usage sites below import { CategoryIcon }.

function timeAgo(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return tStandalone('halalAgoJustNow');
  if (mins < 60) return tFmtStandalone('halalAgoMinFmt', [mins]);
  const hours = Math.floor(mins / 60);
  if (hours < 24) return tFmtStandalone('halalAgoHrFmt', [hours]);
  const days = Math.floor(hours / 24);
  if (days === 1) return tStandalone('dashYesterday');
  if (days < 7) return tFmtStandalone('halalAgoDayFmt', [days]);
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// Localized display label for a backend category code — same helper the
// transactions page uses (txnCat_* keys); falls back to the prettified raw
// code for categories without a static translation.
function categoryLabel(code: string | null | undefined): string {
  if (!code) return '';
  const key = `txnCat_${code}`;
  const translated = tStandalone(key);
  if (translated !== key) return translated;
  return code.replace(/_/g, ' ');
}

// Bill frequency enum → existing billsFreq* keys; raw value as fallback.
const BILL_FREQ_KEYS: Record<string, string> = {
  weekly: 'billsFreqWeekly',
  monthly: 'billsFreqMonthly',
  quarterly: 'billsFreqQuarterly',
  yearly: 'billsFreqYearly',
  one_time: 'billsFreqOneTime',
  'one-time': 'billsFreqOneTime',
};
function billFrequencyLabel(freq: string | null | undefined): string {
  if (!freq) return '';
  const key = BILL_FREQ_KEYS[freq.toLowerCase()];
  return key ? tStandalone(key) : freq;
}

export default function DashboardPage() {
  const { fmt, locale: dateLocale } = useCurrency();
  // 2026-05-19 Round 8 (audit Bug #20): single useI18n hook below is reused
  // for both the existing greeting i18n AND the dashboard chrome additions.
  const [totals, setTotals] = useState<AssetTotal | null>(null);
  // `loading` gates ONLY the critical KPI row (Net Worth + Zakat), which
  // depends solely on getAssetTotal(). `widgetsLoading` gates the secondary
  // widget-derived cards (spending, budget, movers…). Splitting them lets the
  // headline KPIs paint as soon as the cheap totals call returns instead of
  // waiting on the slowest of ~11 parallel calls. See loadDashboard below.
  const [loading, setLoading] = useState(true);
  const [widgetsLoading, setWidgetsLoading] = useState(true);
  // Round 18: these four flags used to read localStorage inside the
  // useState initializer, which runs on both SSR (where safeGetItem
  // returns null by design) and CSR (where it returns the real value).
  // For returning users the two values differed and React threw a
  // hydration mismatch — plus there was a 1-frame flash of "show
  // onboarding" before the correct value was hydrated. Pattern: start
  // false (SSR-safe), hydrate in a useEffect.
  const [hideNetWorth, setHideNetWorth] = useState(false);
  // 2026-05-03 (Step 6): inline net-worth drilldown — when the user
  // clicks "What changed?" on the Net Worth KPI footer, expand the
  // NetWorthDrilldown panel below the KPI grid showing assets/debts
  // by category + 1-month deltas on the totals.
  const [netWorthDrilldownOpen, setNetWorthDrilldownOpen] = useState(false);
  const [hideZakat, setHideZakat] = useState(false);
  const [hijri, setHijri] = useState<HijriData | null>(null);
  const [hawlDue, setHawlDue] = useState<HawlDue | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  // Phase 2.4 (2026-04-27): controls the spending breakdown <Sheet>.
  // Founder-reported gap — clicking the spending KPI used to be a no-op.
  const [spendingDrillOpen, setSpendingDrillOpen] = useState(false);
  // Phase 6.2 (2026-04-27): KPI-row period selector. Drives the visual
  // window of the sparkline; the underlying widget data is server-side
  // computed from the server-provided trial end. When the backend exposes additional
  // ranges this state becomes the request param. Defaults to "30D"
  // because that's what every Monarch/Rocket-Money user sees first.
  const [kpiPeriod, setKpiPeriod] = useState<Period>('30d');
  // Keep the latest period in a ref so the initial full load fetches widgets
  // for the picker's current value (no re-render race), while the dedicated
  // effect below handles subsequent picker changes by refetching only widgets.
  const periodRef = useRef<Period>(kpiPeriod);
  useEffect(() => { periodRef.current = kpiPeriod; }, [kpiPeriod]);
  // When the Overview period picker changes (after first mount), refetch only
  // the widgets so the Net Worth KPI's change %/sparkline reflect the window.
  const periodDidMount = useRef(false);
  useEffect(() => {
    if (!periodDidMount.current) { periodDidMount.current = true; return; }
    let cancelled = false;
    (async () => {
      try {
        const res = await api.getDashboardWidgets(kpiPeriod) as DashboardWidgets;
        if (!cancelled && res) setWidgets(res);
      } catch { /* keep prior widgets on failure */ }
    })();
    return () => { cancelled = true; };
  }, [kpiPeriod]);
  const [portfolioSummary, setPortfolioSummary] = useState<PortfolioSummary | null>(null);
  const [latestPortfolioSnapshot, setLatestPortfolioSnapshot] = useState<PortfolioHistorySnapshot | null>(null);
  const [widgets, setWidgets] = useState<DashboardWidgets | null>(null);
  const [safeToSpend, setSafeToSpend] = useState<{safeToSpend: number; dailySafeToSpend?: number; totalIncome: number; totalSpent: number; totalBillsDue: number; totalBudgeted: number; daysRemainingInMonth: number} | null>(null);
  const [insights, setInsights] = useState<{type: string; severity: string; title: string; body: string}[]>([]);
  // Phase 12.1: count of transactions awaiting review — feeds DailyRitual.
  const [reviewCount, setReviewCount] = useState(0);
  // 2026-05-02 (Monarch parity): recurring summary + top movers list for
  // the dashboard preview cards. Loaded on mount alongside the existing
  // 9-call Promise.allSettled. Both are non-critical → silently skipped
  // on failure.
  const [recurringSummary, setRecurringSummary] = useState<{ income: number; expense: number; count: number } | null>(null);
  const [topMovers, setTopMovers] = useState<Array<{ symbol: string; name: string; gainLossPct: number; marketValue: number; currentPrice: number }>>([]);
  // Plaid-linked-only fallback: total value of all assets in the "Investments"
  // group from /api/assets/grouped. Populated when getPortfolioSummary is empty.
  const [linkedInvestmentsTotal, setLinkedInvestmentsTotal] = useState<number>(0);
  // Phase 14: last meaningful dashboard visit, hydrated client-side.
  const [lastVisit, setLastVisit] = useState<LastVisit | null>(null);
  useEffect(() => {
    setLastVisit(getLastVisit());
  }, []);
  // Phase 17: household promo banner state. The variant calc lives
  // BELOW useAuth() (since it depends on `user.plan`) — kept here as a
  // hook-section anchor, with the actual derivation farther down.
  const [householdScopeChoice, setHouseholdScopeChoice] = useState<string | null>(null);
  const [householdBannerDismissed, setHouseholdBannerDismissed] = useState(false);
  useEffect(() => {
    setHouseholdScopeChoice(safeGetItem('barakah_onboarding_household_scope'));
    setHouseholdBannerDismissed(safeGetItem('barakah_household_banner_dismissed') === 'true');
  }, []);
  const dismissHouseholdBanner = () => {
    safeSetItem('barakah_household_banner_dismissed', 'true');
    setHouseholdBannerDismissed(true);
  };
  // Phase 12.3 (2026-04-30): collapse the dense widget grid below
  // OVERVIEW behind a single disclosure. Default-closed for users
  // already past onboarding (the new top-of-page = Daily Ritual +
  // OVERVIEW + KPI row is the calm "first answer", and the widget
  // grid expands when the user wants more detail). Persisted so
  // returning power users keep their open state.
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false);
  useEffect(() => {
    setMoreDetailsOpen(safeGetItem('barakah_dashboard_details_open') === 'true');
  }, []);
  const toggleMoreDetails = () => {
    setMoreDetailsOpen(prev => {
      const next = !prev;
      safeSetItem('barakah_dashboard_details_open', String(next));
      return next;
    });
  };
  const { toast } = useToast();
  const { user } = useAuth();
  // 2026-05-12 (QA-2026-05-12, Bug #17): wire useI18n so the time-of-day
  // greeting respects the active locale. The hook subscribes to locale
  // changes via useSyncExternalStore so switching language live re-renders
  // the greeting without a reload.
  // 2026-05-19 Round 8: extended to also pull tFmt for dashboard chrome
  // pluralization ("in N day{s}").
  const { t, tFmt } = useI18n();

  // SUB-002 (2026-05-13): when Stripe checkout is cancelled the user
  // now lands on /dashboard?checkout=canceled instead of a deep billing
  // route. Show a one-shot toast and scrub the param so a refresh
  // doesn't re-fire it.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('checkout') === 'canceled') {
      toast(t('dashCheckoutCanceled'), 'info');
      sp.delete('checkout');
      const qs = sp.toString();
      window.history.replaceState({}, '', `/dashboard${qs ? `?${qs}` : ''}`);
    }
  }, [t, toast]);
  const { show: showReferralPrompt, dismiss: dismissReferralPrompt } = useReferralPrompt();
  const [referralBannerDismissed, setReferralBannerDismissed] = useState(false);

  // Round 18: single post-mount hydration for all localStorage-backed
  // UI state. Running on the client only, so SSR → CSR markup stays
  // stable. Wrapped in setTimeout(0) to satisfy the
  // react-hooks/set-state-in-effect rule (same pattern as the
  // greeting hydration above) — cascading-render concerns are
  // non-issues here since these setters only flip UI chrome.
  useEffect(() => {
    let cancelled = false;
    const id = window.setTimeout(() => {
      if (cancelled) return;
      setHideNetWorth(safeGetItem('hideNetWorth') === 'true');
      setHideZakat(safeGetItem('hideZakatDashboard') === 'true');
      // 2026-06-09 (ONB-WIZARD-7STEPS-STACKED): no longer auto-open.
      // The /setup wizard already collects focus + intent; this 7-step
      // modal wizard was redundant cognitive load. Set the localStorage
      // flag so future re-renders treat the user as onboarded; the
      // wizard JSX stays in place but only renders when something
      // explicitly toggles showOnboarding (e.g. a manual "Tour the app"
      // chip — not yet wired).
      if (!safeGetItem('barakah_onboarded')) {
        try { window.localStorage.setItem('barakah_onboarded', 'true'); } catch { /* SSR */ }
      }
      setShowOnboarding(false);
      setReferralBannerDismissed(safeGetItem('barakah_referral_banner_dismissed') === 'true');
    }, 0);
    return () => { cancelled = true; window.clearTimeout(id); };
  }, []);

  // HIGH BUG FIX (H-6): Reading new Date().getHours() during render causes
  // SSR (where the server's clock picks one bucket) and CSR (where the
  // user's clock may be in a different bucket) to produce different greeting
  // strings, which triggers a hydration mismatch. Start with a neutral
  // greeting and replace it after mount, deferred via setTimeout(0) to keep
  // react-hooks/set-state-in-effect happy (same pattern as layout headerDate).
  // 2026-05-12 (QA-2026-05-12, Bug #17): pull greeting copy from i18n
  // dictionaries. The English literals here used to render even when the
  // user's locale was ar/ur/fr — the keys existed in lib/i18n.ts but the
  // dashboard never called t(). Storing the i18n KEY in state (not the
  // resolved string) so the live locale-change subscription re-renders
  // the greeting when the user toggles language without a reload.
  const [greetingKey, setGreetingKey] = useState<{ key: string; emoji: string }>({ key: 'welcomeBack', emoji: '🌙' });
  useEffect(() => {
    let cancelled = false;
    const id = window.setTimeout(() => {
      if (cancelled) return;
      const h = new Date().getHours();
      // 2026-05-12 overnight QA (UI-002): "Good evening" at midnight reads
      // wrong. Four-bucket scheme — morning (5–11), afternoon (12–16),
      // evening (17–21), late-night (22–4). For the late-night bucket we
      // reuse the already-localized `welcomeBack` key (present in en/ar/
      // ur/fr dictionaries) so we don't need to ship a new `goodNight`
      // translation, and so the copy stays semantically neutral instead of
      // implying "go to sleep" (the literal "Good night" in many of those
      // locales is a farewell, not a greeting).
      if (h >= 5 && h < 12) setGreetingKey({ key: 'goodMorning', emoji: '🌅' });
      else if (h >= 12 && h < 17) setGreetingKey({ key: 'goodAfternoon', emoji: '☀️' });
      else if (h >= 17 && h < 22) setGreetingKey({ key: 'goodEvening', emoji: '🌙' });
      else setGreetingKey({ key: 'welcomeBack', emoji: '🌙' });
    }, 0);
    return () => { cancelled = true; window.clearTimeout(id); };
  }, []);
  const greeting = { text: t(greetingKey.key), emoji: greetingKey.emoji };

  useEffect(() => {
    let cancelled = false;

    const loadDashboard = async () => {
      // PERF (2026-05-29): the Net Worth + Zakat KPI row is the dashboard's
      // headline content and depends ONLY on getAssetTotal() — the cheapest
      // call (~300ms). It used to be one of 11 calls inside a single
      // Promise.allSettled, and `loading` was only released after ALL of them
      // settled, so one slow aggregation (dashboard widgets / portfolio
      // history / insights / recurring / grouped assets) kept the KPIs
      // showing "…" for as long as the SLOWEST call took. Now we await the
      // critical totals on their own and release `loading` immediately, while
      // the secondary widget calls keep loading concurrently and fill in
      // their own cards (gated by `widgetsLoading`).
      const criticalP = api.getAssetTotal();

      // Fire every secondary call NOW so they run in parallel with the
      // critical one — we just don't block first paint on them.
      const restP = Promise.allSettled([
        api.getIslamicCalendarToday(),
        api.getHawlDue(30),
        api.getPortfolioSummary(),
        api.getPortfolioHistory(2),
        api.getDashboardWidgets(periodRef.current),
        api.getSafeToSpend(),
        api.getDashboardInsights(),
        // Phase 12.1 (2026-04-30): cheapest possible review-count fetch
        // (size=1 → totalElements). Powers the "X transactions need
        // review" rung in <DailyRitual>. Same pattern the transactions
        // page already uses for its tab badge.
        api.getReviewQueue(0, 1),
        // 2026-05-02: recurring summary for the new dashboard preview card.
        api.getRecurringOverview().catch(() => null),
        // 2026-05-15: grouped assets — used as a fallback for the
        // Investments card when the user has no manually-tracked portfolio
        // (i.e. all their investments are Plaid-linked into the Assets table).
        api.getGroupedAssets(),
      ]);

      // --- Critical path: release the KPI row as soon as totals land ---
      try {
        const assetValue = await criticalP;
        if (!cancelled) setTotals(assetValue);
      } catch (reason) {
        // Round 17: suppress the red toast when the failure is a 403 /
        // "Plus required" message — that's the expected state for new
        // free-tier users who don't have asset totals in their plan.
        // Previously every fresh free signup saw a jarring "Failed to
        // load dashboard data" banner on their very first dashboard
        // render. The PlanGate component already renders a proper
        // upsell card in-place, so no toast is needed for that case.
        const errMsg = reason instanceof Error
          ? reason.message : String(reason ?? '');
        const isPlanGate = /plus required|403|forbidden|upgrade/i.test(errMsg);
        if (!cancelled && !isPlanGate) {
          toast(t('dashDataLoadError'), 'error');
        }
      }
      if (!cancelled) setLoading(false);

      // --- Secondary path: fill in widget cards as they arrive ---
      const [
        hijriResult, hawlResult, portfolioResult, portfolioHistoryResult,
        widgetResult, safeToSpendResult, insightsResult, reviewQueueResult,
        recurringResult, groupedAssetsResult,
      ] = await restP;

      if (cancelled) return;

      if (hijriResult.status === 'fulfilled') setHijri(hijriResult.value as HijriData);
      if (hawlResult.status === 'fulfilled') setHawlDue(hawlResult.value as typeof hawlDue);
      if (groupedAssetsResult.status === 'fulfilled') {
        const gd = groupedAssetsResult.value as { groups?: Array<{ label: string; total: number | string }> };
        const inv = (gd?.groups ?? []).find(g => g.label === 'Investments');
        setLinkedInvestmentsTotal(Number(inv?.total) || 0);
      }
      if (portfolioResult.status === 'fulfilled') {
        const raw = portfolioResult.value as PortfolioSummary & { overallReturnPercent?: number };
        if ((raw?.totalValue || 0) > 0) {
          // Backend emits `overallReturnPercent` from getPortfolioSummary; older
          // shape used `totalGainLossPct`. Read either so the "all time" % renders.
          setPortfolioSummary({
            totalValue: raw.totalValue,
            totalGainLoss: raw.totalGainLoss,
            totalGainLossPct: Number(raw.totalGainLossPct ?? raw.overallReturnPercent) || 0,
          });
        }
      }
      if (portfolioHistoryResult.status === 'fulfilled') {
        const historyPayload = portfolioHistoryResult.value as { history?: PortfolioHistorySnapshot[] };
        const history = Array.isArray(historyPayload?.history) ? historyPayload.history : [];
        setLatestPortfolioSnapshot(history.length > 0 ? history[history.length - 1] : null);
      }
      if (widgetResult.status === 'fulfilled') {
        setWidgets(widgetResult.value as DashboardWidgets);
      }
      if (safeToSpendResult.status === 'fulfilled') {
        setSafeToSpend(safeToSpendResult.value as typeof safeToSpend);
      }
      if (insightsResult.status === 'fulfilled' && Array.isArray(insightsResult.value?.insights)) {
        setInsights(insightsResult.value.insights);
      }
      if (reviewQueueResult.status === 'fulfilled') {
        const totalElements = (reviewQueueResult.value as { totalElements?: number })?.totalElements ?? 0;
        setReviewCount(totalElements);
      }
      // 2026-05-02: recurring summary — collapse the txs into a single
      // {income, expense, count} record for the dashboard preview card.
      if (recurringResult.status === 'fulfilled' && recurringResult.value) {
        const data = recurringResult.value as {income?: {expected?: number; count?: number}; expenses?: {total?: number; count?: number}; creditCards?: {total?: number; count?: number}};
        setRecurringSummary({income: Number(data.income?.expected ?? 0), expense: Number(data.expenses?.total ?? 0) + Number(data.creditCards?.total ?? 0),
          count: (data.income?.count ?? 0) + (data.expenses?.count ?? 0) + (data.creditCards?.count ?? 0)});
      }
      // Top movers: filter out holdings with stale/missing prices (currentPrice<=0,
      // marketValue<$1, or absurd |pct|>200% — the GTLL 9900% bug). Backend exposes
      // `gainLossPercent` from holdingToMap; older paths sometimes return `gainLossPct`.
      // Read both. Keep them sorted by absolute move so the dashboard can split
      // gainers and losers at render time.
      if (portfolioResult.status === 'fulfilled') {
        const data = portfolioResult.value as { accounts?: Array<{ holdings?: Array<{ symbol: string; name: string; gainLossPercent?: number; gainLossPct?: number; currentPrice?: number; marketValue?: number }> }> };
        const allHoldings: Array<{ symbol: string; name: string; gainLossPct: number; marketValue: number; currentPrice: number }> = [];
        (data?.accounts ?? []).forEach((acc) => {
          (acc.holdings ?? []).forEach((h) => {
            const pct = Number(h.gainLossPercent ?? h.gainLossPct) || 0;
            const price = Number(h.currentPrice) || 0;
            const mv = Number(h.marketValue) || 0;
            if (price <= 0) return;
            if (mv < 1) return;
            if (Math.abs(pct) > 200) return;
            allHoldings.push({ symbol: h.symbol, name: h.name, gainLossPct: pct, marketValue: mv, currentPrice: price });
          });
        });
        // Dedup by symbol — a security held in multiple accounts must appear
        // once in movers (sum its market value across accounts).
        const bySymbol = new Map<string, { symbol: string; name: string; gainLossPct: number; marketValue: number; currentPrice: number }>();
        for (const h of allHoldings) {
          const existing = bySymbol.get(h.symbol);
          if (existing) existing.marketValue += h.marketValue;
          else bySymbol.set(h.symbol, { ...h });
        }
        const deduped = Array.from(bySymbol.values());
        deduped.sort((a, b) => Math.abs(b.gainLossPct) - Math.abs(a.gainLossPct));
        setTopMovers(deduped);
      }
      setWidgetsLoading(false);
    };

    void loadDashboard();
    return () => {
      cancelled = true;
    };
  }, [t, toast]);

  const toggleHideNetWorth = () => {
    const newValue = !hideNetWorth;
    setHideNetWorth(newValue);
    safeSetItem('hideNetWorth', newValue ? 'true' : 'false');
  };

  const toggleHideZakat = () => {
    const newValue = !hideZakat;
    setHideZakat(newValue);
    safeSetItem('hideZakatDashboard', newValue ? 'true' : 'false');
  };

  // Phase 15 (2026-04-30): Quick Actions migrated from emoji to Lucide
  // for consistency with the sidebar (Phase 10) and the rest of the
  // authenticated product. The dead `cards` array (used by the now-
  // removed "Explore Features" grid in Phase 10) is gone — sidebar
  // is the canonical feature index.
  const quickActions: Array<{ href: string; icon: LucideIcon; label: string; desc: string }> = [
    { href: '/dashboard/zakat',        icon: Coins,           label: t('dashCalculateZakat'),    desc: t('dashCalculateZakatDesc') },
    { href: '/dashboard/transactions', icon: ArrowLeftRight,  label: t('dashAddTransaction'),    desc: t('dashAddTransactionDesc') },
    { href: '/dashboard/import',       icon: Upload,          label: t('dashConnectAccounts'),   desc: t('dashConnectAccountsDesc') },
    { href: '/dashboard/budget',       icon: PieChart,        label: t('dashViewBudget'),        desc: t('dashViewBudgetDesc') },
    { href: '/dashboard/forecasting',  icon: LineChart,       label: t('dashOpenForecasting'),   desc: t('dashOpenForecastingDesc') },
  ];

  const hasInvestmentPulse = (portfolioSummary?.totalValue || 0) > 0;
  const dayMove = latestPortfolioSnapshot?.dayGainLoss ?? 0;
  const dayMovePct = latestPortfolioSnapshot?.dayGainLossPercent ?? 0;
  // Prefer the *WithLinked variants so the KPI matches the Net Worth Breakdown
  // card, which sums manual assets + Plaid-linked accounts. The bare `netWorth`
  // field only covers manual assets — for users with Plaid the two diverge by
  // however much is linked (e.g. $720k header vs $1.03M breakdown).
  const netWorthValue = (totals?.netWorthWithLinked as number)
    ?? (totals?.netWorth as number)
    ?? (totals?.totalWealthWithLinked as number)
    ?? (totals?.totalWealth as number)
    ?? 0;
  // Tick every minute so the trial banner flips on even if the user keeps
  // the dashboard open past their plan's expiration time.
  const [currentTimestamp, setCurrentTimestamp] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setCurrentTimestamp(Math.floor(Date.now() / 1000)), 60_000);
    return () => clearInterval(id);
  }, []);
  const isTrialExpired = user?.plan === 'free' && user?.planExpiresAt && user.planExpiresAt < currentTimestamp;
  // Phase 17: derive household banner variant once `user` is in scope.
  const householdBannerVariant: HouseholdBannerVariant = (() => {
    if (householdBannerDismissed) return 'none';
    // Family-plan users — banner nudges to invite if they haven't yet.
    // (We don't know member count from here without a separate fetch;
    //  the dest /dashboard/family page takes over once clicked.)
    if (user?.plan === 'family') return 'invite-empty';
    // Free / Plus users who picked "household" in onboarding — soft upsell.
    if (householdScopeChoice === 'household') return 'invite-promo';
    return 'none';
  })();
  const hasNoData = !loading && netWorthValue === 0 && !widgets?.recentTransactions?.transactions?.length;
  const hasRealData = !loading && (
    netWorthValue > 0
    || (widgets?.recentTransactions?.totalCount ?? widgets?.recentTransactions?.transactions?.length ?? 0) > 0
    || (widgets?.budgetOverview?.totalBudgeted ?? 0) > 0
  );
  // Referral sharing is useful after a member has seen their own financial
  // picture. The previous condition accidentally rendered the prompt only in
  // the loading gap: both data flags are false while requests are in flight,
  // then one becomes true and React immediately unmounted the modal.
  const referralEligible = isReferralPromptEligible(loading, hasRealData);

  // Phase 11 (2026-04-30): Daily Ritual — derived from data the dashboard
  // already has loaded. No new endpoints, no extra fetches. Returns
  // 0-3 actionable callouts. Review-count is conservatively 0 until
  // we wire the /api/transactions/review-count endpoint into this page.
  const ritualItems = buildRitualItems({
    hawlDue,
    zakatEligible: totals?.zakatEligible,
    zakatFullyPaid: totals?.zakatFullyPaid,
    zakatDue: totals?.zakatDue,
    budget: widgets?.budgetOverview
      ? { totalRemaining: widgets.budgetOverview.totalRemaining, totalBudgeted: widgets.budgetOverview.totalBudgeted }
      : null,
    bills: widgets?.upcomingBills
      ? { overdueCount: widgets.upcomingBills.overdueCount, upcomingCount: widgets.upcomingBills.upcomingCount }
      : null,
    reviewCount,
    insights,
    fmt,
  });

  // Phase 6.4: activation checklist. Derived from data already loaded;
  // no extra API calls. Auto-dismisses when every item is done. Hidden
  // for users dismissing or with no data (they're seeing the empty
  // state CTA which already has Connect Bank guidance).
  const [gettingStartedDismissed, setGettingStartedDismissed] = useState(false);
  useEffect(() => {
    setGettingStartedDismissed(safeGetItem('barakah_getting_started_dismissed') === 'true');
  }, []);
  const dismissGettingStarted = () => {
    safeSetItem('barakah_getting_started_dismissed', 'true');
    setGettingStartedDismissed(true);
  };
  const gettingStartedItems: GettingStartedItem[] = [
    {
      id: 'bank',
      label: t('dashGsConnectBank'),
      description: t('dashGsConnectBankDesc'),
      href: '/dashboard/import',
      done: ((widgets?.netWorthMini?.totalAssets ?? 0) > 0)
        || ((widgets?.recentTransactions?.totalCount ?? 0) > 0),
    },
    {
      id: 'tx',
      label: t('dashGsAddTransaction'),
      description: t('dashGsAddTransactionDesc'),
      href: '/dashboard/transactions',
      done: (widgets?.recentTransactions?.totalCount ?? 0) > 0,
    },
    {
      id: 'asset',
      label: t('dashGsAddAsset'),
      description: t('dashGsAddAssetDesc'),
      href: '/dashboard/assets',
      done: (totals?.totalWealth ?? 0) > 0,
    },
    {
      id: 'budget',
      label: t('dashGsSetBudget'),
      description: t('dashGsSetBudgetDesc'),
      href: '/dashboard/budget',
      done: !!(widgets?.budgetOverview && widgets.budgetOverview.totalBudgeted > 0),
    },
    {
      id: 'goal',
      label: t('dashGsCreateGoal'),
      description: t('dashGsCreateGoalDesc'),
      href: '/dashboard/savings',
      done: false, // No widget reports savings yet — defaults to "open"
    },
  ];

  return (
    <div>
      {/* Onboarding Wizard for first-time users */}
      {showOnboarding && <OnboardingWizard onComplete={() => setShowOnboarding(false)} />}
      {/* REF-1 (2026-05-21): don't ask for referrals before the user has
          experienced any value. Gated on !hasNoData so a brand-new empty
          account never sees the modal; it surfaces once they have data. */}
      {!showOnboarding && referralEligible && showReferralPrompt && <ReferralPromptModal onDismiss={dismissReferralPrompt} />}

      {/* Trial Expired Banner */}
      {isTrialExpired && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl p-4 mb-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-2xl">⏰</span>
            <div>
              <p className="font-semibold text-amber-900 dark:text-amber-200">{t('trialExpiredBannerTitle')}</p>
              <p className="text-sm text-amber-700 dark:text-amber-300">{t('trialExpiredBannerBody')}</p>
            </div>
          </div>
          <Link href="/dashboard/billing" className="bg-primary text-primary-foreground px-4 py-2 rounded-lg font-semibold text-sm hover:bg-primary/90 transition flex-shrink-0">
            {t('trialExpiredBannerCta')}
          </Link>
        </div>
      )}

      {/* Ramadan Banner */}
      {hijri?.isRamadan && (
        <div className="bg-gradient-to-r from-purple-700 to-indigo-600 rounded-2xl p-5 text-white mb-6">
          <div className="flex items-center gap-3 mb-2">
            <span className="text-3xl">🌙</span>
            <div>
              <p className="font-bold text-lg">{t('dashRamadanMubarak')}</p>
              <p className="text-purple-200 text-sm">{t('dashRamadanBody')}</p>
            </div>
          </div>
          <div className="flex gap-3 flex-wrap mt-3">
            <Link href="/dashboard/sadaqah" className="bg-white/20 hover:bg-white/30 px-3 py-1.5 rounded-lg text-sm font-medium transition">🤲 {t('dashRamadanTrackSadaqah')}</Link>
            <Link href="/dashboard/zakat" className="bg-white/20 hover:bg-white/30 px-3 py-1.5 rounded-lg text-sm font-medium transition">🕌 {t('dashRamadanPayZakat')}</Link>
            <Link href="/dashboard/hawl" className="bg-white/20 hover:bg-white/30 px-3 py-1.5 rounded-lg text-sm font-medium transition">📅 {t('hawlTracker')}</Link>
          </div>
        </div>
      )}

      {/* 2026-05-02: Islamic Calendar card — direct parity with Flutter
          (lib/screens/dashboard_screen.dart line 855+). Founder's R37 ask
          ("on dashboard page, gregorian date of above, islamic date should
          be up there too") was previously addressed only via a tiny topbar
          chip on desktop + a faint subtitle on mobile — neither matched
          Flutter's prominent green hero card. This brings web up to
          parity: same green tone, big bold Hijri date, Gregorian beneath,
          and the next 3 upcoming Islamic events. Suppressed during
          Ramadan because the Ramadan banner above already calls out the
          calendar context. */}
      {hijri?.hijriDate && !hijri.isRamadan && (
        <div className="bg-gradient-to-br from-[#1B5E20] to-emerald-700 rounded-2xl p-5 text-white mb-6 shadow-sm">
          <div className="flex items-center gap-2 mb-3">
            <span aria-hidden="true" className="text-lg">📅</span>
            <p className="text-sm font-semibold uppercase tracking-wide opacity-90">{t('dashIslamicCalendar')}</p>
          </div>
          {/* 2026-05-08 (Bug D): wrap Hijri date in <bdi> so RTL document
              direction (ar/ur) keeps the day-month-year token order
              correct. Without this, "21 Dhul Qadah 1447" reorders to
              "Dhul Qadah 1447 21" under dir="rtl".
              (Bug E): Gregorian date below — toLocaleDateString uses the
              undefined locale = browser default. Once user.country syncs
              to NUMBER_LOCALE_KEY in AuthContext, this picks the right
              en-GB / fr-FR / ar-SA / ur-PK layout per user. */}
          <bdi className="block text-2xl md:text-3xl font-bold leading-tight">{formatHijriLocalized(hijri.hijriDate, hijri.hijriDay, hijri.hijriMonth, hijri.hijriYear, dateLocale)}</bdi>
          <p className="text-sm text-emerald-100 mt-1">
            <bdi>{new Date().toLocaleDateString(dateLocale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</bdi>
          </p>
          {hijri.upcomingEvents && hijri.upcomingEvents.length > 0 && (
            <div className="mt-4 pt-4 border-t border-white/15">
              <p className="text-xs font-semibold uppercase tracking-wide opacity-80 mb-2">{t('dashUpcomingEvents')}</p>
              <ul className="space-y-1.5">
                {hijri.upcomingEvents.slice(0, 3).map((e, i) => {
                  // 2026-05-19 Round 9: backend returns English event names
                  // (e.name). Map to a known i18n key so ar/fr/ur dashboards
                  // show the localized name. Unknown event names fall
                  // through to the raw backend string.
                  const HIJRI_EVENT_KEYS: Record<string, string> = {
                    'Day of Arafah': 'hijriEventDayOfArafah',
                    'Eid al-Adha': 'hijriEventEidAlAdha',
                    'Islamic New Year': 'hijriEventIslamicNewYear',
                    'Ashura': 'hijriEventAshura',
                    'Mawlid an-Nabi': 'hijriEventMawlid',
                    'Isra and Miraj': 'hijriEventIsraMiraj',
                    "Isra and Mi'raj": 'hijriEventIsraMiraj',
                    'First of Ramadan': 'hijriEventRamadanStart',
                    'Laylat al-Qadr': 'hijriEventLaylatAlQadr',
                    'Eid al-Fitr': 'hijriEventEidAlFitr',
                  };
                  const k = HIJRI_EVENT_KEYS[e.name];
                  const label = k ? t(k) : e.name;
                  // 2026-05-27 (founder feedback): "in 0 days" reads as broken.
                  // When daysAway === 0 the event IS today — render a proper
                  // greeting (Eid Mubarak / "Today is …") instead of the
                  // counter. Eid-specific copy uses the dedicated keys; other
                  // events fall back to a generic "Today" suffix.
                  let rightSide: string;
                  if (e.daysAway === 0) {
                    const TODAY_KEYS: Record<string, string> = {
                      'Eid al-Adha': 'dashEidMubarakAdha',
                      'Eid al-Fitr': 'dashEidMubarakFitr',
                      'Ashura': 'dashEventAshuraToday',
                      'Day of Arafah': 'dashEventArafahToday',
                      'Islamic New Year': 'dashEventNewYearToday',
                      'Laylat al-Qadr': 'dashEventLaylatAlQadrToday',
                    };
                    const todayKey = TODAY_KEYS[e.name];
                    rightSide = todayKey ? t(todayKey) : t('dashEventToday');
                  } else if (e.daysAway === 1) {
                    rightSide = t('dashEventTomorrow');
                  } else {
                    rightSide = tFmt(e.daysAway === 1 ? 'dashInNDaysOne' : 'dashInNDaysMany', [e.daysAway]);
                  }
                  // When today, the full Eid-Mubarak phrase replaces both the
                  // event name AND the counter — collapse to a single span so
                  // it doesn't read as "Eid al-Adha    Eid Mubarak! Eid al-Adha today".
                  const isFullPhraseToday = e.daysAway === 0 && k && (e.name === 'Eid al-Adha' || e.name === 'Eid al-Fitr' || e.name === 'Ashura' || e.name === 'Day of Arafah' || e.name === 'Islamic New Year' || e.name === 'Laylat al-Qadr');
                  return (
                    <li key={`${e.name}-${i}`} className="flex items-center justify-between text-sm">
                      {isFullPhraseToday ? (
                        <span className="font-semibold">{rightSide}</span>
                      ) : (
                        <>
                          <span>{label}</span>
                          <span className="text-emerald-100">{rightSide}</span>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* ── Page header (Phase 2.1 / 2026-04-27) ──────────────────────────────
           Promoted from a one-line greeting to a proper page-header with
           hierarchy: text-2xl semibold title + smaller muted subtitle. The
           greeting emoji is decorative only (aria-hidden); the Gregorian
           date + Hijri date in the subtitle help orient zakat/hawl users
           who think in lunar months. */}
      <header className="mb-6 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-foreground flex items-center gap-2">
            <span aria-hidden="true">{greeting.emoji}</span>
            <span>
              {/* QA 2026-05-20 COPY-1: some greeting copy (e.g. the late-night
                  `welcomeBack` blessing) is a full sentence ending in a period.
                  Appending ", {name}" produced "…barakah., Yusuf". Strip any
                  trailing sentence punctuation before the name so it reads
                  "…barakah, Yusuf". */}
              {user?.name ? greeting.text.replace(/[.!\s]+$/, '') : greeting.text}
              {user?.name ? <span className="text-muted-foreground font-normal">, </span> : null}
              {user?.name ? user.name : null}
            </span>
          </h1>
          {/*
            R37 (2026-04-30): Founder feedback "on dashboard page,
            gregorian date of above, islamic date should be up there
            too." Make the Islamic date a first-class label alongside
            the Gregorian instead of an em-dash afterthought.
            R44 (2026-05-01): both dates lifted to the shared topbar
            (desktop) and to a prominent green Islamic Calendar card
            (added 2026-05-02 for Flutter parity).
            2026-05-02: subtitle date removed. The Hijri date now lives
            ONLY in the green hero card above + the topbar — single
            source of truth, matches Flutter's body-card placement, and
            no longer whispers in a small gray subtitle.
          */}
        </div>
      </header>

      <DailyWorkspace userId={user?.id ?? 'guest'} loading={widgetsLoading} fmt={fmt}
        spending={widgets?.spending} budget={widgets?.budgetOverview}
        transactions={widgets?.recentTransactions?.transactions} bills={widgets?.upcomingBills?.bills} />

      {/* ── Weekly Recap (R45 — Monarch-style upgrade) ──────────────────────
          Replaces the previous one-line green "Weekly Insight Banner"
          with a multi-stat card: greeting, last-week date range, net
          worth Δ, spending Δ, and the top 3 insights as a list. All
          data is already fetched by the dashboard's main load — no
          new API calls. The card hides itself when there's nothing
          worth showing (no insights AND no usable deltas). */}
      {/* EMPTY-1 (2026-05-21): hide the weekly recap for brand-new accounts
          with no data — a recap of $0.00 / "—" reads as empty/fake. The
          existing condition was too loose (netWorthMini is a non-null object
          even at zero). The "Connect your bank" advice card below is the right
          first-run call to action. */}
      {!hasNoData && (insights.length > 0 || widgets?.netWorthMini || widgets?.spending) && (
        <WeeklyRecap
          netWorthChangeAmount={widgets?.netWorthMini?.changeAmount ?? null}
          netWorthChangePercent={widgets?.netWorthMini?.changePercent ?? null}
          spendingThisMonth={widgets?.spending?.thisMonth ?? null}
          spendingLastMonth={widgets?.spending?.lastMonth ?? null}
          spendingChangePercent={widgets?.spending?.changePercent ?? null}
          fmt={fmt}
          insights={insights}
        />
      )}

      {/* ── Referral Banner (dismissible, shows until first successful referral) ──
          R44 (2026-05-01): rewritten to lead with the referrer's actual,
          verifiable benefit ("free extra month") instead of the
          referee's "$4.99 first month" framing. The old copy was
          misleading because every new account already gets a free
          trial month — claiming the friend "gets first month for
          $4.99" sounded like upfront payment, when in fact $4.99 is
          a 50% discount on their FIRST PAID month after the trial.
          Founder feedback: "this is fake since everyone gets 1 month
          free of family plan." Closing the dishonesty gap. */}
      {!referralBannerDismissed && !showReferralPrompt && referralEligible && (
        // 2026-05-12 overnight QA (UI-005): the floating "Ask Barakah" +
        // "Feedback" FAB pills at fixed bottom-right used to overlap the
        // banner's right-edge Share button + dismiss × on shorter
        // viewports. Reserve right padding on the banner so the FABs
        // can't sit over its controls. (The main scroll container in
        // layout.tsx already has `pb-28` for the FAB zone; that handles
        // the BOTTOM clearance, but a banner placed mid-page also
        // needed RIGHT clearance.)
        <div className="bg-gradient-to-r from-green-50 to-emerald-50 border border-green-200 rounded-xl p-3 mb-4 flex items-center justify-between gap-3 sm:pr-40">
          <div className="flex items-center gap-2">
            <span className="text-lg">🤝</span>
            {/* 2026-05-12 overnight QA (RTL-002): under `dir="rtl"` (Arabic /
                Urdu locale), the bidi algorithm pushed the trailing period to
                the visual start, rendering ".Earn a free extra month for
                every friend who joins Barakah". `dir="auto"` lets the
                browser pick direction from the first strong-LTR char in the
                English text so the punctuation lands at the visual end. */}
            <p dir="auto" className="text-sm text-green-800 font-medium">
              {/* Render dashReferralEarn with {strong}…{/strong} marker so
                  translators can keep the bold inline. */}
              {(() => {
                const raw = t('dashReferralEarn');
                const parts = raw.split(/\{strong\}|\{\/strong\}/);
                return (
                  <>
                    {parts[0]}
                    {parts[1] != null && <strong>{parts[1]}</strong>}
                    {parts[2]}
                  </>
                );
              })()}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <Link href="/dashboard/referral" className="bg-primary text-primary-foreground px-4 py-1.5 rounded-lg text-sm font-semibold hover:bg-primary/90 transition">
              {t('dashShare')}
            </Link>
            <button
              onClick={() => { safeSetItem('barakah_referral_banner_dismissed', 'true'); setReferralBannerDismissed(true); }}
              className="text-gray-400 hover:text-gray-600 text-lg leading-none"
              aria-label={t('dashAriaDismissReferral')}
            >
              ×
            </button>
          </div>
        </div>
      )}

      {/* ── Advice queue (R45 — Monarch-style "Prioritized by you") ──────────
          Surfaces 4 contextual actions derived entirely from the data
          the dashboard already loads. Hides itself when the user is
          on top of things (zero cards). All cards link to the
          dedicated surface for that action. */}
      <AdviceQueue
        reviewQueueCount={reviewCount}
        overdueBillsCount={widgets?.upcomingBills?.overdueCount ?? 0}
        upcomingBillsCount={widgets?.upcomingBills?.upcomingCount ?? 0}
        hawlDueNowCount={hawlDue?.dueCount ?? 0}
        hasLinkedAccount={Boolean(widgets?.recentTransactions?.transactions?.some(t => t.merchantName))}
        budgetCount={widgets?.budgetOverview?.categories?.length ?? 0}
        transactionCount={widgets?.recentTransactions?.totalCount ?? 0}
        spendingChangePercent={widgets?.spending?.changePercent ?? null}
        spendingLastMonth={widgets?.spending?.lastMonth ?? null}
      />

      {/* ── Top priorities (R45 — Monarch-style savings-goal recap) ──────────
          Pulls /api/savings-goals/list directly (independent of the
          dashboard's main load — it's a small, cacheable list and
          adding it to Promise.allSettled would slow page-first-paint
          for users who haven't created any goals). The component
          self-hides on empty. */}
      <TopPriorities fmt={fmt} />

      {/* ── Hawl / Zakat reminders ──────
          2026-05-02: Upcoming Islamic Events tile removed from this row
          — that content is now in the prominent green Islamic Calendar
          hero card at the top of the dashboard (Flutter parity). This
          row keeps only the Hawl tile. */}
      <div className="grid md:grid-cols-2 gap-4 mb-4">
        {hawlDue && (hawlDue.dueCount > 0 || hawlDue.upcomingCount > 0) && (
          <div className={`rounded-xl p-4 border ${hawlDue.dueCount > 0 ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800' : 'bg-card border-border'}`}>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wide">{t('dashHawlZakatLabel')}</p>
                {hawlDue.dueCount > 0 ? (
                  <p className="text-base font-bold text-amber-700 dark:text-amber-300">{tFmt('dashHawlDueNowFmt', [hawlDue.dueCount])}</p>
                ) : (
                  <p className="text-base font-bold text-primary">{tFmt('dashHawlUpcomingFmt', [hawlDue.upcomingCount])}</p>
                )}
              </div>
              <Link href="/dashboard/hawl" className="text-xs text-primary font-medium hover:underline">{t('dashViewArrow')}</Link>
            </div>
          </div>
        )}
      </div>

      {/* Phase 8.2 — Monarch-style empty state. Layered explanation:
          - Big bold value prop (not just "connect bank")
          - 3 specific outcomes the user gets (not generic "track spending")
          - Primary CTA + secondary sample-data + a third "set up manually" link
          - Sample-data caveat in muted-foreground
          - Dotted-border card uses semantic tokens so dark mode auto-flips */}
      {hasNoData && (
        <div className="bg-card border-2 border-dashed border-primary/30 rounded-2xl p-8 mb-6 text-center motion-safe:animate-fade-up-200">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-primary/10 text-3xl mb-3">
            <span aria-hidden="true">🏦</span>
          </div>
          <h3 className="text-2xl font-semibold tracking-tight text-foreground mb-2">
            {t('dashSetupHeadline')}
          </h3>
          <p className="text-muted-foreground text-sm mb-5 max-w-md mx-auto leading-relaxed">
            {t('dashSetupBody')}
          </p>

          {/* 3 outcomes as small chips — Monarch's pattern of telling
              users what they actually get, not what the action does. */}
          <div className="flex flex-wrap gap-2 justify-center mb-5">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/5 text-primary text-xs font-medium">
              <span aria-hidden="true">📊</span> {t('dashSetupPillSorted')}
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/5 text-primary text-xs font-medium">
              <span aria-hidden="true">🕌</span> {t('dashSetupPillZakat')}
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/5 text-primary text-xs font-medium">
              <span aria-hidden="true">🛡️</span> {t('dashSetupPillRiba')}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Link
              href="/dashboard/import"
              className="inline-flex items-center justify-center bg-primary text-primary-foreground px-6 py-3 rounded-md font-semibold hover:bg-primary/90 transition-colors"
            >
              {t('dashSetupConnectBank')}
            </Link>
            <button
              type="button"
              onClick={async () => {
                try {
                  await api.seedDemoData();
                  trackDemoDataLoaded();
                  window.location.reload();
                } catch (err) {
                  const msg = err instanceof Error ? err.message : t('dashSampleDataError');
                  toast(msg, 'error');
                }
              }}
              className="inline-flex items-center justify-center border border-border bg-card text-foreground px-6 py-3 rounded-md font-semibold hover:bg-accent transition-colors"
            >
              {t('dashSetupTrySample')}
            </button>
          </div>
          <p className="text-muted-foreground text-xs mt-4">
            {t('dashSetupPreferManual')}{' '}
            <Link href="/dashboard/transactions" className="text-primary hover:underline font-medium">
              {t('dashAddFirstTransaction')}
            </Link>
          </p>
        </div>
      )}

      {/* Phase 14 (2026-04-30): "Continue where you left off" chip.
          Single-line shortcut to the user's last meaningful dashboard
          page (lib/lastVisit.ts records visits per route). Auto-hides
          when there's no recorded visit, when the recorded route is
          stale (>7 days), or when the user has no data yet (the empty
          state CTA wins instead). */}
      {!hasNoData && lastVisit && (
        <Link
          href={lastVisit.pathname}
          className="mb-4 inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-primary/20 bg-primary/5 text-primary text-xs font-medium hover:bg-primary/10 transition-colors"
        >
          <span aria-hidden="true">↩</span>
          <span>{t('dashPickUpWhere').replace('{route}', labelForRoute(lastVisit.pathname))}</span>
        </Link>
      )}

      {/* Phase 11 (2026-04-30): Daily Ritual — top-of-fold answer to
          "what should I look at today?". Renders above OVERVIEW so the
          first thing the user sees is action, not a wall of numbers.
          Auto-hides when there are no actionable items AND the user
          already has data. */}
      {!hasNoData && ritualItems.length > 0 && (
        <DailyRitual items={ritualItems} />
      )}

      {/* Phase 17 (2026-04-30): household promo banner — soft upsell
          for users who picked 'household' in onboarding but aren't on
          Family plan, OR Family-plan users who haven't invited a member
          yet. Hides for everyone else. */}
      {!hasNoData && !hasRealData && (
        <HouseholdPromoBanner
          variant={householdBannerVariant}
          onDismiss={dismissHouseholdBanner}
        />
      )}

      {/* Phase 6.4: Getting-started checklist — only for users not yet
          activated. Auto-hides when all items are done.
          2026-05-11 (UX-8 fix): also auto-hide when the user has
          completed 4 or 5 of the 5 steps, even without explicit
          dismissal. The checklist persisted on the founder's prod
          dashboard at 3/5 forever; the long-tail nudge value is
          gone once 80%+ of items are done. */}
      {/* 2026-06-09 (ONB-CHECKLIST-INVERTED): removed `&& !hasNoData`.
          The checklist is MORE useful when the user has nothing yet —
          it makes all 5 onboarding milestones visible at once. The
          empty-state card below only covers one of them. */}
      {!gettingStartedDismissed
        && !hasRealData
        && gettingStartedItems.filter((i) => i.done).length < 4 && (
        <GettingStartedChecklist
          items={gettingStartedItems}
          onDismiss={dismissGettingStarted}
        />
      )}

      {/* ── Summary KPI Cards (Phase 2 / 2026-04-27) ─────────────────────────
           Migrated from inline div+text-xl to the shared <KpiCard> primitive.
           Larger numbers (text-3xl), tabular-nums, semantic shadcn tokens
           (bg-card, text-muted-foreground, border-border) — matches the
           Monarch / Linear "premium dashboard" pattern.

           Phase 6.2: Period picker rendered to the right of the section
           heading, exactly like Monarch's "Last 30 days / 90 days / YTD /
           1Y" toggle above the summary row. */}
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{t('zktTabOverview')}</h2>
        <PeriodPicker value={kpiPeriod} onChange={setKpiPeriod} />
      </div>
      <div role="region" aria-label={t('dashAriaFinancialSummary')} className={`stagger-fade grid gap-3 sm:gap-4 mb-5 ${hasInvestmentPulse ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3'}`}>
        {loading && !widgets ? (
          // Phase 7.1: skeleton placeholders sized identically to KpiCard
          // so layout doesn't shift when /api/dashboard/widgets returns.
          // Render the same number of slots the loaded layout expects.
          <>
            <KpiSkeleton />
            <KpiSkeleton />
            <KpiSkeleton />
            {hasInvestmentPulse && <KpiSkeleton />}
          </>
        ) : (
        <>
        <KpiCard
          label={t('netWorth')}
          value={hideNetWorth ? '••••••' : (loading ? '…' : fmt(netWorthValue))}
          // R41 (2026-05-01): card is now a hero link. Clicking morphs
          // the KPI into the /net-worth detail-page hero via the View
          // Transitions API. Older browsers fall through to plain nav.
          href="/dashboard/net-worth"
          heroName="net-worth-hero"
          trailingLabel={
            <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggleHideNetWorth(); }} className="text-[10px] text-muted-foreground hover:text-foreground">
              {hideNetWorth ? t('zktShow') : t('zktHide')}
            </button>
          }
          footer={
            !hideNetWorth ? (
              <div className="flex flex-col gap-1">
                {/* 2026-05-21 (founder request): daily net-worth change —
                    "how your holdings are doing for the particular day".
                    Shown for ALL users (not just stock holders). Only when
                    we have >= 2 daily snapshots so it's never a fake 0. */}
                {typeof widgets?.netWorthMini?.dayChangeAmount === 'number' && (
                  <p className="flex items-center gap-1.5 text-sm">
                    <span className={widgets.netWorthMini.dayChangeAmount >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                      {widgets.netWorthMini.dayChangeAmount >= 0 ? '↗' : '↘'} {fmt(Math.abs(widgets.netWorthMini.dayChangeAmount))}
                      {typeof widgets.netWorthMini.dayChangePercent === 'number'
                        ? ` (${widgets.netWorthMini.dayChangePercent >= 0 ? '+' : ''}${widgets.netWorthMini.dayChangePercent.toFixed(2)}%)`
                        : ''}
                    </span>
                    <span className="text-muted-foreground">{t('netWorthToday')}</span>
                  </p>
                )}
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-baseline gap-1.5">
                  <KpiChange
                    amount={widgets?.netWorthMini?.changeAmount}
                    percent={widgets?.netWorthMini?.changePercent}
                    format={fmt}
                  />
                  <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{kpiPeriod}</span>
                </span>
                {/* 2026-05-03 (Step 6): "What changed?" toggle expands an
                    inline NetWorthDrilldown panel below the KPI grid. */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setNetWorthDrilldownOpen(v => !v);
                  }}
                  className="text-[10px] text-primary hover:underline whitespace-nowrap font-medium"
                >
                  {netWorthDrilldownOpen ? t('dashNetWorthHideDetails') : t('dashNetWorthWhatChanged')}
                </button>
              </div>
              </div>
            ) : null
          }
          // Sparkline trend over the last N days from the existing
          // /api/dashboard/widgets payload. Hidden when the user has
          // toggled "Hide" so we don't leak shape information.
          // Each point also carries its date label so the Recharts
          // tooltip can show "Apr 27 — $12,345" on hover.
          sparkline={
            !hideNetWorth && widgets?.netWorthMini?.history
              ? widgets.netWorthMini.history.map(p => ({
                  value: p.netWorth,
                  label: new Date(p.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
                }))
              : undefined
          }
          sparklineFormat={fmt}
          tone={
            (widgets?.netWorthMini?.changeAmount ?? 0) >= 0 ? 'default' : 'negative'
          }
        />
        {/* Headline value is the GROSS zakat (zakatDue), matching the
            /dashboard/zakat detail page exactly. Earlier this widget
            rendered `zakatRemaining ?? zakatDue` under a "Zakat Due"
            label, which produced a confusing delta vs. the detail
            page (e.g. $2,549.69 here vs $2,570.75 there for the same
            user — flagged 2026-04-25 as a trust issue). Remaining /
            paid progress now lives in the sub-line so the headline
            stays consistent across surfaces. */}
        <KpiCard
          label={t('zakatDue')}
          // 2026-05-12 overnight QA (UI-007 + UI-007b): when `zakatEligible
          // === false`, the backend means "zakatable wealth < nisab" (see
          // AssetService.java line 596: `zakatEligible = zakatableWealthBD
          // .compareTo(nisabBD) >= 0`). Rendering "$0.00" reads as "you
          // owe nothing" instead of "your zakatable wealth is below the
          // nisab threshold". Use the same `muted` tone as the Zakat
          // Eligible card and show "—" so the two cards read consistently.
          // The footer copy + hover title clarify it's a nisab check, not
          // a payment status. (Earlier revision of this comment said
          // "Pending hawl" — that was wrong; eligibility here is nisab,
          // not hawl. Hawl status lives on /dashboard/hawl.)
          tone={
            totals && totals.zakatEligible === false ? 'muted'
            : (totals?.zakatFullyPaid ? 'positive' : 'warning')
          }
          value={
            hideZakat ? '••••••'
            : loading ? '…'
            : (totals && totals.zakatEligible === false)
              ? '—'
              : fmt((totals?.zakatDue as number) ?? 0)
          }
          // R41 (2026-05-01): hero link to /zakat detail page.
          href="/dashboard/zakat"
          heroName="zakat-hero"
          trailingLabel={
            <div className="flex items-center gap-1">
              {Boolean(totals?.zakatFullyPaid) && (
                <Badge variant="secondary" className="bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400 text-[10px] font-bold uppercase">{t('hawlPaidBtn')}</Badge>
              )}
              <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggleHideZakat(); }} className="text-[10px] text-muted-foreground hover:text-foreground">
                {hideZakat ? t('zktShow') : t('zktHide')}
              </button>
            </div>
          }
          footer={
            !hideZakat && !loading && totals && totals.zakatEligible === false
              ? <span title={t('dashZakatBelowNisabTooltip')}>{t('dashBelowNisab')}</span>
            : !hideZakat && !loading && ((totals?.zakatPaid as number) || 0) > 0 && !Boolean(totals?.zakatFullyPaid)
              ? <>{tFmt('dashZakatPaidRemainingFmt', [fmt((totals?.zakatPaid as number) || 0), fmt((totals?.zakatRemaining as number) ?? Math.max(0, ((totals?.zakatDue as number) || 0) - ((totals?.zakatPaid as number) || 0)))])}</>
              : null
          }
        />
        <KpiCard
          label={t('zakatEligible')}
          tone={totals?.zakatEligible ? 'positive' : 'muted'}
          value={loading ? '…' : (totals?.zakatEligible ? t('dashYes') : t('dashNotYet'))}
        />
        {hasInvestmentPulse && (
          <KpiCard
            label={t('dashMarketToday')}
            tone={dayMove >= 0 ? 'positive' : 'negative'}
            value={`${dayMove >= 0 ? '+' : ''}${fmt(dayMove)}`}
            footer={`${(Number(dayMovePct) || 0) >= 0 ? '+' : ''}${(Number(dayMovePct) || 0).toFixed(2)}% · ${fmt(portfolioSummary?.totalValue || 0)}`}
            href="/dashboard/investments"
            // R41 (2026-05-01): morph into investments-detail hero.
            heroName="investments-hero"
          />
        )}
        </>
        )}
      </div>

      {/* 2026-05-03 (Step 6): in-page net-worth drilldown panel. Renders
          only when the user has clicked "What changed?" in the Net
          Worth KPI footer above. Shows assets/debts by category +
          1-month deltas on the totals so the user can answer
          "what moved my net worth this month" without leaving the
          dashboard. */}
      <NetWorthDrilldown
        expanded={netWorthDrilldownOpen}
        onClose={() => setNetWorthDrilldownOpen(false)}
      />

      {/* Phase 12.3 — More-details disclosure.
          Above-fold (Daily Ritual + OVERVIEW + KPI summary + Quick
          Actions) answers the audit's three daily questions:
            1. What needs attention?  (DailyRitual)
            2. How am I doing?        (KPIs + Overview)
            3. What now?              (Quick Actions)
          The 12-widget grid below contains valuable but secondary
          context — spending by category, budget burn, recent transactions,
          upcoming bills, net-worth chart. We keep it intact and one
          click away rather than removing functionality, but no longer
          render it on first paint. */}
      {/* Investments — top-level card so the day's P&L and top gainers/losers
          are visible above the fold for users with holdings. Renders for
          users with EITHER manually-tracked portfolio (InvestmentAccount rows)
          OR Plaid-linked investment-category assets. The latter doesn't have
          a day-P&L snapshot, so that line is conditional. */}
      {/* Investments card — Monarch-style layout. Big total at top, today's
          P&L with chevron, then a single "Top movers today" list sorted by
          absolute %. No gainers/losers split — both surface naturally in
          the same list, which matches the screenshot Basiru referenced. */}
      {((portfolioSummary?.totalValue ?? 0) > 0 || linkedInvestmentsTotal > 0) && (() => {
        const hasPortfolio = (portfolioSummary?.totalValue ?? 0) > 0;
        const totalValue = hasPortfolio ? portfolioSummary!.totalValue : linkedInvestmentsTotal;
        // Prefer backend-computed gainers/losers (intraday from Finnhub, ranked
        // by day %); fall back to splitting the client-computed lifetime list if
        // the backend block is missing (e.g. user has no holding data).
        const backendGainers = widgets?.investments?.topGainers ?? [];
        const backendLosers = widgets?.investments?.topLosers ?? [];
        const hasBackendMovers = backendGainers.length > 0 || backendLosers.length > 0;
        const clientSorted = topMovers
          .slice()
          .map(h => ({ symbol: h.symbol, name: h.name, currentPrice: h.currentPrice, dayChangePercent: h.gainLossPct, hasDayData: false }));
        const gainers = (hasBackendMovers
          ? backendGainers
          : clientSorted.filter(h => (h.dayChangePercent ?? 0) > 0).sort((a, b) => (b.dayChangePercent ?? 0) - (a.dayChangePercent ?? 0))
        ).slice(0, 3);
        const losers = (hasBackendMovers
          ? backendLosers
          : clientSorted.filter(h => (h.dayChangePercent ?? 0) < 0).sort((a, b) => (a.dayChangePercent ?? 0) - (b.dayChangePercent ?? 0))
        ).slice(0, 3);
        const allHaveDay = [...gainers, ...losers].length > 0 && [...gainers, ...losers].every(m => m.hasDayData);
        const todayAmt = widgets?.investments?.dayGainLoss ?? latestPortfolioSnapshot?.dayGainLoss;
        const todayPct = widgets?.investments?.dayGainLossPercent ?? latestPortfolioSnapshot?.dayGainLossPercent;
        const hasToday = typeof todayAmt === 'number' && typeof todayPct === 'number';
        const marketOpen = widgets?.investments?.marketOpen !== false;
        const dayLabel = widgets?.investments?.dayLabel ?? t('investmentsToday');
        const periodAmt = widgets?.investments?.periodGainLoss;
        const periodPct = widgets?.investments?.periodGainLossPercent;
        const periodDays = widgets?.investments?.periodDays;
        const hasPeriod = typeof periodAmt === 'number' && typeof periodPct === 'number' && !!periodDays;
        return (
          <div className="bg-white rounded-2xl shadow-sm mb-6 overflow-hidden">
            <Link href="/dashboard/investments" className="block p-5 hover:bg-gray-50 transition">
              <p className="text-2xl font-bold text-gray-900 tabular-nums">
                {fmt(totalValue)} <span className="text-gray-500 font-medium">{t('dashInvestmentsSuffix')}</span>
              </p>
              {hasToday && (
                <p className="mt-1 flex items-center gap-1.5 text-sm">
                  <span className={todayAmt! >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                    {todayAmt! >= 0 ? '↗' : '↘'} {fmt(Math.abs(todayAmt!))} ({todayPct! >= 0 ? '+' : ''}{todayPct!.toFixed(2)}%)
                  </span>
                  <span className="text-gray-500">{dayLabel}</span>
                  <span className="text-gray-400">›</span>
                </p>
              )}
              {!hasToday && hasPeriod && (
                <p className="mt-1 flex items-center gap-1.5 text-sm">
                  <span className={periodAmt! >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                    {periodAmt! >= 0 ? '↗' : '↘'} {fmt(Math.abs(periodAmt!))} ({periodPct! >= 0 ? '+' : ''}{periodPct!.toFixed(2)}%)
                  </span>
                  <span className="text-gray-500">{tFmt('dashPastNDaysFmt', [periodDays!])}</span>
                  <span className="text-gray-400">›</span>
                </p>
              )}
              {hasPortfolio && !hasToday && !hasPeriod && (() => {
                // INV-CARD-1: omit % when cost basis is 0 (undefined math
                // — showing 0.00% on a +$20k gain reads as broken).
                const gain = portfolioSummary!.totalGainLoss ?? 0;
                const pct = portfolioSummary!.totalGainLossPct ?? 0;
                const hasCostBasis = Math.abs(gain) > 0 && Math.abs(pct) > 0.005;
                return (
                  <p className="mt-1 text-xs text-gray-500">
                    {tFmt('dashAllTimeFmt', [`${gain >= 0 ? '+' : ''}${fmt(gain)}`])}
                    {hasCostBasis && <> ({pct.toFixed(2)}%)</>}
                  </p>
                );
              })()}
              {!hasPortfolio && !hasToday && !hasPeriod && (
                <p className="mt-1 text-xs text-gray-500">{t('dashSyncBanksRefresh')}</p>
              )}
            </Link>
            {(gainers.length > 0 || losers.length > 0) && (() => {
              const moverRow = (h: InvestmentMover) => {
                const pct = h.dayChangePercent ?? 0;
                const price = h.currentPrice ?? 0;
                return (
                  <li key={h.symbol} className="flex items-center justify-between px-5 py-3 border-t border-gray-100 first:border-t-0">
                    <div className="min-w-0 flex-1 pr-3">
                      <p className="text-base font-semibold text-gray-900">{h.symbol}</p>
                      {h.name && (
                        <p className="text-xs text-gray-500 truncate">{h.name}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <p className="text-base text-gray-900 tabular-nums">{fmt(price)}</p>
                      <span className={`text-sm font-bold tabular-nums px-3 py-1 rounded-full ${pct >= 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                        {pct >= 0 ? '↑' : '↓'} {Math.abs(pct).toFixed(2)}%
                      </span>
                    </div>
                  </li>
                );
              };
              return (
                <>
                  {gainers.length > 0 && (
                    <div className="border-t border-gray-100">
                      <p className="text-xs text-gray-500 px-5 pt-3 pb-2 bg-gray-50">
                        {allHaveDay && marketOpen ? t('dashTopMoversToday') : t('dashTopMovers')}
                      </p>
                      <ul>{gainers.map(moverRow)}</ul>
                    </div>
                  )}
                  {losers.length > 0 && (
                    <div className="border-t border-gray-100">
                      <p className="text-xs text-gray-500 px-5 pt-3 pb-2 bg-gray-50">
                        {allHaveDay && marketOpen ? t('dashLowMoversToday') : t('dashLowMovers')}
                      </p>
                      <ul>{losers.map(moverRow)}</ul>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        );
      })()}

      <div className="mb-6 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">
          {t('dashMoreDetails')}
        </h2>
        <button
          type="button"
          onClick={toggleMoreDetails}
          aria-expanded={moreDetailsOpen}
          aria-controls="dashboard-more-details"
          className="inline-flex items-center gap-1.5 text-sm text-primary hover:text-primary/80 font-medium transition-colors"
        >
          {moreDetailsOpen ? t('zktHide') : t('zktShow')}
          <span aria-hidden="true" className={`transition-transform inline-block ${moreDetailsOpen ? 'rotate-180' : ''}`}>▾</span>
        </button>
      </div>

      {/* ══════════════ TWO-COLUMN LAYOUT (collapsible) ══════════════ */}
      <div
        id="dashboard-more-details"
        hidden={!moreDetailsOpen}
        className="grid lg:grid-cols-[3fr_2fr] gap-6 mb-6">

      {/* ── LEFT COLUMN ─────────────────────────────────────────────────────── */}
      <div className="space-y-5">

      {/* ── Spending + Budget ──────────────────────────────────────────────── */}
      <div role="region" aria-label={t('dashAriaSpendingBudgetRegion')} className="stagger-fade grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Spending Summary
            Phase 2.4 (2026-04-27): card now opens <SpendingDrillDown> on
            click. Whole card is the click target (button) so the user
            doesn't have to hunt for a tiny "details" link. The bottom
            "View full breakdown" inline link is gone — its destination
            (/dashboard/summary) is reachable from inside the drill-down. */}
        <button
          type="button"
          onClick={() => setSpendingDrillOpen(true)}
          className="bg-card rounded-2xl p-5 border border-border overflow-hidden text-start w-full hover:shadow-md hover:border-primary/20 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t('dashAriaOpenSpendingBreakdown')}
          // R43 (2026-05-01): viewTransitionName makes this card the
          // source of a hero morph into /dashboard/summary's KPI grid
          // when the user clicks "Open full monthly summary" inside
          // the drilldown sheet. The morph only fires when the
          // SpendingDrillDown's HeroLink is clicked — opening the
          // sheet itself is a sheet animation, not a navigation.
          style={{ viewTransitionName: 'spending-hero' }}
        >
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="min-w-0">
              <p className="text-xs text-gray-500 uppercase tracking-wide">{t('spendingThisMonth')}</p>
              <p className="text-2xl font-bold text-gray-900 truncate tabular-nums">
                {widgets?.spending ? fmt(widgets.spending.thisMonth) : widgetsLoading ? '...' : fmt(0)}
              </p>
            </div>
            {widgets?.spending && widgets.spending.lastMonth >= 50 && (
              // Only surface the MoM comparison once last month had meaningful
              // spending ($50+). Under that, the % comparison is misleading
              // (used to render "▲ 999+%" every time a new account started).
              // Above the threshold we still cap at 500% so a genuine spike
              // doesn't explode the pill.
              <div className={`text-xs font-semibold px-2 py-1 rounded-full whitespace-nowrap flex-shrink-0 ${(widgets.spending.changePercent ?? 0) <= 0 ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                {(widgets.spending.changePercent ?? 0) <= 0 ? '▼' : '▲'} {Math.abs(widgets.spending.changePercent ?? 0) > 500 ? '500+' : Math.abs(widgets.spending.changePercent ?? 0).toFixed(1)}%
              </div>
            )}
          </div>
          {widgets?.spending?.topCategories && widgets.spending.topCategories.length > 0 && (
            <div className="space-y-2 mt-3">
              {widgets.spending.topCategories.slice(0, 4).map((cat) => {
                const max = widgets.spending!.topCategories[0]?.amount || 1;
                return (
                  <div key={cat.category} className="flex items-center gap-2 min-w-0">
                    <CategoryIcon category={cat.category} className="w-4 h-4 flex-shrink-0" />
                    <span className="text-xs text-gray-700 w-16 md:w-24 truncate capitalize flex-shrink-0">{categoryLabel(cat.category)}</span>
                    <div className="flex-1 bg-gray-100 rounded-full h-2 min-w-0">
                      <div className="bg-primary rounded-full h-2 transition-all" style={{ width: `${Math.min((cat.amount / max) * 100, 100)}%` }} />
                    </div>
                    <span className="text-xs font-medium text-gray-900 flex-shrink-0 text-right tabular-nums">{fmt(cat.amount)}</span>
                  </div>
                );
              })}
            </div>
          )}
          {(!widgets?.spending || widgets.spending.thisMonth === 0) && !widgetsLoading && (
            <p className="text-gray-400 text-sm mt-2">{t('dashNoSpendingYet')}</p>
          )}
          <span className="inline-block mt-3 text-sm font-medium text-primary">
            {t('dashSeeBreakdown')}
          </span>
        </button>

        {/* Budget Overview.
            R42 (2026-05-01): viewTransitionName makes this card the
            source of a hero morph into /dashboard/budget when the user
            clicks the inline HeroLinks below. Browsers without View
            Transitions API support fall through to plain navigation. */}
        <div
          className="bg-card rounded-2xl p-5 border border-border"
          style={{ viewTransitionName: 'budget-hero' }}
        >
          <div className="flex items-center justify-between mb-3">
            <div>
              {/* 2026-06-08 (CUR-DASH-BUDGET-EN-1): localized + locale-aware
                  month name; "spent" / "over budget" / "left" via t() so
                  ar/ur/fr users see their own language on the hero card. */}
              <p className="text-xs text-gray-500 uppercase tracking-wide">{t('dashBudgetMonth')} — {new Date().toLocaleString(getLocale(), { month: 'long', year: 'numeric' })}</p>
              {widgets?.budgetOverview && (
                <p className="text-sm text-gray-600 mt-0.5">
                  {tFmt('dashBudgetSpentOfFmt', [fmt(widgets.budgetOverview.totalSpent), fmt(widgets.budgetOverview.totalBudgeted)])}
                </p>
              )}
            </div>
            {widgets?.budgetOverview && widgets.budgetOverview.totalBudgeted > 0 && (
              <span className={`text-sm font-semibold ${widgets.budgetOverview.totalRemaining < 0 ? 'text-red-600' : 'text-gray-500'}`}>
                {widgets.budgetOverview.totalRemaining < 0
                  ? tFmt('dashBudgetOverFmt', [fmt(Math.abs(widgets.budgetOverview.totalRemaining))])
                  : tFmt('dashBudgetLeftFmt', [fmt(widgets.budgetOverview.totalRemaining)])}
              </span>
            )}
          </div>
          {widgets?.budgetOverview?.categories && widgets.budgetOverview.categories.length > 0 ? (
            <div className="space-y-3">
              {widgets.budgetOverview.categories.slice(0, 4).map((cat) => (
                <div key={cat.category}>
                  <div className="flex items-center justify-between text-sm mb-1">
                    <span className="text-gray-700 capitalize">{categoryLabel(cat.category)}</span>
                    <span className="text-gray-500">{fmt(cat.spent)} / {fmt(cat.monthlyLimit)}</span>
                  </div>
                  <div className="bg-gray-100 rounded-full h-2.5">
                    <div
                      className={`rounded-full h-2.5 transition-all ${cat.percentage > 100 ? 'bg-red-500' : cat.percentage > 80 ? 'bg-amber-500' : 'bg-primary'}`}
                      style={{ width: `${Math.min(cat.percentage, 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-4">
              <p className="text-gray-400 text-sm">{t('dashNoBudgetsYet')}</p>
              <HeroLink href="/dashboard/budget" className="text-sm text-primary font-medium hover:underline mt-1 inline-block">
                {t('dashCreateFirstBudget')}
              </HeroLink>
            </div>
          )}
          {widgets?.budgetOverview?.categories && widgets.budgetOverview.categories.length > 0 && (
            <HeroLink href="/dashboard/budget" className="inline-block mt-3 text-sm font-medium text-primary hover:underline">
              {t('dashManageBudgets')}
            </HeroLink>
          )}
        </div>
      </div>

      {/* ── Safe to Spend ──────────────────────────────────────────────── */}
      {safeToSpend && (
        <div className="bg-card rounded-2xl p-5 border border-border mb-6">
          <p className="text-xs text-gray-500 uppercase tracking-wide mb-2">{t('dashSafeToSpend')}</p>
          <p className={`text-3xl font-bold ${safeToSpend.safeToSpend > 0 ? 'text-green-600' : 'text-red-600'}`}>
            {fmt(safeToSpend.safeToSpend)}
          </p>
          {safeToSpend.safeToSpend > 0 ? (
            <p className="text-sm text-gray-500 mt-1">
              {tFmt('dashPerDayForDaysFmt', [fmt(safeToSpend.dailySafeToSpend ?? (safeToSpend.daysRemainingInMonth > 0 ? safeToSpend.safeToSpend / safeToSpend.daysRemainingInMonth : 0)), safeToSpend.daysRemainingInMonth])}
            </p>
          ) : safeToSpend.totalIncome <= 0 && safeToSpend.totalSpent <= 0 && safeToSpend.totalBillsDue <= 0 ? (
            <p className="text-sm text-gray-500 mt-1">{t('dashSafeToSpendEmpty')}</p>
          ) : (
            <p className="text-sm text-red-500 mt-1 font-medium">{t('dashBudgetExceededMonth')}</p>
          )}
          <div className="flex items-center gap-2 text-xs text-gray-400 mt-3 flex-wrap">
            <span>{tFmt('dashStsIncomeFmt', [fmt(safeToSpend.totalIncome)])}</span>
            <span>-</span>
            <span>{tFmt('dashStsBillsFmt', [fmt(safeToSpend.totalBillsDue)])}</span>
            <span>-</span>
            <span>{tFmt('dashStsSpentFmt', [fmt(safeToSpend.totalSpent)])}</span>
            <span>=</span>
            <span className={`font-semibold ${safeToSpend.safeToSpend > 0 ? 'text-green-600' : 'text-red-600'}`}>
              {fmt(safeToSpend.safeToSpend)}
            </span>
          </div>
        </div>
      )}

      {/* ── Net Worth Trend (in left column) ───────────────────────────────── */}
      {widgets?.netWorthMini && widgets.netWorthMini.history && widgets.netWorthMini.history.length > 1 && (
        <div className="bg-white rounded-2xl p-4 border border-gray-100">
          <div className="flex items-center justify-between mb-1">
            <div>
              <p className="text-xs text-gray-500 uppercase tracking-wide">{t('dashNetWorth90d')}</p>
              <div className="flex items-baseline gap-2 mt-1">
                <p className="text-xl font-bold text-gray-900">
                  {hideNetWorth ? '••••••' : fmt(widgets.netWorthMini.currentNetWorth)}
                </p>
                {!hideNetWorth && (() => {
                  // 2026-05-03: bulletproof against widgets.netWorthMini fields
                  // arriving as strings from a cached API response. Number()
                  // coerces; || 0 falls back when NaN.
                  const ca = Number(widgets.netWorthMini.changeAmount) || 0;
                  const cp = Number(widgets.netWorthMini.changePercent) || 0;
                  return (
                    <span className={`text-xs font-semibold ${ca >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                      {ca >= 0 ? '▲' : '▼'} {fmt(Math.abs(ca))} ({cp.toFixed(1)}%)
                    </span>
                  );
                })()}
              </div>
            </div>
            <Link href="/dashboard/net-worth" className="text-xs text-primary font-medium hover:underline">{t('dashDetailsArrow')}</Link>
          </div>
          {!hideNetWorth && (
            <div className="h-32 mt-1">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={widgets.netWorthMini.history.map((p) => ({
                  date: new Date(p.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
                  netWorth: p.netWorth,
                }))}>
                  <defs>
                    <linearGradient id="nwGradientLeft" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#1B5E20" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#1B5E20" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                  <YAxis hide domain={['dataMin', 'dataMax']} />
                  <Tooltip formatter={(value) => [fmt(Number(value)), t('netWorthChartTooltip')]} labelStyle={{ fontSize: 11 }} />
                  <Area type="monotone" dataKey="netWorth" stroke="#1B5E20" strokeWidth={2} fill="url(#nwGradientLeft)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}

      </div>{/* END LEFT COLUMN */}

      {/* ── RIGHT COLUMN ────────────────────────────────────────────────────── */}
      <div className="space-y-4 min-w-0">
        {/* Recent Transactions.
            R42 (2026-05-01): viewTransitionName makes this card the
            source of a hero morph into /dashboard/transactions when the
            user clicks the inline HeroLinks below. The destination
            page's KPI hero ("transactions-hero") morphs from this
            card's footprint into the detail page's masthead. */}
        <div
          className="bg-card rounded-2xl p-5 border border-border overflow-hidden"
          style={{ viewTransitionName: 'transactions-hero' }}
        >
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs text-gray-500 uppercase tracking-wide">{t('recentTransactions')}</p>
            <HeroLink href="/dashboard/transactions" className="text-sm text-primary font-medium hover:underline">{t('dashViewAll')}</HeroLink>
          </div>
          {widgets?.recentTransactions?.transactions && widgets.recentTransactions.transactions.length > 0 ? (
            <div className="divide-y divide-gray-50">
              {widgets.recentTransactions.transactions.map((txn) => (
                <div key={txn.id} className="flex items-center justify-between py-2.5">
                  <div className="flex items-center gap-3 min-w-0">
                    <CategoryIcon category={txn.category} className="w-5 h-5 flex-shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900 truncate">{txn.merchantName || txn.description}</p>
                      <p className="text-xs text-gray-400 capitalize">{categoryLabel(txn.category)} &middot; {timeAgo(txn.timestamp)}</p>
                    </div>
                  </div>
                  <span className={`text-sm font-semibold flex-shrink-0 ml-2 ${txn.type === 'income' ? 'text-green-600' : 'text-gray-900'}`}>
                    {txn.type === 'income' ? '+' : ''}{fmt(txn.amount)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-4">
              <p className="text-gray-400 text-sm">{t('dashNoTransactionsYet')}</p>
              <HeroLink href="/dashboard/transactions" className="text-sm text-primary font-medium hover:underline mt-1 inline-block">
                {t('dashAddFirstTransaction')}
              </HeroLink>
            </div>
          )}
        </div>

        {/* Upcoming Bills / Recurring.
            R42 (2026-05-01): viewTransitionName morphs this card into
            the /dashboard/bills hero ("bills-hero") on click. */}
        <div
          className="bg-card rounded-2xl p-5 border border-border"
          style={{ viewTransitionName: 'bills-hero' }}
        >
          <div className="flex items-center justify-between mb-3">
            <div>
              <p className="text-xs text-gray-500 uppercase tracking-wide">{t('upcomingBills')}</p>
              {widgets?.upcomingBills && (widgets.upcomingBills.totalMonthlyBills || 0) > 0 && (
                <p className="text-sm text-gray-600 mt-0.5">
                  {fmt(widgets.upcomingBills.totalMonthlyBills)} {t('profPerMonth')}
                </p>
              )}
            </div>
            <HeroLink href="/dashboard/bills" className="text-sm text-primary font-medium hover:underline">{t('dashViewAll')}</HeroLink>
          </div>
          {widgets?.upcomingBills?.bills && widgets.upcomingBills.bills.length > 0 ? (
            <div className="space-y-2">
              {widgets.upcomingBills.bills.map((bill) => (
                <div key={bill.id} className="flex items-center justify-between py-2 px-3 rounded-lg bg-gray-50">
                  <div>
                    <p className="text-sm font-medium text-gray-900">{bill.name}</p>
                    <p className="text-xs text-gray-400 capitalize">{categoryLabel(bill.category)} &middot; {billFrequencyLabel(bill.frequency)}</p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-sm font-semibold text-gray-900">{fmt(bill.amount)}</p>
                    <p className={`text-xs font-medium ${bill.overdue ? 'text-red-600' : bill.dueInDays <= 3 ? 'text-amber-600' : 'text-gray-400'}`}>
                      {bill.overdue ? t('billsOverdueLabel') : bill.dueInDays === 0 ? t('dashBillDueToday') : bill.dueInDays === 1 ? t('dashEventTomorrow') : tFmt('dashBillInDaysShortFmt', [bill.dueInDays])}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-4">
              <p className="text-gray-400 text-sm">{t('dashNoUpcomingBills')}</p>
              <HeroLink href="/dashboard/bills" className="text-sm text-primary font-medium hover:underline mt-1 inline-block">
                {t('dashAddFirstBill')}
              </HeroLink>
            </div>
          )}
          {widgets?.upcomingBills && (widgets.upcomingBills.overdueCount || 0) > 0 && (
            <div className="mt-2 bg-red-50 text-red-700 text-xs font-medium px-3 py-1.5 rounded-lg">
              {tFmt(widgets.upcomingBills.overdueCount === 1 ? 'dashBillsOverdueOneFmt' : 'dashBillsOverdueManyFmt', [widgets.upcomingBills.overdueCount])}
            </div>
          )}
        </div>

      </div>{/* END RIGHT COLUMN */}
      </div>{/* END TWO-COLUMN GRID */}

      {/* 2026-05-02 (Monarch parity): two more dashboard panels —
          Recurring summary + Investments preview.
          Mirrors Monarch's dashboard layout (screenshots 10.33.18) where
          these surfaces sit between the headline cards and Quick Actions. */}
      {(recurringSummary || topMovers.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
          {/* Recurring panel */}
          {recurringSummary && (recurringSummary.count > 0) && (
            <div className="bg-card rounded-2xl p-5 border border-border">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <p className="text-xs text-gray-500 uppercase tracking-wide">{t('recurringTitle')}</p>
                  <p className="text-base font-bold text-foreground mt-0.5">
                    {fmt(recurringSummary.expense)} <span className="text-xs text-gray-500 font-normal">expected outflows this month</span>
                  </p>
                </div>
                <Link href="/dashboard/recurring" className="text-sm text-primary font-medium hover:underline">{t('dashViewAll')}</Link>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900 p-3">
                  <div className="flex items-center gap-1.5 mb-0.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-600" aria-hidden="true" />
                    <p className="text-[11px] uppercase tracking-wide text-emerald-700 dark:text-emerald-400 font-semibold">{t('recurringPillarIncome')}</p>
                  </div>
                  <p className="text-base font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">{fmt(recurringSummary.income)}</p>
                </div>
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-100 dark:border-rose-900 p-3">
                  <div className="flex items-center gap-1.5 mb-0.5">
                    <span className="w-2 h-2 rounded-full bg-rose-600" aria-hidden="true" />
                    <p className="text-[11px] uppercase tracking-wide text-rose-700 dark:text-rose-400 font-semibold">{t('recurringPillarExpenses')}</p>
                  </div>
                  <p className="text-base font-bold text-rose-700 dark:text-rose-300 tabular-nums">{fmt(recurringSummary.expense)}</p>
                </div>
              </div>
              <p className="text-[11px] text-gray-400 mt-2">
                {tFmt(recurringSummary.count === 1 ? 'dashActiveRecurringOneFmt' : 'dashActiveRecurringManyFmt', [recurringSummary.count])}
              </p>
            </div>
          )}

        </div>
      )}

      {/* Quick Actions
          Phase 10 (2026-04-30): Reduced from a feature-catalog grid to
          4 personalized shortcuts. The "Explore Features" grid that
          followed has been removed entirely — every feature is one click
          away in the sidebar, so duplicating them on the dashboard
          added noise without aiding navigation. (Per third-party UX
          audit: "Best apps lead with calm, narrow daily flow; Barakah
          was leading with a feature catalog.") */}
      <div className="mb-6">
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">{t('quickActions')}</h2>
        <div className="stagger-fade grid grid-cols-2 md:grid-cols-5 gap-3">
          {quickActions.map(c => {
            const Icon = c.icon;
            return (
              <Link
                key={c.href + c.label}
                href={c.href}
                className="bg-card rounded-xl p-4 hover:shadow-md hover:border-primary/20 transition-all group border border-border"
              >
                <div className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-primary/10 text-primary mb-2 group-hover:bg-primary/15 transition-colors">
                  <Icon className="w-4 h-4" aria-hidden="true" />
                </div>
                <h3 className="font-semibold text-foreground group-hover:text-primary text-sm">{c.label}</h3>
                {c.desc && <p className="text-muted-foreground text-xs mt-0.5">{c.desc}</p>}
              </Link>
            );
          })}
        </div>
      </div>

      {/* Upgrade nudge for free plan — above the feature grid so it can't be missed */}
      {user?.plan === 'free' && (
        <div className="bg-gradient-to-r from-[#1B5E20] to-green-600 rounded-xl p-4 flex items-center justify-between gap-4">
          <div className="text-white min-w-0">
            <p className="font-bold text-sm sm:text-base">🌙 {tFmt('dashUnlockPlusFmt', [PRICING.plus.monthly])}</p>
            <p className="text-green-200 text-xs mt-0.5">{t('dashUnlockPlusFeatures')}</p>
          </div>
          <Link
            href="/dashboard/billing"
            className="bg-white text-primary px-4 py-2 rounded-lg font-bold text-sm hover:bg-green-50 transition flex-shrink-0"
          >
            {t('upgrade')}
          </Link>
        </div>
      )}

      {/* Phase 10: "Explore Features" grid removed.
          Reasoning: it duplicated the sidebar (every feature was already one
          click away there), added 16 more cards of visual noise, and made
          the dashboard read as a feature catalog instead of a daily
          control surface. Sidebar is the canonical feature index now.
          The `cards` array is intentionally retained at the top of this
          file in case a future surface (e.g. a /dashboard/features
          discovery page) wants the same data. */}

      {/* ── Free plan: Transaction usage + Plus feature teasers ──────────── */}
      {user?.plan === 'free' && (
        <div className="mt-8 space-y-4">
          {/* Transaction usage meter */}
          <TransactionUsageMeter />

          {/* Feature teaser cards */}
          <div className="grid md:grid-cols-3 gap-4">
            <Link href="/dashboard/barakah-score" className="bg-white border border-gray-200 rounded-xl p-5 hover:shadow-md transition group relative overflow-hidden">
              {/* "Plus" badge stays Latin — plan names are brand terms in all locales (see billing page). */}
              <div className="absolute top-3 end-3 bg-green-100 text-primary text-xs font-bold px-2 py-0.5 rounded-full">Plus</div>
              <div className="text-2xl mb-2">📊</div>
              <h4 className="font-semibold text-gray-900 group-hover:text-primary">{t('dashTeaserInsightsTitle')}</h4>
              <p className="text-xs text-gray-500 mt-1">{t('dashTeaserInsightsBody')}</p>
            </Link>

            <Link href="/dashboard/halal" className="bg-white border border-gray-200 rounded-xl p-5 hover:shadow-md transition group relative overflow-hidden">
              <div className="absolute top-3 end-3 bg-green-100 text-primary text-xs font-bold px-2 py-0.5 rounded-full">Plus</div>
              <div className="text-2xl mb-2">🔍</div>
              <h4 className="font-semibold text-gray-900 group-hover:text-primary">{t('dashTeaserHalalTitle')}</h4>
              <p className="text-xs text-gray-500 mt-1">{t('dashTeaserHalalBody')}</p>
            </Link>

            <Link href="/dashboard/net-worth" className="bg-white border border-gray-200 rounded-xl p-5 hover:shadow-md transition group relative overflow-hidden">
              <div className="absolute top-3 end-3 bg-green-100 text-primary text-xs font-bold px-2 py-0.5 rounded-full">Plus</div>
              <div className="text-2xl mb-2">📈</div>
              <h4 className="font-semibold text-gray-900 group-hover:text-primary">{t('dashTeaserNetWorthTitle')}</h4>
              <p className="text-xs text-gray-500 mt-1">{t('dashTeaserNetWorthBody')}</p>
            </Link>
          </div>

          {/* Bottom CTA */}
          <div className="bg-gradient-to-r from-[#1B5E20] to-green-600 rounded-xl p-5 flex items-center justify-between">
            <div className="text-white">
              <p className="font-bold text-lg">{tFmt('dashPlusCtaTitleFmt', [PRICING.plus.monthly])}</p>
              <p className="text-green-200 text-sm">{t('dashPlusCtaBody')}</p>
            </div>
            <Link
              href="/dashboard/billing"
              className="bg-white text-primary px-5 py-2.5 rounded-lg font-semibold text-sm hover:bg-green-50 transition flex-shrink-0"
            >
              {t('halalViewPlans')}
            </Link>
          </div>
        </div>
      )}

      {/* Phase 2.4: Spending breakdown drawer (slides in from the right
          when the user clicks the Spending This Month card). */}
      <SpendingDrillDown
        open={spendingDrillOpen}
        onOpenChange={setSpendingDrillOpen}
        fmt={fmt}
        spending={widgets?.spending ?? null}
        loading={widgetsLoading}
      />
    </div>
  );
}
