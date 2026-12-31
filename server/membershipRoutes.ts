import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';

export type MembershipTier = 'free' | 'premium' | 'family';
export type MembershipStatus = 'free' | 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete';
export type BillingInterval = 'none' | 'month' | 'year';

interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface MembershipRouteDeps {
  getSupabaseClient: () => SupabaseClient | null;
  verifyFirebaseUser: (req: Request) => Promise<VerifiedUser | null>;
  isAdminUser: (supabase: SupabaseClient | null, user: VerifiedUser | null) => Promise<boolean>;
  writeAuditLog: (
    supabase: SupabaseClient,
    user: VerifiedUser,
    action: string,
    entityType: string,
    entityId: string | null,
    metadata?: Record<string, unknown>
  ) => Promise<void>;
  isMissingColumnError: (err?: { code?: string; message?: string } | null) => boolean;
  cleanStr: (val: unknown, maxLen: number) => string;
  cleanNullableStr: (val: unknown, maxLen: number) => string | null;
  cleanSafeUrl: (val: unknown, maxLen?: number) => string | null;
}

interface PlanDefinition {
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

interface PolicySettings {
  enforcePlanLimits: boolean;
  allowFamilyInvitesWithoutGate: boolean;
  trialDays: number;
  updatedByEmail: string | null;
  updatedAt: string;
}

interface MemberRecord {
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
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  canceledAt: string | null;
  manualOverrideReason: string | null;
  storageUsedBytes: number;
  firstRegisteredAt: string;
  lastSeenAt: string;
}

interface InvoiceRecord {
  id: string;
  firebaseUid: string;
  paypalTransactionId: string;
  paypalSubscriptionId: string | null;
  planTier: string;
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

interface ActivityRecord {
  id: string;
  firebaseUid: string | null;
  actorEmail: string | null;
  eventType: string;
  planTier: string | null;
  details: string;
  createdAt: string;
}

const DEFAULT_OWNER_ADMIN_EMAIL = 'donaldridley41@gmail.com';
const DEFAULT_PAYPAL_HOSTED_BUTTON_ID = 'PVC2AXZM8GUX6';

const DEFAULT_PLANS: Record<MembershipTier, PlanDefinition> = {
  free: {
    tier: 'free',
    displayName: 'Free Membership',
    tagline: 'Essential family tree building and open historical search.',
    monthlyPriceCents: 0,
    annualPriceCents: 0,
    currency: 'usd',
    storageLimitMb: 250,
    maxTrees: 5,
    maxFamilySeats: 1,
    advancedSearchEnabled: false,
    advancedMatchingEnabled: false,
    expandedTreeTools: false,
    familyCollaborationEnabled: false,
    features: [
      'Create and manage family trees',
      'Add relatives, dates, and life stories',
      'Search publicly available open archives',
      'Save basic historical discoveries & citations',
    ],
  },
  premium: {
    tier: 'premium',
    displayName: 'Premium Membership',
    tagline: 'Expanded genealogical research, matching, and document storage.',
    monthlyPriceCents: 999,
    annualPriceCents: 9590,
    currency: 'usd',
    storageLimitMb: 5120,
    maxTrees: 25,
    maxFamilySeats: 1,
    advancedSearchEnabled: true,
    advancedMatchingEnabled: true,
    expandedTreeTools: true,
    familyCollaborationEnabled: false,
    features: [
      'All Free membership tools',
      'Expanded family tree & analytical tools',
      'Advanced historical record searches',
      'Higher document storage quota (subject to configured limits)',
      'Advanced record matching & conflict comparison',
      'Additional research exports & timeline packs',
    ],
  },
  family: {
    tier: 'family',
    displayName: 'Family Membership',
    tagline: 'Collaborative research workspace for households & extended branches.',
    monthlyPriceCents: 1799,
    annualPriceCents: 17270,
    currency: 'usd',
    storageLimitMb: 15360,
    maxTrees: 50,
    maxFamilySeats: 6,
    advancedSearchEnabled: true,
    advancedMatchingEnabled: true,
    expandedTreeTools: true,
    familyCollaborationEnabled: true,
    features: [
      'All Premium research & matching tools',
      'Invite family members into a shared group',
      'Collaborate simultaneously on shared family trees',
      'Manage shared family research & review tasks',
      'Expanded household document storage quota',
    ],
  },
};

// Lightweight non-persistent fallback state used ONLY when PostgreSQL (Supabase) is not connected yet.
// Never activates paid subscriptions or pretends payments work.
const fallbackRuntime = {
  policy: {
    enforcePlanLimits: false,
    allowFamilyInvitesWithoutGate: true,
    trialDays: 0,
    updatedByEmail: null,
    updatedAt: new Date().toISOString(),
  } as PolicySettings,
  plans: {
    free: { ...DEFAULT_PLANS.free },
    premium: { ...DEFAULT_PLANS.premium },
    family: { ...DEFAULT_PLANS.family },
  } as Record<MembershipTier, PlanDefinition>,
  members: new Map<string, MemberRecord>(),
  activity: [] as ActivityRecord[],
};

const paypalTokenCache = new Map<string, { accessToken: string; expiresAtMs: number }>();

function isMissingTableErr(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  if (!e) return false;
  const msg = String(e.message || '').toLowerCase();
  return (
    e.code === '42P01' ||
    e.code === 'PGRST205' ||
    (msg.includes('relation') && msg.includes('does not exist')) ||
    msg.includes('could not find the table')
  );
}

function getPayPalConfig() {
  const envRaw = (process.env.PAYPAL_ENV || 'sandbox').trim().toLowerCase();
  const isLive = envRaw === 'live' || envRaw === 'production';
  const apiBase = isLive ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
  const webBase = isLive ? 'https://www.paypal.com' : 'https://www.sandbox.paypal.com';

  const clientId = (process.env.PAYPAL_CLIENT_ID || '').trim();
  const clientSecret = (process.env.PAYPAL_CLIENT_SECRET || '').trim();
  const webhookId = (process.env.PAYPAL_WEBHOOK_ID || '').trim();
  const hostedButtonId = (process.env.PAYPAL_HOSTED_BUTTON_ID || DEFAULT_PAYPAL_HOSTED_BUTTON_ID).trim();

  const planMap: Record<'premium' | 'family', { month: string; year: string }> = {
    premium: {
      month: (process.env.PAYPAL_PLAN_PREMIUM_MONTHLY || '').trim(),
      year: (process.env.PAYPAL_PLAN_PREMIUM_ANNUAL || '').trim(),
    },
    family: {
      month: (process.env.PAYPAL_PLAN_FAMILY_MONTHLY || '').trim(),
      year: (process.env.PAYPAL_PLAN_FAMILY_ANNUAL || '').trim(),
    },
  };

  const missingEnvVars: string[] = [];
  if (!clientId) missingEnvVars.push('PAYPAL_CLIENT_ID');
  if (!clientSecret) missingEnvVars.push('PAYPAL_CLIENT_SECRET');
  if (!webhookId) missingEnvVars.push('PAYPAL_WEBHOOK_ID');
  if (!planMap.premium.month) missingEnvVars.push('PAYPAL_PLAN_PREMIUM_MONTHLY');
  if (!planMap.family.month) missingEnvVars.push('PAYPAL_PLAN_FAMILY_MONTHLY');

  const configured = Boolean(clientId && clientSecret);
  const checkoutReady = Boolean(
    configured && (planMap.premium.month || planMap.premium.year || planMap.family.month || planMap.family.year)
  );
  const mode: 'live' | 'sandbox' | 'unconfigured' = !configured
    ? 'unconfigured'
    : isLive
      ? 'live'
      : 'sandbox';

  return {
    provider: 'paypal' as const,
    apiBase,
    webBase,
    clientId,
    clientSecret,
    webhookId,
    hostedButtonId,
    hostedPaymentUrl: `${webBase}/ncp/payment/${encodeURIComponent(hostedButtonId)}`,
    autopayUrl: `${webBase}/myaccount/autopay/`,
    planMap,
    configured,
    webhookConfigured: Boolean(configured && webhookId),
    checkoutReady,
    mode,
    missingEnvVars,
    configuredIntervals: {
      premiumMonthly: Boolean(planMap.premium.month),
      premiumAnnual: Boolean(planMap.premium.year),
      familyMonthly: Boolean(planMap.family.month),
      familyAnnual: Boolean(planMap.family.year),
    },
  };
}

function serializePublicPayPalProvider(pp: ReturnType<typeof getPayPalConfig>) {
  return {
    provider: pp.provider,
    configured: pp.configured,
    checkoutReady: pp.checkoutReady,
    webhookConfigured: pp.webhookConfigured,
    mode: pp.mode,
    hostedButtonId: pp.hostedButtonId,
    hostedPaymentUrl: pp.hostedPaymentUrl,
    autopayUrl: pp.autopayUrl,
    missingEnvVars: pp.missingEnvVars,
    configuredIntervals: pp.configuredIntervals,
  };
}

function getEnvAdminList(): string[] {
  return (process.env.HISTORICAL_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

function resolveBaseOrigin(req: Request, cleanSafeUrl: (val: unknown, maxLen?: number) => string | null): string {
  const appUrl = cleanSafeUrl(process.env.APP_URL, 300);
  if (appUrl) {
    try {
      return new URL(appUrl).origin;
    } catch {
      // fall through
    }
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'ledgerheritage.online')
    .split(',')[0]
    .trim();
  return `${proto === 'http' ? 'http' : 'https'}://${host}`;
}

function toSafeReturnUrl(
  candidate: unknown,
  fallbackUrl: string,
  allowedOrigin: string
): string {
  if (typeof candidate !== 'string' || !candidate.trim()) return fallbackUrl;
  try {
    const parsed = new URL(candidate.trim());
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.origin === allowedOrigin) {
      return parsed.toString();
    }
  } catch {
    // fallback
  }
  return fallbackUrl;
}

async function getPayPalAccessToken(cfg: ReturnType<typeof getPayPalConfig>): Promise<string> {
  const cacheKey = `${cfg.apiBase}:${cfg.clientId}`;
  const cached = paypalTokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs > Date.now()) {
    return cached.accessToken;
  }

  const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`, 'utf8').toString('base64');
  const resp = await fetch(`${cfg.apiBase}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: 'grant_type=client_credentials',
  });

