import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  Database,
  ExternalLink,
  EyeOff,
  FileDown,
  Flag,
  GitBranchPlus,
  GraduationCap,
  Heart,
  HeartPulse,
  Landmark,
  Lightbulb,
  Link2,
  Loader2,
  Medal,
  MessageSquareQuote,
  Plus,
  ScrollText,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { safeReadJson, SEARCH_CATEGORIES, type DeepSearchPreset, type SearchCategory } from '../lib/deepSearch';
import {
  apiFetchJson,
  getAuthHeaders,
  moduleLabel,
  type HistoricalDbStatus,
  type ProfileMatchItem,
} from '../lib/historicalDbClient';
import {
  buildDiscoveryProfilePayload,
  dismissHistoricalMatch,
  isRecordDismissedForPerson,
  isRecordReviewRequestedForPerson,
  isRecordSavedForPerson,
  requestHistoricalMatchReview,
  saveHistoricalRecordAsCitation,
} from '../lib/recordDiscovery';
import { buildSmartTreeHints, suggestParentsForPerson } from '../lib/parentSuggestions';
import { compressImageFile } from '../lib/imageUtils';
import { exportPersonProfilePdf } from '../lib/profilePdf';
import {
  sanitizeMarriageForSnapshot,
  sanitizePersonForSnapshot,
  type UndoEntry,
} from '../lib/undoManager';
import { PersonAudioTab, PersonTasksTab } from './PersonAudioAndTasks';
import { PersonDnaLinksSection, PersonNotesTab } from './PersonNotesAndDna';
import {
  MAX_LENGTHS,
  type AudioMemory,
  type BurialRecord,
  type CareerMilestone,
  type Citation,
  type CitationConfidence,
  type DnaBranchLink,
  type EstateRecord,
  type FamilyResidence,
  type FamilyTree,
  type Gender,
  type HealthTrait,
  type Hint,
  type Marriage,
  type MarriageStatus,
  type MilitaryRecord,
  type OralInterview,
  type Person,
  type Photo,
  type ProfileComment,
  type ResearchTask,
  type WebRecordCandidate,
} from '../types';

interface PersonInspectorProps {
  treeId: string;
  tree?: FamilyTree;
  userId: string;
  userName?: string;
  isOwner?: boolean;
  person: Person | null;
  allPeople: Person[];
  marriages: Marriage[];
  citations: Citation[];
  photos: Photo[];
  hints: Hint[];
  audioMemories: AudioMemory[];
  tasks: ResearchTask[];
  comments?: ProfileComment[];
  dnaLinks?: DnaBranchLink[];
  burials?: BurialRecord[];
  militaryRecords?: MilitaryRecord[];
  healthTraits?: HealthTrait[];
  interviews?: OralInterview[];
  milestones?: CareerMilestone[];
  estates?: EstateRecord[];
  residences?: FamilyResidence[];
  canEdit: boolean;
  initialRelationSeed?: {
    anchorPerson: Person;
    relationType: 'parent' | 'spouse' | 'child' | 'sibling';
  } | null;
  isCreatingNew: boolean;
  onCloseCreate: () => void;
  onClose?: () => void;
  onSelectPerson: (personId: string) => void;
  onQuickAddRelation?: (
    anchorPerson: Person,
    relationType: 'parent' | 'spouse' | 'child' | 'sibling'
  ) => void;
  onRecordUndo?: (entry: UndoEntry) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
  onOpenDeepSearch?: (preset: DeepSearchPreset) => void;
  initialTab?: 'profile' | 'family' | 'sources' | 'photos' | 'audio' | 'tasks' | 'notes' | 'hints';
  onTabChange?: (
    tab: 'profile' | 'family' | 'sources' | 'photos' | 'audio' | 'tasks' | 'notes' | 'hints'
  ) => void;
}

function makeDocId(prefix: string): string {
  const rand = doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18);
  return `${prefix}_${rand || `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`}`;
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed.slice(0, MAX_LENGTHS.url);
  if (/^www\./i.test(trimmed) || /^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(trimmed)) {
    return `https://${trimmed}`.slice(0, MAX_LENGTHS.url);
  }
  return trimmed.slice(0, MAX_LENGTHS.url);
}

