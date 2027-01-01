import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';

export type PayPalMode = 'live' | 'sandbox' | 'unconfigured';
export type MembershipTier = 'free' | 'premium' | 'family';
export type MembershipStatus = 'free' | 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete';
export type BillingInterval = 'none' | 'month' | 'year';

export const ARCHIVE_ADMIN_EMAIL = 'donaldridley41@gmail.com';

export interface MembershipPlanDef {
  tier: MembershipTier;
  displayName: string;
  tagline: string;
  monthlyPriceCents: number;
  annualPriceCents: number;
  currency: string;
  storageLimitMb: number;
  maxTrees: number;
  maxFamilySeats: number;
  advancedSearchEnabled: boolean;
  advancedMatchingEnabled: boolean;
  expandedTreeTools: boolean;
  familyCollaborationEnabled: boolean;
  features: string[];
}

export const DEFAULT_MEMBERSHIP_PLANS: MembershipPlanDef[] = [
  {
    tier: 'free',
    displayName: 'Free',
    tagline: 'Open collaborative genealogy for every family historian',
    monthlyPriceCents: 0,
    annualPriceCents: 0,
    currency: 'usd',
    storageLimitMb: 250,
    maxTrees: 10,
    maxFamilySeats: 10,
    advancedSearchEnabled: true,
    advancedMatchingEnabled: true,
    expandedTreeTools: true,
    familyCollaborationEnabled: true,
    features: [
      'Collaborative family trees & member profiles',
      'Open-archive & public historical record search',
      'Interactive timeline, stories & source citations',
      'GEDCOM import, export & printable family books',
    ],
  },
  {
    tier: 'premium',
    displayName: 'Premium',
    tagline: 'Expanded research archive storage and deeper matching tools',
    monthlyPriceCents: 799,
    annualPriceCents: 7999,
    currency: 'usd',
    storageLimitMb: 5120,
    maxTrees: 50,
    maxFamilySeats: 10,
    advancedSearchEnabled: true,
    advancedMatchingEnabled: true,
    expandedTreeTools: true,
    familyCollaborationEnabled: true,
    features: [
      'Everything in Free plus 5 GB archival photo/document space',
      'Expanded multi-generation lineage reports & DNA tools',
      'Priority batch historical record discovery & comparisons',
      'Full citation & evidence binder exports',
    ],
  },
  {
    tier: 'family',
    displayName: 'Family',
    tagline: 'Shared research workspace for up to 10 family collaborators',
    monthlyPriceCents: 1499,
    annualPriceCents: 14999,
    currency: 'usd',
    storageLimitMb: 20480,
    maxTrees: 200,
    maxFamilySeats: 10,
    advancedSearchEnabled: true,
    advancedMatchingEnabled: true,
    expandedTreeTools: true,
    familyCollaborationEnabled: true,
    features: [
      'Everything in Premium plus 20 GB shared household archive',
      'Shared Family Group billing for up to 10 family seats',
      'Collaborative oral histories, recipes, heirlooms & reunions',
      'Centralized receipt history & seat management',
    ],
  },
];

export interface MembershipPolicyState {
  enforcePlanLimits: boolean;
  allowFamilyInvitesWithoutGate: boolean;
  trialDays: number;
  updatedByEmail: string | null;
  updatedAt: string;
}

export interface StoredMemberRecord {
  firebaseUid: string;
  email: string;
  displayName: string;
  bio: string;
  researchFocus: string;
  role: 'member' | 'admin';
  planTier: MembershipTier;
  membershipStatus: MembershipStatus;
  billingInterval: BillingInterval;
  paypalPayerId: string | null;
  paypalSubscriptionId: string | null;
  paypalOrderId: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  canceledAt: string | null;
  manualOverrideReason: string | null;
  storageUsedBytes: number;
  firstRegisteredAt: string;
  lastSeenAt: string;
}

export interface StoredInvoiceRecord {
  id: string;
  firebaseUid: string;
  paypalTransactionId: string;
  paypalSubscriptionId: string | null;
  planTier: MembershipTier;
  amountPaidCents: number;
  currency: string;
  status: string;
  receiptNumber: string | null;
  hostedInvoiceUrl: string | null;
  invoicePdfUrl: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface StoredActivityRecord {
  id: string;
  firebaseUid: string | null;
  actorEmail: string | null;
  eventType: string;
  planTier: string | null;
  details: string;
  createdAt: string;
}

interface PendingCheckoutRecord {
  id: string;
  uid: string;
  email: string;
  planTier: 'premium' | 'family';
  billingInterval: 'month' | 'year';
  flow: 'subscription' | 'order';
  amountCents: number;
  currency: string;
  createdAt: string;
}

interface PlanLimitOverride {
  tier: MembershipTier;
  storageLimitMb: number;
  maxTrees: number;
  maxFamilySeats: number;
}

interface PersistedBillingState {
  members: Record<string, StoredMemberRecord>;
  invoices: StoredInvoiceRecord[];
  activity: StoredActivityRecord[];
  pendingCheckouts: Record<string, PendingCheckoutRecord>;
  processedWebhookIds: string[];
  policy: MembershipPolicyState;
  planOverrides: Record<string, PlanLimitOverride>;
  cachedProducts: Record<string, string>;
  cachedPlans: Record<string, string>;
}

const STATE_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(STATE_DIR, 'paypal-billing-state.json');

let memoryState: PersistedBillingState | null = null;
let cachedOAuthToken: { env: string; token: string; expiresAtMs: number } | null = null;

function createInitialState(): PersistedBillingState {
  return {
    members: {},
    invoices: [],
    activity: [],
    pendingCheckouts: {},
    processedWebhookIds: [],
    policy: {
      enforcePlanLimits: false,
      allowFamilyInvitesWithoutGate: true,
      trialDays: 0,
      updatedByEmail: null,
      updatedAt: new Date().toISOString(),
    },
    planOverrides: {},
    cachedProducts: {},
    cachedPlans: {},
  };
}

function loadState(): PersistedBillingState {
  if (memoryState) return memoryState;
  const fallback = createInitialState();
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedBillingState>;
      memoryState = {
        ...fallback,
        ...parsed,
        members: parsed.members || {},
        invoices: Array.isArray(parsed.invoices) ? parsed.invoices : [],
        activity: Array.isArray(parsed.activity) ? parsed.activity : [],
        pendingCheckouts: parsed.pendingCheckouts || {},
        processedWebhookIds: Array.isArray(parsed.processedWebhookIds) ? parsed.processedWebhookIds : [],
        policy: parsed.policy ? { ...fallback.policy, ...parsed.policy } : fallback.policy,
        planOverrides: parsed.planOverrides || {},
        cachedProducts: parsed.cachedProducts || {},
        cachedPlans: parsed.cachedPlans || {},
      };
      return memoryState;
    }
  } catch {
    // Edge runtime or read-only FS: operate in-memory safely.
  }
  memoryState = fallback;
  return memoryState;
}