  const data = (await resp.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
  };
  if (!resp.ok || !data.access_token) {
    throw new Error(data.error_description || `PayPal authentication failed (HTTP ${resp.status})`);
  }

  const ttlMs = Math.max(60_000, ((Number(data.expires_in) || 300) - 60) * 1000);
  paypalTokenCache.set(cacheKey, {
    accessToken: data.access_token,
    expiresAtMs: Date.now() + ttlMs,
  });
  return data.access_token;
}

async function paypalRequest<T = Record<string, unknown>>(
  cfg: ReturnType<typeof getPayPalConfig>,
  method: 'GET' | 'POST',
  path: string,
  jsonBody?: unknown
): Promise<T> {
  const token = await getPayPalAccessToken(cfg);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  let body: string | undefined;
  if (jsonBody !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(jsonBody);
  }

  const resp = await fetch(`${cfg.apiBase}${path}`, { method, headers, body });
  if (resp.status === 204) {
    return {} as T;
  }
  const text = await resp.text();
  const data = (text ? JSON.parse(text) : {}) as Record<string, unknown> & {
    message?: string;
    details?: Array<{ description?: string }>;
  };
  if (!resp.ok) {
    const detailMsg = data.details?.[0]?.description || data.message;
    throw new Error(detailMsg || `PayPal API error (HTTP ${resp.status})`);
  }
  return data as T;
}

