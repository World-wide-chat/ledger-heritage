import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Award,
  BarChart3,
  BookA,
  BookOpen,
  Calendar,
  CalendarCheck2,
  CalendarClock,
  CalendarDays,
  Camera,
  ClipboardList,
  Clock,
  Compass,
  ContactRound,
  GraduationCap,
  HeartPulse,
  HelpCircle,
  Home,
  Landmark,
  Layers,
  Loader2,
  Map as MapIcon,
  MapPin,
  Medal,
  MessageSquareQuote,
  Newspaper,
  Package,
  PawPrint,
  Plus,
  ScrollText,
  SearchCheck,
  Ship,
  Sparkles,
  Table2,
  Tag,
  Trash2,
  Upload,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { MigrationMapView } from './MigrationMapView';
import { CalendarView } from './CalendarView';
import { AnalyticsView } from './AnalyticsView';
import { GlobalTasksView } from './GlobalTasksView';
import { HeirloomVaultView } from './HeirloomVaultView';
import { FamilyTriviaView } from './FamilyTriviaView';
import { RecipeBookView } from './RecipeBookView';
import { CemeteryTrackerView } from './CemeteryTrackerView';
import { CensusGridView } from './CensusGridView';
import { MilitaryArchiveView } from './MilitaryArchiveView';
import { ReunionPlannerView } from './ReunionPlannerView';
import { SurnameDirectoryView } from './SurnameDirectoryView';
import { HealthTraitsView } from './HealthTraitsView';
import { TimeCapsulesView } from './TimeCapsulesView';
import { ResidencesView } from './ResidencesView';
import { VoyagesView } from './VoyagesView';
import { TraditionsView } from './TraditionsView';
import { OralInterviewsView } from './OralInterviewsView';
import { safeReadJson, type DeepSearchPreset } from '../lib/deepSearch';
import { CompareRelativesView } from './CompareRelativesView';
import { ContactsView } from './ContactsView';
import { ClippingsView } from './ClippingsView';
import { MilestonesView } from './MilestonesView';
import { SearchLogView } from './SearchLogView';
import { GenerationSnapshotView } from './GenerationSnapshotView';
import { YearExplorerView } from './YearExplorerView';
import { NamesakeTrackerView } from './NamesakeTrackerView';
import { EstateLedgerView } from './EstateLedgerView';
import { PetsGalleryView } from './PetsGalleryView';
import { LandmarksView } from './LandmarksView';
import { HealthHeredogramView } from './HealthHeredogramView';
import { MigrationVoyagesTimelineView } from './MigrationVoyagesTimelineView';
import { TreeStatsDashboard } from './TreeStatsDashboard';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { compressImageFile } from '../lib/imageUtils';
import { getAuthHeaders } from '../lib/historicalDbClient';
import {
  MAX_LENGTHS,
  type ArchiveSearchLog,
  type BurialRecord,
  type CareerMilestone,
  type Citation,
  type EstateRecord,
  type FamilyContact,
  type FamilyEvent,
  type FamilyLandmark,
  type FamilyPet,
  type FamilyRecipe,
  type FamilyResidence,
  type FamilyTradition,
  type FamilyTree,
  type HealthTrait,
  type Heirloom,
  type ImmigrationVoyage,
  type Marriage,
  type MilitaryRecord,
  type NewspaperClipping,
  type OralInterview,
  type Person,
  type Photo,
  type ResearchTask,
  type Story,
  type TimeCapsule,
} from '../types';

export type TimelineSubView =
  | 'timeline'
  | 'calendar'
  | 'yearexplorer'
  | 'analytics'
  | 'map'
  | 'gallery'
  | 'stories'
  | 'heirlooms'
  | 'recipes'
  | 'cemeteries'
  | 'census'
  | 'military'
  | 'estates'
  | 'residences'
  | 'landmarks'
  | 'voyages'
  | 'traditions'
  | 'pets'
  | 'interviews'
  | 'compare'
  | 'surnames'
  | 'namesakes'
  | 'generations'
  | 'milestones'
  | 'clippings'
  | 'contacts'
  | 'searchlogs'
  | 'health'
  | 'healthheredogram'
  | 'migrationvoyages'
  | 'stats'
  | 'capsules'
  | 'events'
  | 'tasks'
  | 'trivia';

export type SubNavCategory =
  | 'all'
  | 'life'
  | 'records'
  | 'lineage'
  | 'keepsakes'
  | 'planning';

export const CATEGORY_DEFINITIONS: { id: SubNavCategory; label: string }[] = [
  { id: 'all', label: 'All Tools' },
  { id: 'life', label: 'Life & Journeys' },
  { id: 'records', label: 'Records & Proof' },
  { id: 'lineage', label: 'Lineage & Traits' },
  { id: 'keepsakes', label: 'Keepsakes & Lore' },
  { id: 'planning', label: 'Planning & Tasks' },
];

interface TimelineGalleryViewProps {
  tree?: FamilyTree;
  treeId: string;
  userId: string;
  userName: string;
  isOwner?: boolean;
  people: Person[];
  marriages: Marriage[];
  citations: Citation[];
  photos: Photo[];
  stories: Story[];
  tasks?: ResearchTask[];
  heirlooms?: Heirloom[];
  recipes?: FamilyRecipe[];
  burials?: BurialRecord[];
  militaryRecords?: MilitaryRecord[];
  events?: FamilyEvent[];
  healthTraits?: HealthTrait[];
  timeCapsules?: TimeCapsule[];
  residences?: FamilyResidence[];
  voyages?: ImmigrationVoyage[];
  traditions?: FamilyTradition[];
  interviews?: OralInterview[];
  contacts?: FamilyContact[];
  clippings?: NewspaperClipping[];
  milestones?: CareerMilestone[];
  searchLogs?: ArchiveSearchLog[];
  estates?: EstateRecord[];
  pets?: FamilyPet[];
  landmarks?: FamilyLandmark[];
  canEdit: boolean;
  initialSubView?: TimelineSubView;
  initialNavCategory?: SubNavCategory;
  initialPersonFilter?: string;
  initialShowHistorical?: boolean;
  onStateChange?: (state: {
    subView: TimelineSubView;
    navCategory: SubNavCategory;
    personFilter: string;
    showHistorical: boolean;
  }) => void;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
  onOpenDeepSearch?: (preset: DeepSearchPreset) => void;
}

