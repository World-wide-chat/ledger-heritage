-- Heritage Ledger Step 13: Membership, Family Research Groups, PayPal Billing & Business Analytics Schema
-- Safe and idempotent to run after migrations 001–008.
-- Security invariant: NEVER store credit card numbers, CVVs, expiration dates, or raw payment credentials.

begin;

-- 1. Membership Plans (Admin-configurable limits & pricing metadata)
create table if not exists public.membership_plans (
  tier text primary key check (tier in ('free', 'premium', 'family')),
  display_name text not null,
  tagline text not null,
  monthly_price_cents integer not null default 0 check (monthly_price_cents >= 0),
  annual_price_cents integer not null default 0 check (annual_price_cents >= 0),
  currency text not null default 'usd',
  storage_limit_mb integer not null default 250 check (storage_limit_mb >= 0),
  max_trees integer not null default 5 check (max_trees >= 0),
  max_family_seats integer not null default 1 check (max_family_seats >= 1),
  advanced_search_enabled boolean not null default false,
  advanced_matching_enabled boolean not null default false,
  expanded_tree_tools boolean not null default false,
  family_collaboration_enabled boolean not null default false,
  features_json jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.membership_plans (
  tier, display_name, tagline, monthly_price_cents, annual_price_cents,
  storage_limit_mb, max_trees, max_family_seats,
  advanced_search_enabled, advanced_matching_enabled, expanded_tree_tools, family_collaboration_enabled,
  features_json
) values
  (
    'free',
    'Free Membership',
    'Essential family tree building and open historical search.',
    0, 0,
    250, 5, 1,
    false, false, false, false,
    '["Create and manage family trees","Add relatives, dates, and life stories","Search publicly available open archives","Save basic historical discoveries & citations"]'::jsonb
  ),
  (
    'premium',
    'Premium Membership',
    'Expanded genealogical research, matching, and document storage.',
    999, 9590,
    5120, 25, 1,
    true, true, true, false,
    '["All Free membership tools","Expanded family tree & analytical tools","Advanced historical record searches","Higher document storage quota (configurable)","Advanced record matching & conflict comparison","Additional research exports & timeline packs"]'::jsonb
  ),
  (
    'family',
    'Family Membership',
    'Collaborative research workspace for households & extended branches.',
    1799, 17270,
    15360, 50, 6,
    true, true, true, true,
    '["All Premium research & matching tools","Invite up to 6 family members (configurable)","Collaborate simultaneously on shared trees","Manage shared family research & review tasks","Higher shared household document storage"]'::jsonb
  )
on conflict (tier) do nothing;

-- 2. Global Membership Policy Settings
-- Note: enforce_plan_limits defaults to FALSE so existing promised/working features are never restricted without administrator action.
create table if not exists public.membership_policy_settings (
  id text primary key default 'global' check (id = 'global'),
  enforce_plan_limits boolean not null default false,
  allow_family_invites_without_gate boolean not null default true,
  trial_days integer not null default 0 check (trial_days >= 0 and trial_days <= 90),
  updated_by_email text,
  updated_at timestamptz not null default now()
);

insert into public.membership_policy_settings (id, enforce_plan_limits, allow_family_invites_without_gate)
values ('global', false, true)
on conflict (id) do nothing;

-- 3. Membership Accounts (Linked 1:1 with Firebase Auth UID & PayPal Subscription IDs)
create table if not exists public.membership_accounts (
  firebase_uid text primary key,
  email text not null,
  display_name text not null default 'Family Historian',
  bio text not null default '',
  research_focus text not null default '',
  role text not null default 'member' check (role in ('member', 'admin')),
  plan_tier text not null default 'free' references public.membership_plans(tier),
  membership_status text not null default 'free' check (
    membership_status in ('free', 'active', 'trialing', 'past_due', 'canceled', 'incomplete')
  ),
  billing_interval text not null default 'none' check (billing_interval in ('none', 'month', 'year')),
  paypal_payer_id text,
  paypal_subscription_id text unique,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  canceled_at timestamptz,
  manual_override_reason text,
  storage_used_bytes bigint not null default 0 check (storage_used_bytes >= 0),
  first_registered_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_membership_accounts_email on public.membership_accounts (lower(email));
create index if not exists idx_membership_accounts_status on public.membership_accounts (membership_status, plan_tier);
create index if not exists idx_membership_accounts_created on public.membership_accounts (first_registered_at desc);

-- 4. Shared Family Research Groups (for Family Membership & collaborative research)
create table if not exists public.family_groups (
  id uuid primary key default gen_random_uuid(),
  owner_uid text not null references public.membership_accounts(firebase_uid) on delete cascade,
  group_name text not null,
  description text not null default '',
  shared_tree_ids jsonb not null default '[]'::jsonb,
  max_seats integer not null default 6 check (max_seats >= 1 and max_seats <= 50),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_family_groups_owner on public.family_groups (owner_uid);

create table if not exists public.family_group_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.family_groups(id) on delete cascade,
  member_uid text references public.membership_accounts(firebase_uid) on delete set null,
  invited_email text not null,
  role text not null default 'editor' check (role in ('owner', 'editor', 'viewer')),
  invite_code text unique,
  status text not null default 'pending' check (status in ('pending', 'active', 'revoked')),
  invited_by_uid text,
  joined_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_family_group_members_group on public.family_group_members (group_id, status);
create index if not exists idx_family_group_members_email on public.family_group_members (lower(invited_email));

-- 5. Membership Invoices & Receipts (PayPal-synced billing history; zero card details stored)
create table if not exists public.membership_invoices (
  id uuid primary key default gen_random_uuid(),
  firebase_uid text not null references public.membership_accounts(firebase_uid) on delete cascade,
  paypal_transaction_id text unique not null,
  paypal_subscription_id text,
  plan_tier text not null default 'premium',
  amount_paid_cents integer not null default 0 check (amount_paid_cents >= 0),
  currency text not null default 'usd',
  status text not null default 'paid' check (status in ('paid', 'open', 'void', 'uncollectible', 'refunded')),
  receipt_number text,
  hosted_invoice_url text,
  invoice_pdf_url text,
  period_start timestamptz,
  period_end timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_membership_invoices_uid on public.membership_invoices (firebase_uid, created_at desc);

-- 6. PayPal Webhook Event Idempotency & Payment Activity Log
create table if not exists public.membership_payment_events (
  paypal_event_id text primary key,
  event_type text not null,
  firebase_uid text,
  paypal_payer_id text,
  paypal_subscription_id text,
  amount_cents integer,
  currency text,
  status text not null default 'processed',
  payload_summary jsonb not null default '{}'::jsonb,
  processed_at timestamptz not null default now()
);

create index if not exists idx_membership_payment_events_processed on public.membership_payment_events (processed_at desc);

-- 7. Membership Activity Audit Trail
create table if not exists public.membership_activity_logs (
  id uuid primary key default gen_random_uuid(),
  firebase_uid text,
  actor_email text,
  event_type text not null,
  plan_tier text,
  details text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_membership_activity_created on public.membership_activity_logs (created_at desc);
create index if not exists idx_membership_activity_uid on public.membership_activity_logs (firebase_uid, created_at desc);

-- Ensure smooth upgrade if an earlier draft of 009 was applied before switching to PayPal
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'membership_accounts' and column_name = 'stripe_customer_id')
     and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'membership_accounts' and column_name = 'paypal_payer_id') then
    alter table public.membership_accounts rename column stripe_customer_id to paypal_payer_id;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'membership_accounts' and column_name = 'stripe_subscription_id')
     and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'membership_accounts' and column_name = 'paypal_subscription_id') then
    alter table public.membership_accounts rename column stripe_subscription_id to paypal_subscription_id;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'membership_invoices' and column_name = 'stripe_invoice_id')
     and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'membership_invoices' and column_name = 'paypal_transaction_id') then
    alter table public.membership_invoices rename column stripe_invoice_id to paypal_transaction_id;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'membership_invoices' and column_name = 'stripe_subscription_id')
     and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'membership_invoices' and column_name = 'paypal_subscription_id') then
    alter table public.membership_invoices rename column stripe_subscription_id to paypal_subscription_id;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'membership_payment_events' and column_name = 'stripe_event_id')
     and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'membership_payment_events' and column_name = 'paypal_event_id') then
    alter table public.membership_payment_events rename column stripe_event_id to paypal_event_id;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'membership_payment_events' and column_name = 'stripe_customer_id')
     and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'membership_payment_events' and column_name = 'paypal_payer_id') then
    alter table public.membership_payment_events rename column stripe_customer_id to paypal_payer_id;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'membership_payment_events' and column_name = 'stripe_subscription_id')
     and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'membership_payment_events' and column_name = 'paypal_subscription_id') then
    alter table public.membership_payment_events rename column stripe_subscription_id to paypal_subscription_id;
  end if;
