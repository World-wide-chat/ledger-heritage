import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  DollarSign,
  Loader2,
  RefreshCw,
  Save,
  Search,
  Settings,
  Shield,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from 'lucide-react';
import {
  fetchBusinessAdminOverview,
  formatMembershipStatusLabel,
  formatMoneyCents,
  formatTierLabel,
  saveBusinessAdminPolicy,
  updateBusinessAdminMember,
  type BusinessAdminOverview,
  type MemberAccountRecord,
} from '../lib/membershipClient';
import type { MembershipTier } from '../types';

export const BusinessAdminPanel: React.FC = () => {
  const [data, setData] = useState<BusinessAdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Member filter & edit state
  const [memberSearch, setMemberSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<'all' | MembershipTier>('all');
  const [editingMember, setEditingMember] = useState<MemberAccountRecord | null>(null);
  const [editRole, setEditRole] = useState<'member' | 'admin'>('member');
  const [editTier, setEditTier] = useState<MembershipTier>('free');
  const [editReason, setEditReason] = useState('');
  const [savingMember, setSavingMember] = useState(false);

  // Policy config state
  const [enforceLimits, setEnforceLimits] = useState(false);
  const [allowFamilyWithoutGate, setAllowFamilyWithoutGate] = useState(true);
  const [planEdits, setPlanEdits] = useState<
    Array<{ tier: MembershipTier; displayName: string; storageLimitMb: number; maxTrees: number; maxFamilySeats: number }>
  >([]);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchBusinessAdminOverview();
      setData(res);
      setEnforceLimits(res.policy.enforcePlanLimits);
      setAllowFamilyWithoutGate(res.policy.allowFamilyInvitesWithoutGate);
      setPlanEdits(
        res.plans.map((p) => ({
          tier: p.tier,
          displayName: p.displayName,
          storageLimitMb: p.storageLimitMb,
          maxTrees: p.maxTrees,
          maxFamilySeats: p.maxFamilySeats,
        }))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load business administration dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const filteredMembers = useMemo(() => {
    if (!data) return [];
    const q = memberSearch.trim().toLowerCase();
    return data.members.filter((m) => {
      if (tierFilter !== 'all' && m.planTier !== tierFilter) return false;
      if (!q) return true;
      return (
        m.displayName.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        m.membershipStatus.toLowerCase().includes(q)
      );
    });
  }, [data, memberSearch, tierFilter]);

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/membership/paypal/webhook`
      : 'https://ledgerheritage.online/api/membership/paypal/webhook';

  const handleCopyWebhook = async () => {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopiedWebhook(true);
      window.setTimeout(() => setCopiedWebhook(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    setError(null);
    setNotice(null);
    try {
      await saveBusinessAdminPolicy({
        enforcePlanLimits: enforceLimits,
        allowFamilyInvitesWithoutGate: allowFamilyWithoutGate,
        plans: planEdits.map((p) => ({
          tier: p.tier,
          storageLimitMb: p.storageLimitMb,
          maxTrees: p.maxTrees,
          maxFamilySeats: p.maxFamilySeats,
        })),
      });
      setNotice('Membership policy and tier limits saved.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update membership policy.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSaveMemberUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember) return;
    setSavingMember(true);
    setError(null);
    setNotice(null);
    try {
      await updateBusinessAdminMember(editingMember.firebaseUid, {
        role: editRole,
        planTier: editTier,
        reason: editReason.trim() || undefined,
      });
      setNotice(`Updated account settings for ${editingMember.email}.`);
      setEditingMember(null);
      setEditReason('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update member account.');
    } finally {
      setSavingMember(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-sm text-zinc-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading business &amp; membership metrics...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
            Administrator Business &amp; Membership Dashboard
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Monitor member registrations, PayPal subscription statuses, verified receipts, and tier policies.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Metrics
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {data && !data.schemaReady && (
        <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 space-y-1">
          <p className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            PostgreSQL Membership Migration Needed for Persistent Multi-User Analytics
          </p>
          <p>
            Run <code className="font-mono">supabase/migrations/009_membership_billing_system.sql</code> in Supabase SQL Editor and configure <code className="font-mono">SUPABASE_URL</code> + <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code> to persist all registered members, family groups, and PayPal receipts permanently.
          </p>
        </div>
      )}

      {/* Business KPI Cards */}
      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-1">
              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                <span>Total Registered Members</span>
                <Users className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              </div>
              <p className="text-2xl font-serif font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
                {data.metrics.totalRegisteredMembers}
              </p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {data.metrics.tierBreakdown.admin} administrator account{data.metrics.tierBreakdown.admin === 1 ? '' : 's'}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-1">
              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                <span>Active Memberships</span>
                <UserCheck className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              </div>
              <p className="text-2xl font-serif font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
                {data.metrics.activeMemberships}
              </p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Free {data.metrics.tierBreakdown.free} · Premium {data.metrics.tierBreakdown.premium} · Family {data.metrics.tierBreakdown.family}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-1">
              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                <span>New Registrations</span>
                <UserPlus className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              </div>
              <p className="text-2xl font-serif font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
                {data.metrics.newRegistrations30d}
                <span className="text-xs font-sans font-normal text-zinc-500 ml-1.5">(30d)</span>
              </p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {data.metrics.newRegistrations7d} registered in last 7 days
              </p>
            </div>

            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-1">
              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                <span>Revenue (Connected PayPal)</span>
                <DollarSign className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              </div>
              <p className="text-2xl font-serif font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
                {data.metrics.revenue.connected
                  ? formatMoneyCents(data.metrics.revenue.totalCollectedCents, data.metrics.revenue.currency)
                  : '$0.00'}
              </p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {data.metrics.revenue.connected
                  ? `MRR: ${formatMoneyCents(data.metrics.revenue.monthlyRecurringRevenueCents, data.metrics.revenue.currency)} · ${data.metrics.revenue.paidInvoicesCount} paid receipt(s)`
                  : 'PayPal API not connected yet'}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-1">
              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                <span>Subscription Status</span>
                <CreditCard className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              </div>
              <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 pt-1">
                Active Paid: {data.metrics.statusBreakdown.active + data.metrics.statusBreakdown.trialing}
              </p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Free: {data.metrics.statusBreakdown.free} · Suspended/Past Due: {data.metrics.pastDueMemberships}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-1">
              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                <span>Canceled Memberships</span>
                <UserX className="w-4 h-4 text-zinc-500 dark:text-zinc-400" />
              </div>
              <p className="text-2xl font-serif font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
                {data.metrics.canceledMemberships}
              </p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Automatically synced from PayPal cancellations
              </p>
            </div>
          </div>

          {/* Payment Provider (PayPal) Readiness */}
          <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  PayPal Subscription &amp; Checkout Integration
                </h4>
              </div>
              <span
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md ${
                  data.paypal.checkoutReady && data.paypal.webhookConfigured
                    ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300'
                    : 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300'
                }`}
              >
                {data.paypal.mode === 'live'
                  ? 'Live PayPal Mode'
                  : data.paypal.mode === 'sandbox'
                    ? 'PayPal Sandbox Mode'
                    : 'PayPal API Not Connected'}
              </span>
            </div>

            <p className="text-xs text-zinc-600 dark:text-zinc-400">{data.metrics.revenue.note}</p>

            <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 text-xs flex flex-wrap items-center justify-between gap-2">
              <span className="text-zinc-600 dark:text-zinc-400">
                Connected PayPal Hosted Button ID:{' '}
                <code className="font-mono text-zinc-900 dark:text-zinc-100">{data.paypal.hostedButtonId}</code>
              </span>
              <a
                href={data.paypal.hostedPaymentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-emerald-800 dark:text-emerald-400 hover:underline font-medium"
              >
                Open PayPal Checkout Link
              </a>
            </div>

            {data.paypal.missingEnvVars.length > 0 && (
              <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 text-xs space-y-1.5">
                <p className="font-medium text-zinc-800 dark:text-zinc-200">
                  Required server secrets to automate PayPal recurring plan billing &amp; webhooks:
                </p>
                <p className="font-mono text-[11px] text-zinc-600 dark:text-zinc-400 break-all">
                  {data.paypal.missingEnvVars.join(', ')}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 text-xs">
              <div className="min-w-0">
                <p className="font-medium text-zinc-700 dark:text-zinc-300">PayPal Webhook Listener URL</p>
                <p className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 break-all">{webhookUrl}</p>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyWebhook()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-medium cursor-pointer shrink-0"
              >
                {copiedWebhook ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedWebhook ? 'Copied' : 'Copy Webhook URL'}
              </button>
            </div>
          </div>

          {/* Administrator Policy & Limits Configurator */}
          <form
            onSubmit={handleSavePolicy}
            className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-4"
          >
            <div className="flex items-center gap-2">
              <Settings className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Tier Limits &amp; Feature Access Policy
              </h4>
            </div>

            <label className="flex items-start gap-3 p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 cursor-pointer">
              <input
                type="checkbox"
                checked={enforceLimits}
                onChange={(e) => setEnforceLimits(e.target.checked)}
                className="mt-0.5 rounded"
              />
              <div className="text-xs space-y-0.5">
                <p className="font-medium text-zinc-900 dark:text-zinc-100">
                  Enforce Paid Tier Limits (Off by default)
                </p>
                <p className="text-zinc-500 dark:text-zinc-400">
                  Keep unchecked to ensure existing tree, search, and collaboration features remain completely unrestricted until PayPal subscription billing is tested and ready.
                </p>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 cursor-pointer">
              <input
                type="checkbox"
                checked={allowFamilyWithoutGate}
                onChange={(e) => setAllowFamilyWithoutGate(e.target.checked)}
                className="mt-0.5 rounded"
              />
              <div className="text-xs space-y-0.5">
                <p className="font-medium text-zinc-900 dark:text-zinc-100">
                  Keep Family Collaboration Open During Setup
                </p>
                <p className="text-zinc-500 dark:text-zinc-400">
                  Allows existing family tree collaboration and shared research groups even before tier gating is enabled.
                </p>
              </div>
            </label>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {planEdits.map((p, idx) => (
                <div
                  key={p.tier}
                  className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/40 space-y-2.5 text-xs"
                >
                  <p className="font-semibold text-zinc-900 dark:text-zinc-100">{p.displayName}</p>
                  <label className="block space-y-1">
                    <span className="text-zinc-500 dark:text-zinc-400">Storage Limit (MB)</span>
                    <input
                      type="number"
                      min={50}
                      max={102400}
                      value={p.storageLimitMb}
                      onChange={(e) => {
                        const val = Number(e.target.value) || 50;
                        setPlanEdits((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, storageLimitMb: val } : item))
                        );
                      }}
                      className="w-full px-2.5 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-zinc-500 dark:text-zinc-400">Configured Tree Limit</span>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={p.maxTrees}
                      onChange={(e) => {
                        const val = Number(e.target.value) || 1;
                        setPlanEdits((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, maxTrees: val } : item))
                        );
                      }}
                      className="w-full px-2.5 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-zinc-500 dark:text-zinc-400">Family Group Seats</span>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={p.maxFamilySeats}
                      onChange={(e) => {
                        const val = Number(e.target.value) || 1;
                        setPlanEdits((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, maxFamilySeats: val } : item))
                        );
                      }}
                      className="w-full px-2.5 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={savingPolicy}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer disabled:opacity-60"
            >
              {savingPolicy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              Save Membership Policy
            </button>
          </form>

          {/* Registered Members Directory */}
          <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Registered Members ({filteredMembers.length})
              </h4>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <div className="relative flex-1 sm:w-56">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Search name or email..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                </div>
                <select
                  value={tierFilter}
                  onChange={(e) => setTierFilter(e.target.value as 'all' | MembershipTier)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                >
                  <option value="all">All Tiers</option>
                  <option value="free">Free</option>
                  <option value="premium">Premium</option>
                  <option value="family">Family</option>
                </select>
              </div>
            </div>

            {filteredMembers.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400 py-4 text-center">
                No registered member records match this filter yet.
              </p>
            ) : (
              <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {filteredMembers.slice(0, 50).map((m) => (
                  <div
                    key={m.firebaseUid}
                    className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {m.displayName}
                        {m.role === 'admin' && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-900 dark:text-emerald-300 text-[10px]">
                            Admin
                          </span>
                        )}
                      </p>
                      <p className="text-zinc-500 dark:text-zinc-400 truncate">{m.email}</p>
                      <p className="text-[11px] text-zinc-400">
                        Joined {new Date(m.firstRegisteredAt).toLocaleDateString()}
                        {m.manualOverrideReason ? ` · ${m.manualOverrideReason}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-1 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 font-medium">
                        {formatTierLabel(m.planTier)} · {formatMembershipStatusLabel(m.membershipStatus)}
                      </span>
                      {data.schemaReady && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMember(m);
                            setEditRole(m.role);
                            setEditTier(m.planTier);
                            setEditReason(m.manualOverrideReason || '');
                          }}
                          className="px-2.5 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          Manage
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {editingMember && (
              <form
                onSubmit={handleSaveMemberUpdate}
                className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <p className="font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                    Update Account: {editingMember.email}
                  </p>
                  <button
                    type="button"
                    onClick={() => setEditingMember(null)}
                    className="text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1">
                    <span className="text-zinc-500">Account Role</span>
                    <select
                      value={editRole}
                      onChange={(e) => setEditRole(e.target.value === 'admin' ? 'admin' : 'member')}
                      className="w-full px-2.5 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    >
                      <option value="member">Member</option>
                      <option value="admin">Administrator</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-500">Complimentary / Assigned Tier</span>
                    <select
                      value={editTier}
                      onChange={(e) => setEditTier(e.target.value as MembershipTier)}
                      className="w-full px-2.5 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    >
                      <option value="free">Free</option>
                      <option value="premium">Premium (Admin Grant)</option>
                      <option value="family">Family (Admin Grant)</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-500">Audit Note</span>
                    <input
                      type="text"
                      value={editReason}
                      onChange={(e) => setEditReason(e.target.value)}
                      placeholder="e.g. Verified partner / family tester"
                      className="w-full px-2.5 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    />
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={savingMember}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
                >
                  {savingMember && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Account Update
                </button>
              </form>
            )}
          </div>

          {/* Membership Activity Feed */}
          <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Recent Membership &amp; Billing Activity
              </h4>
            </div>
            {data.recentActivity.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                No membership activity logged yet.
              </p>
            ) : (
              <div className="divide-y divide-zinc-200 dark:divide-zinc-800 max-h-72 overflow-y-auto">
                {data.recentActivity.map((act) => (
                  <div key={act.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="space-y-0.5">
                      <p className="text-zinc-900 dark:text-zinc-100">{act.details}</p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {act.eventType}
                        {act.actorEmail ? ` · ${act.actorEmail}` : ''}
                      </p>
                    </div>
                    <span className="text-[11px] text-zinc-400 font-mono">
                      {new Date(act.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