function saveState(state: PersistedBillingState): void {
  memoryState = state;
  try {
    if (!fs.existsSync(STATE_DIR)) {
      fs.mkdirSync(STATE_DIR, { recursive: true });
    }
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // Non-fatal in read-only or edge runtimes.
  }
}

function appendActivity(
  state: PersistedBillingState,
  entry: Omit<StoredActivityRecord, 'id' | 'createdAt'>
): void {
  state.activity.unshift({
    id: `act_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    ...entry,
    createdAt: new Date().toISOString(),
  });
  if (state.activity.length > 200) {
    state.activity = state.activity.slice(0, 200);
  }
}

export function getPayPalTargetEnv(): 'live' | 'sandbox' {
  return String(process.env.PAYPAL_ENV || '').trim().toLowerCase() === 'live' ? 'live' : 'sandbox';
}

export function getPayPalApiBase(): string {
  return getPayPalTargetEnv() === 'live'
    ? 'https://api-m.paypal.com'
    : 'https://api-m.sandbox.paypal.com';
}

export function getPayPalWebBase(): string {
  return getPayPalTargetEnv() === 'live' ? 'https://www.paypal.com' : 'https://www.sandbox.paypal.com';
}

export function buildPaymentProviderStatus() {
  const targetEnv = getPayPalTargetEnv();
  const clientId = String(process.env.PAYPAL_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.PAYPAL_CLIENT_SECRET || '').trim();
  const webhookId = String(process.env.PAYPAL_WEBHOOK_ID || '').trim();
  const rawHostedId = String(process.env.PAYPAL_HOSTED_BUTTON_ID || '').trim();
  const isDisabled = rawHostedId === 'none' || rawHostedId === 'disabled';
  const hostedButtonId = isDisabled
    ? ''
    : /^[a-zA-Z0-9]{8,32}$/.test(rawHostedId)
      ? rawHostedId
      : 'PVC2AXZM8GUX6';
  const hasCredentials = Boolean(clientId && clientSecret);

  const missingEnvVars: string[] = [];
  if (!clientId) missingEnvVars.push('PAYPAL_CLIENT_ID');
  if (!clientSecret) missingEnvVars.push('PAYPAL_CLIENT_SECRET');
  if (!webhookId) missingEnvVars.push('PAYPAL_WEBHOOK_ID');

  const webBase = getPayPalWebBase();
  const hostedPaymentUrl = hostedButtonId ? `${webBase}/ncp/payment/${encodeURIComponent(hostedButtonId)}` : '';
  const autopayUrl = `${webBase}/myaccount/autopay/`;

  const state = loadState();
  const hasCachedPlan = (key: string) => Boolean(state.cachedPlans[`${targetEnv}:${key}`]);

  return {
    provider: 'paypal' as const,
    configured: hasCredentials,
    checkoutReady: hasCredentials,
    webhookConfigured: Boolean(webhookId),
    mode: (hasCredentials ? targetEnv : 'unconfigured') as PayPalMode,
    hostedButtonId,
    hostedPaymentUrl,
    autopayUrl,
    missingEnvVars,
    configuredIntervals: {
      premiumMonthly: Boolean(process.env.PAYPAL_PLAN_PREMIUM_MONTHLY || hasCachedPlan('premium:month') || hasCredentials),
      premiumAnnual: Boolean(process.env.PAYPAL_PLAN_PREMIUM_ANNUAL || hasCachedPlan('premium:year') || hasCredentials),
      familyMonthly: Boolean(process.env.PAYPAL_PLAN_FAMILY_MONTHLY || hasCachedPlan('family:month') || hasCredentials),
      familyAnnual: Boolean(process.env.PAYPAL_PLAN_FAMILY_ANNUAL || hasCachedPlan('family:year') || hasCredentials),
    },
  };
}

export function getEffectivePlans(): MembershipPlanDef[] {
  const state = loadState();
  return DEFAULT_MEMBERSHIP_PLANS.map((plan) => {
    const ov = state.planOverrides[plan.tier];
    if (!ov) return plan;
    return {
      ...plan,
      storageLimitMb: Number.isFinite(ov.storageLimitMb) ? Math.max(50, Math.min(102400, ov.storageLimitMb)) : plan.storageLimitMb,
      maxTrees: Number.isFinite(ov.maxTrees) ? Math.max(1, Math.min(500, ov.maxTrees)) : plan.maxTrees,
      maxFamilySeats: Number.isFinite(ov.maxFamilySeats) ? Math.max(1, Math.min(50, ov.maxFamilySeats)) : plan.maxFamilySeats,
    };
  });
}

export function getPolicyState(): MembershipPolicyState {
  return loadState().policy;
}

export function buildEntitlements(member: StoredMemberRecord) {
  const policy = getPolicyState();
  const plans = getEffectivePlans();
  const isAdmin = member.role === 'admin';

  // Effective tier drops to 'free' if past_due/canceled unless active/trialing or admin.
  let effectiveTier: MembershipTier = 'free';
  if (member.planTier === 'premium' || member.planTier === 'family') {
    if (member.membershipStatus === 'active' || member.membershipStatus === 'trialing') {
      effectiveTier = member.planTier;
    }
  }

  const planDef = plans.find((p) => p.tier === effectiveTier) || plans[0];
  const unrestricted = isAdmin || !policy.enforcePlanLimits;

  return {
    effectiveTier,
    isAdmin,
    enforcePlanLimits: policy.enforcePlanLimits,
    storageLimitMb: planDef.storageLimitMb,
    maxTrees: planDef.maxTrees,
    maxFamilySeats: planDef.maxFamilySeats,
    canUseExpandedTreeTools: unrestricted || planDef.expandedTreeTools,
    canUseAdvancedSearch: unrestricted || planDef.advancedSearchEnabled,
    canUseAdvancedMatching: unrestricted || planDef.advancedMatchingEnabled,
    canUseExtraStorage: unrestricted || effectiveTier !== 'free',
    canUseAdditionalResearchTools: unrestricted || effectiveTier !== 'free',
    canInviteFamilyGroup:
      unrestricted || policy.allowFamilyInvitesWithoutGate || effectiveTier === 'family',
  };
}

export function upsertMemberAccount(params: {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
}): { member: StoredMemberRecord; newlyRegistered: boolean } {
  const state = loadState();
  const now = new Date().toISOString();
  const isAdmin = Boolean(params.emailVerified && params.email.toLowerCase() === ARCHIVE_ADMIN_EMAIL);
  const existing = state.members[params.uid];
  const fallbackName = params.displayName?.trim() || params.email.split('@')[0] || 'Family Historian';

  if (!existing) {
    const created: StoredMemberRecord = {
      firebaseUid: params.uid,
      email: params.email,
      displayName: fallbackName,
      bio: '',
      researchFocus: '',
      role: isAdmin ? 'admin' : 'member',
      planTier: 'free',
      membershipStatus: 'free',
      billingInterval: 'none',
      paypalPayerId: null,
      paypalSubscriptionId: null,
      paypalOrderId: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      canceledAt: null,
      manualOverrideReason: null,
      storageUsedBytes: 0,
      firstRegisteredAt: now,
      lastSeenAt: now,
    };
    state.members[params.uid] = created;
    appendActivity(state, {
      firebaseUid: params.uid,
      actorEmail: params.email,
      eventType: 'account_registered',
      planTier: 'free',
      details: 'Member account synced with Heritage Ledger.',
    });
    saveState(state);
    return { member: created, newlyRegistered: true };
  }

  existing.email = params.email || existing.email;
  if (params.displayName && params.displayName.trim()) {
    existing.displayName = params.displayName.trim().slice(0, 120);
  }
  if (isAdmin) existing.role = 'admin';
  existing.lastSeenAt = now;
  saveState(state);
  return { member: existing, newlyRegistered: false };
}

export function updateMemberProfileDetails(params: {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
  bio?: string;
  researchFocus?: string;
}): StoredMemberRecord {
  const { member } = upsertMemberAccount({
    uid: params.uid,
    email: params.email,
    emailVerified: params.emailVerified,
    displayName: params.displayName,
  });
  const state = loadState();
  const target = state.members[params.uid] || member;
  if (typeof params.displayName === 'string' && params.displayName.trim()) {
    target.displayName = params.displayName.trim().slice(0, 120);
  }
  if (typeof params.bio === 'string') {
    target.bio = params.bio.trim().slice(0, 500);
  }
  if (typeof params.researchFocus === 'string') {
    target.researchFocus = params.researchFocus.trim().slice(0, 160);
  }
  target.lastSeenAt = new Date().toISOString();
  state.members[params.uid] = target;
  saveState(state);
  return target;
}

export function getMemberFullPayload(params: {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
}) {
  const { member } = upsertMemberAccount(params);
  const state = loadState();
  const invoices = state.invoices
    .filter((inv) => inv.firebaseUid === params.uid)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const activity = state.activity
    .filter((act) => act.firebaseUid === params.uid)
    .slice(0, 25);

  return {
    dbConfigured: true,
    schemaReady: true,
    persistedInDatabase: true,
    member,
    entitlements: buildEntitlements(member),
    policy: state.policy,
    plans: getEffectivePlans(),
    invoices,
    familyGroup: null,
    activity,
    paymentProvider: buildPaymentProviderStatus(),
  };
}

// ---------- PayPal REST Client ----------

async function getPayPalAccessToken(): Promise<string> {
  const clientId = String(process.env.PAYPAL_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.PAYPAL_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error(
      'PayPal API credentials are not configured. Add PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET in Settings > Secrets.'
    );
  }

  const targetEnv = getPayPalTargetEnv();
  if (cachedOAuthToken && cachedOAuthToken.env === targetEnv && Date.now() < cachedOAuthToken.expiresAtMs) {
    return cachedOAuthToken.token;
  }

  const authBasic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const res = await fetch(`${getPayPalApiBase()}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authBasic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: 'grant_type=client_credentials',
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(`PayPal authentication failed (HTTP ${res.status}).`);
  }

  if (!res.ok || typeof json.access_token !== 'string') {
    const desc =
      typeof json.error_description === 'string'
        ? json.error_description
        : typeof json.message === 'string'
          ? json.message
          : `PayPal OAuth token request failed (HTTP ${res.status}).`;
    throw new Error(desc);
  }

  const expiresIn = typeof json.expires_in === 'number' ? json.expires_in : 3000;
  cachedOAuthToken = {
    env: targetEnv,
    token: json.access_token,
    expiresAtMs: Date.now() + Math.max(60, expiresIn - 60) * 1000,
  };
  return json.access_token;
}

async function paypalFetch<T = Record<string, unknown>>(
  apiPath: string,
  options: {
    method?: string;
    body?: unknown;
    extraHeaders?: Record<string, string>;
  } = {}
): Promise<{ ok: boolean; status: number; data: T }> {
  const token = await getPayPalAccessToken();
  const res = await fetch(`${getPayPalApiBase()}${apiPath}`, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.extraHeaders || {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  return { ok: res.ok, status: res.status, data: data as T };
}

function getEnvPlanId(planTier: 'premium' | 'family', interval: 'month' | 'year'): string {
  if (planTier === 'premium' && interval === 'month') {
    return String(process.env.PAYPAL_PLAN_PREMIUM_MONTHLY || '').trim();
  }
  if (planTier === 'premium' && interval === 'year') {
    return String(process.env.PAYPAL_PLAN_PREMIUM_ANNUAL || '').trim();
  }
  if (planTier === 'family' && interval === 'month') {
    return String(process.env.PAYPAL_PLAN_FAMILY_MONTHLY || '').trim();
  }
  return String(process.env.PAYPAL_PLAN_FAMILY_ANNUAL || '').trim();
}

function inferTierAndIntervalFromPlanId(
  planId: string | undefined | null
): { planTier: 'premium' | 'family'; billingInterval: 'month' | 'year' } | null {
  if (!planId) return null;
  const targetEnv = getPayPalTargetEnv();
  const pairs: Array<['premium' | 'family', 'month' | 'year']> = [
    ['premium', 'month'],
    ['premium', 'year'],
    ['family', 'month'],
    ['family', 'year'],
  ];
  const state = loadState();
  for (const [t, i] of pairs) {
    const envId = getEnvPlanId(t, i);
    if (envId && envId === planId) return { planTier: t, billingInterval: i };
    const cachedId = state.cachedPlans[`${targetEnv}:${t}:${i}`];
    if (cachedId && cachedId === planId) return { planTier: t, billingInterval: i };
  }
  return null;
}

async function ensurePayPalProductAndPlan(
  planTier: 'premium' | 'family',
  billingInterval: 'month' | 'year'
): Promise<string> {
  const fromEnv = getEnvPlanId(planTier, billingInterval);
  if (fromEnv) return fromEnv;

  const targetEnv = getPayPalTargetEnv();
  const state = loadState();
  const cacheKey = `${targetEnv}:${planTier}:${billingInterval}`;
  if (state.cachedPlans[cacheKey]) {
    return state.cachedPlans[cacheKey];
  }

  let productId = state.cachedProducts[targetEnv];
  if (!productId) {
    const prodRes = await paypalFetch<{ id?: string; message?: string }>('/v1/catalogs/products', {
      method: 'POST',
      extraHeaders: {
        'PayPal-Request-Id': `hl-product-${targetEnv}-v1`,
      },
      body: {
        name: 'Heritage Ledger Membership',
        description: 'Collaborative family history, source archives, and shared tree storage',
        type: 'SERVICE',
        category: 'SOFTWARE',
      },
    });
    if (!prodRes.ok || !prodRes.data?.id) {
      throw new Error(prodRes.data?.message || `Failed to create PayPal catalog product (HTTP ${prodRes.status}).`);
    }
    productId = prodRes.data.id;
    state.cachedProducts[targetEnv] = productId;
    saveState(state);
  }

  const plans = getEffectivePlans();
  const planDef = plans.find((p) => p.tier === planTier);
  if (!planDef) throw new Error('Invalid membership plan requested.');
  const cents = billingInterval === 'year' ? planDef.annualPriceCents : planDef.monthlyPriceCents;
  const priceValue = (cents / 100).toFixed(2);
  const planName = `Heritage Ledger ${planDef.displayName} (${billingInterval === 'year' ? 'Annual' : 'Monthly'})`;

  const planRes = await paypalFetch<{ id?: string; message?: string }>('/v1/billing/plans', {
    method: 'POST',
    extraHeaders: {
      'PayPal-Request-Id': `hl-plan-${targetEnv}-${planTier}-${billingInterval}-v1`,
    },
    body: {
      product_id: productId,
      name: planName,
      description: planDef.tagline,
      status: 'ACTIVE',
      billing_cycles: [
        {
          frequency: {
            interval_unit: billingInterval === 'year' ? 'YEAR' : 'MONTH',
            interval_count: 1,
          },
          tenure_type: 'REGULAR',
          sequence: 1,
          total_cycles: 0,
          pricing_scheme: {
            fixed_price: {
              value: priceValue,
              currency_code: 'USD',
            },
          },
        },
      ],
      payment_preferences: {
        auto_bill_outstanding: true,
        setup_fee_failure_action: 'CONTINUE',
        payment_failure_threshold: 3,
      },
    },
  });

  if (!planRes.ok || !planRes.data?.id) {
    throw new Error(planRes.data?.message || `Failed to create PayPal billing plan (HTTP ${planRes.status}).`);
  }

  state.cachedPlans[cacheKey] = planRes.data.id;
  saveState(state);
  return planRes.data.id;
}

function resolveSafeRedirectUrl(rawUrl: string | undefined, req: Request, fallbackQuery: string): string {
  const host = req.get('host');
  const proto = req.headers['x-forwarded-proto']?.toString().split(',')[0] || req.protocol || 'https';
  const requestOrigin = host ? `${proto}://${host}` : '';
  const appUrlOrigin = (() => {
    if (!process.env.APP_URL) return '';
    try {
      return new URL(process.env.APP_URL).origin;
    } catch {
      return '';
    }
  })();
  const defaultOrigin = appUrlOrigin || requestOrigin || 'http://localhost:3000';

  if (!rawUrl || typeof rawUrl !== 'string') {
    return `${defaultOrigin}/${fallbackQuery}`;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return `${defaultOrigin}/${fallbackQuery}`;
    }
    const allowedOrigins = new Set([requestOrigin, appUrlOrigin, defaultOrigin].filter(Boolean));
    if (allowedOrigins.has(parsed.origin)) {
      return parsed.toString();
    }
  } catch {
    // Fall back to safe origin
  }
  return `${defaultOrigin}/${fallbackQuery}`;
}

function computePeriodEnd(startIso: string, interval: 'month' | 'year'): string {
  const d = new Date(startIso);
  if (Number.isNaN(d.getTime())) return new Date(Date.now() + 30 * 86400_000).toISOString();
  if (interval === 'year') {
    d.setUTCFullYear(d.getUTCFullYear() + 1);
  } else {
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return d.toISOString();
}

function recordInvoiceIdempotent(
  state: PersistedBillingState,
  invoice: Omit<StoredInvoiceRecord, 'id' | 'createdAt'>
): StoredInvoiceRecord {
  const existing = state.invoices.find((inv) => inv.paypalTransactionId === invoice.paypalTransactionId);
  if (existing) return existing;
  const created: StoredInvoiceRecord = {
    id: `inv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    ...invoice,
    createdAt: new Date().toISOString(),
  };
  state.invoices.unshift(created);
  if (state.invoices.length > 500) {
    state.invoices = state.invoices.slice(0, 500);
  }
  return created;
}

export async function createPayPalCheckoutSession(params: {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
  planTier: string;
  billingInterval: string;
  checkoutMode?: string;
  successUrl?: string;
  cancelUrl?: string;
  req: Request;
}): Promise<{ checkoutUrl: string; subscriptionId: string; orderId?: string; flow: 'subscription' | 'order' }> {
  if (params.planTier !== 'premium' && params.planTier !== 'family') {
    throw new Error('Select either the Premium or Family plan to check out with PayPal.');
  }
  const interval: 'month' | 'year' = params.billingInterval === 'year' ? 'year' : 'month';
  const planTier = params.planTier as 'premium' | 'family';

  const { member } = upsertMemberAccount({
    uid: params.uid,
    email: params.email,
    emailVerified: params.emailVerified,
    displayName: params.displayName,
  });

  const plans = getEffectivePlans();
  const planDef = plans.find((p) => p.tier === planTier);
  if (!planDef) throw new Error('Membership plan not found.');
  const amountCents = interval === 'year' ? planDef.annualPriceCents : planDef.monthlyPriceCents;
  const priceValue = (amountCents / 100).toFixed(2);

  const successUrl = resolveSafeRedirectUrl(params.successUrl, params.req, '?membership_checkout=success');
  const cancelUrl = resolveSafeRedirectUrl(params.cancelUrl, params.req, '?membership_checkout=canceled');

  const createOrderCheckout = async () => {
    const orderRes = await paypalFetch<{
      id?: string;
      message?: string;
      links?: Array<{ rel?: string; href?: string }>;
    }>('/v2/checkout/orders', {
      method: 'POST',
      extraHeaders: {
        'PayPal-Request-Id': `hl-ord-${params.uid.slice(0, 12)}-${Date.now()}`,
      },
      body: {
        intent: 'CAPTURE',
        purchase_units: [
          {
            reference_id: `${planTier}_${interval}`,
            custom_id: params.uid,
            description: `Heritage Ledger ${planDef.displayName} (${interval === 'year' ? 'Annual' : 'Monthly'})`,
            amount: {
              currency_code: 'USD',
              value: priceValue,
            },
          },
        ],
        payment_source: {
          paypal: {
            experience_context: {
              brand_name: 'Heritage Ledger',
              locale: 'en-US',
              shipping_preference: 'NO_SHIPPING',
              user_action: 'PAY_NOW',
              return_url: successUrl,
              cancel_url: cancelUrl,
            },
          },
        },
      },
    });

    const approveLink =
      orderRes.data?.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href || '';
    if (!orderRes.ok || !orderRes.data?.id || !approveLink) {
      throw new Error(
        orderRes.data?.message || `Unable to start PayPal order checkout (HTTP ${orderRes.status}).`
      );
    }

    const state = loadState();
    state.pendingCheckouts[orderRes.data.id] = {
      id: orderRes.data.id,
      uid: params.uid,
      email: params.email,
      planTier,
      billingInterval: interval,
      flow: 'order',
      amountCents,
      currency: 'usd',
      createdAt: new Date().toISOString(),
    };
    saveState(state);

    return {
      checkoutUrl: approveLink,
      subscriptionId: orderRes.data.id,
      orderId: orderRes.data.id,
      flow: 'order' as const,
    };
  };

  if (params.checkoutMode === 'order') {
    return createOrderCheckout();
  }

  try {
    const planId = await ensurePayPalProductAndPlan(planTier, interval);
    const subRes = await paypalFetch<{
      id?: string;
      message?: string;
      links?: Array<{ rel?: string; href?: string }>;
    }>('/v1/billing/subscriptions', {
      method: 'POST',
      extraHeaders: {
        'PayPal-Request-Id': `hl-sub-${params.uid.slice(0, 12)}-${Date.now()}`,
      },
      body: {
        plan_id: planId,
        custom_id: params.uid,
        subscriber: {
          name: {
            given_name: (member.displayName || 'Member').slice(0, 60),
          },
          email_address: params.email || undefined,
        },
        application_context: {
          brand_name: 'Heritage Ledger',
          locale: 'en-US',
          shipping_preference: 'NO_SHIPPING',
          user_action: 'SUBSCRIBE_NOW',
          return_url: successUrl,
          cancel_url: cancelUrl,
        },
      },
    });

    const approveLink = subRes.data?.links?.find((l) => l.rel === 'approve')?.href || '';
    if (subRes.ok && subRes.data?.id && approveLink) {
      const state = loadState();
      state.pendingCheckouts[subRes.data.id] = {
        id: subRes.data.id,
        uid: params.uid,
        email: params.email,
        planTier,
        billingInterval: interval,
        flow: 'subscription',
        amountCents,
        currency: 'usd',
        createdAt: new Date().toISOString(),
      };
      saveState(state);

      return {
        checkoutUrl: approveLink,
        subscriptionId: subRes.data.id,
        flow: 'subscription',
      };
    }

    // If Subscriptions API fails (e.g., merchant account lacks subscription permissions), fall back to PayPal Orders v2.
    return await createOrderCheckout();
  } catch (err) {
    // Only fall back to Orders if credentials exist and subscription setup failed cleanly.
    if (process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET) {
      try {
        return await createOrderCheckout();
      } catch {
        throw err;
      }
    }
    throw err;
  }
}

export async function verifyPayPalCheckout(params: {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
  subscriptionId?: string;
  orderId?: string;
}): Promise<{ ok: boolean; planTier: MembershipTier; membershipStatus: MembershipStatus; invoice?: StoredInvoiceRecord }> {
  const { member } = upsertMemberAccount({
    uid: params.uid,
    email: params.email,
    emailVerified: params.emailVerified,
    displayName: params.displayName,
  });

  const state = loadState();
  const subId = (params.subscriptionId || '').trim();
  const ordId = (params.orderId || '').trim();

  if (!subId && !ordId) {
    throw new Error('Missing PayPal subscription or order reference to verify.');
  }

  // Case A: Explicit orderId OR pendingCheckout marked as 'order'
  const pendingOrd = ordId ? state.pendingCheckouts[ordId] : undefined;
  const pendingSub = subId ? state.pendingCheckouts[subId] : undefined;

  if ((ordId && !subId) || pendingSub?.flow === 'order') {
    const targetOrderId = ordId || subId;
    if (pendingOrd && pendingOrd.uid !== params.uid) {
      throw new Error('This PayPal checkout belongs to a different member account.');
    }
    if (pendingSub && pendingSub.uid !== params.uid) {
      throw new Error('This PayPal checkout belongs to a different member account.');
    }

    const getRes = await paypalFetch<{
      id?: string;
      status?: string;
      message?: string;
      payer?: { payer_id?: string };
      purchase_units?: Array<{
        reference_id?: string;
        custom_id?: string;
        amount?: { value?: string; currency_code?: string };
        payments?: {
          captures?: Array<{
            id?: string;
            status?: string;
            amount?: { value?: string; currency_code?: string };
            create_time?: string;
          }>;
        };
      }>;
    }>(`/v2/checkout/orders/${encodeURIComponent(targetOrderId)}`);

    if (!getRes.ok) {
      throw new Error(getRes.data?.message || `Unable to verify PayPal order (HTTP ${getRes.status}).`);
    }

    let orderData = getRes.data;
    const orderCustomId = orderData.purchase_units?.[0]?.custom_id;
    if (orderCustomId && orderCustomId !== params.uid) {
      throw new Error('This PayPal payment belongs to another account.');
    }

    if (orderData.status === 'APPROVED') {
      const capRes = await paypalFetch<typeof orderData>(
        `/v2/checkout/orders/${encodeURIComponent(targetOrderId)}/capture`,
        {
          method: 'POST',
          extraHeaders: {
            'PayPal-Request-Id': `hl-cap-${targetOrderId}`,
          },
          body: {},
        }
      );
      if (!capRes.ok) {
        throw new Error(capRes.data?.message || `Failed to capture PayPal payment (HTTP ${capRes.status}).`);
      }
      orderData = capRes.data;
    }

    if (orderData.status !== 'COMPLETED') {
      throw new Error(`PayPal payment is not completed yet (status: ${orderData.status || 'UNKNOWN'}).`);
    }

    const pending = state.pendingCheckouts[targetOrderId];
    const refParts = (orderData.purchase_units?.[0]?.reference_id || '').split('_');
    const resolvedTier: 'premium' | 'family' =
      pending?.planTier || (refParts[0] === 'family' ? 'family' : 'premium');
    const resolvedInterval: 'month' | 'year' =
      pending?.billingInterval || (refParts[1] === 'year' ? 'year' : 'month');

    const plans = getEffectivePlans();
    const planDef = plans.find((p) => p.tier === resolvedTier)!;
    const expectedCents = resolvedInterval === 'year' ? planDef.annualPriceCents : planDef.monthlyPriceCents;
    const capture = orderData.purchase_units?.[0]?.payments?.captures?.[0];
    const paidValue = Number(capture?.amount?.value || orderData.purchase_units?.[0]?.amount?.value || '0');
    const paidCents = Math.round(paidValue * 100);
    if (paidCents < expectedCents) {
      throw new Error('Verified PayPal capture amount does not match the selected membership tier.');
    }

    const now = new Date().toISOString();
    const periodEnd = computePeriodEnd(now, resolvedInterval);
    const updatedMember: StoredMemberRecord = {
      ...member,
      planTier: resolvedTier,
      membershipStatus: 'active',
      billingInterval: resolvedInterval,
      paypalPayerId: orderData.payer?.payer_id || member.paypalPayerId,
      paypalOrderId: orderData.id || targetOrderId,
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: false,
      canceledAt: null,
      lastSeenAt: now,
    };
    state.members[params.uid] = updatedMember;

    const invoice = recordInvoiceIdempotent(state, {
      firebaseUid: params.uid,
      paypalTransactionId: capture?.id || targetOrderId,
      paypalSubscriptionId: null,
      planTier: resolvedTier,
      amountPaidCents: paidCents,
      currency: (capture?.amount?.currency_code || 'usd').toLowerCase(),
      status: 'paid',
      receiptNumber: capture?.id || targetOrderId,
      hostedInvoiceUrl: `${getPayPalWebBase()}/activity/payment/${encodeURIComponent(capture?.id || targetOrderId)}`,
      invoicePdfUrl: null,
      periodStart: now,
      periodEnd,
      paidAt: capture?.create_time || now,
    });

    appendActivity(state, {
      firebaseUid: params.uid,
      actorEmail: params.email,
      eventType: 'checkout_verified',
      planTier: resolvedTier,
      details: `Verified PayPal order ${targetOrderId} (${resolvedTier}, ${resolvedInterval}ly).`,
    });
    delete state.pendingCheckouts[targetOrderId];
    saveState(state);

    return { ok: true, planTier: resolvedTier, membershipStatus: 'active', invoice };
  }

  // Case B: PayPal Subscription ID
  if (pendingSub && pendingSub.uid !== params.uid) {
    throw new Error('This PayPal subscription belongs to another member account.');
  }

  const subRes = await paypalFetch<{
    id?: string;
    plan_id?: string;
    status?: string;
    custom_id?: string;
    start_time?: string;
    message?: string;
    subscriber?: { payer_id?: string; email_address?: string };
    billing_info?: {
      next_billing_time?: string;
      last_payment?: {
        amount?: { value?: string; currency_code?: string };
        time?: string;
      };
    };
  }>(`/v1/billing/subscriptions/${encodeURIComponent(subId)}`);

  if (!subRes.ok || !subRes.data?.id) {
    throw new Error(subRes.data?.message || `Unable to verify PayPal subscription (HTTP ${subRes.status}).`);
  }

  const sub = subRes.data;
  if (sub.custom_id && sub.custom_id !== params.uid) {
    throw new Error('This PayPal subscription is linked to a different user account.');
  }

  const statusUpper = String(sub.status || '').toUpperCase();
  if (statusUpper !== 'ACTIVE' && statusUpper !== 'APPROVED') {
    throw new Error(`PayPal subscription is ${statusUpper || 'PENDING'}, not active yet.`);
  }

  const inferred = inferTierAndIntervalFromPlanId(sub.plan_id) ||
    (pendingSub ? { planTier: pendingSub.planTier, billingInterval: pendingSub.billingInterval } : null);

  const verifiedSubId = sub.id || subId;
  const planTier: 'premium' | 'family' = inferred?.planTier || 'premium';
  const billingInterval: 'month' | 'year' = inferred?.billingInterval || 'month';
  const now = new Date().toISOString();
  const periodStart = sub.start_time || now;
  const periodEnd = sub.billing_info?.next_billing_time || computePeriodEnd(periodStart, billingInterval);

  const updatedMember: StoredMemberRecord = {
    ...member,
    planTier,
    membershipStatus: 'active',
    billingInterval,
    paypalPayerId: sub.subscriber?.payer_id || member.paypalPayerId,
    paypalSubscriptionId: verifiedSubId,
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
    cancelAtPeriodEnd: false,
    canceledAt: null,
    lastSeenAt: now,
  };
  state.members[params.uid] = updatedMember;

  let invoice: StoredInvoiceRecord | undefined;
  const lastPayAmount = Number(sub.billing_info?.last_payment?.amount?.value || '0');
  if (lastPayAmount > 0) {
    const txId = `${verifiedSubId}_initial`;
    invoice = recordInvoiceIdempotent(state, {
      firebaseUid: params.uid,
      paypalTransactionId: txId,
      paypalSubscriptionId: verifiedSubId,
      planTier,
      amountPaidCents: Math.round(lastPayAmount * 100),
      currency: (sub.billing_info?.last_payment?.amount?.currency_code || 'usd').toLowerCase(),
      status: 'paid',
      receiptNumber: txId,
      hostedInvoiceUrl: `${getPayPalWebBase()}/myaccount/autopay/`,
      invoicePdfUrl: null,
      periodStart,
      periodEnd,
      paidAt: sub.billing_info?.last_payment?.time || now,
    });
  }

  appendActivity(state, {
    firebaseUid: params.uid,
    actorEmail: params.email,
    eventType: 'subscription_activated',
    planTier,
    details: `Verified PayPal subscription ${sub.id} (${planTier}, ${billingInterval}ly).`,
  });
  delete state.pendingCheckouts[subId];
  saveState(state);

  return { ok: true, planTier, membershipStatus: 'active', invoice };
}

export async function performPayPalSubscriptionAction(params: {
  uid: string;
  email: string;
  action: 'cancel' | 'suspend' | 'resume';
}): Promise<{ ok: boolean; cancelAtPeriodEnd: boolean; membershipStatus: MembershipStatus; planTier: MembershipTier }> {
  const state = loadState();
  const member = state.members[params.uid];
  if (!member || !member.paypalSubscriptionId) {
    throw new Error('No active PayPal recurring subscription was found on this account.');
  }

  const subId = member.paypalSubscriptionId;
  const endpointAction =
    params.action === 'resume' ? 'activate' : params.action === 'suspend' ? 'suspend' : 'cancel';

  const res = await paypalFetch<{ message?: string }>(
    `/v1/billing/subscriptions/${encodeURIComponent(subId)}/${endpointAction}`,
    {
      method: 'POST',
      body: {
        reason:
          params.action === 'cancel'
            ? 'Member canceled subscription from Heritage Ledger'
            : params.action === 'suspend'
              ? 'Member paused auto-renewal from Heritage Ledger'
              : 'Member resumed subscription from Heritage Ledger',
      },
    }
  );

  // PayPal returns 204 No Content on success
  if (!res.ok && res.status !== 204) {
    throw new Error(res.data?.message || `PayPal rejected the ${params.action} request (HTTP ${res.status}).`);
  }

  const now = new Date().toISOString();
  if (params.action === 'cancel') {
    member.membershipStatus = 'canceled';
    member.planTier = 'free';
    member.cancelAtPeriodEnd = true;
    member.canceledAt = now;
  } else if (params.action === 'suspend') {
    member.membershipStatus = 'past_due';
    member.cancelAtPeriodEnd = true;
  } else {
    member.membershipStatus = 'active';
    member.cancelAtPeriodEnd = false;
    member.canceledAt = null;
  }
  member.lastSeenAt = now;
  state.members[params.uid] = member;

  appendActivity(state, {
    firebaseUid: params.uid,
    actorEmail: params.email,
    eventType: `subscription_${params.action}`,
    planTier: member.planTier,
    details: `PayPal subscription ${subId} ${params.action} action confirmed.`,
  });
  saveState(state);

  return {
    ok: true,
    cancelAtPeriodEnd: member.cancelAtPeriodEnd,
    membershipStatus: member.membershipStatus,
    planTier: member.planTier,
  };
}

export async function processVerifiedPayPalWebhook(req: Request): Promise<{ ok: boolean; ignored?: boolean; eventType?: string }> {
  const webhookId = String(process.env.PAYPAL_WEBHOOK_ID || '').trim();
  const clientId = String(process.env.PAYPAL_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.PAYPAL_CLIENT_SECRET || '').trim();

  if (!webhookId || !clientId || !clientSecret) {
    const err = new Error('PayPal webhook verification is not configured on the server.');
    (err as Error & { statusCode?: number }).statusCode = 503;
    throw err;
  }

  const authAlgo = req.header('paypal-auth-algo') || '';
  const certUrl = req.header('paypal-cert-url') || '';
  const transmissionId = req.header('paypal-transmission-id') || '';
  const transmissionSig = req.header('paypal-transmission-sig') || '';
  const transmissionTime = req.header('paypal-transmission-time') || '';

  if (!authAlgo || !certUrl || !transmissionId || !transmissionSig || !transmissionTime) {
    const err = new Error('Missing required PayPal webhook signature headers.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const webhookEvent = req.body as Record<string, unknown>;
  if (!webhookEvent || typeof webhookEvent !== 'object' || !webhookEvent.event_type) {
    const err = new Error('Malformed PayPal webhook payload.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const verifyRes = await paypalFetch<{ verification_status?: string; message?: string }>(
    '/v1/notifications/verify-webhook-signature',
    {
      method: 'POST',
      body: {
        auth_algo: authAlgo,
        cert_url: certUrl,
        transmission_id: transmissionId,
        transmission_sig: transmissionSig,
        transmission_time: transmissionTime,
        webhook_id: webhookId,
        webhook_event: webhookEvent,
      },
    }
  );

  if (!verifyRes.ok || verifyRes.data?.verification_status !== 'SUCCESS') {
    const err = new Error('Invalid PayPal webhook signature.');
    (err as Error & { statusCode?: number }).statusCode = 401;
    throw err;
  }

  const eventId = String(webhookEvent.id || '');
  const eventType = String(webhookEvent.event_type || '');
  const resource = (webhookEvent.resource || {}) as Record<string, unknown>;
  const state = loadState();

  if (eventId && state.processedWebhookIds.includes(eventId)) {
    return { ok: true, ignored: true, eventType };
  }

  // Locate target member via custom_id or stored paypalSubscriptionId
  const customId = typeof resource.custom_id === 'string' ? resource.custom_id : '';
  const subId =
    typeof resource.billing_agreement_id === 'string'
      ? resource.billing_agreement_id
      : typeof resource.id === 'string' && eventType.startsWith('BILLING.SUBSCRIPTION.')
        ? resource.id
        : '';

  const targetMember =
    (customId && state.members[customId]) ||
    Object.values(state.members).find((m) => subId && m.paypalSubscriptionId === subId) ||
    null;

  const now = new Date().toISOString();
  if (targetMember) {
    if (eventType === 'BILLING.SUBSCRIPTION.ACTIVATED' || eventType === 'BILLING.SUBSCRIPTION.RE-ACTIVATED') {
      const inferred = inferTierAndIntervalFromPlanId(
        typeof resource.plan_id === 'string' ? resource.plan_id : undefined
      );
      if (inferred) {
        targetMember.planTier = inferred.planTier;
        targetMember.billingInterval = inferred.billingInterval;
      }
      targetMember.membershipStatus = 'active';
      targetMember.cancelAtPeriodEnd = false;
      targetMember.canceledAt = null;
      if (subId) targetMember.paypalSubscriptionId = subId;
    } else if (
      eventType === 'BILLING.SUBSCRIPTION.CANCELLED' ||
      eventType === 'BILLING.SUBSCRIPTION.EXPIRED'
    ) {
      targetMember.membershipStatus = 'canceled';
      targetMember.planTier = 'free';
      targetMember.cancelAtPeriodEnd = true;
      targetMember.canceledAt = now;
    } else if (
      eventType === 'BILLING.SUBSCRIPTION.SUSPENDED' ||
      eventType === 'BILLING.SUBSCRIPTION.PAYMENT.FAILED'
    ) {
      targetMember.membershipStatus = 'past_due';
    } else if (eventType === 'PAYMENT.SALE.COMPLETED' || eventType === 'PAYMENT.CAPTURE.COMPLETED') {
      const amountObj = (resource.amount || {}) as { total?: string; value?: string; currency?: string; currency_code?: string };
      const valNum = Number(amountObj.total || amountObj.value || '0');
      const txId = String(resource.id || eventId);
      if (valNum > 0 && txId) {
        recordInvoiceIdempotent(state, {
          firebaseUid: targetMember.firebaseUid,
          paypalTransactionId: txId,
          paypalSubscriptionId: subId || targetMember.paypalSubscriptionId,
          planTier: targetMember.planTier,
          amountPaidCents: Math.round(valNum * 100),
          currency: (amountObj.currency || amountObj.currency_code || 'usd').toLowerCase(),
          status: 'paid',
          receiptNumber: txId,
          hostedInvoiceUrl: `${getPayPalWebBase()}/myaccount/autopay/`,
          invoicePdfUrl: null,
          periodStart: targetMember.currentPeriodStart,
          periodEnd: targetMember.currentPeriodEnd,
          paidAt: now,
        });
      }
    }

    targetMember.lastSeenAt = now;
    state.members[targetMember.firebaseUid] = targetMember;
    appendActivity(state, {
      firebaseUid: targetMember.firebaseUid,
      actorEmail: targetMember.email,
      eventType: `webhook_${eventType.toLowerCase()}`,
      planTier: targetMember.planTier,
      details: `Processed verified PayPal webhook ${eventType} (${eventId || 'no-id'}).`,
    });
  }

  if (eventId) {
    state.processedWebhookIds.unshift(eventId);
    if (state.processedWebhookIds.length > 1000) {
      state.processedWebhookIds = state.processedWebhookIds.slice(0, 1000);
    }
  }
  saveState(state);

  return { ok: true, eventType };
}

export function getBusinessAdminOverviewPayload(adminUser: {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
}) {
  upsertMemberAccount({
    uid: adminUser.uid,
    email: adminUser.email,
    emailVerified: adminUser.emailVerified,
    displayName: adminUser.displayName,
  });

  const state = loadState();
  const members = Object.values(state.members).sort(
    (a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime()
  );
  const paypal = buildPaymentProviderStatus();
  const plans = getEffectivePlans();
  const nowMs = Date.now();
  const ms7d = 7 * 86400_000;
  const ms30d = 30 * 86400_000;

  let freeTier = 0;
  let premiumTier = 0;
  let familyTier = 0;
  let adminTier = 0;
  let freeStatus = 0;
  let activeStatus = 0;
  let trialingStatus = 0;
  let pastDueStatus = 0;
  let canceledStatus = 0;
  let mrrCents = 0;

  for (const m of members) {
    if (m.role === 'admin') adminTier += 1;
    if (m.planTier === 'premium') premiumTier += 1;
    else if (m.planTier === 'family') familyTier += 1;
    else freeTier += 1;

    if (m.membershipStatus === 'active') activeStatus += 1;
    else if (m.membershipStatus === 'trialing') trialingStatus += 1;
    else if (m.membershipStatus === 'past_due') pastDueStatus += 1;
    else if (m.membershipStatus === 'canceled') canceledStatus += 1;
    else freeStatus += 1;

    if (
      (m.membershipStatus === 'active' || m.membershipStatus === 'trialing') &&
      (m.planTier === 'premium' || m.planTier === 'family')
    ) {
      const pDef = plans.find((p) => p.tier === m.planTier);
      if (pDef) {
        mrrCents +=
          m.billingInterval === 'year'
            ? Math.round(pDef.annualPriceCents / 12)
            : pDef.monthlyPriceCents;
      }
    }
  }

  const paidInvoices = state.invoices.filter((inv) => inv.status === 'paid');
  const totalCollectedCents = paidInvoices.reduce((sum, inv) => sum + (inv.amountPaidCents || 0), 0);

  return {
    dbConfigured: true,
    schemaReady: true,
    paypal,
    policy: state.policy,
    plans,
    metrics: {
      totalRegisteredMembers: members.length,
      activeMemberships: members.filter((m) => m.membershipStatus !== 'canceled').length,
      activePaidMemberships: activeStatus + trialingStatus,
      newRegistrations7d: members.filter((m) => nowMs - new Date(m.firstRegisteredAt).getTime() <= ms7d).length,
      newRegistrations30d: members.filter((m) => nowMs - new Date(m.firstRegisteredAt).getTime() <= ms30d).length,
      canceledMemberships: canceledStatus,
      pastDueMemberships: pastDueStatus,
      tierBreakdown: {
        free: freeTier,
        premium: premiumTier,
        family: familyTier,
        admin: adminTier,
      },
      statusBreakdown: {
        free: freeStatus,
        active: activeStatus,
        trialing: trialingStatus,
        past_due: pastDueStatus,
        canceled: canceledStatus,
      },
      revenue: {
        connected: paypal.configured,
        currency: 'usd',
        totalCollectedCents,
        monthlyRecurringRevenueCents: mrrCents,
        paidInvoicesCount: paidInvoices.length,
        note: paypal.configured
          ? `PayPal ${paypal.mode} mode is connected. Checkout sessions and webhook receipts update member entitlements automatically.`
          : 'Configure PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, and PAYPAL_WEBHOOK_ID in Settings > Secrets to enable live server-verified PayPal checkout.',
      },
    },
    members,
    recentInvoices: paidInvoices.slice(0, 25),
    recentActivity: state.activity.slice(0, 40),
  };
}

export function saveBusinessPolicyConfig(params: {
  adminEmail: string;
  enforcePlanLimits: boolean;
  allowFamilyInvitesWithoutGate: boolean;
  plans?: Array<{
    tier: MembershipTier;
    storageLimitMb: number;
    maxTrees: number;
    maxFamilySeats: number;
  }>;
}): { ok: boolean } {
  const state = loadState();
  state.policy = {
    ...state.policy,
    enforcePlanLimits: Boolean(params.enforcePlanLimits),
    allowFamilyInvitesWithoutGate: Boolean(params.allowFamilyInvitesWithoutGate ?? true),
    updatedByEmail: params.adminEmail,
    updatedAt: new Date().toISOString(),
  };

  if (Array.isArray(params.plans)) {
    for (const p of params.plans) {
      if (p.tier === 'free' || p.tier === 'premium' || p.tier === 'family') {
        state.planOverrides[p.tier] = {
          tier: p.tier,
          storageLimitMb: Math.max(50, Math.min(102400, Number(p.storageLimitMb) || 250)),
          maxTrees: Math.max(1, Math.min(500, Number(p.maxTrees) || 10)),
          maxFamilySeats: Math.max(1, Math.min(50, Number(p.maxFamilySeats) || 10)),
        };
      }
    }
  }

  appendActivity(state, {
    firebaseUid: null,
    actorEmail: params.adminEmail,
    eventType: 'policy_updated',
    planTier: null,
    details: `Updated plan policy (enforcePlanLimits=${state.policy.enforcePlanLimits}).`,
  });
  saveState(state);
  return { ok: true };
}

export function updateMemberByAdmin(params: {
  adminEmail: string;
  targetUid: string;
  role?: 'member' | 'admin';
  planTier?: MembershipTier;
  reason?: string;
}): { ok: boolean; member: StoredMemberRecord } {
  const state = loadState();
  const member = state.members[params.targetUid];
  if (!member) {
    throw new Error('Member account not found.');
  }

  if (params.role === 'member' || params.role === 'admin') {
    member.role = params.role;
  }
  if (params.planTier === 'free' || params.planTier === 'premium' || params.planTier === 'family') {
    member.planTier = params.planTier;
    member.membershipStatus = params.planTier === 'free' ? 'free' : 'active';
    if (params.planTier !== 'free' && member.billingInterval === 'none') {
      member.billingInterval = 'month';
    }
  }
  member.manualOverrideReason = params.reason ? String(params.reason).slice(0, 240) : member.manualOverrideReason;
  member.lastSeenAt = new Date().toISOString();
  state.members[params.targetUid] = member;

  appendActivity(state, {
    firebaseUid: member.firebaseUid,
    actorEmail: params.adminEmail,
    eventType: 'admin_member_override',
    planTier: member.planTier,
    details: `Administrator updated ${member.email} to ${member.planTier}/${member.role}${
      params.reason ? ` (${params.reason})` : ''
    }.`,
  });
  saveState(state);
  return { ok: true, member };
}
