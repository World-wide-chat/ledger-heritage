import { apiFetchJson } from './historicalDbClient';
import type { BillingInterval, MembershipStatus, MembershipTier } from '../types';

export interface MembershipPlanInfo {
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

export interface MembershipPolicy {
  enforcePlanLimits: boolean;
  allowFamilyInvitesWithoutGate: boolean;
  trialDays: number;
  updatedByEmail: string | null;
  updatedAt: string;
}

export interface PaymentProviderStatus {
  provider: 'paypal';
  configured: boolean;
  checkoutReady: boolean;
  webhookConfigured: boolean;
  mode: 'live' | 'sandbox' | 'unconfigured';
  hostedButtonId: string;
  hostedPaymentUrl: string;
  autopayUrl: string;
  missingEnvVars: string[];
  configuredIntervals: {
    premiumMonthly: boolean;
    premiumAnnual: boolean;
    familyMonthly: boolean;
    familyAnnual: boolean;
  };
}

export interface MemberAccountRecord {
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

export interface MembershipEntitlements {
  effectiveTier: MembershipTier;
  isAdmin: boolean;
  enforcePlanLimits: boolean;
  storageLimitMb: number;
  maxTrees: number;
  maxFamilySeats: number;
  canUseExpandedTreeTools: boolean;
  canUseAdvancedSearch: boolean;
  canUseAdvancedMatching: boolean;
  canUseExtraStorage: boolean;
  canUseAdditionalResearchTools: boolean;
  canInviteFamilyGroup: boolean;
}

export interface MembershipInvoiceItem {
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

export interface FamilyGroupMemberItem {
  id: string;
  memberUid: string | null;
  invitedEmail: string;
  role: string;
  inviteCode: string | null;
  status: string;
  joinedAt: string | null;
  createdAt: string;
}

export interface FamilyGroupInfo {
  id: string;
  ownerUid: string;
  groupName: string;
  description: string;
  maxSeats: number;
  isGroupOwner: boolean;
  members: FamilyGroupMemberItem[];
}

export interface MembershipActivityItem {
  id: string;
  firebaseUid: string | null;
  actorEmail: string | null;
  eventType: string;
  planTier: string | null;
  details: string;
  createdAt: string;
}

export interface MembershipMeResponse {
  dbConfigured: boolean;
  schemaReady: boolean;
  persistedInDatabase: boolean;
  member: MemberAccountRecord;
  entitlements: MembershipEntitlements;
  policy: MembershipPolicy;
  plans: MembershipPlanInfo[];
  invoices: MembershipInvoiceItem[];
  familyGroup: FamilyGroupInfo | null;
  activity: MembershipActivityItem[];
  paymentProvider: PaymentProviderStatus;
}

export interface MembershipPlansResponse {
  dbConfigured: boolean;
  schemaReady: boolean;
  policy: MembershipPolicy;
  plans: MembershipPlanInfo[];
  paymentProvider: PaymentProviderStatus;
}

export interface BusinessAdminOverview {
  dbConfigured: boolean;
  schemaReady: boolean;
  paypal: PaymentProviderStatus;
  policy: MembershipPolicy;
  plans: MembershipPlanInfo[];
  metrics: {
    totalRegisteredMembers: number;
    activeMemberships: number;
    activePaidMemberships?: number;
    newRegistrations7d: number;
    newRegistrations30d: number;
    canceledMemberships: number;
    pastDueMemberships: number;
    tierBreakdown: {
      free: number;
      premium: number;
      family: number;
      admin: number;
    };
    statusBreakdown: {
      free: number;
      active: number;
      trialing: number;
      past_due: number;
      canceled: number;
    };
    revenue: {
      connected: boolean;
      currency: string;
      totalCollectedCents: number;
      monthlyRecurringRevenueCents: number;
      paidInvoicesCount: number;
      note: string;
    };
  };
  members: MemberAccountRecord[];
  recentInvoices: Array<{
    id: string;
    firebaseUid: string;
    paypalTransactionId: string;
    planTier: string;
    amountPaidCents: number;
    currency: string;
    status: string;
    receiptNumber: string | null;
    paidAt: string | null;
    createdAt: string;
  }>;
  recentActivity: MembershipActivityItem[];
}

export function formatMoneyCents(cents: number, currency = 'usd'): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency.toUpperCase(),
    }).format((cents || 0) / 100);
  } catch {
    return `$${((cents || 0) / 100).toFixed(2)}`;
  }
}