function isValidPayPalCertUrl(certUrl: string): boolean {
  try {
    const parsed = new URL(certUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'api.paypal.com' || host.endsWith('.paypal.com');
  } catch {
    return false;
  }
}

async function verifyPayPalWebhookSignature(
  cfg: ReturnType<typeof getPayPalConfig>,
  headers: Request['headers'],
  webhookEvent: unknown
): Promise<{ valid: boolean; reason?: string }> {
  const authAlgo = String(headers['paypal-auth-algo'] || '').trim();
  const certUrl = String(headers['paypal-cert-url'] || '').trim();
  const transmissionId = String(headers['paypal-transmission-id'] || '').trim();
  const transmissionSig = String(headers['paypal-transmission-sig'] || '').trim();
  const transmissionTime = String(headers['paypal-transmission-time'] || '').trim();

  if (!authAlgo || !certUrl || !transmissionId || !transmissionSig || !transmissionTime) {
    return { valid: false, reason: 'Missing required PayPal webhook verification headers.' };
  }
  if (!isValidPayPalCertUrl(certUrl)) {
    return { valid: false, reason: 'Invalid PayPal certificate URL.' };
  }

  try {
    const result = await paypalRequest<{ verification_status?: string }>(
      cfg,
      'POST',
      '/v1/notifications/verify-webhook-signature',
      {
        auth_algo: authAlgo,
        cert_url: certUrl,
        transmission_id: transmissionId,
        transmission_sig: transmissionSig,
        transmission_time: transmissionTime,
        webhook_id: cfg.webhookId,
        webhook_event: webhookEvent,
      }
    );
    if (result.verification_status === 'SUCCESS') {
      return { valid: true };
    }
    return { valid: false, reason: `PayPal signature check returned ${result.verification_status || 'FAILURE'}.` };
  } catch (err) {
    return { valid: false, reason: err instanceof Error ? err.message : 'PayPal signature verification error.' };
  }
}

function mapPayPalStatus(status?: string | null): MembershipStatus {
  const s = String(status || '').toUpperCase();
  if (s === 'ACTIVE' || s === 'TRIALING') return s === 'TRIALING' ? 'trialing' : 'active';
  if (s === 'SUSPENDED' || s === 'PAST_DUE') return 'past_due';
  if (s === 'CANCELLED' || s === 'CANCELED' || s === 'EXPIRED') return 'canceled';
  if (s === 'APPROVAL_PENDING' || s === 'APPROVED' || s === 'INCOMPLETE') return 'incomplete';
  return 'free';
}

function resolveTierFromPayPalPlanId(
  planId: string | null | undefined,
  cfg: ReturnType<typeof getPayPalConfig>
): MembershipTier | null {
  if (!planId) return null;
  if (planId === cfg.planMap.family.month || planId === cfg.planMap.family.year) return 'family';
  if (planId === cfg.planMap.premium.month || planId === cfg.planMap.premium.year) return 'premium';
  return null;
}

function resolveIntervalFromPayPalPlanId(
  planId: string | null | undefined,
  cfg: ReturnType<typeof getPayPalConfig>
): BillingInterval | null {
  if (!planId) return null;
  if (planId === cfg.planMap.family.year || planId === cfg.planMap.premium.year) return 'year';
  if (planId === cfg.planMap.family.month || planId === cfg.planMap.premium.month) return 'month';
  return null;
}

function parseCustomIdMeta(customId: unknown): {
  uid: string | null;
  tier: MembershipTier | null;
  interval: BillingInterval | null;
} {
  if (typeof customId !== 'string' || !customId.trim()) {
    return { uid: null, tier: null, interval: null };
  }
  const [rawUid, rawTier, rawInterval] = customId.split('|');
  const uid = rawUid && rawUid.trim() ? rawUid.trim() : null;
  const tier = rawTier === 'family' ? 'family' : rawTier === 'premium' ? 'premium' : null;
  const interval = rawInterval === 'year' ? 'year' : rawInterval === 'month' ? 'month' : null;
  return { uid, tier, interval };
}

function toCents(amountVal: unknown): number {
  const num = Number(amountVal);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
}

function mapPlanRow(row: Record<string, unknown>): PlanDefinition {
  const tier = (row.tier === 'premium' || row.tier === 'family' ? row.tier : 'free') as MembershipTier;
  const fallback = DEFAULT_PLANS[tier];
  return {
    tier,
    displayName: typeof row.display_name === 'string' ? row.display_name : fallback.displayName,
    tagline: typeof row.tagline === 'string' ? row.tagline : fallback.tagline,
    monthlyPriceCents: typeof row.monthly_price_cents === 'number' ? row.monthly_price_cents : fallback.monthlyPriceCents,
    annualPriceCents: typeof row.annual_price_cents === 'number' ? row.annual_price_cents : fallback.annualPriceCents,
    currency: typeof row.currency === 'string' ? row.currency : 'usd',
    storageLimitMb: typeof row.storage_limit_mb === 'number' ? row.storage_limit_mb : fallback.storageLimitMb,
    maxTrees: typeof row.max_trees === 'number' ? row.max_trees : fallback.maxTrees,
    maxFamilySeats: typeof row.max_family_seats === 'number' ? row.max_family_seats : fallback.maxFamilySeats,
    advancedSearchEnabled:
      typeof row.advanced_search_enabled === 'boolean' ? row.advanced_search_enabled : fallback.advancedSearchEnabled,
    advancedMatchingEnabled:
      typeof row.advanced_matching_enabled === 'boolean'
        ? row.advanced_matching_enabled
        : fallback.advancedMatchingEnabled,
    expandedTreeTools:
      typeof row.expanded_tree_tools === 'boolean' ? row.expanded_tree_tools : fallback.expandedTreeTools,
    familyCollaborationEnabled:
      typeof row.family_collaboration_enabled === 'boolean'
        ? row.family_collaboration_enabled
        : fallback.familyCollaborationEnabled,
    features: Array.isArray(row.features_json)
      ? row.features_json.map((x) => String(x))
      : fallback.features,
  };
}

function mapAccountRow(row: Record<string, unknown>): MemberRecord {
  const tier = (row.plan_tier === 'premium' || row.plan_tier === 'family' ? row.plan_tier : 'free') as MembershipTier;
  const interval = (row.billing_interval === 'month' || row.billing_interval === 'year'
    ? row.billing_interval
    : 'none') as BillingInterval;
  return {
    firebaseUid: String(row.firebase_uid || ''),
    email: String(row.email || ''),
    displayName: String(row.display_name || 'Family Historian'),
    bio: String(row.bio || ''),
    researchFocus: String(row.research_focus || ''),
    role: row.role === 'admin' ? 'admin' : 'member',
    planTier: tier,
    membershipStatus: mapPayPalStatus(typeof row.membership_status === 'string' ? row.membership_status : 'free'),
    billingInterval: interval,
    paypalPayerId: typeof row.paypal_payer_id === 'string' ? row.paypal_payer_id : null,
    paypalSubscriptionId: typeof row.paypal_subscription_id === 'string' ? row.paypal_subscription_id : null,
    currentPeriodStart: typeof row.current_period_start === 'string' ? row.current_period_start : null,
    currentPeriodEnd: typeof row.current_period_end === 'string' ? row.current_period_end : null,
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
    canceledAt: typeof row.canceled_at === 'string' ? row.canceled_at : null,
    manualOverrideReason: typeof row.manual_override_reason === 'string' ? row.manual_override_reason : null,
    storageUsedBytes: typeof row.storage_used_bytes === 'number' ? row.storage_used_bytes : 0,
    firstRegisteredAt: String(row.first_registered_at || row.created_at || new Date().toISOString()),
    lastSeenAt: String(row.last_seen_at || new Date().toISOString()),
  };
}

function computeEntitlements(
  member: MemberRecord,
  plans: Record<MembershipTier, PlanDefinition>,
  policy: PolicySettings
) {
  const effectivePaidActive =
    member.planTier !== 'free' &&
    (member.membershipStatus === 'active' ||
      member.membershipStatus === 'trialing' ||
      Boolean(member.manualOverrideReason));
  const activeTier: MembershipTier = effectivePaidActive ? member.planTier : 'free';
  const plan = plans[activeTier] || plans.free;

  // CRITICAL: When policy.enforcePlanLimits is false (the default), existing promised/working features
  // remain unrestricted unless an administrator explicitly configures and enables limit enforcement.
  const gated = policy.enforcePlanLimits;

  return {
    effectiveTier: activeTier,
    isAdmin: member.role === 'admin',
    enforcePlanLimits: gated,
    storageLimitMb: plan.storageLimitMb,
    maxTrees: plan.maxTrees,
    maxFamilySeats: activeTier === 'family' ? plan.maxFamilySeats : policy.allowFamilyInvitesWithoutGate ? plans.family.maxFamilySeats : 1,
    canUseExpandedTreeTools: !gated || plan.expandedTreeTools || member.role === 'admin',
    canUseAdvancedSearch: !gated || plan.advancedSearchEnabled || member.role === 'admin',
    canUseAdvancedMatching: !gated || plan.advancedMatchingEnabled || member.role === 'admin',
    canUseExtraStorage: !gated || activeTier !== 'free' || member.role === 'admin',
    canUseAdditionalResearchTools: !gated || activeTier !== 'free' || member.role === 'admin',
    canInviteFamilyGroup:
      !gated || policy.allowFamilyInvitesWithoutGate || plan.familyCollaborationEnabled || member.role === 'admin',
  };
}

export function registerMembershipRoutes(app: Express, deps: MembershipRouteDeps): void {
  const {
    getSupabaseClient,
    verifyFirebaseUser,
    isAdminUser,
    writeAuditLog,
    cleanStr,
    cleanNullableStr,
    cleanSafeUrl,
  } = deps;

  async function checkMembershipAdmin(
    supabase: SupabaseClient | null,
    user: VerifiedUser | null
  ): Promise<boolean> {
    if (!user || !user.emailVerified) return false;
    if (await isAdminUser(supabase, user)) return true;
    const envAdmins = getEnvAdminList();
    if (envAdmins.length === 0 && user.email === DEFAULT_OWNER_ADMIN_EMAIL) {
      return true;
    }
    if (supabase) {
      try {
        const { data } = await supabase
          .from('membership_accounts')
          .select('role')
          .eq('firebase_uid', user.uid)
          .maybeSingle();
        if (data?.role === 'admin') return true;
      } catch {
        // schema may not be migrated yet
      }
    }
    return false;
  }

  async function loadPlansAndPolicy(supabase: SupabaseClient | null): Promise<{
    schemaReady: boolean;
    plans: Record<MembershipTier, PlanDefinition>;
    policy: PolicySettings;
  }> {
    if (!supabase) {
      return {
        schemaReady: false,
        plans: fallbackRuntime.plans,
        policy: fallbackRuntime.policy,
      };
    }

    const [plansRes, policyRes] = await Promise.all([
      supabase.from('membership_plans').select('*'),
      supabase.from('membership_policy_settings').select('*').eq('id', 'global').maybeSingle(),
    ]);

    if (plansRes.error && isMissingTableErr(plansRes.error)) {
      return {
        schemaReady: false,
        plans: fallbackRuntime.plans,
        policy: fallbackRuntime.policy,
      };
    }

    const plans: Record<MembershipTier, PlanDefinition> = {
      free: { ...DEFAULT_PLANS.free },
      premium: { ...DEFAULT_PLANS.premium },
      family: { ...DEFAULT_PLANS.family },
    };
    for (const row of plansRes.data || []) {
      const mapped = mapPlanRow(row as Record<string, unknown>);
      plans[mapped.tier] = mapped;
    }

    const pRow = policyRes.data as Record<string, unknown> | null;
    const policy: PolicySettings = pRow
      ? {
          enforcePlanLimits: Boolean(pRow.enforce_plan_limits),
          allowFamilyInvitesWithoutGate:
            pRow.allow_family_invites_without_gate === undefined
              ? true
              : Boolean(pRow.allow_family_invites_without_gate),
          trialDays: typeof pRow.trial_days === 'number' ? pRow.trial_days : 0,
          updatedByEmail: typeof pRow.updated_by_email === 'string' ? pRow.updated_by_email : null,
          updatedAt: typeof pRow.updated_at === 'string' ? pRow.updated_at : new Date().toISOString(),
        }
      : { ...fallbackRuntime.policy };

    return { schemaReady: true, plans, policy };
  }

  async function logMembershipActivity(
    supabase: SupabaseClient | null,
    entry: {
      firebaseUid?: string | null;
      actorEmail?: string | null;
      eventType: string;
      planTier?: string | null;
      details: string;
      metadata?: Record<string, unknown>;
    }
  ): Promise<void> {
    if (!supabase) {
      fallbackRuntime.activity.unshift({
        id: crypto.randomUUID(),
        firebaseUid: entry.firebaseUid || null,
        actorEmail: entry.actorEmail || null,
        eventType: entry.eventType,
        planTier: entry.planTier || null,
        details: entry.details,
        createdAt: new Date().toISOString(),
      });
      if (fallbackRuntime.activity.length > 100) fallbackRuntime.activity.length = 100;
      return;
    }
    try {
      await supabase.from('membership_activity_logs').insert({
        firebase_uid: entry.firebaseUid || null,
        actor_email: entry.actorEmail || null,
        event_type: cleanStr(entry.eventType, 80),
        plan_tier: entry.planTier ? cleanStr(entry.planTier, 32) : null,
        details: cleanStr(entry.details, 400),
        metadata: entry.metadata || {},
      });
    } catch {
      // non-fatal
    }
  }

  async function ensureMemberAccount(
    supabase: SupabaseClient | null,
    user: VerifiedUser,
    displayNameHint?: string
  ): Promise<{ member: MemberRecord; schemaReady: boolean; newlyRegistered: boolean }> {
    const adminFlag = await checkMembershipAdmin(supabase, user);
    const cleanName = cleanStr(displayNameHint || user.email.split('@')[0] || 'Family Historian', 120);

    if (!supabase) {
      const existing = fallbackRuntime.members.get(user.uid);
      const nowIso = new Date().toISOString();
      if (existing) {
        existing.email = user.email || existing.email;
        if (displayNameHint) existing.displayName = cleanName;
        if (adminFlag) existing.role = 'admin';
        existing.lastSeenAt = nowIso;
        return { member: existing, schemaReady: false, newlyRegistered: false };
      }
      const created: MemberRecord = {
        firebaseUid: user.uid,
        email: user.email,
        displayName: cleanName,
        bio: '',
        researchFocus: '',
        role: adminFlag ? 'admin' : 'member',
        planTier: 'free',
        membershipStatus: 'free',
        billingInterval: 'none',
        paypalPayerId: null,
        paypalSubscriptionId: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        manualOverrideReason: null,
        storageUsedBytes: 0,
        firstRegisteredAt: nowIso,
        lastSeenAt: nowIso,
      };
      fallbackRuntime.members.set(user.uid, created);
      await logMembershipActivity(null, {
        firebaseUid: user.uid,
        actorEmail: user.email,
        eventType: 'member_registered',
        planTier: 'free',
        details: `${cleanName} registered with a Free membership (session preview mode).`,
      });
      return { member: created, schemaReady: false, newlyRegistered: true };
    }

    const existingRes = await supabase
      .from('membership_accounts')
      .select('*')
      .eq('firebase_uid', user.uid)
      .maybeSingle();

    if (existingRes.error && isMissingTableErr(existingRes.error)) {
      const fallbackRes = await ensureMemberAccount(null, user, displayNameHint);
      return { ...fallbackRes, schemaReady: false };
    }

    if (existingRes.data) {
      const row = existingRes.data as Record<string, unknown>;
      const nextRole = adminFlag ? 'admin' : row.role === 'admin' ? 'admin' : 'member';
      const patch: Record<string, unknown> = {
        last_seen_at: new Date().toISOString(),
      };
      if (user.email && user.email !== row.email) patch.email = user.email;
      if (nextRole !== row.role) patch.role = nextRole;
      if (displayNameHint && !String(row.display_name || '').trim()) {
        patch.display_name = cleanName;
      }
      await supabase.from('membership_accounts').update(patch).eq('firebase_uid', user.uid);
      const merged = mapAccountRow({ ...row, ...patch });
      return { member: merged, schemaReady: true, newlyRegistered: false };
    }

    const nowIso = new Date().toISOString();
    const insertPayload = {
      firebase_uid: user.uid,
      email: user.email || `${user.uid}@firebase.local`,
      display_name: cleanName,
      role: adminFlag ? 'admin' : 'member',
      plan_tier: 'free',
      membership_status: 'free',
      billing_interval: 'none',
      first_registered_at: nowIso,
      last_seen_at: nowIso,
    };
    const { data: inserted, error: insertErr } = await supabase
      .from('membership_accounts')
      .insert(insertPayload)
      .select('*')
      .single();

    if (insertErr || !inserted) {
      const fallbackRes = await ensureMemberAccount(null, user, displayNameHint);
      return { ...fallbackRes, schemaReady: false };
    }

    await logMembershipActivity(supabase, {
      firebaseUid: user.uid,
      actorEmail: user.email,
      eventType: 'member_registered',
      planTier: 'free',
      details: `${cleanName} (${user.email}) registered a Heritage Ledger account.`,
    });

    return { member: mapAccountRow(inserted as Record<string, unknown>), schemaReady: true, newlyRegistered: true };
  }

  // 1. Public Plan Catalog & PayPal Readiness
  app.get('/api/membership/plans', async (_req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    const paypal = getPayPalConfig();
    const { schemaReady, plans, policy } = await loadPlansAndPolicy(supabase);

    return res.json({
      dbConfigured: Boolean(supabase),
      schemaReady,
      policy,
      plans: [plans.free, plans.premium, plans.family],
      paymentProvider: serializePublicPayPalProvider(paypal),
    });
  });

  // 2. Sync Member Account on Sign-In (idempotent registration)
  app.post('/api/membership/sync-account', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const displayName = cleanStr(req.body?.displayName, 120);
    const supabase = getSupabaseClient();
    const { member, schemaReady, newlyRegistered } = await ensureMemberAccount(supabase, user, displayName);
    return res.json({ ok: true, newlyRegistered, dbConfigured: Boolean(supabase), schemaReady, member });
  });

  // 3. Authenticated Member Portal State (account, plan, entitlements, invoices, family group, activity)
  app.get('/api/membership/me', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const supabase = getSupabaseClient();
    const paypal = getPayPalConfig();
    const { schemaReady: plansReady, plans, policy } = await loadPlansAndPolicy(supabase);
    const { member, schemaReady: memberReady } = await ensureMemberAccount(supabase, user);
    const schemaReady = plansReady && memberReady;

    let invoices: InvoiceRecord[] = [];
    let activity: ActivityRecord[] = [];
    let familyGroup: {
      id: string;
      ownerUid: string;
      groupName: string;
      description: string;
      maxSeats: number;
      isGroupOwner: boolean;
      members: Array<{
        id: string;
        memberUid: string | null;
        invitedEmail: string;
        role: string;
        inviteCode: string | null;
        status: string;
        joinedAt: string | null;
        createdAt: string;
      }>;
    } | null = null;

    if (supabase && schemaReady) {
      const [invRes, actRes, ownedGroupRes, membershipRowsRes] = await Promise.all([
        supabase
          .from('membership_invoices')
          .select('*')
          .eq('firebase_uid', user.uid)
          .order('created_at', { ascending: false })
          .limit(24),
        supabase
          .from('membership_activity_logs')
          .select('*')
          .eq('firebase_uid', user.uid)
          .order('created_at', { ascending: false })
          .limit(20),
        supabase.from('family_groups').select('*').eq('owner_uid', user.uid).maybeSingle(),
        supabase
          .from('family_group_members')
          .select('group_id')
          .or(`member_uid.eq.${user.uid},invited_email.eq.${user.email}`)
          .eq('status', 'active')
          .limit(1),
      ]);

      invoices = (invRes.data || []).map((r: Record<string, unknown>) => ({
        id: String(r.id || ''),
        firebaseUid: String(r.firebase_uid || ''),
        paypalTransactionId: String(r.paypal_transaction_id || ''),
        paypalSubscriptionId: typeof r.paypal_subscription_id === 'string' ? r.paypal_subscription_id : null,
        planTier: String(r.plan_tier || 'premium'),
        amountPaidCents: typeof r.amount_paid_cents === 'number' ? r.amount_paid_cents : 0,
        currency: String(r.currency || 'usd'),
        status: String(r.status || 'paid'),
        receiptNumber: typeof r.receipt_number === 'string' ? r.receipt_number : null,
        hostedInvoiceUrl: typeof r.hosted_invoice_url === 'string' ? r.hosted_invoice_url : null,
        invoicePdfUrl: typeof r.invoice_pdf_url === 'string' ? r.invoice_pdf_url : null,
        periodStart: typeof r.period_start === 'string' ? r.period_start : null,
        periodEnd: typeof r.period_end === 'string' ? r.period_end : null,
        paidAt: typeof r.paid_at === 'string' ? r.paid_at : null,
        createdAt: String(r.created_at || ''),
      }));

      activity = (actRes.data || []).map((a: Record<string, unknown>) => ({
        id: String(a.id || ''),
        firebaseUid: typeof a.firebase_uid === 'string' ? a.firebase_uid : null,
        actorEmail: typeof a.actor_email === 'string' ? a.actor_email : null,
        eventType: String(a.event_type || ''),
        planTier: typeof a.plan_tier === 'string' ? a.plan_tier : null,
        details: String(a.details || ''),
        createdAt: String(a.created_at || ''),
      }));

      let groupRow = ownedGroupRes.data as Record<string, unknown> | null;
      if (!groupRow && membershipRowsRes.data?.[0]?.group_id) {
        const gRes = await supabase
          .from('family_groups')
          .select('*')
          .eq('id', membershipRowsRes.data[0].group_id)
          .maybeSingle();
        groupRow = (gRes.data as Record<string, unknown> | null) || null;
      }

      if (groupRow?.id) {
        const gmRes = await supabase
          .from('family_group_members')
          .select('*')
          .eq('group_id', groupRow.id)
          .order('created_at', { ascending: true });
        familyGroup = {
          id: String(groupRow.id),
          ownerUid: String(groupRow.owner_uid || ''),
          groupName: String(groupRow.group_name || 'Family Research Group'),
          description: String(groupRow.description || ''),
          maxSeats: typeof groupRow.max_seats === 'number' ? groupRow.max_seats : 6,
          isGroupOwner: groupRow.owner_uid === user.uid,
          members: (gmRes.data || []).map((m: Record<string, unknown>) => ({
            id: String(m.id || ''),
            memberUid: typeof m.member_uid === 'string' ? m.member_uid : null,
            invitedEmail: String(m.invited_email || ''),
            role: String(m.role || 'editor'),
            inviteCode: typeof m.invite_code === 'string' ? m.invite_code : null,
            status: String(m.status || 'pending'),
            joinedAt: typeof m.joined_at === 'string' ? m.joined_at : null,
            createdAt: String(m.created_at || ''),
          })),
        };
      }
    } else {
      activity = fallbackRuntime.activity.filter((a) => a.firebaseUid === user.uid).slice(0, 15);
    }

    const entitlements = computeEntitlements(member, plans, policy);

    return res.json({
      dbConfigured: Boolean(supabase),
      schemaReady,
      persistedInDatabase: Boolean(supabase && schemaReady),
      member,
      entitlements,
      policy,
      plans: [plans.free, plans.premium, plans.family],
      invoices,
      familyGroup,
      activity,
      paymentProvider: serializePublicPayPalProvider(paypal),
    });
  });

  // 4. Member Profile Update (non-privileged fields only; never edits planTier, role, or billing)
  app.patch('/api/membership/profile', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const displayName = cleanStr(req.body?.displayName, 120);
    const bio = cleanStr(req.body?.bio, 500);
    const researchFocus = cleanStr(req.body?.researchFocus, 160);
    if (!displayName) {
      return res.status(400).json({ error: 'Display name cannot be empty.' });
    }

    const supabase = getSupabaseClient();
    const { member, schemaReady } = await ensureMemberAccount(supabase, user, displayName);

    if (supabase && schemaReady) {
      const { data, error } = await supabase
        .from('membership_accounts')
        .update({
          display_name: displayName,
          bio,
          research_focus: researchFocus,
          updated_at: new Date().toISOString(),
        })
        .eq('firebase_uid', user.uid)
        .select('*')
        .single();
      if (error || !data) {
        return res.status(500).json({ error: 'Failed to update member profile.' });
      }
      await logMembershipActivity(supabase, {
        firebaseUid: user.uid,
        actorEmail: user.email,
        eventType: 'profile_updated',
        planTier: member.planTier,
        details: `${displayName} updated their member profile.`,
      });
      return res.json({ ok: true, member: mapAccountRow(data as Record<string, unknown>) });
    }

    member.displayName = displayName;
    member.bio = bio;
    member.researchFocus = researchFocus;
    return res.json({ ok: true, persistedInDatabase: false, member });
  });

  // 5. PayPal Subscription Checkout (strictly requires configured PayPal REST credentials & Plan ID)
  app.post('/api/membership/checkout', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user || !user.emailVerified) {
      return res.status(401).json({ error: 'Verified member sign-in is required to start PayPal checkout.' });
    }

    const planTier = req.body?.planTier === 'family' ? 'family' : req.body?.planTier === 'premium' ? 'premium' : null;
    const billingInterval = req.body?.billingInterval === 'year' ? 'year' : 'month';
    if (!planTier) {
      return res.status(400).json({ error: 'Select a valid paid plan (premium or family).' });
    }

    const paypal = getPayPalConfig();
    if (!paypal.configured) {
      return res.status(503).json({
        code: 'PAYMENT_PROVIDER_UNCONFIGURED',
        error:
          'PayPal Subscriptions API is not configured yet. Set PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_WEBHOOK_ID, and your PayPal Plan IDs in host secrets before starting subscription checkout.',
        missingEnvVars: paypal.missingEnvVars,
      });
    }

    const planId = paypal.planMap[planTier][billingInterval];
    if (!planId) {
      const expectedVar = `PAYPAL_PLAN_${planTier.toUpperCase()}_${billingInterval === 'year' ? 'ANNUAL' : 'MONTHLY'}`;
      return res.status(503).json({
        code: 'PAYPAL_PLAN_UNCONFIGURED',
        error: `PayPal Plan ID ${expectedVar} is not configured yet for ${planTier} (${billingInterval}ly).`,
        missingEnvVars: [expectedVar],
      });
    }

    const supabase = getSupabaseClient();
    const { member } = await ensureMemberAccount(supabase, user);
    const origin = resolveBaseOrigin(req, cleanSafeUrl);
    const successUrl = toSafeReturnUrl(
      req.body?.successUrl,
      `${origin}/?membership_checkout=success`,
      origin
    );
    const cancelUrl = toSafeReturnUrl(
      req.body?.cancelUrl,
      `${origin}/?membership_checkout=canceled`,
      origin
    );

    const nameParts = member.displayName.trim().split(/\s+/);
    const givenName = nameParts[0] || 'Family';
    const surname = nameParts.slice(1).join(' ') || 'Historian';

    try {
      const sub = await paypalRequest<{
        id: string;
        status?: string;
        links?: Array<{ rel?: string; href?: string }>;
      }>(paypal, 'POST', '/v1/billing/subscriptions', {
        plan_id: planId,
        custom_id: `${user.uid}|${planTier}|${billingInterval}`,
        subscriber: {
          email_address: user.email,
          name: {
            given_name: givenName.slice(0, 60),
            surname: surname.slice(0, 60),
          },
        },
        application_context: {
          brand_name: 'Heritage Ledger',
          locale: 'en-US',
          shipping_preference: 'NO_SHIPPING',
          user_action: 'SUBSCRIBE_NOW',
          return_url: successUrl,
          cancel_url: cancelUrl,
        },
      });

      const approveHref = sub.links?.find((l) => l.rel === 'approve')?.href;
      const checkoutUrl = cleanSafeUrl(approveHref, 1000);
      if (!checkoutUrl) {
        throw new Error('PayPal did not return an approval URL for this subscription.');
      }

      await logMembershipActivity(supabase, {
        firebaseUid: user.uid,
        actorEmail: user.email,
        eventType: 'checkout_initiated',
        planTier,
        details: `Initiated PayPal subscription checkout (${sub.id}) for ${planTier} (${billingInterval}ly).`,
      });

      return res.json({ checkoutUrl, subscriptionId: sub.id });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to create PayPal subscription checkout.',
      });
    }
  });

  // 6. Verify Approved PayPal Subscription on Return (supplements webhook delivery)
  app.post('/api/membership/checkout/verify', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const subscriptionId = cleanStr(req.body?.subscriptionId, 96);
    if (!subscriptionId || !/^[A-Za-z0-9_-]{8,80}$/.test(subscriptionId)) {
      return res.status(400).json({ error: 'Valid PayPal subscription ID is required.' });
    }

    const paypal = getPayPalConfig();
    if (!paypal.configured) {
      return res.status(503).json({ error: 'PayPal is not configured yet.' });
    }

    try {
      let sub = await paypalRequest<{
        id: string;
        plan_id?: string;
        status?: string;
        custom_id?: string;
        start_time?: string;
        subscriber?: {
          payer_id?: string;
          email_address?: string;
        };
        billing_info?: {
          next_billing_time?: string;
          last_payment?: {
            amount?: { currency_code?: string; value?: string };
            time?: string;
          };
        };
      }>(paypal, 'GET', `/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}`);

      const customMeta = parseCustomIdMeta(sub.custom_id);
      const subEmail = String(sub.subscriber?.email_address || '').toLowerCase();
      const ownsSubscription =
        customMeta.uid === user.uid || (!customMeta.uid && subEmail && subEmail === user.email.toLowerCase());
      if (!ownsSubscription) {
        return res.status(403).json({ error: 'This PayPal subscription belongs to another member.' });
      }

      if (String(sub.status || '').toUpperCase() === 'APPROVED') {
        await paypalRequest(
          paypal,
          'POST',
          `/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}/activate`,
          { reason: 'Activated on Heritage Ledger return verification' }
        );
        sub = await paypalRequest(paypal, 'GET', `/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}`);
      }

      const mappedStatus = mapPayPalStatus(sub.status);
      if (mappedStatus !== 'active' && mappedStatus !== 'trialing') {
        return res.status(400).json({
          error: `PayPal subscription status is "${sub.status || 'UNKNOWN'}". Complete approval in PayPal first.`,
        });
      }

      const tier: MembershipTier =
        resolveTierFromPayPalPlanId(sub.plan_id, paypal) || customMeta.tier || 'premium';
      const interval: BillingInterval =
        resolveIntervalFromPayPalPlanId(sub.plan_id, paypal) || customMeta.interval || 'month';

      const supabase = getSupabaseClient();
      const { schemaReady } = await ensureMemberAccount(supabase, user);

      if (supabase && schemaReady) {
        await supabase
          .from('membership_accounts')
          .update({
            plan_tier: tier,
            membership_status: mappedStatus,
            billing_interval: interval,
            paypal_payer_id: sub.subscriber?.payer_id || null,
            paypal_subscription_id: sub.id,
            current_period_start: sub.billing_info?.last_payment?.time || sub.start_time || new Date().toISOString(),
            current_period_end: sub.billing_info?.next_billing_time || null,
            cancel_at_period_end: false,
            canceled_at: null,
            manual_override_reason: null,
            updated_at: new Date().toISOString(),
          })
          .eq('firebase_uid', user.uid);

        const lastPay = sub.billing_info?.last_payment;
        const cents = toCents(lastPay?.amount?.value);
        if (cents > 0) {
          let txId = `pp_sub_${sub.id}_${(lastPay?.time || 'init').slice(0, 10)}`;
          try {
            const startDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
            const endDate = new Date().toISOString();
            const txList = await paypalRequest<{
              transactions?: Array<{ id?: string; status?: string }>;
            }>(
              paypal,
              'GET',
              `/v1/billing/subscriptions/${encodeURIComponent(sub.id)}/transactions?start_time=${encodeURIComponent(startDate)}&end_time=${encodeURIComponent(endDate)}`
            );
            const completed = txList.transactions?.find((t) => String(t.status || '').toUpperCase() === 'COMPLETED' && t.id);
            if (completed?.id) txId = completed.id;
          } catch {
            // fallback txId still safely deduped
          }

          await supabase.from('membership_invoices').upsert(
            {
              firebase_uid: user.uid,
              paypal_transaction_id: txId,
              paypal_subscription_id: sub.id,
              plan_tier: tier,
              amount_paid_cents: cents,
              currency: String(lastPay?.amount?.currency_code || 'USD').toLowerCase(),
              status: 'paid',
              receipt_number: txId,
              period_start: lastPay?.time || sub.start_time || new Date().toISOString(),
              period_end: sub.billing_info?.next_billing_time || null,
              paid_at: lastPay?.time || new Date().toISOString(),
            },
            { onConflict: 'paypal_transaction_id' }
          );
        }
      }

      await logMembershipActivity(supabase, {
        firebaseUid: user.uid,
        actorEmail: user.email,
        eventType: 'subscription_activated',
        planTier: tier,
        details: `Verified PayPal subscription ${sub.id} for ${tier} membership (${mappedStatus}).`,
      });

      return res.json({ ok: true, planTier: tier, membershipStatus: mappedStatus });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to verify PayPal subscription.',
      });
    }
  });

  // 7. PayPal Billing & Automatic Payments Management Link
  app.post('/api/membership/portal', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const paypal = getPayPalConfig();
    return res.json({ portalUrl: paypal.autopayUrl });
  });

  // 8. Pause (Suspend), Resume (Activate), or Cancel PayPal Subscription
  app.post('/api/membership/subscription/:action', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const action =
      req.params.action === 'cancel'
        ? 'cancel'
        : req.params.action === 'suspend'
          ? 'suspend'
          : req.params.action === 'resume'
            ? 'resume'
            : null;
    if (!action) return res.status(404).json({ error: 'Unknown PayPal subscription action.' });

    const paypal = getPayPalConfig();
    if (!paypal.configured) {
      return res.status(503).json({ error: 'PayPal Subscriptions API is not configured yet.' });
    }

    const supabase = getSupabaseClient();
    const { member, schemaReady } = await ensureMemberAccount(supabase, user);
    if (!member.paypalSubscriptionId) {
      return res.status(400).json({ error: 'No active PayPal subscription ID found on this account.' });
    }

    const subIdEnc = encodeURIComponent(member.paypalSubscriptionId);
    try {
      let nextStatus: MembershipStatus = member.membershipStatus;
      let nextTier: MembershipTier = member.planTier;
      let nextInterval: BillingInterval = member.billingInterval;
      let cancelAtPeriodEnd = false;
      let canceledAt: string | null = member.canceledAt;

      if (action === 'cancel') {
        await paypalRequest(paypal, 'POST', `/v1/billing/subscriptions/${subIdEnc}/cancel`, {
          reason: 'Member requested subscription cancellation via Heritage Ledger',
        });
        nextStatus = 'canceled';
        nextTier = 'free';
        nextInterval = 'none';
        cancelAtPeriodEnd = false;
        canceledAt = new Date().toISOString();
      } else if (action === 'suspend') {
        await paypalRequest(paypal, 'POST', `/v1/billing/subscriptions/${subIdEnc}/suspend`, {
          reason: 'Member paused auto-renewal via Heritage Ledger',
        });
        nextStatus = 'past_due';
        cancelAtPeriodEnd = true;
      } else {
        await paypalRequest(paypal, 'POST', `/v1/billing/subscriptions/${subIdEnc}/activate`, {
          reason: 'Member resumed subscription via Heritage Ledger',
        });
        nextStatus = 'active';
        cancelAtPeriodEnd = false;
        canceledAt = null;
      }

      if (supabase && schemaReady) {
        await supabase
          .from('membership_accounts')
          .update({
            plan_tier: nextTier,
            membership_status: nextStatus,
            billing_interval: nextInterval,
            cancel_at_period_end: cancelAtPeriodEnd,
            canceled_at: canceledAt,
            updated_at: new Date().toISOString(),
          })
          .eq('firebase_uid', user.uid);
      }

      await logMembershipActivity(supabase, {
        firebaseUid: user.uid,
        actorEmail: user.email,
        eventType:
          action === 'cancel'
            ? 'subscription_canceled'
            : action === 'suspend'
              ? 'subscription_paused'
              : 'subscription_resumed',
        planTier: nextTier,
        details:
          action === 'cancel'
            ? `Canceled PayPal subscription ${member.paypalSubscriptionId}.`
            : action === 'suspend'
              ? `Paused auto-renewal on PayPal subscription ${member.paypalSubscriptionId}.`
              : `Resumed PayPal subscription ${member.paypalSubscriptionId}.`,
      });

      return res.json({
        ok: true,
        cancelAtPeriodEnd,
        membershipStatus: nextStatus,
        planTier: nextTier,
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to update PayPal subscription.',
      });
    }
  });

  // 9. Verified PayPal Webhook Endpoint (PayPal signature API verified + idempotent)
  app.post('/api/membership/paypal/webhook', async (req: Request, res: Response) => {
    const paypal = getPayPalConfig();
    if (!paypal.configured || !paypal.webhookId) {
      return res.status(503).json({
        error: 'PayPal webhook verification requires PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, and PAYPAL_WEBHOOK_ID.',
      });
    }

    const rawBody =
      typeof (req as unknown as { rawBody?: string }).rawBody === 'string'
        ? (req as unknown as { rawBody: string }).rawBody
        : typeof req.body === 'string'
          ? req.body
          : '';

    let event: {
      id?: string;
      event_type?: string;
      resource?: Record<string, unknown>;
    };
    try {
      event = rawBody ? JSON.parse(rawBody) : (req.body as typeof event);
    } catch {
      return res.status(400).json({ error: 'Invalid JSON webhook body.' });
    }

    if (!event?.id || !event?.event_type) {
      return res.status(400).json({ error: 'Malformed PayPal event payload.' });
    }

    const verification = await verifyPayPalWebhookSignature(paypal, req.headers, event);
    if (!verification.valid) {
      return res.status(400).json({ error: verification.reason || 'Invalid PayPal webhook signature.' });
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      return res.status(200).json({ received: true, persisted: false });
    }

    // Idempotency check
    const existingEv = await supabase
      .from('membership_payment_events')
      .select('paypal_event_id')
      .eq('paypal_event_id', event.id)
      .maybeSingle();

    if (existingEv.data?.paypal_event_id) {
      return res.json({ received: true, duplicate: true });
    }

    const resource = (event.resource || {}) as Record<string, unknown>;
    const customMeta = parseCustomIdMeta(resource.custom_id ?? resource.custom);
    const subscriber = (resource.subscriber as { payer_id?: string; email_address?: string } | undefined) || {};
    const payerId = typeof subscriber.payer_id === 'string' ? subscriber.payer_id : null;
    const subscriptionId =
      event.event_type.startsWith('BILLING.SUBSCRIPTION.') && typeof resource.id === 'string'
        ? resource.id
        : typeof resource.billing_agreement_id === 'string'
          ? resource.billing_agreement_id
          : null;

    let firebaseUid = customMeta.uid;
    if (!firebaseUid && subscriptionId) {
      const lookup = await supabase
        .from('membership_accounts')
        .select('firebase_uid')
        .eq('paypal_subscription_id', subscriptionId)
        .maybeSingle();
      firebaseUid = typeof lookup.data?.firebase_uid === 'string' ? lookup.data.firebase_uid : null;
    }
    if (!firebaseUid && subscriber.email_address) {
      const emailLookup = await supabase
        .from('membership_accounts')
        .select('firebase_uid')
        .ilike('email', subscriber.email_address.trim())
        .maybeSingle();
      firebaseUid = typeof emailLookup.data?.firebase_uid === 'string' ? emailLookup.data.firebase_uid : null;
    }

    let eventAmountCents: number | null = null;
    let eventCurrency: string | null = null;

    try {
      if (
        (event.event_type === 'BILLING.SUBSCRIPTION.ACTIVATED' ||
          event.event_type === 'BILLING.SUBSCRIPTION.CREATED' ||
          event.event_type === 'BILLING.SUBSCRIPTION.UPDATED' ||
          event.event_type === 'BILLING.SUBSCRIPTION.RE-ACTIVATED') &&
        firebaseUid
      ) {
        const planId = typeof resource.plan_id === 'string' ? resource.plan_id : null;
        const tier = resolveTierFromPayPalPlanId(planId, paypal) || customMeta.tier || 'premium';
        const interval: BillingInterval =
          resolveIntervalFromPayPalPlanId(planId, paypal) || customMeta.interval || 'month';
        const status = mapPayPalStatus(typeof resource.status === 'string' ? resource.status : 'ACTIVE');
        const billingInfo = (resource.billing_info as {
          next_billing_time?: string;
          last_payment?: { time?: string };
        } | undefined) || {};

        await supabase
          .from('membership_accounts')
          .update({
            plan_tier: tier,
            membership_status: status,
            billing_interval: interval,
            paypal_payer_id: payerId,
            paypal_subscription_id: subscriptionId,
            current_period_start:
              billingInfo.last_payment?.time ||
              (typeof resource.start_time === 'string' ? resource.start_time : new Date().toISOString()),
            current_period_end:
              typeof billingInfo.next_billing_time === 'string' ? billingInfo.next_billing_time : null,
            cancel_at_period_end: false,
            canceled_at: null,
            manual_override_reason: null,
            updated_at: new Date().toISOString(),
          })
          .eq('firebase_uid', firebaseUid);

        await logMembershipActivity(supabase, {
          firebaseUid,
          eventType: 'paypal_subscription_synced',
          planTier: tier,
          details: `PayPal event ${event.event_type} synced ${tier} membership (${status}).`,
        });
      } else if (event.event_type === 'BILLING.SUBSCRIPTION.SUSPENDED' && firebaseUid) {
        await supabase
          .from('membership_accounts')
          .update({
            membership_status: 'past_due',
            cancel_at_period_end: true,
            updated_at: new Date().toISOString(),
          })
          .eq('firebase_uid', firebaseUid);

        await logMembershipActivity(supabase, {
          firebaseUid,
          eventType: 'subscription_suspended',
          details: `PayPal subscription ${subscriptionId || ''} suspended.`,
        });
      } else if (
        (event.event_type === 'BILLING.SUBSCRIPTION.CANCELLED' ||
          event.event_type === 'BILLING.SUBSCRIPTION.EXPIRED') &&
        firebaseUid
      ) {
        await supabase
          .from('membership_accounts')
          .update({
            plan_tier: 'free',
            membership_status: 'canceled',
            billing_interval: 'none',
            cancel_at_period_end: false,
            canceled_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('firebase_uid', firebaseUid);

        await logMembershipActivity(supabase, {
          firebaseUid,
          eventType: 'subscription_canceled',
          planTier: 'free',
          details: 'PayPal subscription canceled/expired; account reverted to Free membership.',
        });
      } else if (event.event_type === 'BILLING.SUBSCRIPTION.PAYMENT.FAILED' && firebaseUid) {
        await supabase
          .from('membership_accounts')
          .update({ membership_status: 'past_due', updated_at: new Date().toISOString() })
          .eq('firebase_uid', firebaseUid);

        await logMembershipActivity(supabase, {
          firebaseUid,
          eventType: 'payment_failed',
          details: 'PayPal recurring subscription payment failed; marked past_due.',
        });
      } else if (event.event_type === 'PAYMENT.SALE.COMPLETED' && firebaseUid) {
        const txId = typeof resource.id === 'string' ? resource.id : `pp_sale_${event.id}`;
        const amountObj = (resource.amount as { total?: string; value?: string; currency?: string; currency_code?: string } | undefined) || {};
        const amountCents = toCents(amountObj.total ?? amountObj.value);
        const currency = String(amountObj.currency || amountObj.currency_code || 'USD').toLowerCase();
        eventAmountCents = amountCents;
        eventCurrency = currency;

        const acctRes = await supabase
          .from('membership_accounts')
          .select('plan_tier')
          .eq('firebase_uid', firebaseUid)
          .maybeSingle();
        const planTier = typeof acctRes.data?.plan_tier === 'string' ? acctRes.data.plan_tier : customMeta.tier || 'premium';

        await supabase.from('membership_invoices').upsert(
          {
            firebase_uid: firebaseUid,
            paypal_transaction_id: txId,
            paypal_subscription_id: subscriptionId,
            plan_tier: planTier,
            amount_paid_cents: amountCents,
            currency,
            status: 'paid',
            receipt_number: txId,
            paid_at: typeof resource.create_time === 'string' ? resource.create_time : new Date().toISOString(),
          },
          { onConflict: 'paypal_transaction_id' }
        );

        await logMembershipActivity(supabase, {
          firebaseUid,
          eventType: 'payment_succeeded',
          planTier,
          details: `Verified PayPal payment receipt ${(amountCents / 100).toFixed(2)} ${currency.toUpperCase()}.`,
        });
      } else if (
        (event.event_type === 'PAYMENT.SALE.REFUNDED' || event.event_type === 'PAYMENT.CAPTURE.REFUNDED') &&
        typeof resource.sale_id === 'string'
      ) {
        await supabase
          .from('membership_invoices')
          .update({ status: 'refunded' })
          .eq('paypal_transaction_id', resource.sale_id);
      }

      await supabase.from('membership_payment_events').insert({
        paypal_event_id: event.id,
        event_type: event.event_type,
        firebase_uid: firebaseUid,
        paypal_payer_id: payerId,
        paypal_subscription_id: subscriptionId,
        amount_cents: eventAmountCents,
        currency: eventCurrency,
        status: 'processed',
        payload_summary: {
          status: resource.status || null,
          plan_id: resource.plan_id || null,
        },
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to process PayPal webhook event.',
      });
    }

    return res.json({ received: true });
  });

  // 10. Family Membership Group Management (Shared Family Research)
  app.post('/api/membership/family-group', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const groupName = cleanStr(req.body?.groupName, 120);
    const description = cleanStr(req.body?.description, 400);
    if (!groupName) return res.status(400).json({ error: 'Family group name is required.' });

    const supabase = getSupabaseClient();
    const { plans, policy } = await loadPlansAndPolicy(supabase);
    const { member, schemaReady } = await ensureMemberAccount(supabase, user);
    const entitlements = computeEntitlements(member, plans, policy);

    if (!entitlements.canInviteFamilyGroup) {
      return res.status(403).json({
        error: 'Your current membership limits require a Family membership to create a shared family research group.',
      });
    }

    if (!supabase || !schemaReady) {
      return res.status(503).json({
        error:
          'Shared Family Research Groups require Supabase PostgreSQL (migration 009). You can still invite relatives directly onto any family tree using Tree Collaboration invites.',
      });
    }

    const existing = await supabase
      .from('family_groups')
      .select('*')
      .eq('owner_uid', user.uid)
      .maybeSingle();

    if (existing.data) {
      const { data: updated, error } = await supabase
        .from('family_groups')
        .update({
          group_name: groupName,
          description,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.data.id)
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: 'Failed to update family research group.' });
      return res.json({ ok: true, group: updated });
    }

    const { data: created, error } = await supabase
      .from('family_groups')
      .insert({
        owner_uid: user.uid,
        group_name: groupName,
        description,
        max_seats: entitlements.maxFamilySeats,
      })
      .select('*')
      .single();

    if (error || !created) {
      return res.status(500).json({ error: 'Failed to create family research group.' });
    }

    await supabase.from('family_group_members').insert({
      group_id: created.id,
      member_uid: user.uid,
      invited_email: user.email,
      role: 'owner',
      status: 'active',
      invited_by_uid: user.uid,
      joined_at: new Date().toISOString(),
    });

    await logMembershipActivity(supabase, {
      firebaseUid: user.uid,
      actorEmail: user.email,
      eventType: 'family_group_created',
      planTier: member.planTier,
      details: `Created shared family research group "${groupName}".`,
    });

    return res.json({ ok: true, group: created });
  });

  app.post('/api/membership/family-group/invite', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const invitedEmail = cleanStr(req.body?.email, 180).toLowerCase();
    const role = req.body?.role === 'viewer' ? 'viewer' : 'editor';
    if (!invitedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(invitedEmail)) {
      return res.status(400).json({ error: 'Enter a valid email address to invite.' });
    }

    const supabase = getSupabaseClient();
    const { plans, policy } = await loadPlansAndPolicy(supabase);
    const { member, schemaReady } = await ensureMemberAccount(supabase, user);
    const entitlements = computeEntitlements(member, plans, policy);

    if (!supabase || !schemaReady) {
      return res.status(503).json({
        error: 'Connect Supabase PostgreSQL (migration 009) to save shared family group seats.',
      });
    }

    const groupRes = await supabase.from('family_groups').select('*').eq('owner_uid', user.uid).maybeSingle();
    if (!groupRes.data) {
      return res.status(404).json({ error: 'Create your shared family research group first.' });
    }

    const membersRes = await supabase
      .from('family_group_members')
      .select('id, status')
      .eq('group_id', groupRes.data.id)
      .neq('status', 'revoked');

    const activeCount = (membersRes.data || []).length;
    const seatCap = Math.min(Number(groupRes.data.max_seats || 6), entitlements.maxFamilySeats);
    if (policy.enforcePlanLimits && activeCount >= seatCap) {
      return res.status(403).json({
        error: `Seat limit reached (${activeCount}/${seatCap}). Adjust seats or upgrade plan to add more family members.`,
      });
    }

    const inviteCode = `FAM-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const { data: inviteRow, error } = await supabase
      .from('family_group_members')
      .insert({
        group_id: groupRes.data.id,
        invited_email: invitedEmail,
        role,
        invite_code: inviteCode,
        status: 'pending',
        invited_by_uid: user.uid,
      })
      .select('*')
      .single();

    if (error || !inviteRow) {
      return res.status(500).json({ error: 'Failed to create family invitation.' });
    }

    await logMembershipActivity(supabase, {
      firebaseUid: user.uid,
      actorEmail: user.email,
      eventType: 'family_member_invited',
      planTier: member.planTier,
      details: `Invited ${invitedEmail} as ${role} to "${groupRes.data.group_name}".`,
    });

    return res.json({ ok: true, invite: inviteRow });
  });

  app.post('/api/membership/family-group/join', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const code = cleanStr(req.body?.inviteCode, 64).toUpperCase();
    if (!code) return res.status(400).json({ error: 'Enter a valid family group invite code.' });

    const supabase = getSupabaseClient();
    const { schemaReady } = await ensureMemberAccount(supabase, user);
    if (!supabase || !schemaReady) {
      return res.status(503).json({ error: 'Family groups database is not configured yet.' });
    }

    const invRes = await supabase
      .from('family_group_members')
      .select('*')
      .eq('invite_code', code)
      .maybeSingle();

    if (!invRes.data || invRes.data.status === 'revoked') {
      return res.status(404).json({ error: 'Invite code was not found or has been revoked.' });
    }

    const { error } = await supabase
      .from('family_group_members')
      .update({
        member_uid: user.uid,
        status: 'active',
        joined_at: new Date().toISOString(),
      })
      .eq('id', invRes.data.id);

    if (error) return res.status(500).json({ error: 'Unable to join family research group.' });

    await logMembershipActivity(supabase, {
      firebaseUid: user.uid,
      actorEmail: user.email,
      eventType: 'family_member_joined',
      details: `${user.email} joined a shared family research group.`,
    });

    return res.json({ ok: true });
  });

  app.delete('/api/membership/family-group/members/:memberId', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const memberId = cleanStr(req.params.memberId, 64);
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Database not configured.' });

    const groupRes = await supabase.from('family_groups').select('id, owner_uid').eq('owner_uid', user.uid).maybeSingle();
    if (!groupRes.data) return res.status(403).json({ error: 'Only the family group owner can remove members.' });

    const { error } = await supabase
      .from('family_group_members')
      .update({ status: 'revoked' })
      .eq('id', memberId)
      .eq('group_id', groupRes.data.id)
      .neq('role', 'owner');

    if (error) return res.status(500).json({ error: 'Failed to revoke member access.' });
    return res.json({ ok: true });
  });

  // 11. Administrator Business & Membership Analytics Dashboard
  app.get('/api/admin/business/overview', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const supabase = getSupabaseClient();
    const isAdmin = await checkMembershipAdmin(supabase, user);
    if (!isAdmin) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }

    const paypal = getPayPalConfig();
    const publicPayPal = serializePublicPayPalProvider(paypal);
    const { schemaReady, plans, policy } = await loadPlansAndPolicy(supabase);

    if (!supabase || !schemaReady) {
      const members = Array.from(fallbackRuntime.members.values());
      return res.json({
        dbConfigured: Boolean(supabase),
        schemaReady: false,
        paypal: publicPayPal,
        policy,
        plans: [plans.free, plans.premium, plans.family],
        metrics: {
          totalRegisteredMembers: members.length,
          activeMemberships: members.length,
          newRegistrations7d: members.length,
          newRegistrations30d: members.length,
          canceledMemberships: 0,
          pastDueMemberships: 0,
          tierBreakdown: {
            free: members.filter((m) => m.planTier === 'free').length,
            premium: members.filter((m) => m.planTier === 'premium').length,
            family: members.filter((m) => m.planTier === 'family').length,
            admin: members.filter((m) => m.role === 'admin').length,
          },
          statusBreakdown: {
            free: members.length,
            active: 0,
            trialing: 0,
            past_due: 0,
            canceled: 0,
          },
          revenue: {
            connected: paypal.configured,
            currency: 'usd',
            totalCollectedCents: 0,
            monthlyRecurringRevenueCents: 0,
            paidInvoicesCount: 0,
            note: paypal.configured
              ? 'PayPal API is connected. Run Supabase migration 009 to persist webhook revenue and invoice receipts.'
              : 'Connect your PayPal REST credentials and Supabase migration 009 to automate subscriptions and track live revenue.',
          },
        },
        members: members.slice(0, 50),
        recentInvoices: [],
        recentActivity: fallbackRuntime.activity.slice(0, 30),
      });
    }

    const [accountsRes, invoicesRes, activityRes] = await Promise.all([
      supabase
        .from('membership_accounts')
        .select('*')
        .order('first_registered_at', { ascending: false })
        .limit(500),
      supabase
        .from('membership_invoices')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100),
      supabase
        .from('membership_activity_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(40),
    ]);

    const accounts = (accountsRes.data || []).map((r: Record<string, unknown>) => mapAccountRow(r));
    const nowMs = Date.now();
    const d7Ms = 7 * 24 * 60 * 60 * 1000;
    const d30Ms = 30 * 24 * 60 * 60 * 1000;

    let new7d = 0;
    let new30d = 0;
    let canceledCount = 0;
    let pastDueCount = 0;
    let activePaidCount = 0;
    let freeActiveCount = 0;
    let mrrCents = 0;

    const tierBreakdown = { free: 0, premium: 0, family: 0, admin: 0 };
    const statusBreakdown = { free: 0, active: 0, trialing: 0, past_due: 0, canceled: 0 };

    for (const acc of accounts) {
      const regMs = new Date(acc.firstRegisteredAt).getTime();
      if (Number.isFinite(regMs)) {
        if (nowMs - regMs <= d7Ms) new7d += 1;
        if (nowMs - regMs <= d30Ms) new30d += 1;
      }
      if (acc.role === 'admin') tierBreakdown.admin += 1;
      tierBreakdown[acc.planTier] += 1;

      if (acc.membershipStatus === 'canceled') {
        canceledCount += 1;
        statusBreakdown.canceled += 1;
      } else if (acc.membershipStatus === 'past_due') {
        pastDueCount += 1;
        statusBreakdown.past_due += 1;
      } else if (acc.membershipStatus === 'active' || acc.membershipStatus === 'trialing') {
        activePaidCount += 1;
        if (acc.membershipStatus === 'trialing') statusBreakdown.trialing += 1;
        else statusBreakdown.active += 1;

        if (!acc.manualOverrideReason && acc.paypalSubscriptionId) {
          const plan = plans[acc.planTier];
          mrrCents +=
            acc.billingInterval === 'year'
              ? Math.round(plan.annualPriceCents / 12)
              : plan.monthlyPriceCents;
        }
      } else {
        freeActiveCount += 1;
        statusBreakdown.free += 1;
      }
    }

    const invoices = (invoicesRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id || ''),
      firebaseUid: String(r.firebase_uid || ''),
      paypalTransactionId: String(r.paypal_transaction_id || ''),
      planTier: String(r.plan_tier || 'premium'),
      amountPaidCents: typeof r.amount_paid_cents === 'number' ? r.amount_paid_cents : 0,
      currency: String(r.currency || 'usd'),
      status: String(r.status || 'paid'),
      receiptNumber: typeof r.receipt_number === 'string' ? r.receipt_number : null,
      paidAt: typeof r.paid_at === 'string' ? r.paid_at : null,
      createdAt: String(r.created_at || ''),
    }));

    const paidInvoices = invoices.filter((i) => i.status === 'paid');
    const totalCollectedCents = paidInvoices.reduce((sum, i) => sum + i.amountPaidCents, 0);

    const recentActivity = (activityRes.data || []).map((a: Record<string, unknown>) => ({
      id: String(a.id || ''),
      firebaseUid: typeof a.firebase_uid === 'string' ? a.firebase_uid : null,
      actorEmail: typeof a.actor_email === 'string' ? a.actor_email : null,
      eventType: String(a.event_type || ''),
      planTier: typeof a.plan_tier === 'string' ? a.plan_tier : null,
      details: String(a.details || ''),
      createdAt: String(a.created_at || ''),
    }));

    return res.json({
      dbConfigured: true,
      schemaReady: true,
      paypal: publicPayPal,
      policy,
      plans: [plans.free, plans.premium, plans.family],
      metrics: {
        totalRegisteredMembers: accounts.length,
        activeMemberships: freeActiveCount + activePaidCount,
        activePaidMemberships: activePaidCount,
        newRegistrations7d: new7d,
        newRegistrations30d: new30d,
        canceledMemberships: canceledCount,
        pastDueMemberships: pastDueCount,
        tierBreakdown,
        statusBreakdown,
        revenue: {
          connected: paypal.configured,
          currency: 'usd',
          totalCollectedCents,
          monthlyRecurringRevenueCents: mrrCents,
          paidInvoicesCount: paidInvoices.length,
          note: paypal.configured
            ? 'Showing verified PayPal receipt totals and active PayPal subscription MRR.'
            : 'PayPal Subscriptions API is not connected yet. Revenue stays $0 until PayPal payments are processed.',
        },
      },
      members: accounts,
      recentInvoices: invoices.slice(0, 25),
      recentActivity,
    });
  });

  // 12. Administrator Policy & Plan Limits Configuration
  app.patch('/api/admin/business/policy', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const supabase = getSupabaseClient();
    const isAdmin = await checkMembershipAdmin(supabase, user);
    if (!isAdmin) return res.status(403).json({ error: 'Authorized administrator access required.' });

    const enforcePlanLimits = Boolean(req.body?.enforcePlanLimits);
    const allowFamilyInvitesWithoutGate =
      req.body?.allowFamilyInvitesWithoutGate === undefined
        ? true
        : Boolean(req.body.allowFamilyInvitesWithoutGate);

    const planUpdates = Array.isArray(req.body?.plans) ? req.body.plans : [];

    if (!supabase) {
      fallbackRuntime.policy = {
        enforcePlanLimits,
        allowFamilyInvitesWithoutGate,
        trialDays: 0,
        updatedByEmail: user.email,
        updatedAt: new Date().toISOString(),
      };
      return res.json({ ok: true, persistedInDatabase: false, policy: fallbackRuntime.policy });
    }

    const { error: polErr } = await supabase.from('membership_policy_settings').upsert({
      id: 'global',
      enforce_plan_limits: enforcePlanLimits,
      allow_family_invites_without_gate: allowFamilyInvitesWithoutGate,
      updated_by_email: user.email,
      updated_at: new Date().toISOString(),
    });
    if (polErr) {
      return res.status(500).json({ error: 'Failed to save membership policy settings.' });
    }

    for (const p of planUpdates) {
      if (!p || (p.tier !== 'free' && p.tier !== 'premium' && p.tier !== 'family')) continue;
      const storageLimitMb = Math.max(50, Math.min(102400, Number(p.storageLimitMb) || 250));
      const maxTrees = Math.max(1, Math.min(500, Number(p.maxTrees) || 5));
      const maxFamilySeats = Math.max(1, Math.min(50, Number(p.maxFamilySeats) || 1));
      await supabase
        .from('membership_plans')
        .update({
          storage_limit_mb: storageLimitMb,
          max_trees: maxTrees,
          max_family_seats: maxFamilySeats,
          updated_at: new Date().toISOString(),
        })
        .eq('tier', p.tier);
    }

    await writeAuditLog(supabase, user, 'update_membership_policy', 'membership_policy', 'global', {
      enforcePlanLimits,
      allowFamilyInvitesWithoutGate,
    });
    await logMembershipActivity(supabase, {
      firebaseUid: user.uid,
      actorEmail: user.email,
      eventType: 'policy_updated',
      details: `Admin ${user.email} set enforce_plan_limits=${String(enforcePlanLimits)}.`,
    });

    return res.json({ ok: true });
  });

  // 13. Administrator Member Account Role / Complimentary Override Management
  app.patch('/api/admin/business/members/:uid', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const supabase = getSupabaseClient();
    const isAdmin = await checkMembershipAdmin(supabase, user);
    if (!isAdmin) return res.status(403).json({ error: 'Authorized administrator access required.' });

    const targetUid = cleanStr(req.params.uid, 128);
    if (!targetUid) return res.status(400).json({ error: 'Target member UID is required.' });

    if (!supabase) {
      return res.status(503).json({ error: 'Connect Supabase PostgreSQL (migration 009) to manage member accounts.' });
    }

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (req.body?.role === 'admin' || req.body?.role === 'member') {
      patch.role = req.body.role;
    }
    if (req.body?.planTier === 'free' || req.body?.planTier === 'premium' || req.body?.planTier === 'family') {
      patch.plan_tier = req.body.planTier;
      patch.membership_status = req.body.planTier === 'free' ? 'free' : 'active';
      patch.manual_override_reason =
        req.body.planTier === 'free'
          ? null
          : cleanNullableStr(req.body?.reason, 200) || `Granted by admin (${user.email})`;
    }

    const { data, error } = await supabase
      .from('membership_accounts')
      .update(patch)
      .eq('firebase_uid', targetUid)
      .select('*')
      .single();

    if (error || !data) {
      return res.status(404).json({ error: 'Member account not found.' });
    }

    await writeAuditLog(supabase, user, 'admin_update_member', 'membership_account', targetUid, patch);
    await logMembershipActivity(supabase, {
      firebaseUid: targetUid,
      actorEmail: user.email,
      eventType: 'admin_member_updated',
      planTier: typeof patch.plan_tier === 'string' ? patch.plan_tier : null,
      details: `Admin ${user.email} updated account ${data.email} (${Object.keys(patch).join(', ')}).`,
    });

    return res.json({ ok: true, member: mapAccountRow(data as Record<string, unknown>) });
  });
}
