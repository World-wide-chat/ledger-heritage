import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  CreditCard,
  Download,
  FileText,
  Globe,
  Loader2,
  Moon,
  Share2,
  Sun,
  Undo2,
  X,
} from 'lucide-react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testConnection,
} from './lib/firebase';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HomeEntry } from './components/HomeEntry';
import { TreeCanvas } from './components/TreeCanvas';
import { PersonInspector } from './components/PersonInspector';
import { TimelineGalleryView, type TimelineSubView } from './components/TimelineGalleryView';
import { DnaLabAndChat } from './components/DnaLabAndChat';
import { RecordSearchAndHints } from './components/RecordSearchAndHints';
import { CollaborateAndExportModal } from './components/CollaborateAndExportModal';
import { ImportTreeModal } from './components/ImportTreeModal';
import { DuplicatesModal } from './components/DuplicatesModal';
import { HealthCheckModal } from './components/HealthCheckModal';
import { ParentSuggestionsModal } from './components/ParentSuggestionsModal';
import { ActivityFeedModal } from './components/ActivityFeedModal';
import { DeepSearchModal } from './components/DeepSearchModal';
import { FamilyHistoryReportsModal } from './components/FamilyHistoryReportsModal';
import type { ReportType } from './lib/familyReportsPdf';
import { PublicCompliancePages, type PublicDocPage } from './components/PublicCompliancePages';
import {
  PublicGenealogyDiscovery,
  parsePublicDiscoveryPath,
  type PublicDiscoveryRoute,
} from './components/PublicGenealogyDiscovery';
import { MembershipPortal, type MembershipPortalTab } from './components/MembershipPortal';
import {
  fetchMembershipMe,
  fetchMembershipPlans,
  formatTierLabel,
  syncMembershipAccount,
  verifyPayPalCheckoutSession,
} from './lib/membershipClient';
import { applyPageSeo } from './lib/seo';
import type { DeepSearchPreset, SearchCategory } from './lib/deepSearch';
import {
  loadLocalWorkspace,
  sanitizeCloudWorkspaceState,
  saveLocalWorkspace,
  type CanvasViewMode,
  type CloudWorkspaceState,
  type ColorMode,
  type InspectorTab,
} from './lib/workspaceState';
import { logTreeActivity } from './lib/activityLog';
import { detectDuplicatePeople } from './lib/duplicateUtils';
import { analyzeTreeHealth } from './lib/treeHealth';
import { suggestAllMissingParents } from './lib/parentSuggestions';
import type { UndoEntry } from './lib/undoManager';
import type { SubNavCategory } from './components/TimelineGalleryView';
import type {
  ActivityLogEntry,
  ArchiveSearchLog,
  AudioMemory,
  BurialRecord,
  CareerMilestone,
  Citation,
  DnaBranchLink,
  DnaLineSide,
  EstateRecord,
  FamilyContact,
  FamilyEvent,
  FamilyLandmark,
  FamilyPet,
  FamilyRecipe,
  FamilyResidence,
  FamilyTradition,
  FamilyTree,
  HealthTrait,
  Heirloom,
  Hint,
  ImmigrationVoyage,
  Marriage,
  MembershipTier,
  MilitaryRecord,
  NewspaperClipping,
  OralInterview,
  Person,
  Photo,
  ProfileComment,
  ResearchTask,
  Story,
  TimeCapsule,
} from './types';

type ActiveSection = 'home' | 'tree' | 'timeline' | 'dna' | 'archives';