function isSafeHttpUrl(url?: string): boolean {
  return Boolean(url && /^https?:\/\//i.test(url.trim()));
}

function safeConfidence(val?: string): CitationConfidence {
  if (val === 'primary' || val === 'secondary' || val === 'unverified') return val;
  return 'secondary';
}

export const PersonInspector: React.FC<PersonInspectorProps> = ({
  treeId,
  tree,
  userId,
  userName,
  isOwner,
  person,
  allPeople,
  marriages,
  citations,
  photos,
  hints,
  audioMemories,
  tasks,
  comments = [],
  dnaLinks = [],
  burials = [],
  militaryRecords = [],
  healthTraits = [],
  interviews = [],
  milestones = [],
  estates = [],
  residences = [],
  canEdit,
  initialRelationSeed,
  isCreatingNew,
  onCloseCreate,
  onClose,
  onSelectPerson,
  onQuickAddRelation,
  onRecordUndo,
  onLogActivity,
  onOpenDeepSearch,
  initialTab = 'profile',
  onTabChange,
}) => {
  const [activeTab, setActiveTab] = useState<
    'profile' | 'family' | 'sources' | 'photos' | 'audio' | 'tasks' | 'notes' | 'hints'
  >(isCreatingNew ? 'profile' : initialTab);
  const [saving, setSaving] = useState(false);
  const [linkingFamily, setLinkingFamily] = useState<string | null>(null);
  const [confirmDeletePerson, setConfirmDeletePerson] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Track which record is currently loaded so background snapshot updates don't wipe form state or feedback banners
  const loadedKeyRef = useRef<string>('');

  // Form states
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [maidenName, setMaidenName] = useState('');
  const [gender, setGender] = useState<Gender>('unknown');
  const [isLiving, setIsLiving] = useState(true);
  const [showDeathDropdown, setShowDeathDropdown] = useState(false);
  const [birthDate, setBirthDate] = useState('');
  const [birthPlace, setBirthPlace] = useState('');
  const [deathDate, setDeathDate] = useState('');
  const [deathPlace, setDeathPlace] = useState('');
  const [occupation, setOccupation] = useState('');
  const [bio, setBio] = useState('');
  const [parentIds, setParentIds] = useState<string[]>([]);
  const [spouseIds, setSpouseIds] = useState<string[]>([]);

  // Marriage Details toggle & fields
  const [showMarriagePanel, setShowMarriagePanel] = useState(false);
  const [marriageSpouseId, setMarriageSpouseId] = useState('');
  const [marriageDate, setMarriageDate] = useState('');
  const [marriagePlace, setMarriagePlace] = useState('');
  const [marriageStatus, setMarriageStatus] = useState<MarriageStatus>('married');
  const [marriageNotes, setMarriageNotes] = useState('');

  // Citation form
  const [showAddCitation, setShowAddCitation] = useState(false);
  const [savingCitation, setSavingCitation] = useState(false);
  const [deletingCitationId, setDeletingCitationId] = useState<string | null>(null);
  const [citTitle, setCitTitle] = useState('');
  const [citRepo, setCitRepo] = useState('');
  const [citType, setCitType] = useState('Vital Record');
  const [citUrl, setCitUrl] = useState('');
  const [citConfidence, setCitConfidence] = useState<CitationConfidence>('primary');
  const [citNotes, setCitNotes] = useState('');

  // Photo upload & tagging
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [busyPhotoId, setBusyPhotoId] = useState<string | null>(null);
  const [photoTitle, setPhotoTitle] = useState('');
  const [photoCaption, setPhotoCaption] = useState('');
  const [photoTagIds, setPhotoTagIds] = useState<string[]>([]);
  const quickAvatarInputRef = useRef<HTMLInputElement | null>(null);
  const galleryPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const galleryAvatarInputRef = useRef<HTMLInputElement | null>(null);

  // Automated hints lookup for this person
  const [searchingHints, setSearchingHints] = useState(false);
  const [hintSearchResults, setHintSearchResults] = useState<WebRecordCandidate[]>([]);
  const [hintCategory, setHintCategory] = useState<SearchCategory>('all');
  const [hintDeepMode, setHintDeepMode] = useState(true);
  const [hintResearchBrief, setHintResearchBrief] = useState('');
  const [hintSuggestedQueries, setHintSuggestedQueries] = useState<string[]>([]);
  const [mergedCandidateKeys, setMergedCandidateKeys] = useState<Set<string>>(() => new Set());
  const [busyHintKey, setBusyHintKey] = useState<string | null>(null);
  const [showDismissedHints, setShowDismissedHints] = useState(false);

  // Connected Historical Records Database Discovery (Step 7)
  const [supaMatching, setSupaMatching] = useState(false);
  const [supaHasSearched, setSupaHasSearched] = useState(false);
  const [supaMatches, setSupaMatches] = useState<ProfileMatchItem[]>([]);
  const [supaMatchNote, setSupaMatchNote] = useState('');
  const [supaDbWarning, setSupaDbWarning] = useState<string | null>(null);
  const [supaSearchedSummary, setSupaSearchedSummary] = useState<string>('');
  const [showDismissedSupa, setShowDismissedSupa] = useState(false);
  const [localDismissedSupaIds, setLocalDismissedSupaIds] = useState<Set<string>>(() => new Set());
  const [localSavedSupaIds, setLocalSavedSupaIds] = useState<Set<string>>(() => new Set());
  const [localReviewSupaIds, setLocalReviewSupaIds] = useState<Set<string>>(() => new Set());

  const handleRunSupabasePersonMatch = async () => {
    if (!person || supaMatching) return;
    setActiveTab('hints');
    onTabChange?.('hints');
    setSupaMatching(true);
    setSupaHasSearched(true);
    setSupaDbWarning(null);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const payloadProfile = buildDiscoveryProfilePayload(person, {
        allPeople,
        marriages,
        burials,
        militaryRecords,
        milestones,
        estates,
        residences,
      });

      const summaryParts: string[] = [];
      if (payloadProfile.alternateNames.length > 0) {
        summaryParts.push(`${payloadProfile.alternateNames.length} alt. name${payloadProfile.alternateNames.length === 1 ? '' : 's'}`);
      }
      if (payloadProfile.placesOfResidence.length > 0) {
        summaryParts.push(`${payloadProfile.placesOfResidence.length} residence${payloadProfile.placesOfResidence.length === 1 ? '' : 's'}`);
      }
      if (payloadProfile.parentNames.length > 0) {
        summaryParts.push(`${payloadProfile.parentNames.length} parent${payloadProfile.parentNames.length === 1 ? '' : 's'}`);
      }
      if (payloadProfile.spouseNames.length > 0) {
        summaryParts.push(`${payloadProfile.spouseNames.length} spouse${payloadProfile.spouseNames.length === 1 ? '' : 's'}`);
      }
      if (payloadProfile.childrenNames.length > 0) {
        summaryParts.push(`${payloadProfile.childrenNames.length} child${payloadProfile.childrenNames.length === 1 ? '' : 'ren'}`);
      }
      if (payloadProfile.otherRelationships.length > 0) {
        summaryParts.push(`${payloadProfile.otherRelationships.length} other relative${payloadProfile.otherRelationships.length === 1 ? '' : 's'}`);
      }
      setSupaSearchedSummary(summaryParts.join(' · '));

      // Check database connectivity honestly before matching
      const status = await apiFetchJson<HistoricalDbStatus>('/api/historical-db/status').catch(() => null);
      if (status && (!status.configured || !status.schemaReady)) {
        setSupaMatches([]);
        setSupaDbWarning(
          !status.configured
            ? 'No connected historical records database is configured yet. Connect your PostgreSQL archive credentials to search actual indexed records.'
            : 'The historical records database schema is not initialized yet. Run the database migrations before searching.'
        );
        return;
      }

      const data = await apiFetchJson<{
        results?: Array<{ profileId: string; matches: ProfileMatchItem[] }>;
        note?: string;
      }>('/api/historical-db/match', {
        method: 'POST',
        body: JSON.stringify({ profiles: [payloadProfile] }),
      });

      const group = data.results?.[0];
      const found = group?.matches || [];
      setSupaMatches(found);
      setSupaMatchNote(data.note || '');
      if (found.length === 0) {
        setStatusMsg(
          status && status.totalRecords === 0
            ? 'The connected historical database currently has 0 indexed records.'
            : 'No matching historical records found for this person in the connected database.'
        );
      } else {
        setStatusMsg(
          `Found ${found.length} possible historical match${found.length === 1 ? '' : 'es'}. Review details and conflicts before saving (tree is never auto-changed).`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to search connected historical records.';
      setSupaMatches([]);
      if (/not configured|503/i.test(msg)) {
        setSupaDbWarning(msg);
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setSupaMatching(false);
    }
  };

  const handleCiteSupabaseRecordToPerson = async (m: ProfileMatchItem) => {
    if (!person || !canEdit || busyHintKey) return;
    const recordId = m.record.id;
    setBusyHintKey(`save:${recordId}`);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await saveHistoricalRecordAsCitation({
        treeId,
        userId,
        personId: person.id,
        match: m,
      });
      setLocalSavedSupaIds((prev) => new Set(prev).add(recordId));
      onLogActivity?.('citation_saved', `Saved historical record "${m.record.source_title || m.record.full_name}" as a citation for ${person.firstName} ${person.lastName}.`, person.id);
      setStatusMsg('Historical record saved to Sources. Your family tree profile was not automatically changed.');
    } catch {
      setErrorMsg('Unable to save this record citation.');
    } finally {
      setBusyHintKey(null);
    }
  };

  const handleDismissSupabaseMatch = async (m: ProfileMatchItem) => {
    if (!person || busyHintKey) return;
    const recordId = m.record.id;
    if (!canEdit) {
      setLocalDismissedSupaIds((prev) => new Set(prev).add(recordId));
      setStatusMsg('Match hidden for this session.');
      return;
    }
    setBusyHintKey(`dismiss:${recordId}`);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await dismissHistoricalMatch({
        treeId,
        userId,
        personId: person.id,
        match: m,
        existingHints: hints,
      });
      setLocalDismissedSupaIds((prev) => new Set(prev).add(recordId));
      setStatusMsg('Historical match dismissed and saved to your review history.');
    } catch {
      setErrorMsg('Unable to persist dismissed match.');
    } finally {
      setBusyHintKey(null);
    }
  };

  const handleRequestReviewSupabaseMatch = async (m: ProfileMatchItem) => {
    if (!person || !canEdit || busyHintKey) return;
    const recordId = m.record.id;
    setBusyHintKey(`review:${recordId}`);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await requestHistoricalMatchReview({
        treeId,
        userId,
        personId: person.id,
        personName: `${person.firstName} ${person.lastName}`.trim(),
        match: m,
      });
      setLocalReviewSupaIds((prev) => new Set(prev).add(recordId));
      onLogActivity?.('review_requested', `Requested review of historical match "${m.record.full_name}" for ${person.firstName} ${person.lastName}.`, person.id);
      setStatusMsg('Review request added to To-Do tasks. No changes were made to the family tree.');
    } catch {
      setErrorMsg('Unable to create a review request task.');
    } finally {
      setBusyHintKey(null);
    }
  };

  const loadMarriageFieldsForSpouse = (currentPersonId: string | undefined, selectedSpouseId: string) => {
    setMarriageSpouseId(selectedSpouseId);
    if (!currentPersonId || !selectedSpouseId) {
      setMarriageDate('');
      setMarriagePlace('');
      setMarriageStatus('married');
      setMarriageNotes('');
      return;
    }
    const existingMarriage = marriages.find(
      (m) =>
        (m.spouseAId === currentPersonId && m.spouseBId === selectedSpouseId) ||
        (m.spouseAId === selectedSpouseId && m.spouseBId === currentPersonId)
    );
    if (existingMarriage) {
      setMarriageDate(existingMarriage.marriageDate || '');
      setMarriagePlace(existingMarriage.marriagePlace || '');
      setMarriageStatus(existingMarriage.status);
      setMarriageNotes(existingMarriage.notes || '');
    } else {
      setMarriageDate('');
      setMarriagePlace('');
      setMarriageStatus('married');
      setMarriageNotes('');
    }
  };

  useEffect(() => {
    const nextKey = isCreatingNew
      ? `create:${treeId}:${initialRelationSeed?.anchorPerson.id || ''}:${initialRelationSeed?.relationType || ''}`
      : `person:${treeId}:${person?.id || 'none'}`;

    if (loadedKeyRef.current === nextKey) return;
    loadedKeyRef.current = nextKey;

    setErrorMsg(null);
    setStatusMsg(null);
    setConfirmDeletePerson(false);
    setShowAddCitation(false);
    setHintSearchResults([]);
    setMergedCandidateKeys(new Set());
    setSupaMatches([]);
    setSupaHasSearched(false);
    setSupaDbWarning(null);
    setSupaMatchNote('');
    setSupaSearchedSummary('');
    setShowDismissedSupa(false);
    setLocalDismissedSupaIds(new Set());
    setLocalSavedSupaIds(new Set());
    setLocalReviewSupaIds(new Set());
    setBusyHintKey(null);

    if (isCreatingNew) {
      setActiveTab('profile');
      setFirstName('');
      setLastName(initialRelationSeed?.anchorPerson.lastName || '');
      setMaidenName('');
      setGender('unknown');
      setIsLiving(true);
      setShowDeathDropdown(false);
      setBirthDate('');
      setBirthPlace('');
      setDeathDate('');
      setDeathPlace('');
      setOccupation('');
      setBio('');
      setShowMarriagePanel(initialRelationSeed?.relationType === 'spouse');
      setMarriageSpouseId(
        initialRelationSeed?.relationType === 'spouse' ? initialRelationSeed.anchorPerson.id : ''
      );
      setMarriageDate('');
      setMarriagePlace('');
      setMarriageStatus('married');
      setMarriageNotes('');

      if (initialRelationSeed?.relationType === 'child') {
        const anchor = initialRelationSeed.anchorPerson;
        const pIds = [anchor.id, ...anchor.spouseIds.slice(0, 1)];
        setParentIds(pIds);
        setSpouseIds([]);
      } else if (initialRelationSeed?.relationType === 'sibling') {
        setParentIds(initialRelationSeed.anchorPerson.parentIds.slice(0, 2));
        setSpouseIds([]);
      } else if (initialRelationSeed?.relationType === 'spouse') {
        setParentIds([]);
        setSpouseIds([initialRelationSeed.anchorPerson.id]);
      } else {
        setParentIds([]);
        setSpouseIds([]);
      }
      return;
    }

    if (person) {
      setFirstName(person.firstName);
      setLastName(person.lastName);
      setMaidenName(person.maidenName || '');
      setGender(person.gender);
      setIsLiving(person.isLiving);
      setShowDeathDropdown(!person.isLiving);
      setBirthDate(person.birthDate || '');
      setBirthPlace(person.birthPlace || '');
      setDeathDate(person.deathDate || '');
      setDeathPlace(person.deathPlace || '');
      setOccupation(person.occupation || '');
      setBio(person.bio || '');
      setParentIds(person.parentIds || []);
      setSpouseIds(person.spouseIds || []);
      setPhotoTagIds([person.id]);

      const existingMarriage = marriages.find(
        (m) => m.spouseAId === person.id || m.spouseBId === person.id
      );
      if (existingMarriage) {
        const partnerId =
          existingMarriage.spouseAId === person.id
            ? existingMarriage.spouseBId
            : existingMarriage.spouseAId;
        setMarriageSpouseId(partnerId);
        setMarriageDate(existingMarriage.marriageDate || '');
        setMarriagePlace(existingMarriage.marriagePlace || '');
        setMarriageStatus(existingMarriage.status);
        setMarriageNotes(existingMarriage.notes || '');
      } else {
        setMarriageSpouseId(person.spouseIds[0] || '');
        setMarriageDate('');
        setMarriagePlace('');
        setMarriageStatus('married');
        setMarriageNotes('');
      }
      setShowMarriagePanel(false);
    }
  }, [treeId, person, isCreatingNew, initialRelationSeed, marriages]);

  const personCitations = person ? citations.filter((c) => c.personId === person.id) : [];
  const personPhotos = person
    ? photos.filter((ph) => ph.taggedPersonIds.includes(person.id) || ph.id === person.avatarPhotoId)
    : [];
  const personHints = person ? hints.filter((h) => h.personId === person.id && h.status === 'pending') : [];
  const dismissedHints = person ? hints.filter((h) => h.personId === person.id && h.status === 'dismissed') : [];
  const personAudio = person ? audioMemories.filter((a) => a.personId === person.id) : [];
  const personTasks = person ? tasks.filter((t) => t.personId === person.id) : [];
  const openTasksCount = personTasks.filter((t) => t.status === 'open').length;
  const personBurials = person ? burials.filter((b) => b.personId === person.id) : [];
  const personMilitary = person ? militaryRecords.filter((m) => m.personId === person.id) : [];
  const personHealthTraits = person ? healthTraits.filter((t) => t.personId === person.id) : [];
  const personInterviews = person ? interviews.filter((i) => i.personId === person.id) : [];
  const personMilestones = person ? milestones.filter((m) => m.personId === person.id) : [];
  const personEstates = person ? estates.filter((e) => e.linkedPersonIds.includes(person.id)) : [];
  const personNotesCount = person
    ? comments.filter((c) => c.personId === person.id).length +
      dnaLinks.filter((l) => l.personId === person.id).length +
      personBurials.length +
      personMilitary.length +
      personHealthTraits.length +
      personInterviews.length +
      personMilestones.length +
      personEstates.length
    : 0;

  const parseBirthYear = (p: Person): number => {
    const m = p.birthDate?.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
    return m ? parseInt(m[1], 10) : 9999;
  };

  const getPersonAvatar = (rel: Person): string | null => {
    if (rel.avatarPhotoId) {
      const ph = photos.find((item) => item.id === rel.avatarPhotoId);
      if (ph?.imageData) return ph.imageData;
    }
    if (rel.avatarUrl) return rel.avatarUrl;
    const tagged = photos.find((item) => item.imageData && item.taggedPersonIds.includes(rel.id));
    return tagged?.imageData || null;
  };

  const formatLifespan = (rel: Person): string => {
    const b = rel.birthDate?.trim().slice(0, 4) || '';
    const d = rel.isLiving ? 'Living' : rel.deathDate?.trim().slice(0, 4) || '';
    if (b && d) return `${b} – ${d}`;
    if (b) return `b. ${b}`;
    if (rel.isLiving) return 'Living';
    if (d) return `d. ${d}`;
    return 'Dates unknown';
  };

  const familyParents = person
    ? Array.from(new Set(person.parentIds))
        .map((id) => allPeople.find((p) => p.id === id))
        .filter((p): p is Person => Boolean(p))
    : [];

  const familySpouses = person
    ? Array.from(
        new Set([
          ...person.spouseIds,
          ...allPeople.filter((p) => p.spouseIds.includes(person.id)).map((p) => p.id),
          ...marriages
            .filter((m) => m.spouseAId === person.id || m.spouseBId === person.id)
            .map((m) => (m.spouseAId === person.id ? m.spouseBId : m.spouseAId)),
        ])
      )
        .filter((id) => id !== person.id)
        .map((id) => {
          const rel = allPeople.find((p) => p.id === id);
          if (!rel) return null;
          const mar = marriages.find(
            (m) =>
              (m.spouseAId === person.id && m.spouseBId === rel.id) ||
              (m.spouseAId === rel.id && m.spouseBId === person.id)
          );
          return { person: rel, marriage: mar || null };
        })
        .filter((item): item is { person: Person; marriage: Marriage | null } => Boolean(item))
    : [];

  const familySiblings = person
    ? allPeople
        .filter((other) => {
          if (other.id === person.id) return false;
          if (person.parentIds.length === 0 || other.parentIds.length === 0) return false;
          return other.parentIds.some((pid) => person.parentIds.includes(pid));
        })
        .map((other) => {
          const sharedCount = other.parentIds.filter((pid) => person.parentIds.includes(pid)).length;
          const isHalf =
            sharedCount === 1 && (person.parentIds.length >= 2 || other.parentIds.length >= 2);
          return { person: other, isHalf };
        })
        .sort((a, b) => parseBirthYear(a.person) - parseBirthYear(b.person))
    : [];

  const familyChildren = person
    ? allPeople
        .filter((other) => other.parentIds.includes(person.id))
        .sort((a, b) => parseBirthYear(a) - parseBirthYear(b))
    : [];

  const familyCount =
    familyParents.length + familySpouses.length + familySiblings.length + familyChildren.length;

  const suggestedParents = person && familyParents.length < 2
    ? suggestParentsForPerson(person, allPeople, marriages)
    : [];

  const personSmartHints = person
    ? buildSmartTreeHints(allPeople, marriages, citations, hints, person.id)
    : [];

  const resolvedAvatar = person ? getPersonAvatar(person) : null;

  const handleLinkExistingRelation = async (
    relationType: 'parent' | 'spouse' | 'sibling' | 'child',
    targetId: string
  ) => {
    if (!person || !canEdit || !targetId || targetId === person.id || linkingFamily) return;
    const other = allPeople.find((p) => p.id === targetId);
    if (!other) return;

    setLinkingFamily(`link:${relationType}`);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      const batch = writeBatch(db);
      const peopleBefore: UndoEntry['peopleBefore'] = [];
      const peopleAfter: UndoEntry['peopleAfter'] = [];

      if (relationType === 'parent') {
        if (person.parentIds.includes(other.id)) return;
        if (person.parentIds.length >= 2) {
          setErrorMsg('Up to 2 parents can be linked directly.');
          return;
        }
        const nextParentIds = Array.from(new Set([...person.parentIds, other.id])).slice(0, 4);
        batch.update(doc(db, 'trees', treeId, 'people', person.id), {
          parentIds: nextParentIds,
          updatedAt: serverTimestamp(),
        });
        peopleBefore.push({ id: person.id, data: sanitizePersonForSnapshot(person) });
        peopleAfter.push({
          id: person.id,
          data: { ...sanitizePersonForSnapshot(person), parentIds: nextParentIds },
        });
        await batch.commit();
        setParentIds(nextParentIds);
        onRecordUndo?.({
          id: `undo_${Date.now()}`,
          label: `Link ${other.firstName} as parent of ${person.firstName}`,
          treeId,
          timestamp: Date.now(),
          peopleBefore,
          peopleAfter,
          marriagesBefore: [],
          marriagesAfter: [],
        });
        onLogActivity?.(
          'person_updated',
          `Linked ${other.firstName} ${other.lastName} as parent of ${person.firstName} ${person.lastName}`,
          person.id
        );
        setStatusMsg(`Linked ${other.firstName} ${other.lastName} as parent.`);
      } else if (relationType === 'spouse') {
        const nextSelfSpouses = Array.from(new Set([...person.spouseIds, other.id])).slice(0, 8);
        const nextOtherSpouses = Array.from(new Set([...other.spouseIds, person.id])).slice(0, 8);
        batch.update(doc(db, 'trees', treeId, 'people', person.id), {
          spouseIds: nextSelfSpouses,
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'trees', treeId, 'people', other.id), {
          spouseIds: nextOtherSpouses,
          updatedAt: serverTimestamp(),
        });
        peopleBefore.push(
          { id: person.id, data: sanitizePersonForSnapshot(person) },
          { id: other.id, data: sanitizePersonForSnapshot(other) }
        );
        peopleAfter.push(
          { id: person.id, data: { ...sanitizePersonForSnapshot(person), spouseIds: nextSelfSpouses } },
          { id: other.id, data: { ...sanitizePersonForSnapshot(other), spouseIds: nextOtherSpouses } }
        );
        await batch.commit();
        setSpouseIds(nextSelfSpouses);
        onRecordUndo?.({
          id: `undo_${Date.now()}`,
          label: `Link ${other.firstName} as spouse of ${person.firstName}`,
          treeId,
          timestamp: Date.now(),
          peopleBefore,
          peopleAfter,
          marriagesBefore: [],
          marriagesAfter: [],
        });
        onLogActivity?.(
          'person_updated',
          `Linked ${other.firstName} ${other.lastName} and ${person.firstName} ${person.lastName} as spouses`,
          person.id
        );
        setStatusMsg(`Linked ${other.firstName} ${other.lastName} as spouse.`);
      } else if (relationType === 'sibling') {
        if (person.parentIds.length === 0) {
          setErrorMsg('Link at least one parent first so siblings share a parent.');
          return;
        }
        const nextOtherParents = Array.from(
          new Set([...other.parentIds, ...person.parentIds])
        ).slice(0, 4);
        batch.update(doc(db, 'trees', treeId, 'people', other.id), {
          parentIds: nextOtherParents,
          updatedAt: serverTimestamp(),
        });
        peopleBefore.push({ id: other.id, data: sanitizePersonForSnapshot(other) });
        peopleAfter.push({
          id: other.id,
          data: { ...sanitizePersonForSnapshot(other), parentIds: nextOtherParents },
        });
        await batch.commit();
        onRecordUndo?.({
          id: `undo_${Date.now()}`,
          label: `Link ${other.firstName} as sibling of ${person.firstName}`,
          treeId,
          timestamp: Date.now(),
          peopleBefore,
          peopleAfter,
          marriagesBefore: [],
          marriagesAfter: [],
        });
        onLogActivity?.(
          'person_updated',
          `Linked ${other.firstName} ${other.lastName} as sibling of ${person.firstName} ${person.lastName}`,
          person.id
        );
        setStatusMsg(`Linked ${other.firstName} ${other.lastName} as sibling.`);
      } else {
        const nextChildParents = Array.from(new Set([...other.parentIds, person.id])).slice(0, 4);
        batch.update(doc(db, 'trees', treeId, 'people', other.id), {
          parentIds: nextChildParents,
          updatedAt: serverTimestamp(),
        });
        peopleBefore.push({ id: other.id, data: sanitizePersonForSnapshot(other) });
        peopleAfter.push({
          id: other.id,
          data: { ...sanitizePersonForSnapshot(other), parentIds: nextChildParents },
        });
        await batch.commit();
        onRecordUndo?.({
          id: `undo_${Date.now()}`,
          label: `Link ${other.firstName} as child of ${person.firstName}`,
          treeId,
          timestamp: Date.now(),
          peopleBefore,
          peopleAfter,
          marriagesBefore: [],
          marriagesAfter: [],
        });
        onLogActivity?.(
          'person_updated',
          `Linked ${other.firstName} ${other.lastName} as child of ${person.firstName} ${person.lastName}`,
          person.id
        );
        setStatusMsg(`Linked ${other.firstName} ${other.lastName} as child.`);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}/people/${person.id}`);
    } finally {
      setLinkingFamily(null);
    }
  };

  const handleUnlinkRelation = async (
    relationType: 'parent' | 'spouse' | 'sibling' | 'child',
    targetId: string
  ) => {
    if (!person || !canEdit || !targetId || linkingFamily) return;
    const other = allPeople.find((p) => p.id === targetId);
    if (!other) return;

    setLinkingFamily(`unlink:${relationType}:${targetId}`);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      const batch = writeBatch(db);
      const peopleBefore: UndoEntry['peopleBefore'] = [];
      const peopleAfter: UndoEntry['peopleAfter'] = [];
      const marriagesBefore: UndoEntry['marriagesBefore'] = [];
      const marriagesAfter: UndoEntry['marriagesAfter'] = [];

      if (relationType === 'parent') {
        const nextParentIds = person.parentIds.filter((id) => id !== other.id);
        batch.update(doc(db, 'trees', treeId, 'people', person.id), {
          parentIds: nextParentIds,
          updatedAt: serverTimestamp(),
        });
        peopleBefore.push({ id: person.id, data: sanitizePersonForSnapshot(person) });
        peopleAfter.push({
          id: person.id,
          data: { ...sanitizePersonForSnapshot(person), parentIds: nextParentIds },
        });
        await batch.commit();
        setParentIds(nextParentIds);
        onRecordUndo?.({
          id: `undo_${Date.now()}`,
          label: `Unlink parent ${other.firstName}`,
          treeId,
          timestamp: Date.now(),
          peopleBefore,
          peopleAfter,
          marriagesBefore,
          marriagesAfter,
        });
        onLogActivity?.(
          'person_updated',
          `Unlinked parent ${other.firstName} ${other.lastName} from ${person.firstName} ${person.lastName}`,
          person.id
        );
        setStatusMsg(`Unlinked ${other.firstName} ${other.lastName}.`);
      } else if (relationType === 'spouse') {
        const nextSelfSpouses = person.spouseIds.filter((id) => id !== other.id);
        const nextOtherSpouses = other.spouseIds.filter((id) => id !== person.id);
        batch.update(doc(db, 'trees', treeId, 'people', person.id), {
          spouseIds: nextSelfSpouses,
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'trees', treeId, 'people', other.id), {
          spouseIds: nextOtherSpouses,
          updatedAt: serverTimestamp(),
        });
        peopleBefore.push(
          { id: person.id, data: sanitizePersonForSnapshot(person) },
          { id: other.id, data: sanitizePersonForSnapshot(other) }
        );
        peopleAfter.push(
          { id: person.id, data: { ...sanitizePersonForSnapshot(person), spouseIds: nextSelfSpouses } },
          { id: other.id, data: { ...sanitizePersonForSnapshot(other), spouseIds: nextOtherSpouses } }
        );
        const matchingMarriages = marriages.filter(
          (m) =>
            (m.spouseAId === person.id && m.spouseBId === other.id) ||
            (m.spouseAId === other.id && m.spouseBId === person.id)
        );
        matchingMarriages.forEach((m) => {
          batch.delete(doc(db, 'trees', treeId, 'marriages', m.id));
          marriagesBefore.push({ id: m.id, data: sanitizeMarriageForSnapshot(m) });
          marriagesAfter.push({ id: m.id, data: null });
        });
        await batch.commit();
        setSpouseIds(nextSelfSpouses);
        onRecordUndo?.({
          id: `undo_${Date.now()}`,
          label: `Unlink spouse ${other.firstName}`,
          treeId,
          timestamp: Date.now(),
          peopleBefore,
          peopleAfter,
          marriagesBefore,
          marriagesAfter,
        });
        onLogActivity?.(
          'person_updated',
          `Unlinked spouse ${other.firstName} ${other.lastName} from ${person.firstName} ${person.lastName}`,
          person.id
        );
        setStatusMsg(`Unlinked ${other.firstName} ${other.lastName}.`);
      } else if (relationType === 'sibling') {
        const nextOtherParents = other.parentIds.filter((pid) => !person.parentIds.includes(pid));
        batch.update(doc(db, 'trees', treeId, 'people', other.id), {
          parentIds: nextOtherParents,
          updatedAt: serverTimestamp(),
        });
        peopleBefore.push({ id: other.id, data: sanitizePersonForSnapshot(other) });
        peopleAfter.push({
          id: other.id,
          data: { ...sanitizePersonForSnapshot(other), parentIds: nextOtherParents },
        });
        await batch.commit();
        onRecordUndo?.({
          id: `undo_${Date.now()}`,
          label: `Unlink shared parents from ${other.firstName}`,
          treeId,
          timestamp: Date.now(),
          peopleBefore,
          peopleAfter,
          marriagesBefore,
          marriagesAfter,
        });
        onLogActivity?.(
          'person_updated',
          `Removed shared parent links between ${other.firstName} ${other.lastName} and ${person.firstName} ${person.lastName}`,
          person.id
        );
        setStatusMsg(`Removed shared parent link from ${other.firstName} ${other.lastName}.`);
      } else {
        const nextChildParents = other.parentIds.filter((pid) => pid !== person.id);
        batch.update(doc(db, 'trees', treeId, 'people', other.id), {
          parentIds: nextChildParents,
          updatedAt: serverTimestamp(),
        });
        peopleBefore.push({ id: other.id, data: sanitizePersonForSnapshot(other) });
        peopleAfter.push({
          id: other.id,
          data: { ...sanitizePersonForSnapshot(other), parentIds: nextChildParents },
        });
        await batch.commit();
        onRecordUndo?.({
          id: `undo_${Date.now()}`,
          label: `Unlink child ${other.firstName}`,
          treeId,
          timestamp: Date.now(),
          peopleBefore,
          peopleAfter,
          marriagesBefore,
          marriagesAfter,
        });
        onLogActivity?.(
          'person_updated',
          `Unlinked child ${other.firstName} ${other.lastName} from ${person.firstName} ${person.lastName}`,
          person.id
        );
        setStatusMsg(`Unlinked ${other.firstName} ${other.lastName}.`);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}/people/${person.id}`);
    } finally {
      setLinkingFamily(null);
    }
  };

  const handleSavePerson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    const trimmedFirst = firstName.trim().slice(0, MAX_LENGTHS.firstName);
    if (!trimmedFirst) {
      setErrorMsg('First name is required.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      const batch = writeBatch(db);
      const targetId = isCreatingNew ? makeDocId('p') : person!.id;

      const cleanSpouses = Array.from(
        new Set([
          ...spouseIds.filter((id) => id && id !== targetId),
          ...(showMarriagePanel && marriageSpouseId && marriageSpouseId !== targetId
            ? [marriageSpouseId]
            : []),
        ])
      ).slice(0, 8);

      const cleanParents = Array.from(
        new Set(parentIds.filter((id) => id && id !== targetId))
      ).slice(0, 4);

      const payload = {
        firstName: trimmedFirst,
        lastName: lastName.trim().slice(0, MAX_LENGTHS.lastName),
        maidenName: maidenName.trim().slice(0, MAX_LENGTHS.maidenName),
        gender,
        isLiving,
        birthDate: birthDate.trim().slice(0, MAX_LENGTHS.date),
        birthPlace: birthPlace.trim().slice(0, MAX_LENGTHS.place),
        deathDate: isLiving ? '' : deathDate.trim().slice(0, MAX_LENGTHS.date),
        deathPlace: isLiving ? '' : deathPlace.trim().slice(0, MAX_LENGTHS.place),
        occupation: occupation.trim().slice(0, MAX_LENGTHS.occupation),
        bio: bio.trim().slice(0, MAX_LENGTHS.bio),
        parentIds: cleanParents,
        spouseIds: cleanSpouses,
      };

      const personRef = doc(db, 'trees', treeId, 'people', targetId);
      const updatedPartnerIds = new Set<string>();

      if (isCreatingNew) {
        batch.set(personRef, {
          id: targetId,
          treeId,
          ...payload,
          avatarUrl: '',
          avatarPhotoId: '',
          createdBy: userId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        // If adding as parent of anchorPerson, update anchorPerson.parentIds
        if (initialRelationSeed?.relationType === 'parent') {
          const anchor = initialRelationSeed.anchorPerson;
          const nextParents = Array.from(new Set([...anchor.parentIds, targetId])).slice(0, 4);
          batch.update(doc(db, 'trees', treeId, 'people', anchor.id), {
            parentIds: nextParents,
            updatedAt: serverTimestamp(),
          });
          updatedPartnerIds.add(anchor.id);
        }

        // If adding as spouse of anchorPerson, link anchorPerson.spouseIds
        if (initialRelationSeed?.relationType === 'spouse') {
          const anchor = initialRelationSeed.anchorPerson;
          const nextSpouses = Array.from(new Set([...anchor.spouseIds, targetId])).slice(0, 8);
          batch.update(doc(db, 'trees', treeId, 'people', anchor.id), {
            spouseIds: nextSpouses,
            updatedAt: serverTimestamp(),
          });
          updatedPartnerIds.add(anchor.id);
        }
      } else {
        batch.update(personRef, {
          ...payload,
          updatedAt: serverTimestamp(),
        });
      }

      // Sync marriage record if Marriage Details panel is open and a spouse is selected
      if (showMarriagePanel && marriageSpouseId && marriageSpouseId !== targetId) {
        const partner = allPeople.find((p) => p.id === marriageSpouseId);
        if (partner && !partner.spouseIds.includes(targetId) && !updatedPartnerIds.has(partner.id)) {
          batch.update(doc(db, 'trees', treeId, 'people', partner.id), {
            spouseIds: Array.from(new Set([...partner.spouseIds, targetId])).slice(0, 8),
            updatedAt: serverTimestamp(),
          });
        }

        const existingMar = marriages.find(
          (m) =>
            (m.spouseAId === targetId && m.spouseBId === marriageSpouseId) ||
            (m.spouseAId === marriageSpouseId && m.spouseBId === targetId)
        );
        const marId = existingMar?.id || makeDocId('mar');
        const marRef = doc(db, 'trees', treeId, 'marriages', marId);

        if (existingMar) {
          batch.update(marRef, {
            spouseAId: existingMar.spouseAId,
            spouseBId: existingMar.spouseBId,
            marriageDate: marriageDate.trim().slice(0, MAX_LENGTHS.date),
            marriagePlace: marriagePlace.trim().slice(0, MAX_LENGTHS.place),
            status: marriageStatus,
            notes: marriageNotes.trim().slice(0, MAX_LENGTHS.notes),
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(marRef, {
            id: marId,
            treeId,
            spouseAId: targetId,
            spouseBId: marriageSpouseId,
            marriageDate: marriageDate.trim().slice(0, MAX_LENGTHS.date),
            marriagePlace: marriagePlace.trim().slice(0, MAX_LENGTHS.place),
            status: marriageStatus,
            notes: marriageNotes.trim().slice(0, MAX_LENGTHS.notes),
            createdBy: userId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      // Prepare Undo/Redo snapshot before committing
      const beforePeopleSnaps: UndoEntry['peopleBefore'] = [];
      const afterPeopleSnaps: UndoEntry['peopleAfter'] = [];
      const beforeMarSnaps: UndoEntry['marriagesBefore'] = [];
      const afterMarSnaps: UndoEntry['marriagesAfter'] = [];

      if (isCreatingNew) {
        beforePeopleSnaps.push({ id: targetId, data: null });
      } else if (person) {
        beforePeopleSnaps.push({ id: person.id, data: sanitizePersonForSnapshot(person) });
      }
      afterPeopleSnaps.push({
        id: targetId,
        data: {
          id: targetId,
          treeId,
          ...payload,
          avatarUrl: isCreatingNew ? '' : person?.avatarUrl || '',
          avatarPhotoId: isCreatingNew ? '' : person?.avatarPhotoId || '',
          createdBy: isCreatingNew ? userId : person?.createdBy || userId,
        },
      });

      if (isCreatingNew && initialRelationSeed?.relationType === 'parent') {
        const anchor = initialRelationSeed.anchorPerson;
        beforePeopleSnaps.push({ id: anchor.id, data: sanitizePersonForSnapshot(anchor) });
        afterPeopleSnaps.push({
          id: anchor.id,
          data: {
            ...sanitizePersonForSnapshot(anchor),
            parentIds: Array.from(new Set([...anchor.parentIds, targetId])).slice(0, 4),
          },
        });
      }
      if (isCreatingNew && initialRelationSeed?.relationType === 'spouse') {
        const anchor = initialRelationSeed.anchorPerson;
        beforePeopleSnaps.push({ id: anchor.id, data: sanitizePersonForSnapshot(anchor) });
        afterPeopleSnaps.push({
          id: anchor.id,
          data: {
            ...sanitizePersonForSnapshot(anchor),
            spouseIds: Array.from(new Set([...anchor.spouseIds, targetId])).slice(0, 8),
          },
        });
      }

      if (showMarriagePanel && marriageSpouseId && marriageSpouseId !== targetId) {
        const existingMar = marriages.find(
          (m) =>
            (m.spouseAId === targetId && m.spouseBId === marriageSpouseId) ||
            (m.spouseAId === marriageSpouseId && m.spouseBId === targetId)
        );
        if (existingMar) {
          beforeMarSnaps.push({ id: existingMar.id, data: sanitizeMarriageForSnapshot(existingMar) });
          afterMarSnaps.push({
            id: existingMar.id,
            data: {
              ...sanitizeMarriageForSnapshot(existingMar),
              marriageDate: marriageDate.trim().slice(0, MAX_LENGTHS.date),
              marriagePlace: marriagePlace.trim().slice(0, MAX_LENGTHS.place),
              status: marriageStatus,
              notes: marriageNotes.trim().slice(0, MAX_LENGTHS.notes),
            },
          });
        }
      }

      await batch.commit();
      if (onRecordUndo) {
        onRecordUndo({
          id: makeDocId('undo'),
          label: isCreatingNew
            ? `Added ${payload.firstName} ${payload.lastName}`.trim()
            : `Updated ${payload.firstName} ${payload.lastName}`.trim(),
          treeId,
          timestamp: Date.now(),
          peopleBefore: beforePeopleSnaps,
          peopleAfter: afterPeopleSnaps,
          marriagesBefore: beforeMarSnaps,
          marriagesAfter: afterMarSnaps,
        });
      }
      setSpouseIds(cleanSpouses);
      setParentIds(cleanParents);
      if (isCreatingNew) {
        onCloseCreate();
        onSelectPerson(targetId);
      } else {
        setStatusMsg('Changes saved.');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}/people`);
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePerson = async () => {
    if (!person || !canEdit || allPeople.length <= 1 || saving) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const batch = writeBatch(db);
      const beforePeopleSnaps: UndoEntry['peopleBefore'] = [
        { id: person.id, data: sanitizePersonForSnapshot(person) },
      ];
      const afterPeopleSnaps: UndoEntry['peopleAfter'] = [{ id: person.id, data: null }];
      const beforeMarSnaps: UndoEntry['marriagesBefore'] = [];
      const afterMarSnaps: UndoEntry['marriagesAfter'] = [];

      // Clean references in other people
      allPeople.forEach((other) => {
        if (other.id === person.id) return;
        const hasParent = other.parentIds.includes(person.id);
        const hasSpouse = other.spouseIds.includes(person.id);
        if (hasParent || hasSpouse) {
          const nextParents = other.parentIds.filter((id) => id !== person.id);
          const nextSpouses = other.spouseIds.filter((id) => id !== person.id);
          beforePeopleSnaps.push({ id: other.id, data: sanitizePersonForSnapshot(other) });
          afterPeopleSnaps.push({
            id: other.id,
            data: {
              ...sanitizePersonForSnapshot(other),
              parentIds: nextParents,
              spouseIds: nextSpouses,
            },
          });
          batch.update(doc(db, 'trees', treeId, 'people', other.id), {
            parentIds: nextParents,
            spouseIds: nextSpouses,
            updatedAt: serverTimestamp(),
          });
        }
      });
      // Remove orphaned marriage records referencing the deleted person
      marriages.forEach((m) => {
        if (m.spouseAId === person.id || m.spouseBId === person.id) {
          beforeMarSnaps.push({ id: m.id, data: sanitizeMarriageForSnapshot(m) });
          afterMarSnaps.push({ id: m.id, data: null });
          batch.delete(doc(db, 'trees', treeId, 'marriages', m.id));
        }
      });
      batch.delete(doc(db, 'trees', treeId, 'people', person.id));
      await batch.commit();
      if (onRecordUndo) {
        onRecordUndo({
          id: makeDocId('undo'),
          label: `Removed ${person.firstName} ${person.lastName}`.trim(),
          treeId,
          timestamp: Date.now(),
          peopleBefore: beforePeopleSnaps,
          peopleAfter: afterPeopleSnaps,
          marriagesBefore: beforeMarSnaps,
          marriagesAfter: afterMarSnaps,
        });
      }
      setConfirmDeletePerson(false);
      const nextPerson = allPeople.find((p) => p.id !== person.id);
      if (nextPerson) onSelectPerson(nextPerson.id);
      if (onClose) onClose();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/people/${person.id}`);
    } finally {
      setSaving(false);
    }
  };

  const handleProfilePhotoUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    setAsProfileAvatar: boolean
  ) => {
    const file = e.target.files?.[0];
    if (!file || !person || !canEdit || uploadingPhoto) {
      e.target.value = '';
      return;
    }
    setUploadingPhoto(true);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      const compressed = await compressImageFile(file, 880, 0.78);
      const photoId = makeDocId('ph');
      const tagged = Array.from(new Set([person.id, ...photoTagIds])).slice(0, 20);

      const batch = writeBatch(db);
      batch.set(doc(db, 'trees', treeId, 'photos', photoId), {
        id: photoId,
        treeId,
        title: (photoTitle.trim() || `${person.firstName} ${person.lastName} Portrait`).slice(0, 140),
        caption: photoCaption.trim().slice(0, MAX_LENGTHS.caption),
        dateTaken: '',
        location: (person.birthPlace || '').slice(0, MAX_LENGTHS.place),
        imageData: compressed,
        taggedPersonIds: tagged,
        tags: ['portrait'],
        uploadedBy: userId,
        createdAt: serverTimestamp(),
      });

      if (setAsProfileAvatar) {
        batch.update(doc(db, 'trees', treeId, 'people', person.id), {
          avatarPhotoId: photoId,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      setPhotoTitle('');
      setPhotoCaption('');
      setStatusMsg(setAsProfileAvatar ? 'Profile portrait uploaded and tagged.' : 'Photo uploaded and tagged.');
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('{')) throw err;
      setErrorMsg(err instanceof Error ? err.message : 'Failed to upload photo.');
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const handleSetPortrait = async (photoId: string) => {
    if (!person || !canEdit || busyPhotoId) return;
    setBusyPhotoId(photoId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await updateDoc(doc(db, 'trees', treeId, 'people', person.id), {
        avatarPhotoId: photoId,
        updatedAt: serverTimestamp(),
      });
      setStatusMsg(photoId ? 'Profile portrait updated.' : 'Profile portrait removed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/people/${person.id}`);
    } finally {
      setBusyPhotoId(null);
    }
  };

  const handleDeletePhoto = async (photo: Photo) => {
    if (!person || !canEdit || busyPhotoId) return;
    setBusyPhotoId(photo.id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const batch = writeBatch(db);
      if (person.avatarPhotoId === photo.id) {
        batch.update(doc(db, 'trees', treeId, 'people', person.id), {
          avatarPhotoId: '',
          updatedAt: serverTimestamp(),
        });
      }
      batch.delete(doc(db, 'trees', treeId, 'photos', photo.id));
      await batch.commit();
      setStatusMsg('Photo removed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/photos/${photo.id}`);
    } finally {
      setBusyPhotoId(null);
    }
  };

  const handleTogglePhotoTag = async (photo: Photo, targetPersonId: string) => {
    if (!canEdit || busyPhotoId) return;
    setBusyPhotoId(photo.id);
    setErrorMsg(null);
    const exists = photo.taggedPersonIds.includes(targetPersonId);
    const nextTagged = exists
      ? photo.taggedPersonIds.filter((id) => id !== targetPersonId)
      : [...photo.taggedPersonIds, targetPersonId].slice(0, 20);
    try {
      await updateDoc(doc(db, 'trees', treeId, 'photos', photo.id), {
        taggedPersonIds: nextTagged,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/photos/${photo.id}`);
    } finally {
      setBusyPhotoId(null);
    }
  };

  const handleAddCitation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!person || !canEdit || !citTitle.trim() || savingCitation) return;
    setSavingCitation(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const citId = makeDocId('cit');
    try {
      await setDoc(doc(db, 'trees', treeId, 'citations', citId), {
        id: citId,
        treeId,
        personId: person.id,
        title: citTitle.trim().slice(0, MAX_LENGTHS.citationTitle),
        repository: citRepo.trim().slice(0, MAX_LENGTHS.repository),
        recordType: (citType.trim() || 'Vital Record').slice(0, MAX_LENGTHS.recordType),
        url: normalizeUrl(citUrl),
        confidence: citConfidence,
        notes: citNotes.trim().slice(0, MAX_LENGTHS.notes),
        createdBy: userId,
        createdAt: serverTimestamp(),
      });
      setCitTitle('');
      setCitRepo('');
      setCitType('Vital Record');
      setCitUrl('');
      setCitNotes('');
      setShowAddCitation(false);
      setStatusMsg('Source citation recorded.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/citations/${citId}`);
    } finally {
      setSavingCitation(false);
    }
  };

  const handleDeleteCitation = async (citId: string) => {
    if (!canEdit || deletingCitationId) return;
    setDeletingCitationId(citId);
    setErrorMsg(null);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'citations', citId));
      setStatusMsg('Source citation deleted.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/citations/${citId}`);
    } finally {
      setDeletingCitationId(null);
    }
  };

  const handleRunPersonHintSearch = async (overrideQuery?: string) => {
    if (!person || searchingHints) return;
    setSearchingHints(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const parentNames = person.parentIds
        .map((pid) => allPeople.find((p) => p.id === pid))
        .filter((p): p is Person => Boolean(p))
        .map((p) => `${p.firstName} ${p.lastName}`.trim())
        .join(', ');
      const spouseNames = person.spouseIds
        .map((sid) => allPeople.find((p) => p.id === sid))
        .filter((p): p is Person => Boolean(p))
        .map((p) => `${p.firstName} ${p.lastName}`.trim())
        .join(', ');

      const res = await fetch('/api/records/search', {
        method: 'POST',
        headers: await getAuthHeaders(true),
        body: JSON.stringify({
          firstName: overrideQuery ? '' : person.firstName,
          lastName: overrideQuery ? '' : person.lastName,
          birthYear: person.birthDate?.slice(0, 4) || '',
          birthPlace: person.birthPlace || '',
          deathYear: person.deathDate?.slice(0, 4) || '',
          deathPlace: person.deathPlace || '',
          occupation: person.occupation || '',
          parentNames,
          spouseName: spouseNames,
          query: overrideQuery || '',
          category: hintCategory,
          deepMode: hintDeepMode,
        }),
      });
      const data = await safeReadJson<{
        error?: string;
        candidates?: WebRecordCandidate[];
        researchBrief?: string;
        suggestedQueries?: string[];
      }>(res, 'Could not search archives.');
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not search archives.');
      } else {
        const list = Array.isArray(data.candidates) ? data.candidates : [];
        setHintSearchResults(list);
        setHintResearchBrief(data.researchBrief || '');
        setHintSuggestedQueries(Array.isArray(data.suggestedQueries) ? data.suggestedQueries : []);
        if (list.length === 0) {
          setStatusMsg('No matching public archive records found for this person.');
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error searching archives.');
    } finally {
      setSearchingHints(false);
    }
  };

  const handleApplyCandidateToPerson = async (
    candidate: WebRecordCandidate,
    options?: { hintId?: string; candidateKey?: string }
  ) => {
    if (!person || !canEdit || busyHintKey) return;
    const key = options?.hintId || options?.candidateKey || candidate.sourceUrl || candidate.sourceTitle;
    setBusyHintKey(key);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      const batch = writeBatch(db);
      const bDate = (candidate.birthDate || '').trim();
      const bPlace = (candidate.birthPlace || '').trim();
      const dDate = (candidate.deathDate || '').trim();
      const dPlace = (candidate.deathPlace || '').trim();
      const occu = (candidate.occupation || '').trim();
      const summary = (candidate.summary || '').trim();
      const srcTitle = (candidate.sourceTitle || '').trim() || 'Historical Web Archive Record';
      const srcUrl = normalizeUrl(candidate.sourceUrl || '');
      const recType = (candidate.recordType || 'Historical Record').trim().slice(0, MAX_LENGTHS.recordType);

      const nextBio = summary
        ? (person.bio ? `${person.bio}\n\n${summary}` : summary).slice(0, MAX_LENGTHS.bio)
        : (person.bio || '').slice(0, MAX_LENGTHS.bio);

      const nextBirthDate = (person.birthDate || bDate).slice(0, MAX_LENGTHS.date);
      const nextBirthPlace = (person.birthPlace || bPlace).slice(0, MAX_LENGTHS.place);
      const nextDeathDate = (person.deathDate || dDate).slice(0, MAX_LENGTHS.date);
      const nextDeathPlace = (person.deathPlace || dPlace).slice(0, MAX_LENGTHS.place);
      const nextOccupation = (person.occupation || occu).slice(0, MAX_LENGTHS.occupation);
      const nextIsLiving = dDate || dPlace ? false : person.isLiving;

      batch.update(doc(db, 'trees', treeId, 'people', person.id), {
        birthDate: nextBirthDate,
        birthPlace: nextBirthPlace,
        deathDate: nextIsLiving ? '' : nextDeathDate,
        deathPlace: nextIsLiving ? '' : nextDeathPlace,
        isLiving: nextIsLiving,
        occupation: nextOccupation,
        bio: nextBio,
        updatedAt: serverTimestamp(),
      });

      const citId = makeDocId('cit');
      batch.set(doc(db, 'trees', treeId, 'citations', citId), {
        id: citId,
        treeId,
        personId: person.id,
        title: srcTitle.slice(0, MAX_LENGTHS.citationTitle),
        repository: 'Verified Web Archive',
        recordType: recType,
        url: srcUrl,
        confidence: safeConfidence(candidate.confidence),
        notes: summary.slice(0, MAX_LENGTHS.notes),
        createdBy: userId,
        createdAt: serverTimestamp(),
      });

      if (options?.hintId) {
        batch.update(doc(db, 'trees', treeId, 'hints', options.hintId), {
          status: 'accepted',
        });
      }

      await batch.commit();

      // Sync local profile form fields so the user immediately sees the merged info
      setBirthDate(nextBirthDate);
      setBirthPlace(nextBirthPlace);
      setIsLiving(nextIsLiving);
      if (!nextIsLiving) {
        setDeathDate(nextDeathDate);
        setDeathPlace(nextDeathPlace);
        setShowDeathDropdown(true);
      }
      setOccupation(nextOccupation);
      setBio(nextBio);

      if (options?.candidateKey) {
        setMergedCandidateKeys((prev) => new Set(prev).add(options.candidateKey!));
      }
      setStatusMsg(options?.hintId ? 'Hint accepted & source citation attached.' : 'Record data merged & source citation attached.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}/people/${person.id}`);
    } finally {
      setBusyHintKey(null);
    }
  };

  const handleDismissHint = async (hintId: string) => {
    if (!canEdit || busyHintKey) return;
    setBusyHintKey(hintId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await updateDoc(doc(db, 'trees', treeId, 'hints', hintId), { status: 'dismissed' });
      setStatusMsg('Hint dismissed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/hints/${hintId}`);
    } finally {
      setBusyHintKey(null);
    }
  };

  const handleDeleteHint = async (hintId: string) => {
    if (!canEdit || busyHintKey) return;
    setBusyHintKey(hintId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'hints', hintId));
      setStatusMsg('Hint deleted permanently.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/hints/${hintId}`);
    } finally {
      setBusyHintKey(null);
    }
  };

  const handleDeleteAllPendingHints = async () => {
    if (!canEdit || busyHintKey || personHints.length === 0) return;
    setBusyHintKey('all-hints');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const batch = writeBatch(db);
      personHints.forEach((h) => {
        batch.delete(doc(db, 'trees', treeId, 'hints', h.id));
      });
      await batch.commit();
      setStatusMsg(`Deleted ${personHints.length} pending hint${personHints.length === 1 ? '' : 's'}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/hints`);
    } finally {
      setBusyHintKey(null);
    }
  };

  const handleDeleteWebCandidate = (candKey: string) => {
    setHintSearchResults((prev) =>
      prev.filter((cand, idx) => `${cand.sourceUrl || cand.sourceTitle}_${idx}` !== candKey)
    );
    setStatusMsg('Suggested web hint removed.');
  };

  if (!isCreatingNew && !person) {
    return (
      <div className="h-full border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-6 flex items-center justify-center text-center">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Select any relative on the tree canvas to view or edit their profile, photos, marriages, and sources.
        </p>
      </div>
    );
  }

  return (
    <aside className="h-full flex flex-col border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {!isCreatingNew && canEdit ? (
            <button
              type="button"
              disabled={uploadingPhoto}
              onClick={() => quickAvatarInputRef.current?.click()}
              title="Click to upload profile picture"
              aria-label="Upload profile picture"
              className="relative w-12 h-12 rounded-lg overflow-hidden shrink-0 group cursor-pointer disabled:opacity-60 border border-zinc-200 dark:border-zinc-700"
            >
              {resolvedAvatar ? (
                <img
                  src={resolvedAvatar}
                  alt={`${person?.firstName} ${person?.lastName}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full bg-emerald-900/10 dark:bg-emerald-500/15 text-emerald-900 dark:text-emerald-300 flex items-center justify-center font-serif font-semibold text-base">
                  {`${person?.firstName?.[0] || ''}${person?.lastName?.[0] || ''}`.toUpperCase()}
                </div>
              )}
              <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                {uploadingPhoto ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Camera className="w-4 h-4" />
                )}
              </span>
            </button>
          ) : !isCreatingNew && resolvedAvatar ? (
            <img
              src={resolvedAvatar}
              alt={`${person?.firstName} ${person?.lastName}`}
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-lg object-cover border border-zinc-200 dark:border-zinc-700 shrink-0"
            />
          ) : (
            <div className="w-12 h-12 rounded-lg bg-emerald-900/10 dark:bg-emerald-500/15 text-emerald-900 dark:text-emerald-300 flex items-center justify-center font-serif font-semibold text-base shrink-0">
              {isCreatingNew
                ? '+'
                : `${person?.firstName?.[0] || ''}${person?.lastName?.[0] || ''}`.toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              {isCreatingNew
                ? initialRelationSeed
                  ? `Add ${initialRelationSeed.relationType} of ${initialRelationSeed.anchorPerson.firstName}`
                  : 'Add New Family Member'
                : `${person?.firstName} ${person?.lastName}`}
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
              {isCreatingNew
                ? 'Fill vital details and relationships below'
                : `${person?.isLiving ? 'Living' : 'Deceased'} · ${personCitations.length} sources · ${personPhotos.length} photos`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isCreatingNew && (
            <button
              type="button"
              onClick={() => {
                onCloseCreate();
                if (onClose) onClose();
              }}
              className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              aria-label="Cancel creating person"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          {!isCreatingNew && person && tree && (
            <button
              type="button"
              onClick={() =>
                exportPersonProfilePdf({
                  tree,
                  person,
                  allPeople,
                  marriages,
                  citations,
                  photos,
                  burials,
                  militaryRecords,
                  healthTraits,
                })
              }
              title="Export printable profile sheet PDF"
              aria-label="Export printable profile sheet PDF"
              className="p-1.5 rounded-lg text-zinc-500 hover:text-emerald-800 dark:hover:text-emerald-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              <FileDown className="w-4 h-4" />
            </button>
          )}
          {!isCreatingNew && canEdit && allPeople.length > 1 && (
            confirmDeletePerson ? (
              <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg px-2 py-1">
                <span className="text-[11px] font-medium text-red-700 dark:text-red-300">Remove?</span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDeletePerson}
                  className="px-1.5 py-0.5 text-[11px] font-semibold rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? '...' : 'Yes'}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmDeletePerson(false)}
                  className="px-1.5 py-0.5 text-[11px] font-medium rounded text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  No
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeletePerson(true)}
                title="Remove person from tree"
                aria-label="Remove person from tree"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )
          )}
          {!isCreatingNew && onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close profile"
              aria-label="Close profile"
              className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Prominent Find Historical Records bar — visible immediately when opening a person */}
      {!isCreatingNew && person && (
        <div className="px-5 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-emerald-50/50 dark:bg-emerald-950/20 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-emerald-900/80 dark:text-emerald-200/80">
            Search connected historical records using family relationships &amp; places. Never auto-merges.
          </p>
          <button
            type="button"
            disabled={supaMatching}
            onClick={() => void handleRunSupabasePersonMatch()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 cursor-pointer shadow-xs shrink-0"
          >
            {supaMatching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {supaMatching ? 'Searching...' : 'Find Historical Records'}
          </button>
        </div>
      )}

      {/* Sub-Tabs (Hidden when creating new) */}
      {!isCreatingNew && (
        <div className="px-4 py-2 border-b border-zinc-200 dark:border-zinc-800 flex items-center gap-1 bg-zinc-50 dark:bg-[#0E131B] overflow-x-auto">
          {(
            [
              { id: 'profile', label: 'Profile' },
              { id: 'family', label: `Family (${familyCount})` },
              { id: 'photos', label: `Photos (${personPhotos.length})` },
              { id: 'sources', label: `Sources (${personCitations.length})` },
              { id: 'audio', label: `Audio (${personAudio.length})` },
              { id: 'tasks', label: `To-Do (${openTasksCount})` },
              { id: 'notes', label: `Notes & DNA (${personNotesCount})` },
              { id: 'hints', label: `Hints (${personHints.length + hintSearchResults.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                onTabChange?.(tab.id);
                setErrorMsg(null);
                setStatusMsg(null);
              }}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {/* Alerts */}
      {errorMsg && (
        <div className="mx-4 mt-3 px-3 py-2 text-xs rounded-lg bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900 flex items-start justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-red-500 hover:text-red-700 shrink-0 cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {statusMsg && (
        <div className="mx-4 mt-3 px-3 py-2 text-xs rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{statusMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMsg(null)}
            className="text-emerald-700/70 hover:text-emerald-900 dark:hover:text-emerald-200 shrink-0 cursor-pointer"
            aria-label="Dismiss message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {(activeTab === 'profile' || isCreatingNew) && (
          <form onSubmit={handleSavePerson} className="space-y-4">
            {/* Read-only notice */}
            {!canEdit && (
              <div className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 text-xs text-zinc-600 dark:text-zinc-400">
                View-only mode. Ask the tree owner to grant editor access to make changes or upload photos.
              </div>
            )}

            {/* Quick Portrait Upload for existing person */}
            {!isCreatingNew && canEdit && (
              <div className="flex items-center justify-between gap-3 p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60">
                <div className="flex items-center gap-2.5 text-xs text-zinc-600 dark:text-zinc-300">
                  <Camera className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
                  <span>Upload profile portrait</span>
                </div>
                <input
                  ref={quickAvatarInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={uploadingPhoto}
                  onChange={(e) => handleProfilePhotoUpload(e, true)}
                />
                <button
                  type="button"
                  disabled={uploadingPhoto}
                  onClick={() => quickAvatarInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-700 whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
                >
                  {uploadingPhoto ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  {uploadingPhoto ? 'Uploading...' : 'Choose Photo'}
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  First Name *
                </label>
                <input
                  type="text"
                  required
                  disabled={!canEdit}
                  maxLength={MAX_LENGTHS.firstName}
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Last Name
                </label>
                <input
                  type="text"
                  disabled={!canEdit}
                  maxLength={MAX_LENGTHS.lastName}
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Maiden / Birth Surname
                </label>
                <input
                  type="text"
                  disabled={!canEdit}
                  maxLength={MAX_LENGTHS.maidenName}
                  value={maidenName}
                  onChange={(e) => setMaidenName(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Gender
                </label>
                <select
                  disabled={!canEdit}
                  value={gender}
                  onChange={(e) => setGender(e.target.value as Gender)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                >
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="other">Other</option>
                  <option value="unknown">Unspecified</option>
                </select>
              </div>
            </div>

            {/* Birth Details */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Birth Date
                </label>
                <input
                  type="text"
                  disabled={!canEdit}
                  maxLength={MAX_LENGTHS.date}
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                  placeholder="YYYY-MM-DD or Year"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Birthplace
                </label>
                <input
                  type="text"
                  disabled={!canEdit}
                  maxLength={MAX_LENGTHS.place}
                  value={birthPlace}
                  onChange={(e) => setBirthPlace(e.target.value)}
                  placeholder="City, Country"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
              </div>
            </div>

            {/* Living Status & Expandable Death Day Dropdown Button */}
            <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 space-y-3 bg-zinc-50/70 dark:bg-zinc-900/40">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Vital Status
                  </label>
                  <select
                    disabled={!canEdit}
                    value={isLiving ? 'living' : 'deceased'}
                    onChange={(e) => {
                      const nextLiving = e.target.value === 'living';
                      setIsLiving(nextLiving);
                      setShowDeathDropdown(!nextLiving);
                    }}
                    className="px-2.5 py-1 text-xs font-medium rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  >
                    <option value="living">Living</option>
                    <option value="deceased">Deceased</option>
                  </select>
                </div>

                {(!isLiving || canEdit) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isLiving && canEdit) {
                        setIsLiving(false);
                        setShowDeathDropdown(true);
                      } else {
                        setShowDeathDropdown((prev) => !prev);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>{isLiving ? 'Add Death Day' : 'Death Day Details'}</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform ${
                        showDeathDropdown && !isLiving ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                )}
              </div>

              {showDeathDropdown && !isLiving && (
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                      Death Date
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      maxLength={MAX_LENGTHS.date}
                      value={deathDate}
                      onChange={(e) => setDeathDate(e.target.value)}
                      placeholder="YYYY-MM-DD"
                      className="w-full px-3 py-1.5 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                      Place of Passing
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      maxLength={MAX_LENGTHS.place}
                      value={deathPlace}
                      onChange={(e) => setDeathPlace(e.target.value)}
                      placeholder="City, State"
                      className="w-full px-3 py-1.5 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Marriage Details Button & Collapsible Section */}
            <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 space-y-3 bg-zinc-50/70 dark:bg-zinc-900/40">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 min-w-0">
                  <Heart className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
                  <span className="truncate">
                    {marriageSpouseId
                      ? `Spouse: ${
                          allPeople.find((p) => p.id === marriageSpouseId)?.firstName || 'Linked'
                        } ${allPeople.find((p) => p.id === marriageSpouseId)?.lastName || ''}`
                      : 'Marriage & Partnership'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowMarriagePanel((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>{showMarriagePanel ? 'Hide Marriage Details' : 'Marriage Details'}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      showMarriagePanel ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </div>

              {showMarriagePanel && (
                <div className="space-y-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                      Spouse / Partner
                    </label>
                    <select
                      disabled={!canEdit}
                      value={marriageSpouseId}
                      onChange={(e) => loadMarriageFieldsForSpouse(person?.id, e.target.value)}
                      className="w-full px-3 py-1.5 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    >
                      <option value="">Select spouse from tree...</option>
                      {allPeople
                        .filter((p) => p.id !== person?.id)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.firstName} {p.lastName}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                        Marriage Date
                      </label>
                      <input
                        type="text"
                        disabled={!canEdit}
                        maxLength={MAX_LENGTHS.date}
                        value={marriageDate}
                        onChange={(e) => setMarriageDate(e.target.value)}
                        placeholder="YYYY-MM-DD"
                        className="w-full px-3 py-1.5 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                        Union Status
                      </label>
                      <select
                        disabled={!canEdit}
                        value={marriageStatus}
                        onChange={(e) => setMarriageStatus(e.target.value as MarriageStatus)}
                        className="w-full px-3 py-1.5 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                      >
                        <option value="married">Married</option>
                        <option value="widowed">Widowed</option>
                        <option value="divorced">Divorced</option>
                        <option value="annulled">Annulled</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                      Marriage Location
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      maxLength={MAX_LENGTHS.place}
                      value={marriagePlace}
                      onChange={(e) => setMarriagePlace(e.target.value)}
                      placeholder="Church, Town, State"
                      className="w-full px-3 py-1.5 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                      Ceremony Notes
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      maxLength={MAX_LENGTHS.notes}
                      value={marriageNotes}
                      onChange={(e) => setMarriageNotes(e.target.value)}
                      placeholder="Witnesses, parish register notes..."
                      className="w-full px-3 py-1.5 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Occupation / Vocation
              </label>
              <input
                type="text"
                disabled={!canEdit}
                maxLength={MAX_LENGTHS.occupation}
                value={occupation}
                onChange={(e) => setOccupation(e.target.value)}
                placeholder="e.g., Shipwright, Educator, Farmer"
                className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
            </div>

            {/* Parent Linking */}
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Parents ({parentIds.length}/2)
              </label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {parentIds.map((pid) => {
                  const par = allPeople.find((p) => p.id === pid);
                  if (!par) return null;
                  return (
                    <span
                      key={pid}
                      className="inline-flex items-center gap-1.5 text-xs text-zinc-700 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 px-2.5 py-1 rounded-md"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectPerson(par.id)}
                        className="hover:underline cursor-pointer"
                      >
                        {par.firstName} {par.lastName}
                      </button>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => setParentIds((prev) => prev.filter((id) => id !== pid))}
                          aria-label={`Unlink parent ${par.firstName} ${par.lastName}`}
                          className="text-zinc-400 hover:text-red-500 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
              {canEdit && parentIds.length < 2 && (
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value && !parentIds.includes(e.target.value)) {
                      setParentIds((prev) => [...prev, e.target.value].slice(0, 2));
                    }
                  }}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                >
                  <option value="">Link existing parent...</option>
                  {allPeople
                    .filter((p) => p.id !== person?.id && !parentIds.includes(p.id))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.firstName} {p.lastName} ({p.birthDate?.slice(0, 4) || '?'})
                      </option>
                    ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Biographical Notes
              </label>
              <textarea
                rows={4}
                disabled={!canEdit}
                maxLength={MAX_LENGTHS.bio}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Document life milestones, military service, or oral history..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 leading-relaxed"
              />
            </div>

            {canEdit && (
              <div className="pt-2 flex items-center gap-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {isCreatingNew ? 'Add to Family Tree' : 'Save Member Profile'}
                </button>
              </div>
            )}
          </form>
        )}

        {/* Immediate Family Tab */}
        {activeTab === 'family' && person && (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-600 dark:text-zinc-400">
                <Users className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                <span>Immediate family of {person.firstName} {person.lastName}</span>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                {familyCount} {familyCount === 1 ? 'member' : 'members'}
              </span>
            </div>

            {(
              [
                {
                  key: 'parents',
                  title: 'Parents',
                  relationType: 'parent' as const,
                  canAdd: canEdit && Boolean(onQuickAddRelation) && familyParents.length < 2,
                  canLink: canEdit && familyParents.length < 2,
                  linkPlaceholder: 'Link existing parent...',
                  excludeIds: new Set([person.id, ...familyParents.map((p) => p.id)]),
                  emptyText: 'No parents linked yet.',
                  items: familyParents.map((rel) => ({
                    person: rel,
                    role:
                      rel.gender === 'male'
                        ? 'Father'
                        : rel.gender === 'female'
                        ? 'Mother'
                        : 'Parent',
                    extra: rel.birthPlace ? `Born in ${rel.birthPlace}` : '',
                  })),
                },
                {
                  key: 'spouses',
                  title: 'Spouse / Partners',
                  relationType: 'spouse' as const,
                  canAdd: canEdit && Boolean(onQuickAddRelation),
                  canLink: canEdit && familySpouses.length < 8,
                  linkPlaceholder: 'Link existing spouse / partner...',
                  excludeIds: new Set([person.id, ...familySpouses.map((s) => s.person.id)]),
                  emptyText: 'No spouse or partner linked yet.',
                  items: familySpouses.map(({ person: rel, marriage }) => {
                    const statusLabel = marriage
                      ? `${marriage.status.charAt(0).toUpperCase()}${marriage.status.slice(1)}`
                      : '';
                    const marDetails = marriage
                      ? [statusLabel, marriage.marriageDate, marriage.marriagePlace]
                          .filter(Boolean)
                          .join(' · ')
                      : '';
                    return {
                      person: rel,
                      role:
                        rel.gender === 'male'
                          ? 'Husband'
                          : rel.gender === 'female'
                          ? 'Wife'
                          : 'Spouse / Partner',
                      extra: marDetails,
                    };
                  }),
                },
                {
                  key: 'siblings',
                  title: 'Brothers & Sisters',
                  relationType: 'sibling' as const,
                  canAdd: canEdit && Boolean(onQuickAddRelation) && person.parentIds.length > 0,
                  canLink: canEdit && person.parentIds.length > 0,
                  linkPlaceholder: 'Link existing sibling...',
                  excludeIds: new Set([
                    person.id,
                    ...familyParents.map((p) => p.id),
                    ...familySiblings.map((s) => s.person.id),
                  ]),
                  emptyText:
                    person.parentIds.length === 0
                      ? 'Link at least one parent to see brothers and sisters.'
                      : 'No brothers or sisters linked yet.',
                  items: familySiblings.map(({ person: rel, isHalf }) => {
                    const base =
                      rel.gender === 'male'
                        ? 'Brother'
                        : rel.gender === 'female'
                        ? 'Sister'
                        : 'Sibling';
                    return {
                      person: rel,
                      role: isHalf ? `Half-${base}` : base,
                      extra: rel.occupation || '',
                    };
                  }),
                },
                {
                  key: 'children',
                  title: 'Children',
                  relationType: 'child' as const,
                  canAdd: canEdit && Boolean(onQuickAddRelation),
                  canLink: canEdit,
                  linkPlaceholder: 'Link existing child...',
                  excludeIds: new Set([person.id, ...familyChildren.map((c) => c.id)]),
                  emptyText: 'No children linked yet.',
                  items: familyChildren.map((rel) => ({
                    person: rel,
                    role:
                      rel.gender === 'male'
                        ? 'Son'
                        : rel.gender === 'female'
                        ? 'Daughter'
                        : 'Child',
                    extra: rel.birthPlace ? `Born in ${rel.birthPlace}` : '',
                  })),
                },
              ] as const
            ).map((group) => {
              const linkCandidates = group.canLink
                ? allPeople
                    .filter((p) => !group.excludeIds.has(p.id))
                    .sort((a, b) =>
                      `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`)
                    )
                : [];
              return (
                <section key={group.key} className="space-y-2">
                  <div className="flex items-center justify-between gap-2 pb-1 border-b border-zinc-200 dark:border-zinc-800">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-700 dark:text-zinc-300">
                      {group.title} ({group.items.length})
                    </h4>
                    {group.canAdd && (
                      <button
                        type="button"
                        onClick={() => onQuickAddRelation?.(person, group.relationType)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md border border-zinc-200 dark:border-zinc-700 text-emerald-900 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        Add
                      </button>
                    )}
                  </div>

                  {group.items.length === 0 ? (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 py-1.5">
                      {group.emptyText}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {group.items.map(({ person: rel, role, extra }) => {
                        const avatar = getPersonAvatar(rel);
                        const initials = `${rel.firstName?.[0] || ''}${rel.lastName?.[0] || ''}`.toUpperCase();
                        const isBusyUnlink = linkingFamily === `unlink:${group.relationType}:${rel.id}`;
                        return (
                          <div
                            key={`${group.key}-${rel.id}`}
                            className="flex items-center gap-1.5 p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 hover:border-emerald-400 dark:hover:border-emerald-600 transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => onSelectPerson(rel.id)}
                              className="flex-1 min-w-0 text-left flex items-center gap-3 cursor-pointer"
                            >
                              {avatar ? (
                                <img
                                  src={avatar}
                                  alt={`${rel.firstName} ${rel.lastName}`}
                                  referrerPolicy="no-referrer"
                                  className="w-10 h-10 rounded-lg object-cover border border-zinc-200 dark:border-zinc-700 shrink-0"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-lg bg-emerald-900/10 dark:bg-emerald-500/15 text-emerald-900 dark:text-emerald-300 flex items-center justify-center font-serif font-semibold text-xs shrink-0">
                                  {initials || '?'}
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                                  {rel.firstName} {rel.lastName}
                                  {rel.maidenName && rel.maidenName !== rel.lastName && (
                                    <span className="text-xs font-normal text-zinc-500 dark:text-zinc-400">
                                      {' '}(née {rel.maidenName})
                                    </span>
                                  )}
                                </p>
                                <p className="text-[11px] text-zinc-600 dark:text-zinc-400 truncate">
                                  <span className="font-medium text-emerald-800 dark:text-emerald-400">
                                    {role}
                                  </span>
                                  {' · '}
                                  <span className="font-mono tabular-nums">{formatLifespan(rel)}</span>
                                </p>
                                {extra && (
                                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                                    {extra}
                                  </p>
                                )}
                              </div>
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                disabled={Boolean(linkingFamily)}
                                onClick={() => handleUnlinkRelation(group.relationType, rel.id)}
                                title={
                                  group.relationType === 'sibling'
                                    ? `Remove shared parent link from ${rel.firstName} ${rel.lastName}`
                                    : `Unlink ${rel.firstName} ${rel.lastName}`
                                }
                                aria-label={`Unlink ${rel.firstName} ${rel.lastName}`}
                                className="p-1.5 rounded-md text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-40 shrink-0 cursor-pointer"
                              >
                                {isBusyUnlink ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <X className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {linkCandidates.length > 0 && (
                    <select
                      value=""
                      disabled={Boolean(linkingFamily)}
                      onChange={(e) => {
                        const targetId = e.target.value;
                        if (targetId) void handleLinkExistingRelation(group.relationType, targetId);
                      }}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 disabled:opacity-50"
                    >
                      <option value="">{group.linkPlaceholder}</option>
                      {linkCandidates.map((cand) => (
                        <option key={cand.id} value={cand.id}>
                          {cand.firstName} {cand.lastName} ({cand.birthDate?.slice(0, 4) || '?'})
                        </option>
                      ))}
                    </select>
                  )}

                  {group.key === 'parents' && canEdit && suggestedParents.length > 0 && (
                    <div className="mt-2 p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/20 space-y-2">
                      <p className="text-[11px] font-semibold text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5">
                        <GitBranchPlus className="w-3.5 h-3.5" />
                        Suggested Parents
                      </p>
                      <div className="space-y-1.5">
                        {suggestedParents.slice(0, 3).map((sug) => (
                          <div
                            key={sug.id}
                            className="flex items-center justify-between gap-2 p-2 rounded-md bg-white dark:bg-zinc-900 border border-emerald-100 dark:border-emerald-900/50"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                                {sug.candidate.firstName} {sug.candidate.lastName}{' '}
                                <span className="font-mono text-[10px] text-zinc-500">
                                  ({sug.candidate.birthDate?.slice(0, 4) || '?'})
                                </span>
                              </p>
                              <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                                {sug.suggestedRole} · {sug.reasons.slice(0, 2).join(' · ')}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={Boolean(linkingFamily)}
                              onClick={() => void handleLinkExistingRelation('parent', sug.candidate.id)}
                              className="px-2 py-1 text-[11px] font-medium rounded-md bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 shrink-0 cursor-pointer"
                            >
                              Link
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}

        {/* Photos & Tagging Tab */}
        {activeTab === 'photos' && person && (
          <div className="space-y-4">
            {canEdit && (
              <div className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 space-y-3">
                <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Upload &amp; Tag Archival Photo
                </p>
                <input
                  type="text"
                  maxLength={140}
                  value={photoTitle}
                  onChange={(e) => setPhotoTitle(e.target.value)}
                  placeholder="Photo title (e.g., Family Reunion 1954)"
                  className="w-full px-3 py-1.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
                <input
                  type="text"
                  maxLength={MAX_LENGTHS.caption}
                  value={photoCaption}
                  onChange={(e) => setPhotoCaption(e.target.value)}
                  placeholder="Caption or location..."
                  className="w-full px-3 py-1.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
                <div className="flex items-center justify-between gap-2">
                  <input
                    ref={galleryPhotoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={uploadingPhoto}
                    onChange={(e) => handleProfilePhotoUpload(e, false)}
                  />
                  <button
                    type="button"
                    disabled={uploadingPhoto}
                    onClick={() => galleryPhotoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
                  >
                    {uploadingPhoto ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    {uploadingPhoto ? 'Uploading...' : 'Upload Photo'}
                  </button>
                  <input
                    ref={galleryAvatarInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={uploadingPhoto}
                    onChange={(e) => handleProfilePhotoUpload(e, true)}
                  />
                  <button
                    type="button"
                    disabled={uploadingPhoto}
                    onClick={() => galleryAvatarInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 disabled:opacity-60 cursor-pointer"
                  >
                    {uploadingPhoto && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Set as Avatar
                  </button>
                </div>
              </div>
            )}

            {personPhotos.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400 text-center py-8">
                No photos tagged with {person.firstName} yet.
              </p>
            ) : (
              <div className="space-y-4">
                {personPhotos.map((ph) => {
                  const isCurrentPortrait = person.avatarPhotoId === ph.id;
                  const isBusy = busyPhotoId === ph.id;
                  return (
                    <div
                      key={ph.id}
                      className="rounded-lg border border-zinc-200 dark:border-zinc-800 overflow-hidden bg-zinc-50 dark:bg-zinc-900/40"
                    >
                      <img
                        src={ph.imageData}
                        alt={ph.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-44 object-cover"
                      />
                      <div className="p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                            {ph.title}
                          </p>
                          {canEdit && (
                            <div className="flex items-center gap-2 shrink-0">
                              {isCurrentPortrait ? (
                                <button
                                  type="button"
                                  disabled={Boolean(busyPhotoId)}
                                  onClick={() => handleSetPortrait('')}
                                  className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 hover:underline whitespace-nowrap disabled:opacity-50 cursor-pointer"
                                >
                                  {isBusy ? 'Saving...' : 'Remove Portrait'}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={Boolean(busyPhotoId)}
                                  onClick={() => handleSetPortrait(ph.id)}
                                  className="text-[11px] font-medium text-emerald-800 dark:text-emerald-400 hover:underline whitespace-nowrap disabled:opacity-50 cursor-pointer"
                                >
                                  {isBusy ? 'Saving...' : 'Use as Portrait'}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={Boolean(busyPhotoId)}
                                onClick={() => handleDeletePhoto(ph)}
                                title="Delete photo"
                                aria-label="Delete photo"
                                className="text-zinc-400 hover:text-red-500 disabled:opacity-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                        {ph.caption && (
                          <p className="text-xs text-zinc-600 dark:text-zinc-400">{ph.caption}</p>
                        )}
                        <div className="pt-1 border-t border-zinc-200 dark:border-zinc-800">
                          <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400 mb-1.5">
                            <Tag className="w-3 h-3" />
                            <span>Tagged Relatives</span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {allPeople.map((rel) => {
                              const isTagged = ph.taggedPersonIds.includes(rel.id);
                              if (!isTagged && !canEdit) return null;
                              return (
                                <button
                                  key={rel.id}
                                  type="button"
                                  disabled={!canEdit || isBusy}
                                  onClick={() => handleTogglePhotoTag(ph, rel.id)}
                                  className={`px-2 py-0.5 text-[11px] rounded border transition-colors disabled:opacity-50 cursor-pointer ${
                                    isTagged
                                      ? 'bg-emerald-900 text-white border-emerald-900 dark:bg-emerald-600 dark:border-emerald-600'
                                      : 'bg-white dark:bg-zinc-900 text-zinc-500 border-zinc-200 dark:border-zinc-700 hover:border-zinc-400'
                                  }`}
                                >
                                  {rel.firstName} {rel.lastName}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Source Citations Tab */}
        {activeTab === 'sources' && person && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Verify vital facts with primary and secondary archival citations.
              </p>
              <div className="flex items-center gap-1.5">
                {onOpenDeepSearch && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenDeepSearch({
                        title: `Find Sources: ${person.firstName} ${person.lastName}`.trim(),
                        firstName: person.firstName,
                        lastName: person.lastName,
                        birthYear: person.birthDate?.slice(0, 4) || '',
                        birthPlace: person.birthPlace || '',
                        deathYear: person.deathDate?.slice(0, 4) || '',
                        deathPlace: person.deathPlace || '',
                        occupation: person.occupation || '',
                        personId: person.id,
                        category: 'vital',
                        deepMode: true,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Deep Search
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setShowAddCitation((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Source
                  </button>
                )}
              </div>
            </div>

            {showAddCitation && (
              <form
                onSubmit={handleAddCitation}
                className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 space-y-2.5"
              >
                <input
                  type="text"
                  required
                  maxLength={MAX_LENGTHS.citationTitle}
                  value={citTitle}
                  onChange={(e) => setCitTitle(e.target.value)}
                  placeholder="Source title (e.g., 1930 US Federal Census)"
                  className="w-full px-3 py-1.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    maxLength={MAX_LENGTHS.repository}
                    value={citRepo}
                    onChange={(e) => setCitRepo(e.target.value)}
                    placeholder="Repository (e.g., Library of Congress)"
                    className="w-full px-3 py-1.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                  />
                  <select
                    value={citConfidence}
                    onChange={(e) => setCitConfidence(e.target.value as CitationConfidence)}
                    className="w-full px-3 py-1.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                  >
                    <option value="primary">Primary Source</option>
                    <option value="secondary">Secondary Source</option>
                    <option value="unverified">Unverified Lead</option>
                  </select>
                </div>
                <select
                  value={citType}
                  onChange={(e) => setCitType(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                >
                  <option value="Vital Record">Vital Record</option>
                  <option value="Census Record">Census Record</option>
                  <option value="Marriage Record">Marriage Record</option>
                  <option value="Immigration Record">Immigration Record</option>
                  <option value="Military Record">Military Record</option>
                  <option value="Obituary / Burial">Obituary / Burial</option>
                  <option value="Historical Archive">Historical Archive</option>
                </select>
                <input
                  type="text"
                  maxLength={MAX_LENGTHS.url}
                  value={citUrl}
                  onChange={(e) => setCitUrl(e.target.value)}
                  placeholder="Archive URL (https://...)"
                  className="w-full px-3 py-1.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
                <textarea
                  rows={2}
                  maxLength={MAX_LENGTHS.notes}
                  value={citNotes}
                  onChange={(e) => setCitNotes(e.target.value)}
                  placeholder="Transcript or page details..."
                  className="w-full px-3 py-1.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={savingCitation}
                    onClick={() => setShowAddCitation(false)}
                    className="px-3 py-1 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingCitation}
                    className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md bg-emerald-900 text-white dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
                  >
                    {savingCitation && <Loader2 className="w-3 h-3 animate-spin" />}
                    Save Citation
                  </button>
                </div>
              </form>
            )}

            {personCitations.length === 0 ? (
              <div className="py-8 text-center">
                <BookOpen className="w-7 h-7 text-zinc-300 dark:text-zinc-600 mx-auto mb-2" />
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  No source citations attached yet.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {personCitations.map((cit) => (
                  <div
                    key={cit.id}
                    className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        {cit.title}
                      </p>
                      {canEdit && (
                        <button
                          type="button"
                          disabled={deletingCitationId === cit.id}
                          onClick={() => handleDeleteCitation(cit.id)}
                          aria-label="Delete citation"
                          className="text-zinc-400 hover:text-red-500 disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          {deletingCitationId === cit.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {cit.confidence === 'primary'
                        ? 'Primary evidence'
                        : cit.confidence === 'secondary'
                        ? 'Secondary reference'
                        : 'Unverified lead'}
                      {cit.repository ? ` · ${cit.repository}` : ''}
                      {cit.recordType ? ` · ${cit.recordType}` : ''}
                    </p>
                    {cit.notes && (
                      <p className="text-xs text-zinc-600 dark:text-zinc-300">{cit.notes}</p>
                    )}
                    {isSafeHttpUrl(cit.url) && (
                      <a
                        href={cit.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 dark:text-emerald-400 hover:underline"
                      >
                        <Link2 className="w-3 h-3" />
                        Inspect Archive Record
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Oral History Audio Memories Tab */}
        {activeTab === 'audio' && person && (
          <PersonAudioTab
            treeId={treeId}
            userId={userId}
            person={person}
            audioMemories={personAudio}
            canEdit={canEdit}
            onError={setErrorMsg}
            onStatus={setStatusMsg}
          />
        )}

        {/* Research To-Do List & Brick-Wall Tracker Tab */}
        {activeTab === 'tasks' && person && (
          <div className="space-y-3">
            {onOpenDeepSearch && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    onOpenDeepSearch({
                      title: `Break Brick Wall: ${person.firstName} ${person.lastName}`.trim(),
                      firstName: person.firstName,
                      lastName: person.lastName,
                      birthYear: person.birthDate?.slice(0, 4) || '',
                      birthPlace: person.birthPlace || '',
                      deathYear: person.deathDate?.slice(0, 4) || '',
                      deathPlace: person.deathPlace || '',
                      occupation: person.occupation || '',
                      extraContext: personTasks
                        .filter((t) => t.status === 'open')
                        .slice(0, 2)
                        .map((t) => t.title)
                        .join('; '),
                      personId: person.id,
                      category: 'all',
                      deepMode: true,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Deep Search Open Tasks
                </button>
              </div>
            )}
            <PersonTasksTab
              treeId={treeId}
              userId={userId}
              person={person}
              tasks={personTasks}
              citations={personCitations}
              canEdit={canEdit}
              onError={setErrorMsg}
              onStatus={setStatusMsg}
            />
          </div>
        )}

        {/* Collaborator Notes & DNA Branch Links Tab */}
        {activeTab === 'notes' && person && (
          <div className="space-y-5">
            <PersonNotesTab
              treeId={treeId}
              personId={person.id}
              personName={`${person.firstName} ${person.lastName}`.trim()}
              userId={userId}
              userName={userName || 'Member'}
              comments={comments}
              isOwner={isOwner}
              onLogActivity={onLogActivity}
            />
            <PersonDnaLinksSection
              treeId={treeId}
              personId={person.id}
              personName={`${person.firstName} ${person.lastName}`.trim()}
              userId={userId}
              dnaLinks={dnaLinks}
              canEdit={canEdit}
              onLogActivity={onLogActivity}
            />
            {personBurials.length > 0 && (
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 space-y-2">
                <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
                  <Landmark className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400" />
                  Cemetery &amp; Burial Records ({personBurials.length})
                </p>
                {personBurials.map((b) => (
                  <div key={b.id} className="text-xs text-zinc-600 dark:text-zinc-300 space-y-0.5">
                    <p className="font-medium text-zinc-900 dark:text-zinc-100">
                      {b.cemeteryName}
                      {b.isVeteran ? ' · Veteran' : ''}
                    </p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {[b.cemeteryLocation, b.plotInfo, b.burialDate].filter(Boolean).join(' · ') || 'No plot details recorded'}
                    </p>
                    {b.inscription && (
                      <p className="text-[11px] italic text-zinc-500 dark:text-zinc-400 line-clamp-2">
                        &ldquo;{b.inscription}&rdquo;
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
            {personMilitary.length > 0 && (
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 space-y-2">
                <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
                  <Medal className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                  Military &amp; Service Records ({personMilitary.length})
                </p>
                {personMilitary.map((m) => (
                  <div key={m.id} className="text-xs text-zinc-600 dark:text-zinc-300 space-y-0.5">
                    <p className="font-medium text-zinc-900 dark:text-zinc-100">
                      {[m.branch, m.conflict].filter(Boolean).join(' · ')}
                    </p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {[m.rank, m.unit, m.serviceDates].filter(Boolean).join(' · ') || 'Service record on file'}
                    </p>
                    {m.medals && (
                      <p className="text-[11px] text-amber-800 dark:text-amber-300">
                        Medals: {m.medals}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
            {personHealthTraits.length > 0 && (
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 space-y-2">
                <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
                  <HeartPulse className="w-3.5 h-3.5 text-rose-700 dark:text-rose-400" />
                  Family Health &amp; Traits ({personHealthTraits.length})
                </p>
                {personHealthTraits.map((t) => (
                  <div key={t.id} className="text-xs text-zinc-600 dark:text-zinc-300 space-y-0.5">
                    <p className="font-medium text-zinc-900 dark:text-zinc-100">
                      {t.title}
                      {t.inherited ? ' · Hereditary' : ''}
                    </p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 capitalize">
                      {[t.category.replace('_', ' '), t.ageOfOnset ? `Onset: ${t.ageOfOnset}` : '']
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {t.details && (
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 line-clamp-2">
                        {t.details}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
            {personInterviews.length > 0 && (
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 space-y-2">
                <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
                  <MessageSquareQuote className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  Oral History Interviews ({personInterviews.length})
                </p>
                {personInterviews.map((item) => (
                  <div key={item.id} className="text-xs text-zinc-600 dark:text-zinc-300 space-y-0.5">
                    <p className="font-medium text-zinc-900 dark:text-zinc-100">
                      &ldquo;{item.question}&rdquo;
                    </p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 line-clamp-3">
                      {item.answer}
                    </p>
                  </div>
                ))}
              </div>
            )}
            {personMilestones.length > 0 && (
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 space-y-2">
                <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
                  <GraduationCap className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  Education &amp; Career ({personMilestones.length})
                </p>
                {personMilestones.map((m) => (
                  <div key={m.id} className="text-xs text-zinc-600 dark:text-zinc-300 space-y-0.5">
                    <p className="font-medium text-zinc-900 dark:text-zinc-100">
                      {m.title}
                      {m.yearRange && (
                        <span className="ml-1.5 text-[11px] font-normal font-mono text-zinc-500 dark:text-zinc-400">
                          ({m.yearRange})
                        </span>
                      )}
                    </p>
                    {(m.institution || m.location) && (
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {[m.institution, m.location].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
            {personEstates.length > 0 && (
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 space-y-2">
                <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
                  <ScrollText className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  Wills &amp; Estate Records ({personEstates.length})
                </p>
                {personEstates.map((est) => (
                  <div key={est.id} className="text-xs text-zinc-600 dark:text-zinc-300 space-y-0.5">
                    <p className="font-medium text-zinc-900 dark:text-zinc-100">
                      {est.title}
                      {est.recordDate && (
                        <span className="ml-1.5 text-[11px] font-normal font-mono text-zinc-500 dark:text-zinc-400">
                          ({est.recordDate})
                        </span>
                      )}
                    </p>
                    {(est.location || est.valueNote) && (
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {[est.location, est.valueNote].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Automated Web Hints Tab */}
        {activeTab === 'hints' && person && (
          <div className="space-y-4">
            {(suggestedParents.length > 0 || personSmartHints.length > 0) && (
              <div className="p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-2.5">
                <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5">
                  <Lightbulb className="w-3.5 h-3.5" />
                  In-Tree Parent Matches &amp; Research Clues
                </p>

                {suggestedParents.slice(0, 2).map((sug) => (
                  <div
                    key={sug.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-md bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        Possible {sug.suggestedRole}: {sug.candidate.firstName} {sug.candidate.lastName}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        {sug.reasons.slice(0, 2).join(' · ')}
                      </p>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        disabled={Boolean(linkingFamily)}
                        onClick={() => void handleLinkExistingRelation('parent', sug.candidate.id)}
                        className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        Link Parent
                      </button>
                    )}
                  </div>
                ))}

                {personSmartHints.slice(0, 3).map((clue) => (
                  <div
                    key={clue.id}
                    className="p-2.5 rounded-md bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                        {clue.title}
                      </p>
                      <span className="text-[10px] text-zinc-500 dark:text-zinc-400 shrink-0">
                        {clue.recordType}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      {clue.description}
                    </p>
                    {clue.searchPreset && onOpenDeepSearch && (
                      <button
                        type="button"
                        onClick={() => onOpenDeepSearch(clue.searchPreset!)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        <Search className="w-3 h-3" />
                        Search Open Archives for This Clue
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Connected Historical Records Database Discovery (Step 7) */}
            <div className="p-4 rounded-xl border border-emerald-300 dark:border-emerald-900/60 bg-gradient-to-br from-emerald-50/70 to-teal-50/30 dark:from-emerald-950/30 dark:to-teal-950/10 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-serif font-semibold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                  <Database className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  Historical Record Discovery
                </p>
                <button
                  type="button"
                  disabled={supaMatching}
                  onClick={() => void handleRunSupabasePersonMatch()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 cursor-pointer shadow-sm"
                >
                  {supaMatching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  {supaMatching ? 'Searching Database...' : 'Find Historical Records'}
                </button>
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Searches connected historical records using {person.firstName}&apos;s name, alternate names, birth/death dates, places of residence, parents, spouses, known children, and other documented family relationships. Nothing is ever changed or merged automatically.
              </p>

              {supaSearchedSummary && (
                <p className="text-[11px] text-emerald-900/75 dark:text-emerald-300/80">
                  Context included: {supaSearchedSummary}
                </p>
              )}

              {supaDbWarning && (
                <div className="p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <span>{supaDbWarning}</span>
                </div>
              )}

              {supaMatchNote && (
                <p className="text-[11px] text-zinc-500 italic">{supaMatchNote}</p>
              )}

              {supaHasSearched && !supaMatching && !supaDbWarning && supaMatches.length === 0 && (
                <p className="text-xs text-zinc-500 dark:text-zinc-400 py-1">
                  No matching historical records were returned from the connected database.
                </p>
              )}

              {(() => {
                const enriched = supaMatches.map((m) => ({
                  m,
                  dismissed:
                    localDismissedSupaIds.has(m.record.id) ||
                    isRecordDismissedForPerson(person.id, m.record.id, hints),
                  saved:
                    localSavedSupaIds.has(m.record.id) ||
                    isRecordSavedForPerson(person.id, m.record.id, citations),
                  reviewRequested:
                    localReviewSupaIds.has(m.record.id) ||
                    isRecordReviewRequestedForPerson(person.id, m.record.id, tasks),
                }));
                const visibleMatches = showDismissedSupa
                  ? enriched
                  : enriched.filter((x) => !x.dismissed);
                const dismissedCount = enriched.filter((x) => x.dismissed).length;

                if (enriched.length === 0) return null;

                return (
                  <div className="space-y-2.5 pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-900 dark:text-emerald-300">
                        Possible Historical Matches ({visibleMatches.length})
                      </p>
                      {dismissedCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowDismissedSupa((prev) => !prev)}
                          className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                        >
                          <EyeOff className="w-3 h-3" />
                          {showDismissedSupa ? 'Hide dismissed' : `Show dismissed (${dismissedCount})`}
                        </button>
                      )}
                    </div>

                    {visibleMatches.map(({ m, dismissed, saved, reviewRequested }) => {
                      const isSaving = busyHintKey === `save:${m.record.id}`;
                      const isDismissing = busyHintKey === `dismiss:${m.record.id}`;
                      const isReviewing = busyHintKey === `review:${m.record.id}`;
                      const anyBusy = isSaving || isDismissing || isReviewing;
                      const conflicts = m.differences || [];
                      const sourceName =
                        m.record.source_title ||
                        m.record.collection_title ||
                        m.record.repository_name ||
                        moduleLabel(m.record.module_type);

                      return (
                        <div
                          key={m.record.id}
                          className={`p-3 rounded-lg border bg-white dark:bg-zinc-900 space-y-2 shadow-xs ${
                            dismissed
                              ? 'border-zinc-200/70 dark:border-zinc-800 opacity-65'
                              : conflicts.length > 0
                              ? 'border-amber-200 dark:border-amber-900/60'
                              : 'border-zinc-200 dark:border-zinc-800'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                                {m.record.full_name}
                                {m.record.original_name && m.record.original_name !== m.record.full_name && (
                                  <span className="font-normal text-zinc-500 ml-1">
                                    ({m.record.original_name})
                                  </span>
                                )}
                              </p>
                              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                                {sourceName} · {moduleLabel(m.record.module_type)}
                              </p>
                              <p className="text-[11px] text-zinc-500">
                                {m.record.birth_date || m.record.birth_year || '?'} –{' '}
                                {m.record.death_date || m.record.death_year || '?'}
                                {(m.record.birth_place || m.record.event_location)
                                  ? ` · ${m.record.birth_place || m.record.event_location}`
                                  : ''}
                              </p>
                            </div>
                            <span
                              className={`px-2 py-0.5 text-[10px] font-medium rounded uppercase tracking-wide shrink-0 ${
                                m.confidenceLevel === 'high'
                                  ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-300'
                                  : m.confidenceLevel === 'moderate'
                                  ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-300'
                                  : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                              }`}
                            >
                              {m.confidenceLevel} · {m.score}%
                            </span>
                          </div>

                          {/* Matching Details */}
                          {m.evidence.length > 0 && (
                            <div className="space-y-0.5">
                              <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-400">
                                Matching Details
                              </p>
                              <ul className="list-disc list-inside text-[11px] text-zinc-600 dark:text-zinc-300 space-y-0.5">
                                {m.evidence.map((ev, i) => (
                                  <li key={i}>{ev}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {/* Differences / Conflicts */}
                          {conflicts.length > 0 ? (
                            <div className="p-2 rounded-md bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/50 space-y-0.5">
                              <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300 flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" />
                                Differences &amp; Conflicts ({conflicts.length})
                              </p>
                              <ul className="list-disc list-inside text-[11px] text-amber-900 dark:text-amber-200/90 space-y-0.5">
                                {conflicts.map((cf, i) => (
                                  <li key={i}>{cf}</li>
                                ))}
                              </ul>
                            </div>
                          ) : (
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                              No conflicts detected between available fields.
                            </p>
                          )}

                          {/* Status badges */}
                          {(saved || reviewRequested || dismissed) && (
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-medium">
                              {saved && (
                                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300">
                                  Saved to Sources
                                </span>
                              )}
                              {reviewRequested && (
                                <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-300">
                                  Review Requested
                                </span>
                              )}
                              {dismissed && (
                                <span className="px-2 py-0.5 rounded bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                                  Dismissed
                                </span>
                              )}
                            </div>
                          )}

                          {/* Link & Actions */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-100 dark:border-zinc-800">
                            {m.record.source_url && isSafeHttpUrl(m.record.source_url) ? (
                              <a
                                href={m.record.source_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 dark:text-emerald-400 hover:underline"
                              >
                                View Original Record
                                <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            ) : (
                              <span className="text-[11px] text-zinc-400">
                                {m.record.reference_code ? `Ref: ${m.record.reference_code}` : 'No external link provided'}
                              </span>
                            )}

                            <div className="flex flex-wrap items-center gap-1.5">
                              {canEdit && (
                                <button
                                  type="button"
                                  disabled={anyBusy || saved}
                                  onClick={() => void handleCiteSupabaseRecordToPerson(m)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-emerald-900 text-white dark:bg-emerald-600 hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                                >
                                  {isSaving ? <Loader2 className="w-3 h-3 animate-spin" /> : <BookmarkPlus className="w-3 h-3" />}
                                  {saved ? 'Saved' : 'Save Record'}
                                </button>
                              )}
                              {canEdit && !reviewRequested && (
                                <button
                                  type="button"
                                  disabled={anyBusy}
                                  onClick={() => void handleRequestReviewSupabaseMatch(m)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 disabled:opacity-50 cursor-pointer"
                                >
                                  {isReviewing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Flag className="w-3 h-3" />}
                                  Request Review
                                </button>
                              )}
                              {!dismissed && (
                                <button
                                  type="button"
                                  disabled={anyBusy}
                                  onClick={() => void handleDismissSupabaseMatch(m)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                                >
                                  {isDismissing && <Loader2 className="w-3 h-3 animate-spin" />}
                                  Dismiss
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            <div className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 space-y-2.5">
              <p className="text-xs text-zinc-600 dark:text-zinc-300">
                Scan 6 public archives (LOC, Chronicling America, Internet Archive, Open Library, Wikidata, Wikipedia) and live web sources for {person.firstName} {person.lastName}. Click Delete on any hint that isn&apos;t right.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={hintCategory}
                  onChange={(e) => setHintCategory(e.target.value as SearchCategory)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200"
                >
                  {SEARCH_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-1.5 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={hintDeepMode}
                    onChange={(e) => setHintDeepMode(e.target.checked)}
                    className="rounded border-zinc-300 text-emerald-800"
                  />
                  Deep Search
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={searchingHints}
                  onClick={() => void handleRunPersonHintSearch()}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 cursor-pointer"
                >
                  {searchingHints ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  {searchingHints ? 'Searching 6 Archives...' : hintDeepMode ? 'Run Deep Search' : 'Search Web Records'}
                </button>
                {onOpenDeepSearch && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenDeepSearch({
                        title: `Deep Search: ${person.firstName} ${person.lastName}`.trim(),
                        firstName: person.firstName,
                        lastName: person.lastName,
                        birthYear: person.birthDate?.slice(0, 4) || '',
                        birthPlace: person.birthPlace || '',
                        deathYear: person.deathDate?.slice(0, 4) || '',
                        deathPlace: person.deathPlace || '',
                        occupation: person.occupation || '',
                        personId: person.id,
                        category: hintCategory,
                        deepMode: true,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                    Full Modal
                  </button>
                )}
              </div>
            </div>

            {(hintResearchBrief || hintSuggestedQueries.length > 0) && (
              <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/25 space-y-2">
                {hintResearchBrief && (
                  <p className="text-xs text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-pre-line">
                    {hintResearchBrief}
                  </p>
                )}
                {hintSuggestedQueries.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {hintSuggestedQueries.map((sq) => (
                      <button
                        key={sq}
                        type="button"
                        disabled={searchingHints}
                        onClick={() => void handleRunPersonHintSearch(sq)}
                        className="px-2 py-0.5 text-[11px] rounded border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-zinc-900 text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer disabled:opacity-50"
                      >
                        {sq}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Quick Actions Bar for Hints */}
            {(personHints.length > 0 || hintSearchResults.length > 0 || dismissedHints.length > 0) && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                <span className="text-zinc-500 dark:text-zinc-400 text-[11px]">
                  {personHints.length} saved · {hintSearchResults.length} web suggestion{hintSearchResults.length === 1 ? '' : 's'}
                </span>
                <div className="flex items-center gap-2">
                  {dismissedHints.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowDismissedHints((v) => !v)}
                      className="text-[11px] text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 underline cursor-pointer"
                    >
                      {showDismissedHints ? 'Hide Dismissed' : `Dismissed (${dismissedHints.length})`}
                    </button>
                  )}
                  {canEdit && personHints.length > 1 && (
                    <button
                      type="button"
                      disabled={Boolean(busyHintKey)}
                      onClick={handleDeleteAllPendingHints}
                      className="inline-flex items-center gap-1 text-[11px] text-red-600 dark:text-red-400 hover:underline cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3 h-3" />
                      Delete All Wrong Hints
                    </button>
                  )}
                </div>
              </div>
            )}

            {hintSearchResults.map((cand, idx) => {
              const candKey = `${cand.sourceUrl || cand.sourceTitle}_${idx}`;
              const isMerged = mergedCandidateKeys.has(candKey);
              const isBusy = busyHintKey === candKey;
              return (
                <div
                  key={candKey}
                  className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 space-y-2 bg-white dark:bg-[#121821]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        {cand.candidateName}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {cand.recordType} · {cand.birthDate || '?'} – {cand.deathDate || '?'}
                      </p>
                    </div>
                    {canEdit && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isMerged || Boolean(busyHintKey)}
                          onClick={() => handleApplyCandidateToPerson(cand, { candidateKey: candKey })}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                            isMerged
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                              : 'bg-emerald-900 text-white dark:bg-emerald-600 hover:bg-emerald-800'
                          }`}
                        >
                          {isBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                          {isMerged ? (
                            <>
                              <Check className="w-3 h-3" />
                              Merged
                            </>
                          ) : (
                            'Merge & Cite'
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busyHintKey)}
                          onClick={() => handleDeleteWebCandidate(candKey)}
                          title="Delete hint if not right"
                          aria-label="Delete hint"
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 disabled:opacity-60 cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span className="hidden sm:inline">Delete</span>
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                    {cand.summary}
                  </p>
                  {isSafeHttpUrl(cand.sourceUrl) && (
                    <a
                      href={cand.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-emerald-800 dark:text-emerald-400 hover:underline"
                    >
                      {cand.sourceTitle || 'Inspect Source'}
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  )}
                </div>
              );
            })}

            {personHints.map((h) => {
              const isBusy = busyHintKey === h.id;
              return (
                <div
                  key={h.id}
                  className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 space-y-2 bg-white dark:bg-[#121821]"
                >
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {h.candidateName}
                  </p>
                  {h.summary && (
                    <p className="text-xs text-zinc-600 dark:text-zinc-300">{h.summary}</p>
                  )}
                  {isSafeHttpUrl(h.sourceUrl) && (
                    <a
                      href={h.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-emerald-800 dark:text-emerald-400 hover:underline"
                    >
                      {h.sourceTitle}
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  )}
                  {canEdit && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={Boolean(busyHintKey)}
                        onClick={() =>
                          handleApplyCandidateToPerson(
                            {
                              candidateName: h.candidateName,
                              birthDate: h.birthDate || '',
                              birthPlace: h.birthPlace || '',
                              deathDate: h.deathDate || '',
                              deathPlace: h.deathPlace || '',
                              occupation: '',
                              spouseName: '',
                              parentNames: '',
                              summary: h.summary || '',
                              sourceTitle: h.sourceTitle,
                              sourceUrl: h.sourceUrl || '',
                              recordType: h.recordType || 'Record Hint',
                              confidence: 'secondary',
                            },
                            { hintId: h.id }
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-emerald-900 text-white dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
                      >
                        {isBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                        Accept Hint
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyHintKey)}
                        onClick={() => handleDismissHint(h.id)}
                        className="px-2.5 py-1 text-[11px] font-medium rounded border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-60 cursor-pointer"
                      >
                        Dismiss
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyHintKey)}
                        onClick={() => handleDeleteHint(h.id)}
                        title="Delete hint permanently if not right"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 disabled:opacity-60 cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                        Delete (Not Right)
                      </button>
                    </div>
                  )}
                </div>
              );
            })}

            {showDismissedHints && dismissedHints.length > 0 && (
              <div className="space-y-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Dismissed Hints ({dismissedHints.length})
                </p>
                {dismissedHints.map((h) => (
                  <div
                    key={h.id}
                    className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40 opacity-75 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        {h.candidateName}
                      </p>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => handleDeleteHint(h.id)}
                          className="inline-flex items-center gap-1 text-[11px] text-red-600 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      )}
                    </div>
                    {h.summary && (
                      <p className="text-[11px] text-zinc-500">{h.summary}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