const HISTORICAL_BENCHMARKS = [
  { year: 1903, title: 'First Powered Flight at Kitty Hawk', era: 'Early Century' },
  { year: 1918, title: 'End of the First World War', era: 'Early Century' },
  { year: 1929, title: 'Wall Street Crash & Great Depression Begins', era: 'Interwar Era' },
  { year: 1945, title: 'End of World War II & Post-War Reconstruction', era: 'Mid-Century' },
  { year: 1969, title: 'Apollo 11 Moon Landing', era: 'Modern Era' },
  { year: 1989, title: 'Fall of the Berlin Wall', era: 'Contemporary' },
];

export const TimelineGalleryView: React.FC<TimelineGalleryViewProps> = ({
  tree,
  treeId,
  userId,
  userName,
  isOwner = false,
  people,
  marriages,
  citations,
  photos,
  stories,
  tasks = [],
  heirlooms = [],
  recipes = [],
  burials = [],
  militaryRecords = [],
  events = [],
  healthTraits = [],
  timeCapsules = [],
  residences = [],
  voyages = [],
  traditions = [],
  interviews = [],
  contacts = [],
  clippings = [],
  milestones = [],
  searchLogs = [],
  estates = [],
  pets = [],
  landmarks = [],
  canEdit,
  initialSubView,
  initialNavCategory,
  initialPersonFilter,
  initialShowHistorical,
  onStateChange,
  onSelectPersonInTree,
  onLogActivity,
  onOpenDeepSearch,
}) => {
  const [subView, setSubView] = useState<TimelineSubView>(initialSubView || 'timeline');
  const [navCategory, setNavCategory] = useState<SubNavCategory>(initialNavCategory || 'all');
  const [personFilter, setPersonFilter] = useState<string>(initialPersonFilter || 'all');
  const [showHistorical, setShowHistorical] = useState<boolean>(initialShowHistorical ?? true);
  const lastInitialSubViewRef = useRef<TimelineSubView | undefined>(initialSubView);

  const allTabs = useMemo(() => [
    { id: 'timeline' as const, label: 'Timeline', category: 'life' as const, icon: Calendar },
    { id: 'calendar' as const, label: 'Calendar', category: 'life' as const, icon: CalendarDays },
    { id: 'yearexplorer' as const, label: 'Year Explorer', category: 'life' as const, icon: CalendarClock },
    { id: 'map' as const, label: 'Map', category: 'life' as const, icon: MapIcon },
    { id: 'migrationvoyages' as const, label: 'Migration Map', category: 'life' as const, icon: Ship },
    { id: 'voyages' as const, label: `Voyages (${voyages.length})`, category: 'life' as const, icon: Ship },
    { id: 'residences' as const, label: `Homes (${residences.length})`, category: 'life' as const, icon: Home },
    { id: 'landmarks' as const, label: `Places (${landmarks.length})`, category: 'life' as const, icon: Compass },

    { id: 'census' as const, label: 'Census Grid', category: 'records' as const, icon: Table2 },
    { id: 'military' as const, label: `Military (${militaryRecords.length})`, category: 'records' as const, icon: Medal },
    { id: 'cemeteries' as const, label: `Cemeteries (${burials.length})`, category: 'records' as const, icon: Landmark },
    { id: 'estates' as const, label: `Estates (${estates.length})`, category: 'records' as const, icon: ScrollText },
    { id: 'clippings' as const, label: `Clippings (${clippings.length})`, category: 'records' as const, icon: Newspaper },
    { id: 'searchlogs' as const, label: `Search Log (${searchLogs.length})`, category: 'records' as const, icon: SearchCheck },
    { id: 'milestones' as const, label: `Education (${milestones.length})`, category: 'records' as const, icon: GraduationCap },

    { id: 'stats' as const, label: 'Vital Stats', category: 'lineage' as const, icon: BarChart3 },
    { id: 'analytics' as const, label: 'Analytics', category: 'lineage' as const, icon: BarChart3 },
    { id: 'generations' as const, label: 'Generations', category: 'lineage' as const, icon: Layers },
    { id: 'surnames' as const, label: 'Surnames', category: 'lineage' as const, icon: BookA },
    { id: 'namesakes' as const, label: 'Namesakes', category: 'lineage' as const, icon: Award },
    { id: 'compare' as const, label: 'Compare', category: 'lineage' as const, icon: ArrowLeftRight },
    { id: 'health' as const, label: `Health (${healthTraits.length})`, category: 'lineage' as const, icon: HeartPulse },
    { id: 'healthheredogram' as const, label: 'Heredogram', category: 'lineage' as const, icon: HeartPulse },

    { id: 'gallery' as const, label: `Gallery (${photos.length})`, category: 'keepsakes' as const, icon: Camera },
    { id: 'stories' as const, label: `Chronicles (${stories.length})`, category: 'keepsakes' as const, icon: BookOpen },
    { id: 'heirlooms' as const, label: `Heirlooms (${heirlooms.length})`, category: 'keepsakes' as const, icon: Package },
    { id: 'recipes' as const, label: `Recipes (${recipes.length})`, category: 'keepsakes' as const, icon: UtensilsCrossed },
    { id: 'traditions' as const, label: `Traditions (${traditions.length})`, category: 'keepsakes' as const, icon: Sparkles },
    { id: 'pets' as const, label: `Pets (${pets.length})`, category: 'keepsakes' as const, icon: PawPrint },
    { id: 'interviews' as const, label: `Interviews (${interviews.length})`, category: 'keepsakes' as const, icon: MessageSquareQuote },
    { id: 'capsules' as const, label: `Capsules (${timeCapsules.length})`, category: 'keepsakes' as const, icon: Clock },

    { id: 'events' as const, label: `Events (${events.length})`, category: 'planning' as const, icon: CalendarCheck2 },
    { id: 'contacts' as const, label: `Contacts (${contacts.length})`, category: 'planning' as const, icon: ContactRound },
    { id: 'tasks' as const, label: `To-Do (${tasks.filter((t) => t.status === 'open').length})`, category: 'planning' as const, icon: ClipboardList },
    { id: 'trivia' as const, label: 'Trivia', category: 'planning' as const, icon: HelpCircle },
  ], [
    photos.length, stories.length, heirlooms.length, recipes.length, burials.length,
    militaryRecords.length, estates.length, residences.length, landmarks.length,
    voyages.length, traditions.length, pets.length, interviews.length,
    milestones.length, clippings.length, contacts.length, searchLogs.length,
    healthTraits.length, timeCapsules.length, events.length, tasks
  ]);

  const visibleTabs = useMemo(() => {
    if (navCategory === 'all') return allTabs;
    return allTabs.filter((t) => t.category === navCategory);
  }, [allTabs, navCategory]);

  useEffect(() => {
    if (initialSubView && initialSubView !== lastInitialSubViewRef.current) {
      lastInitialSubViewRef.current = initialSubView;
      setSubView(initialSubView);
      const match = allTabs.find((t) => t.id === initialSubView);
      if (match && navCategory !== 'all' && match.category !== navCategory) {
        setNavCategory(match.category);
      }
    }
  }, [initialSubView, allTabs, navCategory]);

  useEffect(() => {
    onStateChange?.({ subView, navCategory, personFilter, showHistorical });
  }, [subView, navCategory, personFilter, showHistorical, onStateChange]);

  // Photo Upload Modal state
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [photoTitle, setPhotoTitle] = useState('');
  const [photoCaption, setPhotoCaption] = useState('');
  const [photoDate, setPhotoDate] = useState('');
  const [photoLocation, setPhotoLocation] = useState('');
  const [photoTags, setPhotoTags] = useState('');
  const [photoTaggedPeople, setPhotoTaggedPeople] = useState<string[]>([]);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [activeLightboxPhoto, setActiveLightboxPhoto] = useState<Photo | null>(null);
  const photoFileInputRef = useRef<HTMLInputElement | null>(null);

  // Story Writer Modal state
  const [showStoryModal, setShowStoryModal] = useState(false);
  const [storyTitle, setStoryTitle] = useState('');
  const [storyYear, setStoryYear] = useState('1945');
  const [storyEra, setStoryEra] = useState('Mid-Century');
  const [storyLocation, setStoryLocation] = useState('');
  const [storySummary, setStorySummary] = useState('');
  const [storyContent, setStoryContent] = useState('');
  const [storyPeople, setStoryPeople] = useState<string[]>([]);
  const [savingStory, setSavingStory] = useState(false);
  const [draftingAiStory, setDraftingAiStory] = useState(false);
  const [storyError, setStoryError] = useState<string | null>(null);
  const [confirmDeleteStoryId, setConfirmDeleteStoryId] = useState<string | null>(null);
  const [deletingStoryId, setDeletingStoryId] = useState<string | null>(null);

  useEffect(() => {
    if (!showPhotoModal && !showStoryModal && !activeLightboxPhoto) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowPhotoModal(false);
        setShowStoryModal(false);
        setActiveLightboxPhoto(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showPhotoModal, showStoryModal, activeLightboxPhoto]);

  const getPersonName = (id: string) => {
    const p = people.find((item) => item.id === id);
    return p ? `${p.firstName} ${p.lastName}`.trim() : 'Relative';
  };

  // Build unified chronological timeline
  const timelineItems = useMemo(() => {
    interface TEvent {
      id: string;
      year: number;
      dateLabel: string;
      kind: 'birth' | 'marriage' | 'death' | 'story' | 'history';
      title: string;
      subtitle: string;
      location?: string;
      personId?: string;
      coverUrl?: string;
    }

    const events: TEvent[] = [];

    people.forEach((p) => {
      if (personFilter !== 'all' && p.id !== personFilter) return;
      const bYear = parseInt(p.birthDate?.slice(0, 4) || '', 10);
      if (!Number.isNaN(bYear)) {
        events.push({
          id: `b_${p.id}`,
          year: bYear,
          dateLabel: p.birthDate || String(bYear),
          kind: 'birth',
          title: `Birth of ${p.firstName} ${p.lastName}`,
          subtitle: p.occupation ? `Later worked as ${p.occupation}` : 'Family lineage milestone',
          location: p.birthPlace,
          personId: p.id,
        });
      }
      if (!p.isLiving) {
        const dYear = parseInt(p.deathDate?.slice(0, 4) || '', 10);
        if (!Number.isNaN(dYear)) {
          events.push({
            id: `d_${p.id}`,
            year: dYear,
            dateLabel: p.deathDate || String(dYear),
            kind: 'death',
            title: `Passing of ${p.firstName} ${p.lastName}`,
            subtitle: 'End of recorded life span',
            location: p.deathPlace,
            personId: p.id,
          });
        }
      }
    });

    marriages.forEach((m) => {
      if (personFilter !== 'all' && m.spouseAId !== personFilter && m.spouseBId !== personFilter) {
        return;
      }
      const mYear = parseInt(m.marriageDate?.slice(0, 4) || '', 10);
      if (!Number.isNaN(mYear)) {
        events.push({
          id: `m_${m.id}`,
          year: mYear,
          dateLabel: m.marriageDate || String(mYear),
          kind: 'marriage',
          title: `Marriage of ${getPersonName(m.spouseAId)} & ${getPersonName(m.spouseBId)}`,
          subtitle: m.notes || `Union status: ${m.status}`,
          location: m.marriagePlace,
          personId: m.spouseAId,
        });
      }
    });

    stories.forEach((s) => {
      if (personFilter !== 'all' && !s.linkedPersonIds.includes(personFilter)) return;
      events.push({
        id: `s_${s.id}`,
        year: s.year,
        dateLabel: String(s.year),
        kind: 'story',
        title: s.title,
        subtitle: s.summary || s.content.slice(0, 160),
        location: s.location,
        coverUrl: s.coverPhotoUrl,
      });
    });

    if (showHistorical && personFilter === 'all') {
      HISTORICAL_BENCHMARKS.forEach((h, idx) => {
        events.push({
          id: `hist_${idx}`,
          year: h.year,
          dateLabel: String(h.year),
          kind: 'history',
          title: h.title,
          subtitle: `${h.era} · Historical context benchmark`,
        });
      });
    }

    return events.sort((a, b) => a.year - b.year);
  }, [people, marriages, stories, personFilter, showHistorical]);

  const filteredPhotos = useMemo(() => {
    if (personFilter === 'all') return photos;
    return photos.filter((ph) => ph.taggedPersonIds.includes(personFilter));
  }, [photos, personFilter]);

  const handleUploadPhotoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || uploadingPhoto) return;
    if (!photoFile) {
      setPhotoError('Please choose an image file first.');
      return;
    }
    if (!photoTitle.trim()) {
      setPhotoError('Please enter a title for the photo.');
      return;
    }
    setUploadingPhoto(true);
    setPhotoError(null);
    let imageData = '';
    try {
      imageData = await compressImageFile(photoFile, 900, 0.78);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Could not process the selected image.');
      setUploadingPhoto(false);
      return;
    }

    try {
      const photoId = `ph_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
      const parsedTags = photoTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 15);

      await setDoc(doc(db, 'trees', treeId, 'photos', photoId), {
        id: photoId,
        treeId,
        title: photoTitle.trim().slice(0, 140),
        caption: photoCaption.trim().slice(0, MAX_LENGTHS.caption),
        dateTaken: photoDate.trim().slice(0, MAX_LENGTHS.date),
        location: photoLocation.trim().slice(0, MAX_LENGTHS.place),
        imageData,
        taggedPersonIds: photoTaggedPeople.slice(0, 20),
        tags: parsedTags,
        uploadedBy: userId,
        createdAt: serverTimestamp(),
      });

      setShowPhotoModal(false);
      setPhotoTitle('');
      setPhotoCaption('');
      setPhotoDate('');
      setPhotoLocation('');
      setPhotoTags('');
      setPhotoTaggedPeople([]);
      setPhotoFile(null);
      setPhotoError(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/photos`);
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleToggleTagOnLightbox = async (photo: Photo, personId: string) => {
    if (!canEdit) return;
    const exists = photo.taggedPersonIds.includes(personId);
    const next = exists
      ? photo.taggedPersonIds.filter((id) => id !== personId)
      : [...photo.taggedPersonIds, personId].slice(0, 20);
    try {
      await updateDoc(doc(db, 'trees', treeId, 'photos', photo.id), {
        taggedPersonIds: next,
      });
      setActiveLightboxPhoto({ ...photo, taggedPersonIds: next });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/photos/${photo.id}`);
    }
  };

  const handleDraftStoryWithAi = async () => {
    if (draftingAiStory) return;
    setDraftingAiStory(true);
    setStoryError(null);
    try {
      const linkedFacts = people
        .filter((p) => storyPeople.includes(p.id))
        .map(
          (p) =>
            `${p.firstName} ${p.lastName} (b. ${p.birthDate || '?'} in ${p.birthPlace || '?'}, occupation: ${
              p.occupation || 'unknown'
            }). ${p.bio || ''}`
        )
        .join('\n');

      const res = await fetch('/api/ai/draft-story', {
        method: 'POST',
        headers: await getAuthHeaders(true),
        body: JSON.stringify({
          title: storyTitle || 'Family Milestone',
          year: storyYear,
          location: storyLocation,
          peopleFacts: linkedFacts || 'General family chronicle milestone.',
        }),
      });
      const data = await safeReadJson<{ draft?: string; error?: string }>(
        res,
        'Could not draft chronicle from linked facts. Please try again.'
      );
      if (res.ok && data.draft) {
        setStoryContent(data.draft);
      } else {
        setStoryError(data.error || 'Could not draft chronicle from linked facts. Please try again.');
      }
    } catch (err) {
      setStoryError(err instanceof Error ? err.message : 'Network error drafting chronicle.');
    } finally {
      setDraftingAiStory(false);
    }
  };

  const handleDeleteStory = async (storyId: string) => {
    if (!canEdit || deletingStoryId) return;
    setDeletingStoryId(storyId);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'stories', storyId));
      setConfirmDeleteStoryId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/stories/${storyId}`);
    } finally {
      setDeletingStoryId(null);
    }
  };

  const handleSaveStory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !storyTitle.trim() || !storyContent.trim()) return;
    setSavingStory(true);
    try {
      const storyId = `st_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
      const parsedYear = Math.max(1000, Math.min(2100, parseInt(storyYear, 10) || 1950));
      await setDoc(doc(db, 'trees', treeId, 'stories', storyId), {
        id: storyId,
        treeId,
        title: storyTitle.trim().slice(0, MAX_LENGTHS.storyTitle),
        era: storyEra.trim().slice(0, 60),
        year: parsedYear,
        location: storyLocation.trim().slice(0, MAX_LENGTHS.place),
        summary: storySummary.trim().slice(0, 400),
        content: storyContent.trim().slice(0, MAX_LENGTHS.storyContent),
        coverPhotoUrl: '',
        linkedPersonIds: storyPeople.slice(0, 20),
        authorId: userId,
        authorName: userName || 'Family Historian',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setShowStoryModal(false);
      setStoryTitle('');
      setStorySummary('');
      setStoryContent('');
      setStoryPeople([]);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/stories`);
    } finally {
      setSavingStory(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Sub-navigation & Filters */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-3.5 sm:p-4 space-y-3">
        {/* Category Pills & Contextual Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 dark:border-zinc-800/80 pb-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 mr-1 select-none">
              Category:
            </span>
            {CATEGORY_DEFINITIONS.map((cat) => {
              const count = cat.id === 'all'
                ? allTabs.length
                : allTabs.filter((t) => t.category === cat.id).length;
              const isSelected = navCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setNavCategory(cat.id);
                    if (cat.id !== 'all') {
                      const tabsInCat = allTabs.filter((t) => t.category === cat.id);
                      if (!tabsInCat.some((t) => t.id === subView) && tabsInCat[0]) {
                        setSubView(tabsInCat[0].id);
                      }
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-900 text-white dark:bg-emerald-700 shadow-xs'
                      : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800/90 dark:text-zinc-300 dark:hover:bg-zinc-700'
                  }`}
                >
                  <span>{cat.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
                      isSelected
                        ? 'bg-emerald-800 text-emerald-100 dark:bg-emerald-600 dark:text-white'
                        : 'bg-zinc-200 text-zinc-600 dark:bg-zinc-700 dark:text-zinc-300'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {(subView === 'timeline' || subView === 'gallery' || subView === 'stories') && (
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={personFilter}
                onChange={(e) => setPersonFilter(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200"
              >
                <option value="all">All Family Members</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.firstName} {p.lastName}
                  </option>
                ))}
              </select>

              {subView === 'timeline' && (
                <label className="inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showHistorical}
                    onChange={(e) => setShowHistorical(e.target.checked)}
                    className="rounded border-zinc-300 text-emerald-900"
                  />
                  Show world history benchmarks
                </label>
              )}

              {subView === 'gallery' && canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    setPhotoError(null);
                    setShowPhotoModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload Photo
                </button>
              )}

              {subView === 'stories' && canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    setStoryError(null);
                    setShowStoryModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Write Chronicle
                </button>
              )}
            </div>
          )}
        </div>

        {/* Sub-view Navigation Tabs */}
        <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 overflow-x-auto max-w-full">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const isTabActive = subView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubView(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isTabActive
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* CALENDAR VIEW */}
      {subView === 'calendar' && (
        <CalendarView
          treeTitle={tree?.title}
          people={people}
          marriages={marriages}
          plannedEvents={events}
          onSelectPersonInTree={onSelectPersonInTree}
        />
      )}

      {/* ANALYTICS VIEW */}
      {subView === 'analytics' && (
        <AnalyticsView
          people={people}
          marriages={marriages}
          citations={citations}
        />
      )}

      {/* MIGRATION MAP VIEW */}
      {subView === 'map' && (
        <MigrationMapView
          people={people}
          marriages={marriages}
          onSelectPersonInTree={onSelectPersonInTree}
        />
      )}

      {/* HEIRLOOM & ARTIFACT VAULT */}
      {subView === 'heirlooms' && (
        <HeirloomVaultView
          treeTitle={tree?.title}
          treeId={treeId}
          userId={userId}
          userName={userName}
          people={people}
          heirlooms={heirlooms}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
        />
      )}

      {/* FAMILY RECIPE BOOK */}
      {subView === 'recipes' && tree && (
        <RecipeBookView
          tree={tree}
          userId={userId}
          people={people}
          recipes={recipes}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
        />
      )}

      {/* CEMETERY & BURIAL TRACKER */}
      {subView === 'cemeteries' && (
        <CemeteryTrackerView
          treeId={treeId}
          userId={userId}
          people={people}
          burials={burials}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
          onOpenDeepSearch={onOpenDeepSearch}
        />
      )}

      {/* CENSUS & RESIDENCY GRID */}
      {subView === 'census' && (
        <CensusGridView
          people={people}
          citations={citations}
          onSelectPersonInTree={onSelectPersonInTree}
        />
      )}

      {/* MILITARY & SERVICE ARCHIVE */}
      {subView === 'military' && (
        <MilitaryArchiveView
          treeTitle={tree?.title}
          treeId={treeId}
          userId={userId}
          people={people}
          militaryRecords={militaryRecords}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
          onOpenDeepSearch={onOpenDeepSearch}
        />
      )}

      {/* FAMILY REUNION & EVENT PLANNER */}
      {subView === 'events' && (
        <ReunionPlannerView
          treeId={treeId}
          userId={userId}
          userName={userName}
          events={events}
          canEdit={canEdit}
          onLogActivity={onLogActivity}
        />
      )}

      {/* FAMILY HOMES & RESIDENCES */}
      {subView === 'residences' && (
        <ResidencesView
          treeId={treeId}
          userId={userId}
          people={people}
          residences={residences}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
        />
      )}

      {/* IMMIGRATION & VOYAGE LOG */}
      {subView === 'voyages' && (
        <VoyagesView
          treeId={treeId}
          userId={userId}
          people={people}
          voyages={voyages}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
          onOpenDeepSearch={onOpenDeepSearch}
        />
      )}

      {/* FAMILY TRADITIONS & SAYINGS */}
      {subView === 'traditions' && (
        <TraditionsView
          treeId={treeId}
          userId={userId}
          people={people}
          traditions={traditions}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
        />
      )}

      {/* ORAL HISTORY INTERVIEW GUIDE */}
      {subView === 'interviews' && (
        <OralInterviewsView
          treeId={treeId}
          userId={userId}
          userName={userName}
          people={people}
          interviews={interviews}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
        />
      )}

      {/* SIDE-BY-SIDE RELATIVE COMPARISON */}
      {subView === 'compare' && (
        <CompareRelativesView
          people={people}
          marriages={marriages}
          citations={citations}
          onSelectPersonInTree={onSelectPersonInTree}
        />
      )}

      {/* SURNAME & NAME ORIGIN DIRECTORY */}
      {subView === 'surnames' && (
        <SurnameDirectoryView
          people={people}
          onSelectPersonInTree={onSelectPersonInTree}
          onOpenDeepSearch={onOpenDeepSearch}
        />
      )}

      {/* GENERATION SNAPSHOT VIEW */}
      {subView === 'generations' && (
        <GenerationSnapshotView
          people={people}
          citations={citations}
          photos={photos}
          onSelectPersonInTree={onSelectPersonInTree}
        />
      )}

      {/* EDUCATION & CAREER LOG */}
      {subView === 'milestones' && (
        <MilestonesView
          treeId={treeId}
          userId={userId}
          people={people}
          milestones={milestones}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
        />
      )}

      {/* NEWSPAPER CLIPPINGS & OBITUARIES */}
      {subView === 'clippings' && (
        <ClippingsView
          treeId={treeId}
          userId={userId}
          people={people}
          clippings={clippings}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
          onOpenDeepSearch={onOpenDeepSearch}
        />
      )}

      {/* FAMILY CONTACT BOOK */}
      {subView === 'contacts' && (
        <ContactsView
          treeId={treeId}
          treeTitle={tree?.title}
          userId={userId}
          people={people}
          contacts={contacts}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
        />
      )}

      {/* ARCHIVE SEARCH LOG */}
      {subView === 'searchlogs' && (
        <SearchLogView
          treeId={treeId}
          userId={userId}
          people={people}
          searchLogs={searchLogs}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
          onOpenDeepSearch={onOpenDeepSearch}
        />
      )}

      {/* WHAT AGE WERE THEY YEAR EXPLORER */}
      {subView === 'yearexplorer' && (
        <YearExplorerView
          people={people}
          marriages={marriages}
          onSelectPersonInTree={onSelectPersonInTree}
        />
      )}

      {/* FIRST-NAME & NAMESAKE TRACKER */}
      {subView === 'namesakes' && (
        <NamesakeTrackerView
          people={people}
          onSelectPersonInTree={onSelectPersonInTree}
        />
      )}

      {/* WILLS, DEEDS & ESTATE LEDGER */}
      {subView === 'estates' && (
        <EstateLedgerView
          treeId={treeId}
          userId={userId}
          people={people}
          estates={estates}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
          onOpenDeepSearch={onOpenDeepSearch}
        />
      )}

      {/* FAMILY PETS & COMPANIONS */}
      {subView === 'pets' && (
        <PetsGalleryView
          treeId={treeId}
          userId={userId}
          people={people}
          pets={pets}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
        />
      )}

      {/* MEANINGFUL PLACES DIRECTORY */}
      {subView === 'landmarks' && (
        <LandmarksView
          treeId={treeId}
          userId={userId}
          people={people}
          landmarks={landmarks}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
        />
      )}

      {/* FAMILY HEALTH & TRAITS LOG */}
      {subView === 'health' && (
        <HealthTraitsView
          treeId={treeId}
          userId={userId}
          people={people}
          healthTraits={healthTraits}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
        />
      )}

      {/* HEALTH HEREDOGRAM VIEW */}
      {subView === 'healthheredogram' && (
        <HealthHeredogramView
          people={people}
          healthTraits={healthTraits}
          onSelectPersonInTree={onSelectPersonInTree}
        />
      )}

      {/* MIGRATION VOYAGES TIMELINE VIEW */}
      {subView === 'migrationvoyages' && (
        <MigrationVoyagesTimelineView
          people={people}
          voyages={voyages}
          onSelectPersonInTree={onSelectPersonInTree}
        />
      )}

      {/* VITAL STATS DASHBOARD */}
      {subView === 'stats' && (
        <TreeStatsDashboard
          people={people}
          marriages={marriages}
          citations={citations}
          onSelectPersonInTree={onSelectPersonInTree}
        />
      )}

      {/* FUTURE TIME CAPSULE LETTERS */}
      {subView === 'capsules' && (
        <TimeCapsulesView
          treeId={treeId}
          userId={userId}
          userName={userName}
          isOwner={isOwner}
          people={people}
          timeCapsules={timeCapsules}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
        />
      )}

      {/* GLOBAL RESEARCH TO-DO BOARD */}
      {subView === 'tasks' && (
        <GlobalTasksView
          treeId={treeId}
          userId={userId}
          userName={userName}
          people={people}
          tasks={tasks}
          citations={citations}
          canEdit={canEdit}
          onSelectPersonInTree={onSelectPersonInTree}
          onLogActivity={onLogActivity}
          onOpenDeepSearch={onOpenDeepSearch}
        />
      )}

      {/* FAMILY TRIVIA & DISCOVERY GAME */}
      {subView === 'trivia' && (
        <FamilyTriviaView
          people={people}
          marriages={marriages}
          stories={stories}
          onSelectPersonInTree={onSelectPersonInTree}
        />
      )}

      {/* TIMELINE VIEW */}
      {subView === 'timeline' && (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-6 md:p-8">
          <div className="max-w-3xl mx-auto">
            {timelineItems.length === 0 ? (
              <p className="text-sm text-zinc-500 dark:text-zinc-400 text-center py-12">
                Add birth dates, marriage dates, or family stories to populate the chronological timeline.
              </p>
            ) : (
              <div className="relative pl-8 border-l border-zinc-200 dark:border-zinc-800 space-y-7">
                {timelineItems.map((item) => (
                  <div key={item.id} className="relative">
                    <div
                      className={`absolute -left-[37px] top-1.5 w-2.5 h-2.5 rounded-full border-2 border-white dark:border-[#121821] ${
                        item.kind === 'history'
                          ? 'bg-amber-600'
                          : item.kind === 'story'
                          ? 'bg-emerald-700 dark:bg-emerald-400'
                          : 'bg-zinc-900 dark:bg-zinc-200'
                      }`}
                    />
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-xs font-mono tabular-nums font-medium text-zinc-500 dark:text-zinc-400">
                        {item.dateLabel} ·{' '}
                        {item.kind === 'history'
                          ? 'Historical Context'
                          : item.kind === 'story'
                          ? 'Family Chronicle'
                          : item.kind === 'marriage'
                          ? 'Marriage'
                          : item.kind === 'birth'
                          ? 'Birth'
                          : 'Passing'}
                      </span>
                      {item.location && (
                        <span className="inline-flex items-center gap-1 text-xs text-zinc-500 dark:text-zinc-400">
                          <MapPin className="w-3 h-3" />
                          {item.location}
                        </span>
                      )}
                    </div>

                    <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100 mt-1">
                      {item.title}
                    </h3>
                    <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1 leading-relaxed">
                      {item.subtitle}
                    </p>

                    {item.coverUrl && (
                      <img
                        src={item.coverUrl}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="mt-3 w-full max-w-md h-44 object-cover rounded-lg border border-zinc-200 dark:border-zinc-800"
                      />
                    )}

                    {item.personId && (
                      <button
                        type="button"
                        onClick={() => onSelectPersonInTree(item.personId!)}
                        className="mt-2 text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        Inspect relative in tree →
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* GALLERY VIEW */}
      {subView === 'gallery' && (
        <div>
          {filteredPhotos.length === 0 ? (
            <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center">
              <Camera className="w-9 h-9 text-zinc-400 mx-auto mb-3" />
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                No archival photos match this filter yet.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredPhotos.map((ph) => (
                <div
                  key={ph.id}
                  onClick={() => setActiveLightboxPhoto(ph)}
                  className="group border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] overflow-hidden cursor-pointer hover:border-zinc-400 dark:hover:border-zinc-600 transition-colors"
                >
                  <div className="aspect-[4/3] overflow-hidden bg-zinc-100 dark:bg-zinc-900">
                    <img
                      src={ph.imageData}
                      alt={ph.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                    />
                  </div>
                  <div className="p-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {ph.title}
                      </h3>
                      {ph.dateTaken && (
                        <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 shrink-0">
                          {ph.dateTaken}
                        </span>
                      )}
                    </div>
                    {ph.caption && (
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2">
                        {ph.caption}
                      </p>
                    )}
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 pt-1">
                      Tagged:{' '}
                      {ph.taggedPersonIds.length > 0
                        ? ph.taggedPersonIds.map(getPersonName).join(', ')
                        : 'Untagged'}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* FAMILY STORIES VIEW */}
      {subView === 'stories' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {stories.length === 0 ? (
            <div className="lg:col-span-2 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center">
              <BookOpen className="w-9 h-9 text-zinc-400 mx-auto mb-3" />
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                No family chronicles written yet. Click "Write Chronicle" to preserve oral histories and family stories.
              </p>
            </div>
          ) : (
            stories.map((st) => (
              <article
                key={st.id}
                className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] overflow-hidden flex flex-col"
              >
                {st.coverPhotoUrl && (
                  <img
                    src={st.coverPhotoUrl}
                    alt={st.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-52 object-cover border-b border-zinc-200 dark:border-zinc-800"
                  />
                )}
                <div className="p-6 flex-1 flex flex-col justify-between space-y-4">
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                      <span className="font-mono tabular-nums">
                        {st.year} · {st.era || 'Family Chronicle'}
                        {st.location ? ` · ${st.location}` : ''}
                      </span>
                      {canEdit && (
                        confirmDeleteStoryId === st.id ? (
                          <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-md px-2 py-0.5">
                            <span className="text-[11px] text-red-700 dark:text-red-300">Remove?</span>
                            <button
                              type="button"
                              disabled={deletingStoryId === st.id}
                              onClick={() => handleDeleteStory(st.id)}
                              className="px-1.5 py-0.5 text-[11px] font-semibold rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                            >
                              {deletingStoryId === st.id ? '...' : 'Yes'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteStoryId(null)}
                              className="px-1.5 py-0.5 text-[11px] rounded text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteStoryId(st.id)}
                            aria-label="Delete chronicle"
                            className="text-zinc-400 hover:text-red-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )
                      )}
                    </div>
                    <h3 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 mt-1.5">
                      {st.title}
                    </h3>
                    <p className="text-sm text-zinc-700 dark:text-zinc-300 mt-3 leading-relaxed whitespace-pre-line">
                      {st.content}
                    </p>
                  </div>

                  {st.linkedPersonIds.length > 0 && (
                    <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                      <span>Featured relatives:</span>
                      {st.linkedPersonIds.map((pid) => (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => onSelectPersonInTree(pid)}
                          className="font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          {getPersonName(pid)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            ))
          )}
        </div>
      )}

      {/* Photo Lightbox & Tagging Modal */}
      {activeLightboxPhoto && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="max-w-3xl w-full bg-white dark:bg-[#121821] rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  {activeLightboxPhoto.title}
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {[activeLightboxPhoto.dateTaken, activeLightboxPhoto.location].filter(Boolean).join(' · ') ||
                    'Archival Photograph'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveLightboxPhoto(null)}
                className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              <img
                src={activeLightboxPhoto.imageData}
                alt={activeLightboxPhoto.title}
                referrerPolicy="no-referrer"
                className="w-full max-h-[420px] object-contain rounded-lg bg-zinc-100 dark:bg-zinc-900"
              />
              {activeLightboxPhoto.caption && (
                <p className="text-sm text-zinc-700 dark:text-zinc-300">
                  {activeLightboxPhoto.caption}
                </p>
              )}
              <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800">
                <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-2">
                  <Tag className="w-3.5 h-3.5" />
                  <span>Click to Tag or Untag Family Members</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {people.map((p) => {
                    const tagged = activeLightboxPhoto.taggedPersonIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => handleToggleTagOnLightbox(activeLightboxPhoto, p.id)}
                        className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                          tagged
                            ? 'bg-emerald-900 text-white border-emerald-900 dark:bg-emerald-600 dark:border-emerald-600'
                            : 'bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700'
                        }`}
                      >
                        {p.firstName} {p.lastName}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Upload Photo Modal */}
      {showPhotoModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleUploadPhotoSubmit}
            className="max-w-lg w-full bg-white dark:bg-[#121821] rounded-xl border border-zinc-200 dark:border-zinc-800 p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Upload & Tag Archival Photo
              </h3>
              <button type="button" onClick={() => setShowPhotoModal(false)} className="cursor-pointer">
                <X className="w-4 h-4 text-zinc-500" />
              </button>
            </div>
            {photoError && (
              <div className="px-3 py-2 text-xs rounded-lg bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900">
                {photoError}
              </div>
            )}
            <div className="flex items-center justify-between gap-3 p-3 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900/50">
              <span className="text-xs text-zinc-600 dark:text-zinc-300 truncate">
                {photoFile ? photoFile.name : 'No image selected yet'}
              </span>
              <input
                ref={photoFileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  setPhotoFile(e.target.files?.[0] || null);
                  setPhotoError(null);
                }}
              />
              <button
                type="button"
                onClick={() => photoFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                {photoFile ? 'Change Image' : 'Choose Image'}
              </button>
            </div>
            <input
              type="text"
              required
              value={photoTitle}
              onChange={(e) => setPhotoTitle(e.target.value)}
              placeholder="Photo title *"
              className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                value={photoDate}
                onChange={(e) => setPhotoDate(e.target.value)}
                placeholder="Year or Date (e.g. 1948)"
                className="px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <input
                type="text"
                value={photoLocation}
                onChange={(e) => setPhotoLocation(e.target.value)}
                placeholder="Location"
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
            </div>
            <input
              type="text"
              value={photoCaption}
              onChange={(e) => setPhotoCaption(e.target.value)}
              placeholder="Caption or story behind this photograph..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <div>
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                Tag Family Members
              </p>
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {people.map((p) => {
                  const selected = photoTaggedPeople.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setPhotoTaggedPeople((prev) =>
                          prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                        )
                      }
                      className={`px-2 py-1 text-xs rounded border cursor-pointer ${
                        selected
                          ? 'bg-emerald-900 text-white border-emerald-900 dark:bg-emerald-600'
                          : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
                      }`}
                    >
                      {p.firstName} {p.lastName}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPhotoModal(false)}
                className="px-4 py-2 text-xs font-medium text-zinc-600 dark:text-zinc-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={uploadingPhoto}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
              >
                {uploadingPhoto && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save Photo
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Write Family Story Modal */}
      {showStoryModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveStory}
            className="max-w-xl w-full bg-white dark:bg-[#121821] rounded-xl border border-zinc-200 dark:border-zinc-800 p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Compose Family Chronicle
              </h3>
              <button type="button" onClick={() => setShowStoryModal(false)} className="cursor-pointer">
                <X className="w-4 h-4 text-zinc-500" />
              </button>
            </div>
            {storyError && (
              <div className="px-3 py-2 text-xs rounded-lg bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900">
                {storyError}
              </div>
            )}
            <input
              type="text"
              required
              value={storyTitle}
              onChange={(e) => setStoryTitle(e.target.value)}
              placeholder="Story title *"
              className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <div className="grid grid-cols-3 gap-3">
              <input
                type="number"
                required
                min={1000}
                max={2100}
                value={storyYear}
                onChange={(e) => setStoryYear(e.target.value)}
                placeholder="Year"
                className="px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <input
                type="text"
                value={storyEra}
                onChange={(e) => setStoryEra(e.target.value)}
                placeholder="Era (e.g. Post-War)"
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <input
                type="text"
                value={storyLocation}
                onChange={(e) => setStoryLocation(e.target.value)}
                placeholder="Location"
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
            </div>
            <div>
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                Link Relatives Featured in Story
              </p>
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                {people.map((p) => {
                  const selected = storyPeople.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setStoryPeople((prev) =>
                          prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                        )
                      }
                      className={`px-2 py-1 text-xs rounded border cursor-pointer ${
                        selected
                          ? 'bg-emerald-900 text-white border-emerald-900 dark:bg-emerald-600'
                          : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
                      }`}
                    >
                      {p.firstName} {p.lastName}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Chronicle Narrative *
              </label>
              <button
                type="button"
                disabled={draftingAiStory}
                onClick={handleDraftStoryWithAi}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                {draftingAiStory ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400" />
                )}
                Draft from Linked Facts
              </button>
            </div>
            <textarea
              rows={6}
              required
              value={storyContent}
              onChange={(e) => setStoryContent(e.target.value)}
              placeholder="Write the family story or click 'Draft from Linked Facts'..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 leading-relaxed"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowStoryModal(false)}
                className="px-4 py-2 text-xs font-medium text-zinc-600 dark:text-zinc-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingStory}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
              >
                {savingStory && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Publish Chronicle
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