export function formatTierLabel(tier: MembershipTier): string {
  if (tier === 'premium') return 'Premium';
  if (tier === 'family') return 'Family';
  return 'Free';
}

export function formatMembershipStatusLabel(status: MembershipStatus): string {
  if (status === 'active') return 'Active';
  if (status === 'trialing') return 'Trialing';
  if (status === 'past_due') return 'Suspended / Past Due';
  if (status === 'canceled') return 'Canceled';
  if (status === 'incomplete') return 'Pending Approval';
  return 'Free Active';
}

export function fetchMembershipPlans(): Promise<MembershipPlansResponse> {
  return apiFetchJson<MembershipPlansResponse>('/api/membership/plans');
}

export function syncMembershipAccount(displayName: string): Promise<{
  ok: boolean;
  newlyRegistered: boolean;
  member: MemberAccountRecord;
}> {
  return apiFetchJson('/api/membership/sync-account', {
    method: 'POST',
    body: JSON.stringify({ displayName }),
  });
}

export function fetchMembershipMe(): Promise<MembershipMeResponse> {
  return apiFetchJson<MembershipMeResponse>('/api/membership/me');
}

export function updateMemberProfileApi(payload: {
  displayName: string;
  bio: string;
  researchFocus: string;
}): Promise<{ ok: boolean; member: MemberAccountRecord }> {
  return apiFetchJson('/api/membership/profile', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function createPayPalCheckout(payload: {
  planTier: 'premium' | 'family';
  billingInterval: 'month' | 'year';
  checkoutMode?: 'subscription' | 'order';
  successUrl?: string;
  cancelUrl?: string;
}): Promise<{ checkoutUrl: string; subscriptionId: string; orderId?: string; flow?: 'subscription' | 'order' }> {
  return apiFetchJson('/api/membership/checkout', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function verifyPayPalCheckoutSession(
  input: string | { subscriptionId?: string; orderId?: string; token?: string }
): Promise<{
  ok: boolean;
  planTier: MembershipTier;
  membershipStatus: MembershipStatus;
}> {
  const payload =
    typeof input === 'string' ? { subscriptionId: input } : input;
  return apiFetchJson('/api/membership/checkout/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function openPayPalBillingPortal(returnUrl?: string): Promise<{ portalUrl: string }> {
  return apiFetchJson('/api/membership/portal', {
    method: 'POST',
    body: JSON.stringify({ returnUrl }),
  });
}

export function updateSubscriptionRenewal(
  action: 'cancel' | 'suspend' | 'resume'
): Promise<{ ok: boolean; cancelAtPeriodEnd: boolean; membershipStatus: MembershipStatus; planTier?: MembershipTier }> {
  return apiFetchJson(`/api/membership/subscription/${action}`, {
    method: 'POST',
  });
}

export function saveFamilyGroupApi(payload: {
  groupName: string;
  description: string;
}): Promise<{ ok: boolean }> {
  return apiFetchJson('/api/membership/family-group', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function inviteFamilyGroupMemberApi(payload: {
  email: string;
  role: 'editor' | 'viewer';
}): Promise<{ ok: boolean; invite: FamilyGroupMemberItem }> {
  return apiFetchJson('/api/membership/family-group/invite', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function joinFamilyGroupByCodeApi(inviteCode: string): Promise<{ ok: boolean }> {
  return apiFetchJson('/api/membership/family-group/join', {
    method: 'POST',
    body: JSON.stringify({ inviteCode }),
  });
}

export function revokeFamilyGroupMemberApi(memberId: string): Promise<{ ok: boolean }> {
  return apiFetchJson(`/api/membership/family-group/members/${encodeURIComponent(memberId)}`, {
    method: 'DELETE',
  });
}

export function fetchBusinessAdminOverview(): Promise<BusinessAdminOverview> {
  return apiFetchJson<BusinessAdminOverview>('/api/admin/business/overview');
}

export function saveBusinessAdminPolicy(payload: {
  enforcePlanLimits: boolean;
  allowFamilyInvitesWithoutGate: boolean;
  plans: Array<{
    tier: MembershipTier;
    storageLimitMb: number;
    maxTrees: number;
    maxFamilySeats: number;
  }>;
}): Promise<{ ok: boolean }> {
  return apiFetchJson('/api/admin/business/policy', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function updateBusinessAdminMember(
  uid: string,
  payload: {
    role?: 'member' | 'admin';
    planTier?: MembershipTier;
    reason?: string;
  }
): Promise<{ ok: boolean; member: MemberAccountRecord }> {
  return apiFetchJson(`/api/admin/business/members/${encodeURIComponent(uid)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}
