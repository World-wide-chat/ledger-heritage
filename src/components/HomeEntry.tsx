import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Cake,
  CalendarDays,
  Dna,
  FileUp,
  Flower2,
  Globe,
  Heart,
  Loader2,
  LogIn,
  LogOut,
  Moon,
  Plus,
  Search,
  Sun,
  Trash2,
  Trees,
  Users,
} from 'lucide-react';
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { createEmptyTree, createStarterChronicle } from '../lib/seedStarterTree';
import { getOnThisDayEvents, getUpcomingEvents } from '../lib/calendarUtils';
import type { PublicDocPage } from './PublicCompliancePages';
import type { PublicDiscoveryRoute } from './PublicGenealogyDiscovery';
import type { FamilyTree, Marriage, MembershipTier, Person, TreeInvite } from '../types';

interface HomeEntryProps {
  user: { uid: string; displayName: string; email: string } | null;
  authReady: boolean;
  trees: FamilyTree[];
  activeTree: FamilyTree | null;
  canEditActiveTree?: boolean;
  people: Person[];
  marriages: Marriage[];
  isDark: boolean;
  onToggleTheme: () => void;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onSelectTree: (treeId: string) => void;
  onEnterTree: (personId?: string) => void;
  onOpenImport: () => void;
  onImportedTree?: (treeId: string) => void;
  onOpenArchiveSearch: (queryText: string) => void;
  onOpenCalendar?: () => void;
  onOpenDocPage?: (page: PublicDocPage) => void;
  onOpenPublicDiscovery?: (route?: PublicDiscoveryRoute) => void;
  membershipTier?: MembershipTier;
  isBusinessAdmin?: boolean;
  paypalPaymentUrl?: string;
  onOpenMembership?: (tab?: 'account' | 'plans' | 'billing' | 'family' | 'admin') => void;
}