function AppShell() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [section, setSection] = useState<ActiveSection>('home');
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('kith-theme') === 'dark';
  });

  // Tree & Subcollection state
  const [trees, setTrees] = useState<FamilyTree[]>([]);
  const [confirmedTreeIds, setConfirmedTreeIds] = useState<Set<string>>(() => new Set());
  const [activeTreeId, setActiveTreeId] = useState<string | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [marriages, setMarriages] = useState<Marriage[]>([]);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [citations, setCitations] = useState<Citation[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [hints, setHints] = useState<Hint[]>([]);
  const [tasks, setTasks] = useState<ResearchTask[]>([]);
  const [audioMemories, setAudioMemories] = useState<AudioMemory[]>([]);
  const [heirlooms, setHeirlooms] = useState<Heirloom[]>([]);
  const [comments, setComments] = useState<ProfileComment[]>([]);
  const [activities, setActivities] = useState<ActivityLogEntry[]>([]);
  const [dnaLinks, setDnaLinks] = useState<DnaBranchLink[]>([]);
  const [recipes, setRecipes] = useState<FamilyRecipe[]>([]);
  const [burials, setBurials] = useState<BurialRecord[]>([]);
  const [militaryRecords, setMilitaryRecords] = useState<MilitaryRecord[]>([]);
  const [events, setEvents] = useState<FamilyEvent[]>([]);
  const [healthTraits, setHealthTraits] = useState<HealthTrait[]>([]);
  const [timeCapsules, setTimeCapsules] = useState<TimeCapsule[]>([]);
  const [residences, setResidences] = useState<FamilyResidence[]>([]);
  const [voyages, setVoyages] = useState<ImmigrationVoyage[]>([]);
  const [traditions, setTraditions] = useState<FamilyTradition[]>([]);
  const [interviews, setInterviews] = useState<OralInterview[]>([]);
  const [contacts, setContacts] = useState<FamilyContact[]>([]);
  const [clippings, setClippings] = useState<NewspaperClipping[]>([]);
  const [milestones, setMilestones] = useState<CareerMilestone[]>([]);
  const [searchLogs, setSearchLogs] = useState<ArchiveSearchLog[]>([]);
  const [estates, setEstates] = useState<EstateRecord[]>([]);
  const [pets, setPets] = useState<FamilyPet[]>([]);
  const [landmarks, setLandmarks] = useState<FamilyLandmark[]>([]);

  // Inspector & Modal state
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [isCreatingPerson, setIsCreatingPerson] = useState(false);
  const [relationSeed, setRelationSeed] = useState<{
    anchorPerson: Person;
    relationType: 'parent' | 'spouse' | 'child' | 'sibling';
  } | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showDuplicatesModal, setShowDuplicatesModal] = useState(false);
  const [showHealthModal, setShowHealthModal] = useState(false);
  const [showSuggestionsModal, setShowSuggestionsModal] = useState(false);
  const [showActivityModal, setShowActivityModal] = useState(false);
  const [showCollabExportModal, setShowCollabExportModal] = useState(false);
  const [showReportsModal, setShowReportsModal] = useState(false);
  const [reportsInitialType, setReportsInitialType] = useState<ReportType>('complete_book');
  const [showImportModal, setShowImportModal] = useState(false);
  const [importDefaultMode, setImportDefaultMode] = useState<'new-tree' | 'merge-active'>('new-tree');
  const [membershipPortalTab, setMembershipPortalTab] = useState<MembershipPortalTab | null>(null);
  const [membershipTier, setMembershipTier] = useState<MembershipTier>('free');
  const [isBusinessAdmin, setIsBusinessAdmin] = useState(false);
  const [paypalPaymentUrl, setPaypalPaymentUrl] = useState<string>('https://www.sandbox.paypal.com/ncp/payment/PVC2AXZM8GUX6');
  const [timelineSubView, setTimelineSubView] = useState<TimelineSubView>('timeline');
  const [timelineNavCategory, setTimelineNavCategory] = useState<SubNavCategory>('all');
  const [timelinePersonFilter, setTimelinePersonFilter] = useState<string>('all');
  const [timelineShowHistorical, setTimelineShowHistorical] = useState<boolean>(true);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('profile');
  const [treeViewMode, setTreeViewMode] = useState<CanvasViewMode>('tree');
  const [treeColorMode, setTreeColorMode] = useState<ColorMode>('default');
  const [dnaSideFilter, setDnaSideFilter] = useState<'all' | DnaLineSide>('all');
  const [archiveCategory, setArchiveCategory] = useState<SearchCategory>('all');
  const [archiveDeepMode, setArchiveDeepMode] = useState<boolean>(true);
  const [archiveInitialQuery, setArchiveInitialQuery] = useState('');
  const [deepSearchPreset, setDeepSearchPreset] = useState<DeepSearchPreset | null>(null);
  const [workspaceHydratedForUid, setWorkspaceHydratedForUid] = useState<string | null>(null);
  const workspaceHydratedRef = useRef<string | null>(null);
  const selectedPersonByTreeRef = useRef<Record<string, string>>({});
  const lastSyncedCloudJsonRef = useRef<string>('');
  const latestCloudStateRef = useRef<CloudWorkspaceState | null>(null);
  const [publicPage, setPublicPage] = useState<PublicDocPage | null>(() => {
    if (typeof window === 'undefined') return null;
    const h = window.location.hash.replace(/^#\/?/, '').toLowerCase();
    if (h === 'privacy' || h === 'terms' || h === 'security' || h === 'compatibility' || h === 'support') {
      return h;
    }
    return null;
  });

  const openPublicPage = (next: PublicDocPage) => {
    setPublicPage(next);
    window.location.hash = `#/${next}`;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const clearPublicPage = () => {
    setPublicPage(null);
    setDiscoveryRoute(null);
    if (window.location.pathname.startsWith('/discover')) {
      window.history.replaceState(null, '', '/');
    } else if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  };

  const [discoveryRoute, setDiscoveryRoute] = useState<PublicDiscoveryRoute | null>(() => {
    if (typeof window === 'undefined') return null;
    return parsePublicDiscoveryPath(window.location.pathname);
  });

  const navigateDiscovery = (next: PublicDiscoveryRoute) => {
    setPublicPage(null);
    setDiscoveryRoute(next);
    const nextPath =
      next.view === 'landing'
        ? '/discover'
        : next.view === 'collections'
          ? '/discover/collections'
          : next.view === 'collection_detail'
            ? `/discover/collections/${encodeURIComponent(next.id || '')}`
            : next.view === 'countries'
              ? '/discover/countries'
              : next.view === 'region_detail'
                ? `/discover/regions/${encodeURIComponent(next.id || '')}`
                : next.view === 'categories'
                  ? '/discover/categories'
                  : next.view === 'category_detail'
                    ? `/discover/categories/${encodeURIComponent(next.id || '')}`
                    : `/discover/records/${encodeURIComponent(next.id || '')}`;
    if (window.location.pathname !== nextPath) {
      window.history.pushState(null, '', nextPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const exitDiscoveryToHome = () => {
    setDiscoveryRoute(null);
    if (window.location.pathname !== '/') {
      window.history.pushState(null, '', '/');
    }
    setSection('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    const onHashChange = () => {
      const h = window.location.hash.replace(/^#\/?/, '').toLowerCase();
      if (h === 'privacy' || h === 'terms' || h === 'security' || h === 'compatibility' || h === 'support') {
        setPublicPage(h);
        setDiscoveryRoute(null);
      } else {
        setPublicPage(null);
      }
    };
    const onPopState = () => {
      const parsed = parsePublicDiscoveryPath(window.location.pathname);
      setDiscoveryRoute(parsed);
    };
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  // Automatically enforce noindex,nofollow on all private member/tree/admin workspace sections
  useEffect(() => {
    if (discoveryRoute) return; // PublicGenealogyDiscovery manages its own per-page SEO metadata
    if (publicPage) {
      const labels: Record<PublicDocPage, string> = {
        privacy: 'Privacy Policy',
        terms: 'Terms of Service',
        security: 'Security & OAuth Architecture',
        compatibility: 'FamilySearch Compatibility & API Readiness',
        support: 'Support & Partner Inquiries',
      };
      applyPageSeo({
        title: `${labels[publicPage]} — Heritage Ledger`,
        description: `${labels[publicPage]} for Heritage Ledger family history and public archival discovery.`,
        canonicalPath: `/#/${publicPage}`,
        indexable: true,
      });
      return;
    }
    if (section === 'home') {
      applyPageSeo({
        title: 'Heritage Ledger — Family History & Archival Research',
        description:
          'Preserve multi-generational family trees, explore public historical record collections, and keep verified citations with privacy-first living-person protection.',
        canonicalPath: '/',
        indexable: true,
      });
    } else {
      applyPageSeo({
        title: 'Workspace — Heritage Ledger',
        description: 'Private family history workspace.',
        indexable: false,
      });
    }
  }, [discoveryRoute, publicPage, section]);

  // Undo / Redo history & toast state
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [redoStack, setRedoStack] = useState<UndoEntry[]>([]);
  const [toast, setToast] = useState<{ message: string; showUndo: boolean } | null>(null);

  // Close open modals with Escape key
  useEffect(() => {
    if (
      !showProfileModal &&
      !showDuplicatesModal &&
      !showHealthModal &&
      !showSuggestionsModal &&
      !showActivityModal &&
      !showCollabExportModal &&
      !showReportsModal &&
      !membershipPortalTab
    )
      return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowProfileModal(false);
        setShowDuplicatesModal(false);
        setShowHealthModal(false);
        setShowSuggestionsModal(false);
        setShowActivityModal(false);
        setShowCollabExportModal(false);
        setShowReportsModal(false);
        setMembershipPortalTab(null);
        setIsCreatingPerson(false);
        setRelationSeed(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    showProfileModal,
    showDuplicatesModal,
    showHealthModal,
    showSuggestionsModal,
    showActivityModal,
    showCollabExportModal,
    showReportsModal,
    membershipPortalTab,
  ]);

  // Clear undo/redo when switching trees
  useEffect(() => {
    setUndoStack([]);
    setRedoStack([]);
  }, [activeTreeId]);

  // Auto-dismiss toast after 6 seconds
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Apply .dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
      localStorage.setItem('kith-theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('kith-theme', 'light');
    }
  }, [isDark]);

  // Startup connection check & PayPal hosted payment link sync
  useEffect(() => {
    testConnection();
    void fetchMembershipPlans()
      .then((res) => {
        if (res.paymentProvider?.hostedPaymentUrl) {
          setPaypalPaymentUrl(res.paymentProvider.hostedPaymentUrl);
        }
      })
      .catch(() => {});
  }, []);

  const applyCloudWorkspaceState = useCallback((cloud: CloudWorkspaceState) => {
    setSection(cloud.section);
    setActiveTreeId(cloud.activeTreeId || null);
    setSelectedPersonId(cloud.selectedPersonId || null);
    if (cloud.activeTreeId && cloud.selectedPersonId) {
      selectedPersonByTreeRef.current[cloud.activeTreeId] = cloud.selectedPersonId;
    }
    setShowProfileModal(cloud.showProfileModal);
    setInspectorTab(cloud.inspectorTab);
    setTimelineSubView(cloud.timelineSubView);
    setTimelineNavCategory(cloud.timelineNavCategory);
    setTimelinePersonFilter(cloud.timelinePersonFilter);
    setTimelineShowHistorical(cloud.timelineShowHistorical);
    setTreeViewMode(cloud.treeViewMode);
    setTreeColorMode(cloud.treeColorMode);
    setIsDark(cloud.isDark);
    setDnaSideFilter(cloud.dnaSideFilter);
    setArchiveCategory(cloud.archiveCategory);
    setArchiveDeepMode(cloud.archiveDeepMode);
  }, []);

  const buildCurrentCloudState = useCallback(
    (savedAtMs = Date.now()): CloudWorkspaceState => ({
      section,
      activeTreeId: activeTreeId || '',
      selectedPersonId: selectedPersonId || '',
      showProfileModal,
      inspectorTab,
      timelineSubView,
      timelineNavCategory,
      timelinePersonFilter,
      timelineShowHistorical,
      treeViewMode,
      treeColorMode,
      isDark,
      dnaSideFilter,
      archiveCategory,
      archiveDeepMode,
      savedAtMs,
    }),
    [
      section,
      activeTreeId,
      selectedPersonId,
      showProfileModal,
      inspectorTab,
      timelineSubView,
      timelineNavCategory,
      timelinePersonFilter,
      timelineShowHistorical,
      treeViewMode,
      treeColorMode,
      isDark,
      dnaSideFilter,
      archiveCategory,
      archiveDeepMode,
    ]
  );

  // Track the last selected person for each tree
  useEffect(() => {
    if (activeTreeId && selectedPersonId) {
      selectedPersonByTreeRef.current[activeTreeId] = selectedPersonId;
    }
  }, [activeTreeId, selectedPersonId]);

  // Keep latest cloud state in a ref for pagehide / sign-out flushes
  useEffect(() => {
    if (!firebaseUser || workspaceHydratedForUid !== firebaseUser.uid) return;
    latestCloudStateRef.current = buildCurrentCloudState();
  }, [firebaseUser, workspaceHydratedForUid, buildCurrentCloudState]);

  // Persist workspace state immediately to per-user localStorage and debounced to Firestore
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || workspaceHydratedForUid !== uid) return;

    const cloud = buildCurrentCloudState(Date.now());
    const existingLocal = loadLocalWorkspace(uid, isDark);
    saveLocalWorkspace(uid, {
      cloud,
      selectedPersonByTree: { ...selectedPersonByTreeRef.current },
      treeCanvasByTree: existingLocal?.treeCanvasByTree || {},
      archiveForm: existingLocal?.archiveForm || {},
      dna: existingLocal?.dna || {},
    });

    const comparePayload = { ...cloud, savedAtMs: 0 };
    const serialized = JSON.stringify(comparePayload);
    if (serialized === lastSyncedCloudJsonRef.current) return;

    const timer = window.setTimeout(async () => {
      try {
        await updateDoc(doc(db, 'users', uid), {
          workspaceState: cloud,
          updatedAt: serverTimestamp(),
        });
        lastSyncedCloudJsonRef.current = serialized;
      } catch {
        // Non-blocking (e.g., offline or unverified email)
      }
    }, 1400);

    return () => window.clearTimeout(timer);
  }, [firebaseUser, workspaceHydratedForUid, buildCurrentCloudState, isDark]);

  // Synchronously persist per-user state on tab hide/close/reload
  useEffect(() => {
    const flushLocal = () => {
      const uid = firebaseUser?.uid;
      if (!uid || workspaceHydratedForUid !== uid || !latestCloudStateRef.current) return;
      const existingLocal = loadLocalWorkspace(uid, latestCloudStateRef.current.isDark);
      saveLocalWorkspace(uid, {
        cloud: { ...latestCloudStateRef.current, savedAtMs: Date.now() },
        selectedPersonByTree: { ...selectedPersonByTreeRef.current },
        treeCanvasByTree: existingLocal?.treeCanvasByTree || {},
        archiveForm: existingLocal?.archiveForm || {},
        dna: existingLocal?.dna || {},
      });
    };
    window.addEventListener('pagehide', flushLocal);
    return () => window.removeEventListener('pagehide', flushLocal);
  }, [firebaseUser, workspaceHydratedForUid]);

  // Auth listener, private user profile sync & workspace restoration
  useEffect(() => {
    let active = true;
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        // 1. Immediately restore per-user local snapshot for zero-flicker continuity
        const fallbackDark = localStorage.getItem('kith-theme') === 'dark';
        const localSnap = loadLocalWorkspace(user.uid, fallbackDark);
        if (localSnap) {
          selectedPersonByTreeRef.current = { ...localSnap.selectedPersonByTree };
          applyCloudWorkspaceState(localSnap.cloud);
          lastSyncedCloudJsonRef.current = JSON.stringify({ ...localSnap.cloud, savedAtMs: 0 });
        } else {
          selectedPersonByTreeRef.current = {};
          lastSyncedCloudJsonRef.current = '';
        }

        // 2. Sync user profile & restore newer cross-device state from Firestore
        try {
          const userRef = doc(db, 'users', user.uid);
          const snap = await getDoc(userRef);
          if (!snap.exists()) {
            await setDoc(userRef, {
              uid: user.uid,
              displayName: user.displayName || 'Family Historian',
              email: user.email || '',
              photoUrl: user.photoURL || '',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            const data = snap.data() as { workspaceState?: unknown };
            if (active && data.workspaceState) {
              const cloudSnap = sanitizeCloudWorkspaceState(data.workspaceState, fallbackDark);
              const localMs = localSnap?.cloud.savedAtMs || 0;
              if (!localSnap || cloudSnap.savedAtMs > localMs) {
                applyCloudWorkspaceState(cloudSnap);
                lastSyncedCloudJsonRef.current = JSON.stringify({ ...cloudSnap, savedAtMs: 0 });
                saveLocalWorkspace(user.uid, {
                  cloud: cloudSnap,
                  selectedPersonByTree: { ...selectedPersonByTreeRef.current },
                  treeCanvasByTree: localSnap?.treeCanvasByTree || {},
                  archiveForm: localSnap?.archiveForm || {},
                  dna: localSnap?.dna || {},
                });
              }
            }
            await updateDoc(userRef, {
              displayName: user.displayName || 'Family Historian',
              email: user.email || '',
              photoUrl: user.photoURL || '',
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // Non-blocking if email is not verified or offline
        }
        if (active) {
          workspaceHydratedRef.current = user.uid;
          setWorkspaceHydratedForUid(user.uid);
        }

        // 3. Sync membership account & verify any returning PayPal subscription approval
        void (async () => {
          try {
            await syncMembershipAccount(user.displayName || 'Family Historian');
            const params = new URLSearchParams(window.location.search);
            const checkoutStatus = params.get('membership_checkout');
            const paypalSubscriptionId = params.get('subscription_id');
            const paypalOrderId = params.get('token') || params.get('order_id');
            if (checkoutStatus === 'success' && (paypalSubscriptionId || paypalOrderId)) {
              try {
                const verified = await verifyPayPalCheckoutSession(
                  paypalSubscriptionId
                    ? { subscriptionId: paypalSubscriptionId }
                    : { orderId: paypalOrderId || undefined }
                );
                if (active) {
                  setToast({
                    message: `PayPal membership updated: ${formatTierLabel(verified.planTier)}`,
                    showUndo: false,
                  });
                  setMembershipPortalTab('billing');
                }
              } catch (verifyErr) {
                if (active) {
                  setToast({
                    message:
                      verifyErr instanceof Error
                        ? verifyErr.message
                        : 'Unable to verify PayPal payment yet.',
                    showUndo: false,
                  });
                  setMembershipPortalTab('billing');
                }
              }
              params.delete('membership_checkout');
              params.delete('subscription_id');
              params.delete('order_id');
              params.delete('ba_token');
              params.delete('token');
              params.delete('PayerID');
              const cleanQs = params.toString();
              window.history.replaceState(
                null,
                '',
                window.location.pathname + (cleanQs ? `?${cleanQs}` : '') + window.location.hash
              );
            } else if (checkoutStatus === 'canceled') {
              params.delete('membership_checkout');
              params.delete('subscription_id');
              params.delete('ba_token');
              params.delete('token');
              const cleanQs = params.toString();
              window.history.replaceState(
                null,
                '',
                window.location.pathname + (cleanQs ? `?${cleanQs}` : '') + window.location.hash
              );
              if (active) {
                setToast({
                  message: 'PayPal checkout canceled. Your current membership was unchanged.',
                  showUndo: false,
                });
                setMembershipPortalTab('plans');
              }
            }

            const me = await fetchMembershipMe();
            if (active) {
              setMembershipTier(me.entitlements.effectiveTier);
              setIsBusinessAdmin(me.entitlements.isAdmin);
              if (me.paymentProvider?.hostedPaymentUrl) {
                setPaypalPaymentUrl(me.paymentProvider.hostedPaymentUrl);
              }
            }
          } catch {
            // Non-blocking if backend or membership DB is not configured yet
          }
        })();
      } else {
        // Signed out: clear in-memory UI only (never wipe saved per-user state)
        workspaceHydratedRef.current = null;
        setWorkspaceHydratedForUid(null);
        latestCloudStateRef.current = null;
        lastSyncedCloudJsonRef.current = '';
        selectedPersonByTreeRef.current = {};
        setTrees([]);
        setConfirmedTreeIds(new Set());
        setActiveTreeId(null);
        setSelectedPersonId(null);
        setShowProfileModal(false);
        setShowCollabExportModal(false);
        setShowReportsModal(false);
        setMembershipPortalTab(null);
        setMembershipTier('free');
        setIsBusinessAdmin(false);
        setIsCreatingPerson(false);
        setRelationSeed(null);
        setSection('home');
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, [applyCloudWorkspaceState]);

  // Subscribe to user's family trees
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    const q = query(
      collection(db, 'trees'),
      where('memberIds', 'array-contains', firebaseUser.uid),
      limit(20)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const allList = snap.docs.map((d) => d.data() as FamilyTree);
        const confirmedList = snap.docs
          .filter((d) => !d.metadata.hasPendingWrites)
          .map((d) => d.data() as FamilyTree);
        setTrees(allList);
        setConfirmedTreeIds(new Set(confirmedList.map((t) => t.id)));
        if (confirmedList.length > 0 && workspaceHydratedRef.current === firebaseUser.uid) {
          setActiveTreeId((prev) =>
            prev && allList.some((t) => t.id === prev) ? prev : confirmedList[0].id
          );
        } else if (allList.length === 0 && workspaceHydratedRef.current === firebaseUser.uid) {
          setActiveTreeId(null);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'trees')
    );
    return unsub;
  }, [authReady, firebaseUser]);

  // Once workspace state is hydrated, ensure a valid default tree/person is selected if none was saved
  useEffect(() => {
    if (!firebaseUser || workspaceHydratedForUid !== firebaseUser.uid) return;
    if (trees.length > 0) {
      const confirmed = trees.filter((t) => confirmedTreeIds.has(t.id));
      if (confirmed.length > 0) {
        setActiveTreeId((prev) => (prev && trees.some((t) => t.id === prev) ? prev : confirmed[0].id));
      }
    }
    if (activeTreeId && people.length > 0) {
      setSelectedPersonId((prev) => {
        if (prev && people.some((p) => p.id === prev)) return prev;
        const remembered = selectedPersonByTreeRef.current[activeTreeId];
        if (remembered && people.some((p) => p.id === remembered)) return remembered;
        return people[0].id;
      });
    }
  }, [firebaseUser, workspaceHydratedForUid, trees, confirmedTreeIds, activeTreeId, people]);

  const isActiveTreeConfirmed = Boolean(activeTreeId && confirmedTreeIds.has(activeTreeId));

  // Subscribe to active tree subcollections once the tree document is confirmed on the server
  useEffect(() => {
    if (!authReady || !firebaseUser || !activeTreeId || !isActiveTreeConfirmed) {
      setPeople([]);
      setMarriages([]);
      setPhotos([]);
      setCitations([]);
      setStories([]);
      setHints([]);
      setTasks([]);
      setAudioMemories([]);
      setHeirlooms([]);
      setComments([]);
      setActivities([]);
      setDnaLinks([]);
      setRecipes([]);
      setBurials([]);
      setMilitaryRecords([]);
      setEvents([]);
      setHealthTraits([]);
      setTimeCapsules([]);
      setResidences([]);
      setVoyages([]);
      setTraditions([]);
      setInterviews([]);
      setContacts([]);
      setClippings([]);
      setMilestones([]);
      setSearchLogs([]);
      setEstates([]);
      setPets([]);
      setLandmarks([]);
      return;
    }

    const unsubPeople = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'people'), limit(500)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Person);
        setPeople(list);
        if (list.length > 0 && workspaceHydratedRef.current === firebaseUser.uid) {
          setSelectedPersonId((prev) => {
            if (prev && list.some((p) => p.id === prev)) return prev;
            const remembered = selectedPersonByTreeRef.current[activeTreeId];
            if (remembered && list.some((p) => p.id === remembered)) return remembered;
            return list[0].id;
          });
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/people`)
    );

    const unsubMarriages = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'marriages'), limit(300)),
      (snap) => setMarriages(snap.docs.map((d) => d.data() as Marriage)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/marriages`)
    );

    const unsubPhotos = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'photos'), limit(100)),
      (snap) => setPhotos(snap.docs.map((d) => d.data() as Photo)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/photos`)
    );

    const unsubCitations = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'citations'), limit(300)),
      (snap) => setCitations(snap.docs.map((d) => d.data() as Citation)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/citations`)
    );

    const unsubStories = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'stories'), limit(80)),
      (snap) => setStories(snap.docs.map((d) => d.data() as Story)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/stories`)
    );

    const unsubHints = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'hints'), limit(80)),
      (snap) => setHints(snap.docs.map((d) => d.data() as Hint)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/hints`)
    );

    const unsubTasks = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'tasks'), limit(200)),
      (snap) => setTasks(snap.docs.map((d) => d.data() as ResearchTask)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/tasks`)
    );

    const unsubAudio = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'audioMemories'), limit(60)),
      (snap) => setAudioMemories(snap.docs.map((d) => d.data() as AudioMemory)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/audioMemories`)
    );

    const unsubHeirlooms = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'heirlooms'), limit(100)),
      (snap) => setHeirlooms(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as Heirloom)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/heirlooms`)
    );

    const unsubComments = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'comments'), limit(200)),
      (snap) => setComments(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as ProfileComment)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/comments`)
    );

    const unsubActivity = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'activity'), limit(80)),
      (snap) => {
        const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }) as ActivityLogEntry);
        list.sort((a, b) => {
          const toMs = (v: unknown) => {
            if (v && typeof v === 'object') {
              const o = v as { toMillis?: () => number; seconds?: number };
              if (typeof o.toMillis === 'function') return o.toMillis();
              if (typeof o.seconds === 'number') return o.seconds * 1000;
            }
            return 0;
          };
          return toMs(b.createdAt) - toMs(a.createdAt);
        });
        setActivities(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/activity`)
    );

    const unsubDnaLinks = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'dnaLinks'), limit(100)),
      (snap) => setDnaLinks(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as DnaBranchLink)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/dnaLinks`)
    );

    const unsubRecipes = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'recipes'), limit(100)),
      (snap) => setRecipes(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as FamilyRecipe)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/recipes`)
    );

    const unsubBurials = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'burials'), limit(150)),
      (snap) => setBurials(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as BurialRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/burials`)
    );

    const unsubMilitary = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'militaryRecords'), limit(150)),
      (snap) => setMilitaryRecords(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as MilitaryRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/militaryRecords`)
    );

    const unsubEvents = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'events'), limit(60)),
      (snap) => setEvents(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as FamilyEvent)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/events`)
    );

    const unsubHealthTraits = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'healthTraits'), limit(150)),
      (snap) => setHealthTraits(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as HealthTrait)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/healthTraits`)
    );

    const unsubTimeCapsules = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'timeCapsules'), limit(80)),
      (snap) => setTimeCapsules(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as TimeCapsule)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/timeCapsules`)
    );

    const unsubResidences = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'residences'), limit(100)),
      (snap) => setResidences(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as FamilyResidence)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/residences`)
    );

    const unsubVoyages = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'voyages'), limit(100)),
      (snap) => setVoyages(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as ImmigrationVoyage)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/voyages`)
    );

    const unsubTraditions = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'traditions'), limit(100)),
      (snap) => setTraditions(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as FamilyTradition)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/traditions`)
    );

    const unsubInterviews = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'interviews'), limit(150)),
      (snap) => setInterviews(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as OralInterview)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/interviews`)
    );

    const unsubContacts = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'contacts'), limit(150)),
      (snap) => setContacts(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as FamilyContact)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/contacts`)
    );

    const unsubClippings = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'clippings'), limit(100)),
      (snap) => setClippings(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as NewspaperClipping)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/clippings`)
    );

    const unsubMilestones = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'milestones'), limit(200)),
      (snap) => setMilestones(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as CareerMilestone)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/milestones`)
    );

    const unsubSearchLogs = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'searchLogs'), limit(200)),
      (snap) => setSearchLogs(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as ArchiveSearchLog)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/searchLogs`)
    );

    const unsubEstates = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'estates'), limit(100)),
      (snap) => setEstates(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as EstateRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/estates`)
    );

    const unsubPets = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'pets'), limit(100)),
      (snap) => setPets(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as FamilyPet)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/pets`)
    );

    const unsubLandmarks = onSnapshot(
      query(collection(db, 'trees', activeTreeId, 'landmarks'), limit(100)),
      (snap) => setLandmarks(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as FamilyLandmark)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${activeTreeId}/landmarks`)
    );

    return () => {
      unsubPeople();
      unsubMarriages();
      unsubPhotos();
      unsubCitations();
      unsubStories();
      unsubHints();
      unsubTasks();
      unsubAudio();
      unsubHeirlooms();
      unsubComments();
      unsubActivity();
      unsubDnaLinks();
      unsubRecipes();
      unsubBurials();
      unsubMilitary();
      unsubEvents();
      unsubHealthTraits();
      unsubTimeCapsules();
      unsubResidences();
      unsubVoyages();
      unsubTraditions();
      unsubInterviews();
      unsubContacts();
      unsubClippings();
      unsubMilestones();
      unsubSearchLogs();
      unsubEstates();
      unsubPets();
      unsubLandmarks();
    };
  }, [authReady, firebaseUser, activeTreeId, isActiveTreeConfirmed]);

  const activeTree = useMemo(
    () => trees.find((t) => t.id === activeTreeId) || null,
    [trees, activeTreeId]
  );

  const canEdit = Boolean(
    firebaseUser &&
      activeTree &&
      (activeTree.ownerId === firebaseUser.uid ||
        (Array.isArray(activeTree.editorIds) && activeTree.editorIds.includes(firebaseUser.uid)))
  );

  const isOwner = Boolean(firebaseUser && activeTree && activeTree.ownerId === firebaseUser.uid);

  const selectedPerson = useMemo(
    () => people.find((p) => p.id === selectedPersonId) || null,
    [people, selectedPersonId]
  );

  const duplicateCount = useMemo(
    () => detectDuplicatePeople(people).length,
    [people]
  );

  const healthReport = useMemo(
    () => analyzeTreeHealth(people, marriages, citations),
    [people, marriages, citations]
  );

  const parentSuggestionCount = useMemo(
    () => suggestAllMissingParents(people, marriages).length,
    [people, marriages]
  );

  const applyUndoEntry = async (entry: UndoEntry, direction: 'undo' | 'redo') => {
    if (!canEdit || !activeTreeId || entry.treeId !== activeTreeId) return;
    const peopleSnaps = direction === 'undo' ? entry.peopleBefore : entry.peopleAfter;
    const marSnaps = direction === 'undo' ? entry.marriagesBefore : entry.marriagesAfter;
    try {
      const batch = writeBatch(db);
      peopleSnaps.forEach((s) => {
        const ref = doc(db, 'trees', activeTreeId, 'people', s.id);
        if (s.data === null) {
          batch.delete(ref);
        } else {
          batch.set(ref, {
            ...s.data,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      });
      marSnaps.forEach((s) => {
        const ref = doc(db, 'trees', activeTreeId, 'marriages', s.id);
        if (s.data === null) {
          batch.delete(ref);
        } else {
          batch.set(ref, {
            ...s.data,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      });
      await batch.commit();
      if (direction === 'undo') {
        setUndoStack((prev) => prev.filter((item) => item.id !== entry.id));
        setRedoStack((prev) => [entry, ...prev].slice(0, 20));
        setToast({ message: `Undid: ${entry.label}`, showUndo: false });
      } else {
        setRedoStack((prev) => prev.filter((item) => item.id !== entry.id));
        setUndoStack((prev) => [entry, ...prev].slice(0, 20));
        setToast({ message: `Redid: ${entry.label}`, showUndo: true });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `trees/${activeTreeId}/people`);
    }
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    applyUndoEntry(undoStack[0], 'undo');
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    applyUndoEntry(redoStack[0], 'redo');
  };

  const handleRecordUndo = (entry: UndoEntry) => {
    setUndoStack((prev) => [entry, ...prev].slice(0, 20));
    setRedoStack([]);
    setToast({ message: entry.label, showUndo: true });
    if (activeTreeId && firebaseUser) {
      logTreeActivity(
        activeTreeId,
        firebaseUser.uid,
        firebaseUser.displayName || 'Family Historian',
        'tree_edit',
        entry.label
      );
    }
  };

  const handleLogActivity = (action: string, summary: string, personId?: string) => {
    if (!activeTreeId || !firebaseUser) return;
    logTreeActivity(
      activeTreeId,
      firebaseUser.uid,
      firebaseUser.displayName || 'Family Historian',
      action,
      summary,
      personId
    );
  };

  // Global Ctrl+Z / Cmd+Z undo-redo shortcuts when inside tree view
  useEffect(() => {
    if (section !== 'tree' || !canEdit) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [section, canEdit, undoStack, redoStack, activeTreeId]);

  const handleDeleteTree = async (treeId: string) => {
    try {
      await deleteDoc(doc(db, 'trees', treeId));
      if (activeTreeId === treeId) {
        setActiveTreeId(null);
      }
      setToast({ message: 'Family tree deleted successfully.', showUndo: false });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}`);
    }
  };

  useEffect(() => {
    const win = window as unknown as { __deleteTree?: (id: string) => void };
    win.__deleteTree = handleDeleteTree;
    return () => {
      delete win.__deleteTree;
    };
  }, [activeTreeId]);

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in was cancelled or failed.');
    }
  };

  const handleSignOut = async () => {
    const uid = firebaseUser?.uid;
    if (uid && workspaceHydratedForUid === uid) {
      const cloud = buildCurrentCloudState(Date.now());
      const existingLocal = loadLocalWorkspace(uid, isDark);
      saveLocalWorkspace(uid, {
        cloud,
        selectedPersonByTree: { ...selectedPersonByTreeRef.current },
        treeCanvasByTree: existingLocal?.treeCanvasByTree || {},
        archiveForm: existingLocal?.archiveForm || {},
        dna: existingLocal?.dna || {},
      });
      try {
        await Promise.race([
          updateDoc(doc(db, 'users', uid), {
            workspaceState: cloud,
            updatedAt: serverTimestamp(),
          }),
          new Promise((resolve) => window.setTimeout(resolve, 2500)),
        ]);
      } catch {
        // Non-blocking on sign-out
      }
    }
    await signOut(auth);
  };

  const handleTimelineStateChange = useCallback(
    (st: {
      subView: TimelineSubView;
      navCategory: SubNavCategory;
      personFilter: string;
      showHistorical: boolean;
    }) => {
      setTimelineSubView((prev) => (prev === st.subView ? prev : st.subView));
      setTimelineNavCategory((prev) => (prev === st.navCategory ? prev : st.navCategory));
      setTimelinePersonFilter((prev) => (prev === st.personFilter ? prev : st.personFilter));
      setTimelineShowHistorical((prev) =>
        prev === st.showHistorical ? prev : st.showHistorical
      );
    },
    []
  );

  const handleDnaSideFilterChange = useCallback((side: 'all' | DnaLineSide) => {
    setDnaSideFilter((prev) => (prev === side ? prev : side));
  }, []);

  const handleArchiveFilterChange = useCallback(
    (f: { category: SearchCategory; deepMode: boolean }) => {
      setArchiveCategory((prev) => (prev === f.category ? prev : f.category));
      setArchiveDeepMode((prev) => (prev === f.deepMode ? prev : f.deepMode));
    },
    []
  );

  const handleGoToPayment = useCallback(() => {
    clearPublicPage();
    setShowProfileModal(false);
    setSection('home');
    window.setTimeout(() => {
      const el = document.getElementById('front-page-payment');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);
  }, []);

  const userSummary = firebaseUser
    ? {
        uid: firebaseUser.uid,
        displayName: firebaseUser.displayName || 'Family Historian',
        email: firebaseUser.email || '',
      }
    : null;

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF9F6] dark:bg-[#0B0F14] text-zinc-900 dark:text-zinc-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#121821]/95 backdrop-blur border-b border-zinc-200 dark:border-zinc-800">
        <div className="max-w-[1440px] mx-auto px-6 py-3.5 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Wordmark */}
          <button
            type="button"
            onClick={() => {
              clearPublicPage();
              setSection('home');
            }}
            className="text-xl font-serif font-semibold tracking-tight text-zinc-900 dark:text-zinc-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Heritage Ledger
          </button>

          {/* Zone 2: Single-line Nav Links */}
          <nav className="hidden md:flex items-center gap-5 text-sm font-medium text-zinc-600 dark:text-zinc-400">
            <button
              type="button"
              onClick={() => {
                clearPublicPage();
                setSection('home');
              }}
              className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                !publicPage && !discoveryRoute && section === 'home'
                  ? 'text-emerald-900 dark:text-emerald-400 border-b-2 border-emerald-900 dark:border-emerald-400'
                  : 'hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => navigateDiscovery({ view: 'landing' })}
              className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                discoveryRoute
                  ? 'text-emerald-900 dark:text-emerald-400 border-b-2 border-emerald-900 dark:border-emerald-400'
                  : 'hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              Discover
            </button>
            {(
              [
                { id: 'tree', label: 'Family Tree' },
                { id: 'timeline', label: 'Timeline & Gallery' },
                { id: 'dna', label: 'DNA & Chat' },
                { id: 'archives', label: 'Web Archives' },
              ] as const
            ).map((navItem) => (
              <button
                key={navItem.id}
                type="button"
                onClick={() => {
                  clearPublicPage();
                  if (!firebaseUser) {
                    handleSignIn();
                    return;
                  }
                  setSection(navItem.id);
                }}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                  !publicPage && !discoveryRoute && section === navItem.id
                    ? 'text-emerald-900 dark:text-emerald-400 border-b-2 border-emerald-900 dark:border-emerald-400'
                    : 'hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                {navItem.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setMembershipPortalTab(firebaseUser ? 'account' : 'plans')}
              className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                membershipPortalTab
                  ? 'text-emerald-900 dark:text-emerald-400 border-b-2 border-emerald-900 dark:border-emerald-400'
                  : 'hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              {firebaseUser ? 'Account' : 'Membership'}
            </button>
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center gap-3 shrink-0">
            {!firebaseUser ? (
              <button
                type="button"
                onClick={handleSignIn}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign In
              </button>
            ) : activeTree ? (
              <button
                type="button"
                onClick={() => setShowCollabExportModal(true)}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Share &amp; Export
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSection('home')}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Enter Tree
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Nav Strip */}
      <div className="md:hidden border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] px-4 py-2 flex items-center gap-2 overflow-x-auto">
        <button
          type="button"
          onClick={() => {
            clearPublicPage();
            setSection('home');
          }}
          className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
            !publicPage && !discoveryRoute && section === 'home'
              ? 'bg-emerald-900 text-white dark:bg-emerald-600'
              : 'text-zinc-600 dark:text-zinc-300'
          }`}
        >
          Home
        </button>
        <button
          type="button"
          onClick={() => navigateDiscovery({ view: 'landing' })}
          className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
            discoveryRoute
              ? 'bg-emerald-900 text-white dark:bg-emerald-600'
              : 'text-zinc-600 dark:text-zinc-300'
          }`}
        >
          Discover
        </button>
        {(
          [
            { id: 'tree', label: 'Tree' },
            { id: 'timeline', label: 'Timeline' },
            { id: 'dna', label: 'DNA' },
            { id: 'archives', label: 'Archives' },
          ] as const
        ).map((navItem) => (
          <button
            key={navItem.id}
            type="button"
            onClick={() => {
              clearPublicPage();
              setSection(navItem.id);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
              !publicPage && !discoveryRoute && section === navItem.id
                ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                : 'text-zinc-600 dark:text-zinc-300'
            }`}
          >
            {navItem.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setMembershipPortalTab(firebaseUser ? 'account' : 'plans')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
            membershipPortalTab
              ? 'bg-emerald-900 text-white dark:bg-emerald-600'
              : 'text-zinc-600 dark:text-zinc-300'
          }`}
        >
          {firebaseUser ? 'Account' : 'Plans'}
        </button>
      </div>

      {/* Workspace Sub-Toolbar when inside an active workspace section */}
      {!publicPage && firebaseUser && section !== 'home' && activeTree && (
        <div className="border-b border-zinc-200 dark:border-zinc-800 bg-white/70 dark:bg-[#10151D]">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0 w-full sm:w-auto">
              <select
                value={activeTree.id}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setActiveTreeId(nextId);
                  setSelectedPersonId(selectedPersonByTreeRef.current[nextId] || null);
                  setShowProfileModal(false);
                  setIsCreatingPerson(false);
                  setRelationSeed(null);
                }}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 max-w-full sm:max-w-xs truncate"
              >
                {trees.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
              <span className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                {people.length} members · {marriages.length} unions · {citations.length} sources
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowActivityModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Activity className="w-3.5 h-3.5" />
                Activity
              </button>
              <button
                type="button"
                onClick={() => setShowCollabExportModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
                Collaborate
              </button>
              <button
                type="button"
                onClick={() => {
                  setReportsInitialType('complete_book');
                  setShowReportsModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-700/40 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Reports
              </button>
              <button
                type="button"
                onClick={() => setShowCollabExportModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                GEDCOM / PDF
              </button>
              <button
                type="button"
                onClick={() => setMembershipPortalTab('plans')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 text-zinc-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                Account &amp; Plans ({formatTierLabel(membershipTier)})
              </button>
              <button
                type="button"
                onClick={() => setIsDark((d) => !d)}
                aria-label="Toggle theme"
                className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
              >
                {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Viewport */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-8">
        {authError && (
          <div className="mb-6 p-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300">
            {authError}
          </div>
        )}

        {discoveryRoute ? (
          <PublicGenealogyDiscovery
            route={discoveryRoute}
            onNavigate={navigateDiscovery}
            onBackHome={exitDiscoveryToHome}
            isSignedIn={Boolean(firebaseUser)}
            onOpenWorkspaceArchives={() => {
              setDiscoveryRoute(null);
              if (window.location.pathname !== '/') {
                window.history.pushState(null, '', '/');
              }
              setSection('archives');
            }}
          />
        ) : publicPage ? (
          <PublicCompliancePages
            page={publicPage}
            onNavigatePage={openPublicPage}
            onBackHome={() => {
              clearPublicPage();
              setSection('home');
            }}
            firebaseUser={userSummary ? { uid: userSummary.uid, displayName: userSummary.displayName } : null}
            activeTree={activeTree}
            canEditActiveTree={canEdit}
            onImportedTree={(treeId) => {
              clearPublicPage();
              setActiveTreeId(treeId);
              setSelectedPersonId(null);
              setShowProfileModal(false);
              setSection('tree');
            }}
          />
        ) : (
        <>
        {section === 'home' && (
          <HomeEntry
            user={userSummary}
            authReady={authReady}
            trees={trees}
            activeTree={activeTree}
            canEditActiveTree={canEdit}
            people={people}
            marriages={marriages}
            isDark={isDark}
            onToggleTheme={() => setIsDark((d) => !d)}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
            onSelectTree={(id) => {
              setActiveTreeId(id);
              setSelectedPersonId(selectedPersonByTreeRef.current[id] || null);
            }}
            onEnterTree={(personId) => {
              if (personId) {
                setSelectedPersonId(personId);
                setShowProfileModal(true);
              } else {
                setShowProfileModal(false);
              }
              setSection('tree');
            }}
            onOpenImport={() => {
              setImportDefaultMode('new-tree');
              setShowImportModal(true);
            }}
            onImportedTree={(treeId) => {
              setActiveTreeId(treeId);
              setSelectedPersonId(null);
              setShowProfileModal(false);
              setSection('tree');
            }}
            onOpenArchiveSearch={(q) => {
              setArchiveInitialQuery(q || '');
              setSection('archives');
            }}
            onOpenCalendar={() => {
              setTimelineSubView('calendar');
              setSection('timeline');
            }}
            onOpenDocPage={openPublicPage}
            onOpenPublicDiscovery={(route) => navigateDiscovery(route || { view: 'landing' })}
            membershipTier={membershipTier}
            isBusinessAdmin={isBusinessAdmin}
            paypalPaymentUrl={paypalPaymentUrl}
            onOpenMembership={(tab) => setMembershipPortalTab(tab || 'account')}
          />
        )}

        {section !== 'home' && !authReady && (
          <div className="py-24 flex items-center justify-center gap-2 text-sm text-zinc-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading workspace...
          </div>
        )}

        {section !== 'home' && authReady && !firebaseUser && (
          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center max-w-lg mx-auto space-y-4">
            <h2 className="text-2xl font-serif font-medium">Sign in to access your tree</h2>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Your family records, DNA kits, and collaborator permissions are securely protected.
            </p>
            <button
              type="button"
              onClick={handleSignIn}
              className="px-5 py-2.5 text-sm font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
            >
              Sign In with Google
            </button>
          </div>
        )}

        {section === 'tree' && firebaseUser && activeTree && (
          <div className="w-full">
            <div className="w-full h-[calc(100vh-210px)] min-h-[560px] max-h-[820px]">
              <TreeCanvas
                treeId={activeTree.id}
                userId={firebaseUser.uid}
                treeTitle={activeTree.title}
                people={people}
                marriages={marriages}
                citations={citations}
                photos={photos}
                hints={hints}
                selectedPersonId={selectedPersonId}
                viewMode={treeViewMode}
                onViewModeChange={setTreeViewMode}
                colorMode={treeColorMode}
                onColorModeChange={setTreeColorMode}
                canEdit={canEdit}
                canUndo={undoStack.length > 0}
                canRedo={redoStack.length > 0}
                duplicateCount={duplicateCount}
                healthIssueCount={healthReport.issues.length}
                parentSuggestionCount={parentSuggestionCount}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onOpenDuplicates={() => setShowDuplicatesModal(true)}
                onOpenHealth={() => setShowHealthModal(true)}
                onOpenSuggestions={() => setShowSuggestionsModal(true)}
                onOpenMap={() => {
                  setTimelineSubView('map');
                  setSection('timeline');
                }}
                onSelectPerson={(id) => {
                  setIsCreatingPerson(false);
                  setRelationSeed(null);
                  setSelectedPersonId(id);
                }}
                onOpenProfile={(id) => {
                  setIsCreatingPerson(false);
                  setRelationSeed(null);
                  setSelectedPersonId(id);
                  setShowProfileModal(true);
                }}
                onQuickAddRelation={(anchorPerson, relationType) => {
                  setRelationSeed({ anchorPerson, relationType });
                  setIsCreatingPerson(true);
                  setShowProfileModal(true);
                }}
                onAddStandalonePerson={() => {
                  setRelationSeed(null);
                  setIsCreatingPerson(true);
                  setShowProfileModal(true);
                }}
                onOpenDeepSearch={(preset) => setDeepSearchPreset(preset)}
              />
            </div>

            {showProfileModal && (isCreatingPerson || selectedPerson) && (
              <div
                className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-4"
                onClick={(e) => {
                  if (e.target === e.currentTarget) {
                    setShowProfileModal(false);
                    setIsCreatingPerson(false);
                    setRelationSeed(null);
                  }
                }}
                role="dialog"
                aria-modal="true"
              >
                <div className="w-full max-w-2xl h-[88vh] max-h-[820px] shadow-2xl rounded-xl">
                  <PersonInspector
                    tree={activeTree}
                    treeId={activeTree.id}
                    userId={firebaseUser.uid}
                    userName={firebaseUser.displayName || 'Family Historian'}
                    isOwner={isOwner}
                    person={selectedPerson}
                    allPeople={people}
                    marriages={marriages}
                    citations={citations}
                    photos={photos}
                    hints={hints}
                    audioMemories={audioMemories}
                    tasks={tasks}
                    comments={comments}
                    dnaLinks={dnaLinks}
                    burials={burials}
                    militaryRecords={militaryRecords}
                    healthTraits={healthTraits}
                    interviews={interviews}
                    milestones={milestones}
                    estates={estates}
                    residences={residences}
                    canEdit={canEdit}
                    initialRelationSeed={relationSeed}
                    isCreatingNew={isCreatingPerson}
                    onCloseCreate={() => {
                      setIsCreatingPerson(false);
                      setRelationSeed(null);
                    }}
                    onClose={() => {
                      setShowProfileModal(false);
                      setIsCreatingPerson(false);
                      setRelationSeed(null);
                    }}
                    onSelectPerson={(id) => {
                      setIsCreatingPerson(false);
                      setRelationSeed(null);
                      setSelectedPersonId(id);
                    }}
                    onQuickAddRelation={(anchorPerson, relationType) => {
                      setRelationSeed({ anchorPerson, relationType });
                      setIsCreatingPerson(true);
                    }}
                    onRecordUndo={handleRecordUndo}
                    onLogActivity={handleLogActivity}
                    onOpenDeepSearch={(preset) => setDeepSearchPreset(preset)}
                    initialTab={inspectorTab}
                    onTabChange={setInspectorTab}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {section === 'tree' && firebaseUser && !activeTree && (
          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center max-w-lg mx-auto space-y-4">
            <BookOpen className="w-9 h-9 text-zinc-400 mx-auto" />
            <h2 className="text-xl font-serif font-medium">Create or join a tree first</h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Return to the Home page to start a 3-generation starter chronicle, create a blank tree, or enter an invite token.
            </p>
            <button
              type="button"
              onClick={() => setSection('home')}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
            >
              Go to Home Page
            </button>
          </div>
        )}

        {section === 'timeline' && firebaseUser && activeTree && (
          <TimelineGalleryView
            tree={activeTree}
            treeId={activeTree.id}
            userId={firebaseUser.uid}
            userName={firebaseUser.displayName || 'Family Historian'}
            isOwner={isOwner}
            people={people}
            marriages={marriages}
            citations={citations}
            photos={photos}
            stories={stories}
            tasks={tasks}
            heirlooms={heirlooms}
            recipes={recipes}
            burials={burials}
            militaryRecords={militaryRecords}
            events={events}
            healthTraits={healthTraits}
            timeCapsules={timeCapsules}
            residences={residences}
            voyages={voyages}
            traditions={traditions}
            interviews={interviews}
            contacts={contacts}
            clippings={clippings}
            milestones={milestones}
            searchLogs={searchLogs}
            estates={estates}
            pets={pets}
            landmarks={landmarks}
            canEdit={canEdit}
            initialSubView={timelineSubView}
            initialNavCategory={timelineNavCategory}
            initialPersonFilter={timelinePersonFilter}
            initialShowHistorical={timelineShowHistorical}
            onStateChange={handleTimelineStateChange}
            onSelectPersonInTree={(id) => {
              setSelectedPersonId(id);
              setShowProfileModal(true);
              setSection('tree');
            }}
            onLogActivity={handleLogActivity}
            onOpenDeepSearch={(preset) => setDeepSearchPreset(preset)}
          />
        )}

        {section === 'dna' && firebaseUser && (
          <DnaLabAndChat
            userId={firebaseUser.uid}
            userName={firebaseUser.displayName || 'Researcher'}
            people={people}
            treeId={activeTree?.id || null}
            dnaLinks={dnaLinks}
            canEdit={canEdit}
            initialSideFilter={dnaSideFilter}
            onSideFilterChange={handleDnaSideFilterChange}
            onLogActivity={handleLogActivity}
            onSelectPersonInTree={(id) => {
              setSelectedPersonId(id);
              setShowProfileModal(true);
              setSection('tree');
            }}
          />
        )}

        {section === 'archives' && firebaseUser && activeTree && (
          <RecordSearchAndHints
            treeId={activeTree.id}
            userId={firebaseUser.uid}
            userName={firebaseUser.displayName || 'Family Historian'}
            activeTree={activeTree}
            people={people}
            marriages={marriages}
            hints={hints}
            citations={citations}
            tasks={tasks}
            burials={burials}
            militaryRecords={militaryRecords}
            milestones={milestones}
            estates={estates}
            residences={residences}
            canEdit={canEdit}
            initialQuery={archiveInitialQuery}
            initialCategory={archiveCategory}
            initialDeepMode={archiveDeepMode}
            onFilterChange={handleArchiveFilterChange}
            onClearInitialQuery={() => setArchiveInitialQuery('')}
            onImportedPerson={(id) => {
              setSelectedPersonId(id);
              setShowProfileModal(true);
              setSection('tree');
            }}
            onImportedTree={(treeId) => {
              setActiveTreeId(treeId);
              setSelectedPersonId(null);
              setShowProfileModal(false);
              setSection('tree');
            }}
          />
        )}

        {section === 'archives' && firebaseUser && !activeTree && (
          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center max-w-lg mx-auto space-y-4">
            <Globe className="w-9 h-9 text-zinc-400 mx-auto" />
            <h2 className="text-xl font-serif font-medium">Select a Tree to Import Records Into</h2>
            <button
              type="button"
              onClick={() => setSection('home')}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
            >
              Return Home
            </button>
          </div>
        )}
        </>
        )}
      </main>

      {showCollabExportModal && activeTree && firebaseUser && (
        <CollaborateAndExportModal
          tree={activeTree}
          userId={firebaseUser.uid}
          userName={firebaseUser.displayName || 'Family Historian'}
          people={people}
          marriages={marriages}
          citations={citations}
          stories={stories}
          heirlooms={heirlooms}
          canEdit={canEdit}
          isOwner={isOwner}
          onClose={() => setShowCollabExportModal(false)}
          onOpenImport={() => {
            setShowCollabExportModal(false);
            setImportDefaultMode(canEdit ? 'merge-active' : 'new-tree');
            setShowImportModal(true);
          }}
          onOpenReports={() => {
            setShowCollabExportModal(false);
            setReportsInitialType('complete_book');
            setShowReportsModal(true);
          }}
          onImportedTree={(treeId) => {
            setShowCollabExportModal(false);
            setActiveTreeId(treeId);
            setSelectedPersonId(null);
            setShowProfileModal(false);
            setSection('tree');
          }}
        />
      )}

      {showReportsModal && activeTree && firebaseUser && (
        <FamilyHistoryReportsModal
          dataset={{
            tree: activeTree,
            people,
            marriages,
            photos,
            citations,
            stories,
            heirlooms,
            burials,
            militaryRecords,
            events,
            healthTraits,
            residences,
            voyages,
            interviews,
            clippings,
            milestones,
            searchLogs,
            estates,
          }}
          currentUserId={firebaseUser.uid}
          canEdit={canEdit}
          isOwner={isOwner}
          initialReportType={reportsInitialType}
          initialFocusPersonId={selectedPersonId}
          onClose={() => setShowReportsModal(false)}
        />
      )}

      {showDuplicatesModal && activeTree && firebaseUser && (
        <DuplicatesModal
          treeId={activeTree.id}
          people={people}
          marriages={marriages}
          citations={citations}
          photos={photos}
          stories={stories}
          hints={hints}
          canEdit={canEdit}
          onClose={() => setShowDuplicatesModal(false)}
          onMerged={(keptPersonId, label) => {
            setSelectedPersonId(keptPersonId);
            setToast({ message: label, showUndo: false });
          }}
        />
      )}

      {showHealthModal && activeTree && (
        <HealthCheckModal
          report={healthReport}
          onClose={() => setShowHealthModal(false)}
          onSelectPerson={(personId) => {
            setSelectedPersonId(personId);
            setIsCreatingPerson(false);
            setRelationSeed(null);
            setShowProfileModal(true);
          }}
        />
      )}

      {showSuggestionsModal && activeTree && firebaseUser && (
        <ParentSuggestionsModal
          treeId={activeTree.id}
          userId={firebaseUser.uid}
          people={people}
          marriages={marriages}
          citations={citations}
          hints={hints}
          canEdit={canEdit}
          onClose={() => setShowSuggestionsModal(false)}
          onSelectPerson={(personId) => {
            setSelectedPersonId(personId);
            setIsCreatingPerson(false);
            setRelationSeed(null);
            setShowProfileModal(true);
          }}
          onLinkedParent={(childId, label) => {
            setSelectedPersonId(childId);
            setToast({ message: label, showUndo: false });
          }}
          onOpenDeepSearch={(preset) => setDeepSearchPreset(preset)}
        />
      )}

      {showActivityModal && activeTree && (
        <ActivityFeedModal
          activities={activities}
          people={people}
          onClose={() => setShowActivityModal(false)}
          onSelectPerson={(personId) => {
            setSelectedPersonId(personId);
            setIsCreatingPerson(false);
            setRelationSeed(null);
            setShowProfileModal(true);
            setSection('tree');
          }}
        />
      )}

      {/* Floating Undo Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-3 px-4 py-2.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 shadow-xl text-xs font-medium">
          <span>{toast.message}</span>
          {toast.showUndo && undoStack.length > 0 && (
            <button
              type="button"
              onClick={handleUndo}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-600 dark:bg-emerald-700 text-white hover:bg-emerald-500 cursor-pointer"
            >
              <Undo2 className="w-3 h-3" />
              Undo
            </button>
          )}
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {showImportModal && firebaseUser && (
        <ImportTreeModal
          userId={firebaseUser.uid}
          displayName={firebaseUser.displayName || 'Family Historian'}
          activeTree={activeTree}
          canEditActiveTree={canEdit}
          defaultMode={importDefaultMode}
          onClose={() => setShowImportModal(false)}
          onImported={(treeId) => {
            setActiveTreeId(treeId);
            setSelectedPersonId(null);
            setShowProfileModal(false);
            setSection('tree');
          }}
        />
      )}

      {deepSearchPreset && activeTree && firebaseUser && (
        <DeepSearchModal
          preset={deepSearchPreset}
          treeId={activeTree.id}
          userId={firebaseUser.uid}
          people={people}
          canEdit={canEdit}
          onClose={() => setDeepSearchPreset(null)}
          onImportedPerson={(id) => {
            setSelectedPersonId(id);
            setToast({ message: 'Record saved & cited in your tree.', showUndo: false });
          }}
          onLogActivity={handleLogActivity}
        />
      )}

      {membershipPortalTab && (
        <MembershipPortal
          user={userSummary}
          initialTab={membershipPortalTab}
          treesCount={trees.length}
          hasActiveTree={Boolean(activeTree)}
          onSignIn={handleSignIn}
          onOpenTreeCollaborate={() => setShowCollabExportModal(true)}
          onClose={() => {
            setMembershipPortalTab(null);
            if (firebaseUser) {
              void fetchMembershipMe()
                .then((me) => {
                  setMembershipTier(me.entitlements.effectiveTier);
                  setIsBusinessAdmin(me.entitlements.isAdmin);
                })
                .catch(() => {});
            }
          }}
        />
      )}

      {/* Institutional Multi-Column Footer */}
      <footer className="border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#10151D] py-10 px-6 text-xs text-zinc-600 dark:text-zinc-400">
        <div className="max-w-[1440px] mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
          <div className="space-y-2.5 lg:col-span-2">
            <button
              type="button"
              onClick={() => {
                clearPublicPage();
                setSection('home');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="text-lg font-serif font-semibold text-zinc-900 dark:text-zinc-50 cursor-pointer"
            >
              Heritage Ledger
            </button>
            <p className="max-w-md leading-relaxed text-zinc-500 dark:text-zinc-400">
              Publicly accessible collaborative family history open for anyone to sign up—featuring source-first archival research, oral history preservation, and GEDCOM-compatible publishing built for long-term family stewardship.
            </p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              © 2026 Heritage Ledger · Support: donaldridley41@gmail.com
            </p>
          </div>

          <div className="space-y-2.5">
            <p className="font-semibold text-zinc-900 dark:text-zinc-100">Workspace</p>
            <ul className="space-y-1.5">
              <li>
                <button
                  type="button"
                  onClick={() => {
                    clearPublicPage();
                    setSection('home');
                  }}
                  className="hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  Home Overview
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => {
                    clearPublicPage();
                    if (!firebaseUser) {
                      void handleSignIn();
                      return;
                    }
                    setSection('tree');
                  }}
                  className="hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  Family Tree
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => {
                    clearPublicPage();
                    if (!firebaseUser) {
                      void handleSignIn();
                      return;
                    }
                    setSection('archives');
                  }}
                  className="hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  Open Web Archives
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => setMembershipPortalTab(firebaseUser ? 'account' : 'plans')}
                  className="hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  Membership &amp; Account
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={handleGoToPayment}
                  className="hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  Support &amp; Payment
                </button>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <p className="font-semibold text-zinc-900 dark:text-zinc-100">Trust &amp; Governance</p>
            <ul className="space-y-1.5">
              <li>
                <button
                  type="button"
                  onClick={() => openPublicPage('compatibility')}
                  className="hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  FamilySearch Readiness
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => openPublicPage('privacy')}
                  className="hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  Privacy Policy
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => openPublicPage('terms')}
                  className="hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  Terms of Service
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => openPublicPage('security')}
                  className="hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  Security &amp; OAuth 2.0
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => openPublicPage('support')}
                  className="hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  Support &amp; Contact
                </button>
              </li>
            </ul>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
