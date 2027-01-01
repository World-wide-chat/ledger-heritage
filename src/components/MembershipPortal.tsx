import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Crown,
  ExternalLink,
  Loader2,
  Receipt,
  Save,
  Share2,
  Shield,
  ShieldCheck,
  Trash2,
  User,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { doc, getDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { isSafeHttpUrl } from '../lib/deepSearch';
import {
  createPayPalCheckout,
  fetchMembershipMe,
  fetchMembershipPlans,
  formatMembershipStatusLabel,
  formatMoneyCents,
  formatTierLabel,
  inviteFamilyGroupMemberApi,
  joinFamilyGroupByCodeApi,
  openPayPalBillingPortal,
  revokeFamilyGroupMemberApi,
  saveFamilyGroupApi,
  updateMemberProfileApi,
  updateSubscriptionRenewal,
  type MembershipMeResponse,
  type MembershipPlansResponse,
} from '../lib/membershipClient';
import { BusinessAdminPanel } from './BusinessAdminPanel';

export type MembershipPortalTab = 'account' | 'plans' | 'billing' | 'family' | 'admin';

interface MembershipPortalProps {
  user: { uid: string; displayName: string; email: string } | null;
  initialTab?: MembershipPortalTab;
  treesCount: number;
  hasActiveTree: boolean;
  onSignIn: () => Promise<void>;
  onOpenTreeCollaborate: () => void;
  onClose: () => void;
}

export const MembershipPortal: React.FC<MembershipPortalProps> = ({
  user,
  initialTab = 'account',
  treesCount,
  hasActiveTree,
  onSignIn,
  onOpenTreeCollaborate,
  onClose,
}) => {
  const [tab, setTab] = useState<MembershipPortalTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [meData, setMeData] = useState<MembershipMeResponse | null>(null);
  const [publicPlans, setPublicPlans] = useState<MembershipPlansResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Account Profile Form
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [researchFocus, setResearchFocus] = useState('');
  const [bio, setBio] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Plans & Checkout
  const [billingCycle, setBillingCycle] = useState<'month' | 'year'>('month');
  const [checkoutBusyTier, setCheckoutBusyTier] = useState<string | null>(null);
  const [portalBusy, setPortalBusy] = useState(false);
  const [subActionBusy, setSubActionBusy] = useState(false);

  // Family Group
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [invitingMember, setInvitingMember] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joiningGroup, setJoiningGroup] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (!user) {
        const plans = await fetchMembershipPlans();
        setPublicPlans(plans);
        setMeData(null);
      } else {
        const [me, fsSnap] = await Promise.all([
          fetchMembershipMe(),
          getDoc(doc(db, 'users', user.uid)).catch(() => null),
        ]);
        setMeData(me);
        setPublicPlans(null);

        const fsData = fsSnap?.exists()
          ? (fsSnap.data() as { displayName?: string; bio?: string; researchFocus?: string })
          : null;
        setDisplayName(fsData?.displayName || me.member.displayName || user.displayName);
        setBio(fsData?.bio ?? me.member.bio ?? '');
        setResearchFocus(fsData?.researchFocus ?? me.member.researchFocus ?? '');
        if (me.familyGroup) {
          setGroupName(me.familyGroup.groupName);
          setGroupDesc(me.familyGroup.description);
        } else if (!groupName) {
          setGroupName(`${(fsData?.displayName || user.displayName || 'Family').split(' ')[0]} Family Research`);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load membership details.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !displayName.trim()) return;
    setSavingProfile(true);
    setError(null);
    setNotice(null);
    const trimmedName = displayName.trim().slice(0, 120);
    const trimmedBio = bio.trim().slice(0, 500);
    const trimmedFocus = researchFocus.trim().slice(0, 160);

    try {
      // 1. Save member profile safely to Firebase Firestore owner-only /users/{uid}
      await updateDoc(doc(db, 'users', user.uid), {
        displayName: trimmedName,
        bio: trimmedBio,
        researchFocus: trimmedFocus,
        updatedAt: serverTimestamp(),
      });

      // 2. Sync to membership backend (best-effort if DB configured)
      await updateMemberProfileApi({
        displayName: trimmedName,
        bio: trimmedBio,
        researchFocus: trimmedFocus,
      });

      setNotice('Your account profile has been updated.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save account profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleStartCheckout = async (tier: 'premium' | 'family') => {
    if (!user) {
      await onSignIn();
      return;
    }
    setCheckoutBusyTier(tier);
    setError(null);
    setNotice(null);
    try {
      const origin = window.location.origin;
      const res = await createPayPalCheckout({
        planTier: tier,
        billingInterval: billingCycle,
        successUrl: `${origin}/?membership_checkout=success`,
        cancelUrl: `${origin}/?membership_checkout=canceled`,
      });
      if (res.checkoutUrl && isSafeHttpUrl(res.checkoutUrl)) {
        window.location.assign(res.checkoutUrl);
      } else {
        throw new Error('Invalid PayPal checkout redirect URL received from server.');
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'PayPal subscription checkout is not ready yet. Connect your PayPal credentials first.'
      );
    } finally {
      setCheckoutBusyTier(null);
    }
  };

  const handleOpenPortal = async () => {
    setPortalBusy(true);
    setError(null);
    try {
      const res = await openPayPalBillingPortal(window.location.origin);
      if (res.portalUrl && isSafeHttpUrl(res.portalUrl)) {
        window.location.assign(res.portalUrl);
      } else {
        throw new Error('Invalid PayPal billing link.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open PayPal Automatic Payments.');
    } finally {
      setPortalBusy(false);
    }
  };

  const handleRenewalAction = async (action: 'cancel' | 'suspend' | 'resume') => {
    setSubActionBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await updateSubscriptionRenewal(action);
      setNotice(
        action === 'cancel'
          ? 'Your PayPal subscription has been canceled and your account has reverted to the Free plan.'
          : res.cancelAtPeriodEnd
            ? 'Auto-renewal on your PayPal subscription has been paused.'
            : 'Your PayPal subscription has been resumed and is active.'
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update PayPal subscription.');
    } finally {
      setSubActionBusy(false);
    }
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim()) return;
    setSavingGroup(true);
    setError(null);
    setNotice(null);
    try {
      await saveFamilyGroupApi({ groupName: groupName.trim(), description: groupDesc.trim() });
      setNotice('Shared Family Research Group saved.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save family research group.');
    } finally {
      setSavingGroup(false);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setInvitingMember(true);
    setError(null);
    setNotice(null);
    try {
      await inviteFamilyGroupMemberApi({ email: inviteEmail.trim(), role: inviteRole });
      setInviteEmail('');
      setNotice('Invitation code generated for your family member.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create family invitation.');
    } finally {
      setInvitingMember(false);
    }
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    setJoiningGroup(true);
    setError(null);
    setNotice(null);
    try {
      await joinFamilyGroupByCodeApi(joinCode.trim());
      setJoinCode('');
      setNotice('Joined shared family research group.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join family research group.');
    } finally {
      setJoiningGroup(false);
    }
  };

  const handleRevokeMember = async (memberId: string) => {
    setError(null);
    setNotice(null);
    try {
      await revokeFamilyGroupMemberApi(memberId);
      setNotice('Family group member removed.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke access.');
    }
  };

  const plansList = meData?.plans || publicPlans?.plans || [];
  const provider = meData?.paymentProvider || publicPlans?.paymentProvider;
  const policy = meData?.policy || publicPlans?.policy;
  const isAdmin = Boolean(meData?.entitlements?.isAdmin);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Membership and Account Management"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl max-h-[92vh] bg-[#FAF9F6] dark:bg-[#0E141C] border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 bg-white dark:bg-[#121821] border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg sm:text-xl font-serif font-medium text-zinc-900 dark:text-zinc-50">
                Membership &amp; Account Portal
              </h2>
              {meData && (
                <span className="px-2.5 py-0.5 text-[11px] font-medium rounded-full bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300">
                  {formatTierLabel(meData.member.planTier)}
                  {isAdmin ? ' · Admin' : ''}
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
              {user ? `${user.email} · Firebase Authenticated` : 'Compare Free, Premium & Family memberships'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close membership portal"
            className="p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 sm:px-6 py-2.5 bg-white dark:bg-[#121821] border-b border-zinc-200 dark:border-zinc-800 flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              { id: 'account', label: 'Account & Profile', icon: User },
              { id: 'plans', label: 'Plans & Features', icon: Crown },
              { id: 'billing', label: 'Billing & Receipts', icon: Receipt },
              { id: 'family', label: 'Family Group', icon: Users },
              ...(isAdmin ? [{ id: 'admin' as const, label: 'Business Admin', icon: Shield }] : []),
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  tab === item.id
                    ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                    : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {error && (
            <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-zinc-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading membership workspace...
            </div>
          ) : (
            <>
              {/* TAB 1: ACCOUNT & PROFILE */}
              {tab === 'account' && (
                <div className="space-y-5">
                  {!user ? (
                    <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] text-center space-y-4">
                      <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                        Sign in to manage your Heritage Ledger membership
                      </h3>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 max-w-md mx-auto">
                        Your existing Google / Firebase account connects directly to your family trees, profile settings, and membership entitlements.
                      </p>
                      <button
                        type="button"
                        onClick={() => void onSignIn()}
                        className="px-5 py-2.5 text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
                      >
                        Sign In with Google
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                      <form
                        onSubmit={handleSaveProfile}
                        className="lg:col-span-7 p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-4"
                      >
                        <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                          Member Profile &amp; Account Details
                        </h3>

                        <label className="block space-y-1 text-xs">
                          <span className="text-zinc-600 dark:text-zinc-400 font-medium">Account Email (Firebase Verified)</span>
                          <input
                            type="email"
                            value={user.email}
                            disabled
                            className="w-full px-3 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900/60 text-zinc-500"
                          />
                        </label>

                        <label className="block space-y-1 text-xs">
                          <span className="text-zinc-600 dark:text-zinc-400 font-medium">Display Name</span>
                          <input
                            type="text"
                            required
                            maxLength={120}
                            value={displayName}
                            onChange={(e) => setDisplayName(e.target.value)}
                            className="w-full px-3 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                          />
                        </label>

                        <label className="block space-y-1 text-xs">
                          <span className="text-zinc-600 dark:text-zinc-400 font-medium">Primary Research Focus</span>
                          <input
                            type="text"
                            maxLength={160}
                            value={researchFocus}
                            onChange={(e) => setResearchFocus(e.target.value)}
                            placeholder="e.g. Virginia & Midwest census lines, 1820–1940"
                            className="w-full px-3 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                          />
                        </label>

                        <label className="block space-y-1 text-xs">
                          <span className="text-zinc-600 dark:text-zinc-400 font-medium">Historian Bio</span>
                          <textarea
                            rows={3}
                            maxLength={500}
                            value={bio}
                            onChange={(e) => setBio(e.target.value)}
                            placeholder="Share a short note for family collaborators about the branches you are preserving..."
                            className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                          />
                        </label>

                        <button
                          type="submit"
                          disabled={savingProfile}
                          className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer disabled:opacity-60"
                        >
                          {savingProfile ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                          Save Account Profile
                        </button>
                      </form>

                      <div className="lg:col-span-5 space-y-4">
                        <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-zinc-900 dark:text-zinc-100">Membership Status</span>
                            <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-900 dark:text-emerald-300 font-medium">
                              {meData ? formatMembershipStatusLabel(meData.member.membershipStatus) : 'Free Active'}
                            </span>
                          </div>
                          <div className="space-y-1.5 text-zinc-600 dark:text-zinc-400">
                            <p>
                              Current Tier:{' '}
                              <strong className="text-zinc-900 dark:text-zinc-100">
                                {meData ? formatTierLabel(meData.member.planTier) : 'Free'}
                              </strong>
                            </p>
                            <p>
                              Account Role:{' '}
                              <strong className="text-zinc-900 dark:text-zinc-100">
                                {isAdmin ? 'Administrator' : 'Member'}
                              </strong>
                            </p>
                            <p>
                              Family Trees:{' '}
                              <strong className="text-zinc-900 dark:text-zinc-100">
                                {treesCount}
                                {meData?.entitlements?.enforcePlanLimits
                                  ? ` / ${meData.entitlements?.maxTrees ?? 10}`
                                  : ' (Unrestricted)'}
                              </strong>
                            </p>
                            <p>
                              Configured Document Storage Limit:{' '}
                              <strong className="text-zinc-900 dark:text-zinc-100">
                                {meData ? `${meData.entitlements?.storageLimitMb ?? 250} MB` : '250 MB'}
                              </strong>
                            </p>
                          </div>

                          <div className="pt-2 flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => setTab('plans')}
                              className="px-3 py-2 rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 font-medium cursor-pointer"
                            >
                              Compare Plans
                            </button>
                            <button
                              type="button"
                              onClick={() => setTab('billing')}
                              className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 font-medium cursor-pointer"
                            >
                              Billing &amp; Receipts
                            </button>
                          </div>
                        </div>

                        <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-1.5 text-xs">
                          <p className="font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                            <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                            Privacy &amp; Payment Security
                          </p>
                          <p className="text-zinc-500 dark:text-zinc-400 leading-relaxed">
                            Heritage Ledger never stores credit card numbers, CVVs, or banking credentials. Paid memberships and contributions are processed exclusively through PayPal&apos;s encrypted checkout and verified PayPal webhooks.
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: PLANS & FEATURES */}
              {tab === 'plans' && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                        Membership Plans &amp; Capabilities
                      </h3>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        {policy && !policy.enforcePlanLimits
                          ? 'All core family tree, search, and collaboration features currently remain unlocked for registered members.'
                          : 'Choose the membership tier that fits your personal or shared family archive.'}
                      </p>
                    </div>
                    <div className="inline-flex rounded-lg border border-zinc-200 dark:border-zinc-700 p-1 bg-white dark:bg-zinc-900 text-xs">
                      <button
                        type="button"
                        onClick={() => setBillingCycle('month')}
                        className={`px-3 py-1.5 rounded-md font-medium cursor-pointer ${
                          billingCycle === 'month'
                            ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                            : 'text-zinc-600 dark:text-zinc-300'
                        }`}
                      >
                        Monthly
                      </button>
                      <button
                        type="button"
                        onClick={() => setBillingCycle('year')}
                        className={`px-3 py-1.5 rounded-md font-medium cursor-pointer ${
                          billingCycle === 'year'
                            ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                            : 'text-zinc-600 dark:text-zinc-300'
                        }`}
                      >
                        Annual
                      </button>
                    </div>
                  </div>

                  {provider && !provider.checkoutReady && (
                    <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
                      <p className="font-semibold">PayPal Recurring Plan Billing Not Connected Yet</p>
                      <p>
                        Automated paid tier upgrades require PayPal REST credentials and plan IDs ({provider.missingEnvVars.join(', ')}) to be configured and tested by an administrator.
                      </p>
                      {provider.hostedPaymentUrl && isSafeHttpUrl(provider.hostedPaymentUrl) && (
                        <p>
                          Direct PayPal payment link ({provider.hostedButtonId}):{' '}
                          <a
                            href={provider.hostedPaymentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline font-medium"
                          >
                            Open PayPal Checkout
                          </a>
                        </p>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {plansList.map((plan) => {
                      const isCurrent = meData?.member.planTier === plan.tier;
                      const priceCents =
                        billingCycle === 'year' ? plan.annualPriceCents : plan.monthlyPriceCents;
                      const intervalConfigured =
                        plan.tier === 'free' ||
                        (plan.tier === 'premium' &&
                          (billingCycle === 'month'
                            ? provider?.configuredIntervals.premiumMonthly
                            : provider?.configuredIntervals.premiumAnnual)) ||
                        (plan.tier === 'family' &&
                          (billingCycle === 'month'
                            ? provider?.configuredIntervals.familyMonthly
                            : provider?.configuredIntervals.familyAnnual));

                      return (
                        <div
                          key={plan.tier}
                          className={`p-5 rounded-xl border flex flex-col justify-between gap-4 bg-white dark:bg-[#121821] ${
                            isCurrent
                              ? 'border-emerald-800 dark:border-emerald-500 ring-1 ring-emerald-800/20'
                              : 'border-zinc-200 dark:border-zinc-800'
                          }`}
                        >
                          <div className="space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <h4 className="text-base font-serif font-semibold text-zinc-900 dark:text-zinc-100">
                                {plan.displayName}
                              </h4>
                              {isCurrent && (
                                <span className="px-2 py-0.5 text-[11px] font-medium rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-900 dark:text-emerald-300">
                                  Current
                                </span>
                              )}
                            </div>
                            <p className="text-2xl font-serif font-semibold text-zinc-900 dark:text-zinc-50 tabular-nums">
                              {plan.tier === 'free' ? '$0' : formatMoneyCents(priceCents, plan.currency)}
                              <span className="text-xs font-sans font-normal text-zinc-500 ml-1">
                                {plan.tier === 'free' ? 'forever' : billingCycle === 'year' ? '/ year' : '/ month'}
                              </span>
                            </p>
                            <p className="text-xs text-zinc-500 dark:text-zinc-400">{plan.tagline}</p>

                            <ul className="space-y-2 pt-2 border-t border-zinc-100 dark:border-zinc-800 text-xs text-zinc-700 dark:text-zinc-300">
                              {plan.features.map((feat) => (
                                <li key={feat} className="flex items-start gap-2">
                                  <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                                  <span>{feat}</span>
                                </li>
                              ))}
                              <li className="flex items-start gap-2 text-zinc-500 dark:text-zinc-400">
                                <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                                <span>
                                  {plan.storageLimitMb >= 1024
                                    ? `${(plan.storageLimitMb / 1024).toFixed(0)} GB`
                                    : `${plan.storageLimitMb} MB`}{' '}
                                  document storage limit · {plan.maxFamilySeats} seat{plan.maxFamilySeats === 1 ? '' : 's'}
                                </span>
                              </li>
                            </ul>
                          </div>

                          {plan.tier === 'free' ? (
                            <button
                              type="button"
                              disabled
                              className="w-full py-2.5 min-h-[42px] text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-500"
                            >
                              {isCurrent ? 'Active Free Plan' : 'Included with Every Account'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={
                                isCurrent ||
                                checkoutBusyTier === plan.tier ||
                                !provider?.configured ||
                                !intervalConfigured
                              }
                              onClick={() => void handleStartCheckout(plan.tier as 'premium' | 'family')}
                              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 min-h-[42px] text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              {checkoutBusyTier === plan.tier && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                              {isCurrent
                                ? 'Current Active Plan'
                                : !provider?.configured || !intervalConfigured
                                  ? 'Requires PayPal Plan Setup'
                                  : `Upgrade with PayPal (${formatTierLabel(plan.tier)})`}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* TAB 3: BILLING & RECEIPTS */}
              {tab === 'billing' && (
                <div className="space-y-5">
                  {!user ? (
                    <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] text-center space-y-3">
                      <p className="text-sm font-medium">Sign in to view billing status and receipts.</p>
                      <button
                        type="button"
                        onClick={() => void onSignIn()}
                        className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
                      >
                        Sign In with Google
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <CreditCard className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                            <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                              Subscription &amp; Billing Management
                            </h3>
                          </div>
                          <span className="px-2.5 py-1 rounded-md text-xs font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200">
                            {meData
                              ? `${formatTierLabel(meData.member.planTier)} · ${formatMembershipStatusLabel(meData.member.membershipStatus)}`
                              : 'Free'}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                          <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800">
                            <p className="text-zinc-500">Billing Cycle</p>
                            <p className="font-medium text-zinc-900 dark:text-zinc-100 mt-0.5 capitalize">
                              {meData?.member.billingInterval === 'none'
                                ? 'No recurring charge'
                                : `${meData?.member.billingInterval}ly`}
                            </p>
                          </div>
                          <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800">
                            <p className="text-zinc-500">Renewal / Period End</p>
                            <p className="font-medium text-zinc-900 dark:text-zinc-100 mt-0.5">
                              {meData?.member.currentPeriodEnd
                                ? new Date(meData.member.currentPeriodEnd).toLocaleDateString()
                                : '—'}
                            </p>
                          </div>
                          <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800">
                            <p className="text-zinc-500">PayPal Auto-Renewal</p>
                            <p className="font-medium text-zinc-900 dark:text-zinc-100 mt-0.5">
                              {!meData?.member.paypalSubscriptionId
                                ? 'Not subscribed'
                                : meData.member.membershipStatus === 'past_due'
                                  ? 'Paused / Past due'
                                  : meData.member.membershipStatus === 'canceled'
                                    ? 'Canceled'
                                    : 'Active auto-renew'}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            disabled={portalBusy}
                            onClick={() => void handleOpenPortal()}
                            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {portalBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                            <ExternalLink className="w-3.5 h-3.5" />
                            Manage Payment Method in PayPal
                          </button>

                          {meData?.member.paypalSubscriptionId &&
                            meData.member.membershipStatus === 'active' && (
                              <button
                                type="button"
                                disabled={subActionBusy}
                                onClick={() => void handleRenewalAction('suspend')}
                                className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                              >
                                Pause Auto-Renewal
                              </button>
                            )}

                          {meData?.member.paypalSubscriptionId &&
                            meData.member.membershipStatus === 'past_due' && (
                              <button
                                type="button"
                                disabled={subActionBusy}
                                onClick={() => void handleRenewalAction('resume')}
                                className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
                              >
                                Resume PayPal Subscription
                              </button>
                            )}

                          {meData?.member.paypalSubscriptionId &&
                            meData.member.membershipStatus !== 'canceled' && (
                              <button
                                type="button"
                                disabled={subActionBusy}
                                onClick={() => void handleRenewalAction('cancel')}
                                className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] text-xs font-medium rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                              >
                                Cancel PayPal Subscription
                              </button>
                            )}
                        </div>
                      </div>

                      <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
                        <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          PayPal Receipts &amp; Billing History
                        </h4>
                        {!meData?.invoices.length ? (
                          <p className="text-xs text-zinc-500 dark:text-zinc-400">
                            No verified PayPal subscription receipts on file yet.
                          </p>
                        ) : (
                          <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                            {meData.invoices.map((inv) => (
                              <div
                                key={inv.id}
                                className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                              >
                                <div className="space-y-0.5">
                                  <p className="font-medium text-zinc-900 dark:text-zinc-100">
                                    {formatTierLabel(inv.planTier as 'free' | 'premium' | 'family')} Membership ·{' '}
                                    {formatMoneyCents(inv.amountPaidCents, inv.currency)}
                                  </p>
                                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                                    PayPal Receipt {inv.receiptNumber || inv.paypalTransactionId} · Status: {inv.status} ·{' '}
                                    {inv.paidAt ? new Date(inv.paidAt).toLocaleDateString() : ''}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  {inv.hostedInvoiceUrl && isSafeHttpUrl(inv.hostedInvoiceUrl) && (
                                    <a
                                      href={inv.hostedInvoiceUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                      Receipt
                                    </a>
                                  )}
                                  {inv.invoicePdfUrl && isSafeHttpUrl(inv.invoicePdfUrl) && (
                                    <a
                                      href={inv.invoicePdfUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800"
                                    >
                                      PDF
                                    </a>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* TAB 4: FAMILY RESEARCH GROUP */}
              {tab === 'family' && (
                <div className="space-y-5">
                  <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                        Tree Collaboration &amp; Shared Family Research
                      </h3>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        Invite family members directly into any family tree using Firebase collaboration codes, or coordinate household seats below.
                      </p>
                    </div>
                    {hasActiveTree && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenTreeCollaborate();
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        Open Tree Collaborators
                      </button>
                    )}
                  </div>

                  {user && (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                      <form
                        onSubmit={handleSaveGroup}
                        className="lg:col-span-6 p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3 text-xs"
                      >
                        <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          Shared Family Research Group
                        </h4>
                        <label className="block space-y-1">
                          <span className="text-zinc-500">Group Name</span>
                          <input
                            type="text"
                            required
                            maxLength={120}
                            value={groupName}
                            onChange={(e) => setGroupName(e.target.value)}
                            placeholder="e.g. Ridley & Miller Family Archivists"
                            className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-zinc-500">Shared Research Notes</span>
                          <textarea
                            rows={2}
                            maxLength={400}
                            value={groupDesc}
                            onChange={(e) => setGroupDesc(e.target.value)}
                            placeholder="Branches, reunion goals, or historical collections you are researching together..."
                            className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                          />
                        </label>
                        <button
                          type="submit"
                          disabled={savingGroup}
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 font-medium cursor-pointer disabled:opacity-50"
                        >
                          {savingGroup && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          {meData?.familyGroup ? 'Update Family Group' : 'Create Family Group'}
                        </button>
                      </form>

                      <form
                        onSubmit={handleJoinByCode}
                        className="lg:col-span-6 p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3 text-xs"
                      >
                        <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          Join a Family Research Group
                        </h4>
                        <p className="text-zinc-500 dark:text-zinc-400">
                          Received a <code className="font-mono">FAM-...</code> invitation code from a relative? Enter it below to join their shared research group.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <input
                            type="text"
                            value={joinCode}
                            onChange={(e) => setJoinCode(e.target.value)}
                            placeholder="FAM-XXXXXXXX"
                            className="flex-1 min-w-[160px] px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
                          />
                          <button
                            type="submit"
                            disabled={joiningGroup}
                            className="px-4 py-2 min-h-[40px] rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 font-medium cursor-pointer"
                          >
                            {joiningGroup ? 'Joining...' : 'Join Group'}
                          </button>
                        </div>
                      </form>

                      {meData?.familyGroup && (
                        <div className="lg:col-span-12 p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-4 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                              Family Members &amp; Seats (
                              {meData.familyGroup.members.filter((m) => m.status !== 'revoked').length} /{' '}
                              {meData.familyGroup.maxSeats})
                            </h4>
                          </div>

                          {meData.familyGroup.isGroupOwner && (
                            <form onSubmit={handleInviteMember} className="flex flex-wrap items-center gap-2">
                              <input
                                type="email"
                                required
                                value={inviteEmail}
                                onChange={(e) => setInviteEmail(e.target.value)}
                                placeholder="relative@example.com"
                                className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                              />
                              <select
                                value={inviteRole}
                                onChange={(e) =>
                                  setInviteRole(e.target.value === 'viewer' ? 'viewer' : 'editor')
                                }
                                className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                              >
                                <option value="editor">Editor (Can edit shared research)</option>
                                <option value="viewer">Viewer (Read-only access)</option>
                              </select>
                              <button
                                type="submit"
                                disabled={invitingMember}
                                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 font-medium cursor-pointer"
                              >
                                {invitingMember ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <UserPlus className="w-3.5 h-3.5" />
                                )}
                                Invite Relative
                              </button>
                            </form>
                          )}

                          <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                            {meData.familyGroup.members.map((gm) => (
                              <div
                                key={gm.id}
                                className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                              >
                                <div>
                                  <p className="font-medium text-zinc-900 dark:text-zinc-100">
                                    {gm.invitedEmail}
                                  </p>
                                  <p className="text-[11px] text-zinc-500">
                                    Role: {gm.role} · Status: {gm.status}
                                    {gm.inviteCode ? ` · Code: ${gm.inviteCode}` : ''}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  {gm.inviteCode && gm.status === 'pending' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        navigator.clipboard?.writeText(gm.inviteCode || '');
                                        setCopiedCode(gm.id);
                                        window.setTimeout(() => setCopiedCode(null), 1800);
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-zinc-200 dark:border-zinc-700 cursor-pointer"
                                    >
                                      {copiedCode === gm.id ? (
                                        <Check className="w-3 h-3 text-emerald-600" />
                                      ) : (
                                        <Copy className="w-3 h-3" />
                                      )}
                                      Copy Code
                                    </button>
                                  )}
                                  {meData.familyGroup?.isGroupOwner &&
                                    gm.role !== 'owner' &&
                                    gm.status !== 'revoked' && (
                                      <button
                                        type="button"
                                        onClick={() => void handleRevokeMember(gm.id)}
                                        className="p-1.5 text-zinc-500 hover:text-red-600 cursor-pointer"
                                        aria-label="Remove family group member"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 5: ADMINISTRATOR BUSINESS DASHBOARD */}
              {tab === 'admin' && isAdmin && <BusinessAdminPanel />}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