export const HomeEntry: React.FC<HomeEntryProps> = ({
  user,
  authReady,
  trees,
  activeTree,
  canEditActiveTree = false,
  people,
  marriages,
  isDark,
  onToggleTheme,
  onSignIn,
  onSignOut,
  onSelectTree,
  onEnterTree,
  onOpenImport,
  onImportedTree,
  onOpenArchiveSearch,
  onOpenCalendar,
  onOpenDocPage,
  onOpenPublicDiscovery,
  membershipTier = 'free',
  isBusinessAdmin = false,
  paypalPaymentUrl,
  onOpenMembership,
}) => {
  const [homeSearch, setHomeSearch] = useState('');
  const [newTreeTitle, setNewTreeTitle] = useState('');
  const [newTreeDesc, setNewTreeDesc] = useState('');
  const [showNewTreeForm, setShowNewTreeForm] = useState(false);
  const [inviteToken, setInviteToken] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDeleteTreeId, setConfirmDeleteTreeId] = useState<string | null>(null);

  const matchingRelatives = useMemo(() => {
    const q = homeSearch.trim().toLowerCase();
    if (!q) return [];
    return people
      .filter((p) => {
        const text = `${p.firstName} ${p.lastName} ${p.maidenName || ''} ${p.birthPlace || ''} ${p.occupation || ''}`.toLowerCase();
        return text.includes(q);
      })
      .slice(0, 6);
  }, [homeSearch, people]);

  const onThisDay = useMemo(
    () => getOnThisDayEvents(people, marriages),
    [people, marriages]
  );

  const upcomingEvents = useMemo(
    () => (onThisDay.length > 0 ? onThisDay : getUpcomingEvents(people, marriages, 60).slice(0, 4)),
    [onThisDay, people, marriages]
  );

  const handleCreateStarter = async () => {
    if (!user) return;
    setBusyAction('starter');
    setActionError(null);
    try {
      const id = await createStarterChronicle(user.uid, user.displayName);
      onSelectTree(id);
      onEnterTree();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create starter chronicle.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateBlank = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newTreeTitle.trim()) return;
    setBusyAction('blank');
    setActionError(null);
    try {
      const id = await createEmptyTree(user.uid, user.displayName, newTreeTitle, newTreeDesc);
      setNewTreeTitle('');
      setNewTreeDesc('');
      setShowNewTreeForm(false);
      onSelectTree(id);
      onEnterTree();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create tree.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleJoinInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !inviteToken.trim()) return;
    const raw = inviteToken.trim();
    const [treeId, code] = raw.split(':');
    if (!treeId || !code) {
      setActionError('Enter a valid invite token in the format treeId:inviteCode.');
      return;
    }

    setBusyAction('invite');
    setActionError(null);

    try {
      const invSnap = await getDoc(doc(db, 'trees', treeId, 'invites', code));
      if (!invSnap.exists()) {
        setActionError('Invite token was not found.');
        setBusyAction(null);
        return;
      }
      const inv = invSnap.data() as TreeInvite;
      if (!inv.active) {
        setActionError('This invite token has been revoked.');
        setBusyAction(null);
        return;
      }

      const treeSnap = await getDoc(doc(db, 'trees', treeId));
      if (!treeSnap.exists()) {
        setActionError('Target family tree does not exist.');
        setBusyAction(null);
        return;
      }
      const treeData = treeSnap.data() as FamilyTree;
      if (treeData.memberIds.includes(user.uid)) {
        onSelectTree(treeId);
        onEnterTree();
        return;
      }

      const batch = writeBatch(db);
      batch.set(doc(db, 'trees', treeId, 'members', user.uid), {
        uid: user.uid,
        displayName: user.displayName || 'Collaborator',
        role: inv.role,
        inviteCode: code,
        joinedAt: serverTimestamp(),
      });

      const nextMembers = [...treeData.memberIds, user.uid].slice(0, 20);
      const nextEditors =
        inv.role === 'editor'
          ? Array.from(new Set([...treeData.editorIds, user.uid])).slice(0, 20)
          : treeData.editorIds;

      batch.update(doc(db, 'trees', treeId), {
        memberIds: nextMembers,
        editorIds: nextEditors,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      setInviteToken('');
      onSelectTree(treeId);
      onEnterTree();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}`);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-14 pb-6">
      {/* Hero Split Section */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-between border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-7 md:p-10 space-y-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Public Platform · Collaborative Genealogy · Source-First Research
              </p>
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label="Toggle light or dark theme"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                {isDark ? 'Light Mode' : 'Dark Mode'}
              </button>
            </div>

            <h1 className="text-4xl lg:text-5xl font-serif font-medium tracking-tight text-zinc-900 dark:text-zinc-50 leading-[1.1]">
              Preserve Every Branch of Your Family Story
            </h1>

            <p className="text-base text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-2xl">
              Heritage Ledger is a publicly accessible, source-centric web app open for anyone to sign up—built for creating collaborative multi-generational trees, safeguarding living-person privacy, recording oral histories, publishing keepsake PDFs, and searching six open historical archives.
            </p>
          </div>

          {/* Search Bar (for signed-in workspace discovery) */}
          {user && (
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={homeSearch}
                  onChange={(e) => setHomeSearch(e.target.value)}
                  placeholder="Search relatives in your tree or look up an ancestor online..."
                  className="w-full pl-10 pr-4 py-3 text-sm rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-800/30"
                />
              </div>

              {homeSearch.trim() && (
                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 p-3 space-y-2">
                  {matchingRelatives.length > 0 ? (
                    <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                      {matchingRelatives.map((rel) => (
                        <button
                          key={rel.id}
                          type="button"
                          onClick={() => onEnterTree(rel.id)}
                          className="w-full py-2 px-2 flex items-center justify-between text-left hover:bg-white dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer"
                        >
                          <div>
                            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                              {rel.firstName} {rel.lastName}
                            </p>
                            <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                              {rel.birthDate || '?'} · {rel.birthPlace || 'Location unrecorded'}
                            </p>
                          </div>
                          <span className="text-xs font-medium text-emerald-800 dark:text-emerald-400">
                            Jump to Tree →
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 px-1">
                      No matching relative found in your active tree.
                    </p>
                  )}

                  {activeTree && (
                    <button
                      type="button"
                      onClick={() => onOpenArchiveSearch(homeSearch)}
                      className="w-full inline-flex items-center justify-center gap-2 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 cursor-pointer"
                    >
                      <Globe className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400" />
                      Deep Search Archives for &ldquo;{homeSearch}&rdquo;
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Primary Entry / Auth Controls */}
          <div className="pt-2 flex flex-wrap items-center gap-3">
            {!authReady ? (
              <div className="inline-flex items-center gap-2 text-sm text-zinc-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                Checking session...
              </div>
            ) : !user ? (
              <>
                <button
                  type="button"
                  onClick={onSignIn}
                  className="inline-flex items-center gap-2.5 px-6 py-3 text-sm font-medium rounded-xl bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  Sign In with Google
                </button>
                {onOpenPublicDiscovery && (
                  <button
                    type="button"
                    onClick={() => onOpenPublicDiscovery({ view: 'landing' })}
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium rounded-xl border border-emerald-800/40 bg-emerald-50/70 dark:border-emerald-500/40 dark:bg-emerald-950/30 text-emerald-950 dark:text-emerald-200 hover:border-emerald-800 dark:hover:border-emerald-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Globe className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                    Browse Historical Records
                  </button>
                )}
                {onOpenMembership && (
                  <button
                    type="button"
                    onClick={() => onOpenMembership('plans')}
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Membership Plans
                  </button>
                )}
                {onOpenDocPage && (
                  <button
                    type="button"
                    onClick={() => onOpenDocPage('compatibility')}
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Review Readiness &amp; Policies
                  </button>
                )}
              </>
            ) : (
              <>
                {activeTree ? (
                  <button
                    type="button"
                    onClick={() => onEnterTree()}
                    className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium rounded-xl bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>Enter Family Tree</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busyAction === 'starter'}
                    onClick={handleCreateStarter}
                    className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium rounded-xl bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {busyAction === 'starter' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Plus className="w-4 h-4" />
                    )}
                    Create Starter Chronicle
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowNewTreeForm((v) => !v)}
                  className="inline-flex items-center gap-2 px-4 py-3 text-sm font-medium rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  New Family Tree
                </button>

                <button
                  type="button"
                  onClick={onOpenImport}
                  className="inline-flex items-center gap-2 px-4 py-3 text-sm font-medium rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:border-emerald-800 dark:hover:border-emerald-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FileUp className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                  Import (.ged)
                </button>

                {onOpenPublicDiscovery && (
                  <button
                    type="button"
                    onClick={() => onOpenPublicDiscovery({ view: 'landing' })}
                    className="inline-flex items-center gap-2 px-4 py-3 text-sm font-medium rounded-xl border border-emerald-800/40 bg-emerald-50/70 dark:border-emerald-500/40 dark:bg-emerald-950/30 text-emerald-950 dark:text-emerald-200 hover:border-emerald-800 dark:hover:border-emerald-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Globe className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                    Browse Historical Records
                  </button>
                )}

                {onOpenMembership && (
                  <button
                    type="button"
                    onClick={() => onOpenMembership('account')}
                    className="inline-flex items-center gap-2 px-4 py-3 text-sm font-medium rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:border-emerald-800 dark:hover:border-emerald-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Account ({membershipTier === 'family' ? 'Family' : membershipTier === 'premium' ? 'Premium' : 'Free'})
                  </button>
                )}

                <button
                  type="button"
                  onClick={onSignOut}
                  className="inline-flex items-center gap-1.5 px-3.5 py-3 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out ({user.displayName.split(' ')[0]})
                </button>
              </>
            )}
          </div>
        </div>

        {/* Hero Archival Visual */}
        <div className="lg:col-span-5 rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-gradient-to-br from-stone-100 to-stone-200 dark:from-zinc-900 dark:to-zinc-800 min-h-[320px]">
          <img
            src="/src/assets/images/hero_ancestral_archive_1798302597110.jpg"
            alt="Sunlit heritage study with linen-bound family chronicle and archival photographs"
            referrerPolicy="no-referrer"
            className="w-full h-full lg:h-full object-cover"
          />
        </div>
      </section>

      {/* Historical Records & Public Discovery Hub */}
      {onOpenPublicDiscovery && (
        <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] p-6 md:p-7 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-emerald-800 dark:text-emerald-400">
                Historical Records &amp; Public Discovery
              </p>
              <h2 className="text-xl md:text-2xl font-serif font-medium text-zinc-900 dark:text-zinc-100 mt-0.5">
                Explore Collections, Directories &amp; Archive Tools
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onOpenPublicDiscovery({ view: 'landing' })}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              Open Public Discovery
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <button
              type="button"
              onClick={() => onOpenPublicDiscovery({ view: 'collections' })}
              className="p-4 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 text-left hover:border-emerald-800 dark:hover:border-emerald-500 transition-colors cursor-pointer"
            >
              <p className="font-semibold text-zinc-900 dark:text-zinc-100">Record Collections</p>
              <p className="text-zinc-500 dark:text-zinc-400 mt-1">
                Browse approved public collections and source citations.
              </p>
            </button>
            <button
              type="button"
              onClick={() => onOpenPublicDiscovery({ view: 'countries' })}
              className="p-4 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 text-left hover:border-emerald-800 dark:hover:border-emerald-500 transition-colors cursor-pointer"
            >
              <p className="font-semibold text-zinc-900 dark:text-zinc-100">Countries &amp; Regions</p>
              <p className="text-zinc-500 dark:text-zinc-400 mt-1">
                Explore archive directories organized by country and region.
              </p>
            </button>
            <button
              type="button"
              onClick={() => onOpenPublicDiscovery({ view: 'categories' })}
              className="p-4 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 text-left hover:border-emerald-800 dark:hover:border-emerald-500 transition-colors cursor-pointer"
            >
              <p className="font-semibold text-zinc-900 dark:text-zinc-100">Record Categories</p>
              <p className="text-zinc-500 dark:text-zinc-400 mt-1">
                Census, vital, military, immigration, newspapers &amp; probate.
              </p>
            </button>
            <button
              type="button"
              onClick={() => {
                if (user) {
                  onOpenArchiveSearch('');
                } else {
                  onSignIn();
                }
              }}
              className="p-4 rounded-lg border border-emerald-800/30 dark:border-emerald-500/35 bg-emerald-50/50 dark:bg-emerald-950/20 text-left hover:border-emerald-800 dark:hover:border-emerald-400 transition-colors cursor-pointer"
            >
              <p className="font-semibold text-emerald-950 dark:text-emerald-200">Contribute &amp; Search</p>
              <p className="text-emerald-900/80 dark:text-emerald-300/80 mt-1">
                {user
                  ? 'Open Web Archives for matching, contributions & admin tools.'
                  : 'Sign in to match trees, contribute records & manage archives.'}
              </p>
            </button>
          </div>
        </section>
      )}

      {/* Operational Standards Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 border-y border-zinc-200 dark:border-zinc-800 py-6">
        <div className="space-y-1">
          <p className="text-lg font-serif font-medium tabular-nums text-zinc-900 dark:text-zinc-100">
            6 Open Archives
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            Library of Congress, Chronicling America, Internet Archive, Open Library, Wikidata &amp; Wikipedia.
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-lg font-serif font-medium tabular-nums text-zinc-900 dark:text-zinc-100">
            GEDCOM 5.5.1
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            Loss-aware import and export alongside printable family tree, military, and cemetery PDFs.
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
            Open to Everyone
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            Anyone can sign up for free, with Owner, Editor, and Viewer roles plus living-person safeguards.
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
            OAuth 2.0 Security
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            Delegated sign-in with TLS encryption and zero plaintext password storage.
          </p>
        </div>
      </section>

      {/* Front Page PayPal Checkout */}
      <section
        id="front-page-payment"
        className="scroll-mt-24 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-6"
      >
        <div className="space-y-2 text-center sm:text-left">
          <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
            Membership Plans &amp; Support
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md leading-relaxed">
            Manage Free, Premium, and Family memberships, billing receipts, and shared family research groups—or make an optional contribution below.
          </p>
          {onOpenMembership && (
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
              <button
                type="button"
                onClick={() => onOpenMembership('plans')}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
              >
                View Membership Plans
              </button>
              <button
                type="button"
                onClick={() => onOpenMembership('billing')}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Manage Billing &amp; Receipts
              </button>
              {isBusinessAdmin && (
                <button
                  type="button"
                  onClick={() => onOpenMembership('admin')}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-emerald-800/40 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-300 cursor-pointer"
                >
                  Business Admin Dashboard
                </button>
              )}
            </div>
          )}
        </div>

        <div className="shrink-0">
          <form
            action={paypalPaymentUrl || 'https://www.sandbox.paypal.com/ncp/payment/PVC2AXZM8GUX6'}
            method="post"
            target="_blank"
            className="inline-grid justify-items-center content-start gap-2"
          >
            <input
              type="submit"
              value="Buy Now"
              className="pp-PVC2AXZM8GUX6 text-center border-0 rounded min-w-[11.625rem] px-8 h-[2.625rem] font-bold bg-[#FFD140] hover:bg-[#f5c733] text-black font-sans text-base leading-5 cursor-pointer transition-colors"
            />
            <img
              src="https://www.paypalobjects.com/images/Debit_Credit_APM.svg"
              alt="cards"
              referrerPolicy="no-referrer"
            />
            <section className="text-xs text-zinc-600 dark:text-zinc-400 flex items-center gap-1">
              <span>Powered by</span>
              <img
                src="https://www.paypalobjects.com/paypal-ui/logos/svg/paypal-wordmark-color.svg"
                alt="paypal"
                referrerPolicy="no-referrer"
                className="h-3.5 inline-block align-middle"
              />
            </section>
          </form>
        </div>
      </section>

      {actionError && (
        <div className="p-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300">
          {actionError}
        </div>
      )}

      {/* Authenticated Tree Selection, Creation & Collaboration Join */}
      {user && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  Your Family Chronicles ({trees.length})
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Select a tree to enter its interactive workspace, or start a sample 3-generation chronicle.
                </p>
              </div>
              {trees.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onOpenImport}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:border-emerald-800 dark:hover:border-emerald-500 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                  >
                    <FileUp className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400" />
                    Import GEDCOM (.ged)
                  </button>
                  <button
                    type="button"
                    disabled={busyAction === 'starter'}
                    onClick={handleCreateStarter}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                  >
                    {busyAction === 'starter' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    + Sample 3-Gen Tree
                  </button>
                </div>
              )}
            </div>

            {showNewTreeForm && (
              <form
                onSubmit={handleCreateBlank}
                className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 space-y-3"
              >
                <input
                  type="text"
                  required
                  value={newTreeTitle}
                  onChange={(e) => setNewTreeTitle(e.target.value)}
                  placeholder="Tree Title (e.g., The Ridley & Vance Family Tree)"
                  className="w-full px-3.5 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
                <input
                  type="text"
                  value={newTreeDesc}
                  onChange={(e) => setNewTreeDesc(e.target.value)}
                  placeholder="Brief heritage summary or geographic origin..."
                  className="w-full px-3.5 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewTreeForm(false)}
                    className="px-3 py-1.5 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busyAction === 'blank'}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
                  >
                    {busyAction === 'blank' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Create &amp; Open
                  </button>
                </div>
              </form>
            )}

            {trees.length === 0 ? (
              <div className="py-10 text-center border border-dashed border-zinc-200 dark:border-zinc-800 rounded-xl">
                <Trees className="w-8 h-8 text-zinc-400 mx-auto mb-2" />
                <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                  No family trees yet
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 mb-4">
                  Launch a pre-populated 3-generation starter chronicle or build your own from scratch.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={onOpenImport}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-emerald-800 dark:border-emerald-500 text-emerald-900 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                  >
                    <FileUp className="w-3.5 h-3.5" />
                    Import GEDCOM (.ged)
                  </button>
                  <button
                    type="button"
                    disabled={busyAction === 'starter'}
                    onClick={handleCreateStarter}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
                  >
                    {busyAction === 'starter' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Create Starter Chronicle
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {trees.map((t) => {
                  const isActive = activeTree?.id === t.id;
                  const isTreeOwner = t.ownerId === user.uid;
                  const isConfirmingDelete = confirmDeleteTreeId === t.id;
                  return (
                    <div
                      key={t.id}
                      onClick={() => {
                        if (isConfirmingDelete) return;
                        onSelectTree(t.id);
                        onEnterTree();
                      }}
                      className={`p-5 rounded-xl border cursor-pointer transition-colors flex flex-col justify-between gap-4 relative group ${
                        isActive
                          ? 'border-emerald-800 dark:border-emerald-500 bg-emerald-50/30 dark:bg-emerald-950/20'
                          : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                            {t.memberIds.length} collaborator{t.memberIds.length === 1 ? '' : 's'} ·{' '}
                            {isTreeOwner ? 'Owner' : 'Collaborator'}
                          </p>
                          {isTreeOwner &&
                            (isConfirmingDelete ? (
                              <div
                                className="flex items-center gap-1.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    const win = window as unknown as { __deleteTree?: (id: string) => void };
                                    win.__deleteTree?.(t.id);
                                    setConfirmDeleteTreeId(null);
                                  }}
                                  className="px-2 py-0.5 text-[11px] font-medium rounded bg-red-600 text-white hover:bg-red-700 cursor-pointer"
                                >
                                  Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTreeId(null)}
                                  className="px-2 py-0.5 text-[11px] rounded border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                title="Delete family tree"
                                aria-label="Delete family tree"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmDeleteTreeId(t.id);
                                }}
                                className="p-1 text-zinc-400 hover:text-red-500 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer z-10"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            ))}
                        </div>
                        <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                          {t.title}
                        </h3>
                        {t.description && (
                          <p className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2">
                            {t.description}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center justify-between text-xs font-medium text-emerald-900 dark:text-emerald-400">
                        <span>Open Tree Canvas</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Join Collaborative Tree via Invite Token */}
          <div className="lg:col-span-4 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-400">
                <Users className="w-4 h-4" />
                <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  Join a Family Member&apos;s Tree
                </h2>
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Received a collaborative invite token from a relative? Paste it below to join their tree in real time as an Editor or Viewer.
              </p>

              <form onSubmit={handleJoinInvite} className="space-y-2.5 pt-1">
                <input
                  type="text"
                  value={inviteToken}
                  onChange={(e) => setInviteToken(e.target.value)}
                  placeholder="Paste token (treeId:INV_...)"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                />
                <button
                  type="submit"
                  disabled={busyAction === 'invite' || !inviteToken.trim()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  {busyAction === 'invite' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Join Collaborative Tree
                </button>
              </form>
            </div>

            <div className="pt-4 border-t border-zinc-100 dark:border-zinc-800 space-y-2 text-xs text-zinc-500 dark:text-zinc-400">
              <div className="flex items-center gap-2">
                <Dna className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400 shrink-0" />
                <span>Autosomal DNA uploads &amp; cousin chat</span>
              </div>
              <div className="flex items-center gap-2">
                <BookOpen className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400 shrink-0" />
                <span>GEDCOM 5.5.1 &amp; archival PDF exports</span>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* This Day in Family History / Upcoming Milestones */}
      {user && activeTree && upcomingEvents.length > 0 && (
        <section className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                {onThisDay.length > 0
                  ? 'This Day in Family History'
                  : 'Upcoming Family Milestones'}
              </h2>
            </div>
            {onOpenCalendar && (
              <button
                type="button"
                onClick={onOpenCalendar}
                className="text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                Open Family Calendar →
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {upcomingEvents.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => onEnterTree(ev.personId)}
                className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#141B24] hover:border-emerald-800/50 dark:hover:border-emerald-500/50 text-left transition-colors cursor-pointer space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                  <span className="inline-flex items-center gap-1">
                    {ev.kind === 'birthday' ? (
                      <Cake className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                    ) : ev.kind === 'anniversary' ? (
                      <Heart className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    ) : (
                      <Flower2 className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                    )}
                    {ev.daysUntil === 0
                      ? 'Today'
                      : ev.daysUntil === 1
                      ? 'Tomorrow'
                      : `In ${ev.daysUntil} days`}
                  </span>
                </div>
                <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  {ev.title}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                  {ev.subtitle}
                </p>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Editorial Capabilities Showcase (Visible to Public & API Reviewers) */}
      <section className="space-y-10">
        <div className="max-w-2xl space-y-2">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Archival Platform Capabilities
          </p>
          <h2 className="text-3xl font-serif font-medium tracking-tight text-zinc-900 dark:text-zinc-50">
            Designed Around Verifiable Sources and Family Stewardship
          </h2>
        </div>

        {/* Two Featured Editorial Splits */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-gradient-to-br from-stone-100 to-stone-200 dark:from-zinc-900 dark:to-zinc-800 min-h-[260px]">
            <img
              src="/src/assets/images/archival_ledger_desk_1798396367730.jpg"
              alt="Open genealogical ledgers and indexed archival record folders on an oak reading table"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="lg:col-span-6 flex flex-col justify-center space-y-4 py-2">
            <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
              01 · Source-First Research
            </p>
            <h3 className="text-2xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Citations, Research Logs &amp; Open Archive Discovery
            </h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-xl">
              Every vital fact can be backed by a primary or secondary citation with repository attribution and direct links. Track dead-end searches in the Archive Search Log, manage brick-wall research tasks, and run deep lookups across six open public archives while strictly respecting third-party terms of use.
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Includes Military Roll of Honor · Cemetery &amp; Burial Tracker · Probate &amp; Deeds Ledger · Historic Newspapers
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-4 py-2 order-2 lg:order-1">
            <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
              02 · Family Chronicles &amp; Heirlooms
            </p>
            <h3 className="text-2xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Preserve the Stories, Voices &amp; Keepsakes Behind the Dates
            </h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-xl">
              Dates alone do not tell a family’s story. Heritage Ledger gives everyone a dedicated home to upload tagged photographs, record oral history interviews, archive family recipes and heirlooms, document immigration voyages, and print archival PDF keepsakes for future generations.
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Includes Oral History Studio · Family Recipe Book · Time Capsule Letters · Interactive Migration Map
            </p>
          </div>
          <div className="lg:col-span-6 rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-gradient-to-br from-stone-100 to-stone-200 dark:from-zinc-900 dark:to-zinc-800 min-h-[260px] order-1 lg:order-2">
            <img
              src="/src/assets/images/family_heirloom_portraits_1798396368144.jpg"
              alt="Vintage family sepia portraits, ribbon-tied correspondence, and brass compass on archival paper"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
        </div>

        {/* Three Hairline Editorial Pillars */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-8 border-t border-zinc-200 dark:border-zinc-800">
          <div className="space-y-2">
            <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">03</p>
            <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Interactive Lineage Charts
            </h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Switch between multi-generation tree, pedigree, fan, and descendant views with a built-in kinship path finder, chronological health diagnostics, and duplicate relative merging.
            </p>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">04</p>
            <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Living-Person Privacy
            </h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Anyone can sign up and create their own family trees. Within the platform, server-side security rules enforce Owner, Editor, and Viewer permissions on each tree, and living profiles are excluded from public archive queries.
            </p>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">05</p>
            <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Open Portability
            </h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Your family’s research always belongs to your family. Import and export standard GEDCOM 5.5.1 files or download printable PDF chronicles at any time with zero vendor lock-in.
            </p>
          </div>
        </div>
      </section>

      {/* Complementary Mission & Partner Governance Band */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] p-7 md:p-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-3">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Standards, Privacy &amp; API Governance
            </p>
            <h2 className="text-2xl lg:text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Built to Complement Global Family History Archives
            </h2>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-2xl">
              Heritage Ledger is open for anyone to join and complements shared public trees by focusing on dedicated family storytelling, keepsake publishing, and verified citation stewardship—following OAuth 2.0 security best practices, clear user-controlled data policies, and strict respect for third-party archival terms.
            </p>
          </div>

          {onOpenDocPage && (
            <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {onOpenPublicDiscovery && (
                <button
                  type="button"
                  onClick={() => onOpenPublicDiscovery({ view: 'landing' })}
                  className="sm:col-span-2 p-3.5 rounded-lg border border-emerald-800/30 bg-emerald-50/60 dark:border-emerald-500/40 dark:bg-emerald-950/25 text-left hover:border-emerald-800 dark:hover:border-emerald-400 transition-colors cursor-pointer"
                >
                  <p className="font-semibold text-emerald-950 dark:text-emerald-200 flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400" />
                    Public Historical Record Collections
                  </p>
                  <p className="text-emerald-900/80 dark:text-emerald-300/80 mt-0.5">
                    Browse approved collections, country directories &amp; categories without signing in
                  </p>
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenDocPage('compatibility')}
                className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-left hover:border-emerald-800 dark:hover:border-emerald-500 transition-colors cursor-pointer"
              >
                <p className="font-medium text-zinc-900 dark:text-zinc-100">FamilySearch Readiness</p>
                <p className="text-zinc-500 dark:text-zinc-400 mt-0.5">Compatibility plan &amp; callbacks</p>
              </button>
              <button
                type="button"
                onClick={() => onOpenDocPage('security')}
                className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-left hover:border-emerald-800 dark:hover:border-emerald-500 transition-colors cursor-pointer"
              >
                <p className="font-medium text-zinc-900 dark:text-zinc-100">Security &amp; OAuth 2.0</p>
                <p className="text-zinc-500 dark:text-zinc-400 mt-0.5">TLS, roles &amp; token safeguards</p>
              </button>
              <button
                type="button"
                onClick={() => onOpenDocPage('privacy')}
                className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-left hover:border-emerald-800 dark:hover:border-emerald-500 transition-colors cursor-pointer"
              >
                <p className="font-medium text-zinc-900 dark:text-zinc-100">Privacy Policy</p>
                <p className="text-zinc-500 dark:text-zinc-400 mt-0.5">Data rights &amp; living privacy</p>
              </button>
              <button
                type="button"
                onClick={() => onOpenDocPage('support')}
                className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-left hover:border-emerald-800 dark:hover:border-emerald-500 transition-colors cursor-pointer"
              >
                <p className="font-medium text-zinc-900 dark:text-zinc-100">Support &amp; Contact</p>
                <p className="text-zinc-500 dark:text-zinc-400 mt-0.5">Partner review &amp; inquiries</p>
              </button>
            </div>
          )}
        </div>
        {onOpenPublicDiscovery && (
          <div className="mt-6 pt-5 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-500">
            <div className="flex flex-wrap items-center gap-4">
              <button type="button" onClick={() => onOpenPublicDiscovery({ view: 'collections' })} className="hover:text-emerald-800 dark:hover:text-emerald-400 cursor-pointer">
                Collections Directory
              </button>
              <button type="button" onClick={() => onOpenPublicDiscovery({ view: 'countries' })} className="hover:text-emerald-800 dark:hover:text-emerald-400 cursor-pointer">
                Countries &amp; Regions
              </button>
              <button type="button" onClick={() => onOpenPublicDiscovery({ view: 'categories' })} className="hover:text-emerald-800 dark:hover:text-emerald-400 cursor-pointer">
                Record Categories
              </button>
            </div>
            <div className="flex items-center gap-4">
              <a href="/sitemap.xml" className="hover:text-zinc-800 dark:hover:text-zinc-200">Sitemap</a>
              <a href="/robots.txt" className="hover:text-zinc-800 dark:hover:text-zinc-200">Robots Policy</a>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