end $$;

-- 8. Hardened RLS Policies (Strict service_role backend access only; public reads limited to plan catalog)
alter table public.membership_plans enable row level security;
alter table public.membership_policy_settings enable row level security;
alter table public.membership_accounts enable row level security;
alter table public.family_groups enable row level security;
alter table public.family_group_members enable row level security;
alter table public.membership_invoices enable row level security;
alter table public.membership_payment_events enable row level security;
alter table public.membership_activity_logs enable row level security;

drop policy if exists "public_read_membership_plans" on public.membership_plans;
create policy "public_read_membership_plans" on public.membership_plans
  for select using (true);

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'membership_plans',
    'membership_policy_settings',
    'membership_accounts',
    'family_groups',
    'family_group_members',
    'membership_invoices',
    'membership_payment_events',
    'membership_activity_logs'
  ] loop
    execute format('drop policy if exists %I on public.%I', 'service_role_' || tbl, tbl);
    execute format(
      'create policy %I on public.%I for all using (auth.role() = ''service_role'') with check (auth.role() = ''service_role'')',
      'service_role_' || tbl,
      tbl
    );
  end loop;
end $$;

revoke insert, update, delete, truncate on
  public.membership_plans,
  public.membership_policy_settings,
  public.membership_accounts,
  public.family_groups,
  public.family_group_members,
  public.membership_invoices,
  public.membership_payment_events,
  public.membership_activity_logs
from anon, authenticated;

insert into public.schema_migrations (version, description)
values ('009_membership_billing_system', 'Add membership plans, accounts, family research groups, PayPal billing invoices, webhook idempotency, policy settings, and business analytics.')
on conflict (version) do update set description = excluded.description;

commit;
