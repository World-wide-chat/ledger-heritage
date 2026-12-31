export const MAX_LENGTHS = {
  title: 120,
  description: 500,
  firstName: 80,
  lastName: 80,
  maidenName: 80,
  date: 40,
  place: 140,
  occupation: 120,
  bio: 4000,
  url: 500,
  notes: 1000,
  caption: 600,
  storyTitle: 160,
  storyContent: 12000,
  citationTitle: 200,
  repository: 160,
  recordType: 80,
  chatText: 2000,
  taskTitle: 180,
  taskNotes: 1000,
  audioTitle: 140,
  transcript: 6000,
  heirloomTitle: 140,
  caretaker: 120,
  commentText: 1500,
  activitySummary: 300,
  dnaMatchName: 120,
  recipeTitle: 140,
  recipeText: 6000,
  cemeteryName: 160,
  inscription: 1200,
  conflict: 100,
  branch: 100,
  eventTitle: 140,
  traitTitle: 140,
  traitDetails: 1500,
  capsuleTitle: 140,
  capsuleMessage: 8000,
  recipientName: 120,
  residenceLabel: 140,
  residenceAddress: 200,
  residenceYears: 60,
  residenceNotes: 1500,
  voyageTitle: 140,
  shipOrRoute: 140,
  manifestNotes: 2000,
  traditionTitle: 140,
  traditionStory: 3000,
  occasion: 100,
  question: 300,
  interviewAnswer: 4000,
  phone: 40,
  email: 160,
  mailingAddress: 240,
  clippingTitle: 160,
  publication: 140,
  transcriptLong: 6000,
  institution: 160,
  yearRange: 60,
  searchQuery: 240,
  valueNote: 120,
  petName: 80,
  petBreed: 80,
  petStory: 2000,
  landmarkName: 140,
  landmarkStory: 2500,
  archiveFullName: 160,
  archiveEventDate: 60,
  archiveLocation: 160,
  archiveCollectionTitle: 200,
  archiveRepository: 160,
  archiveReferenceCode: 120,
  archiveSourceUrl: 500,
  archiveTranscript: 6000,
} as const;

export type Gender = 'male' | 'female' | 'other' | 'unknown';
export type MarriageStatus = 'married' | 'divorced' | 'widowed' | 'annulled';
export type CitationConfidence = 'primary' | 'secondary' | 'unverified';
export type HintStatus = 'pending' | 'accepted' | 'dismissed';
export type TreeRole = 'owner' | 'editor' | 'viewer';

export type MembershipTier = 'free' | 'premium' | 'family';
export type MembershipStatus = 'free' | 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete';
export type BillingInterval = 'none' | 'month' | 'year';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoUrl?: string;
  bio?: string;
  researchFocus?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FamilyTree {
  id: string;
  title: string;
  description?: string;
  ownerId: string;
  rootPersonId?: string;
  memberIds: string[];
  editorIds: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TreeMember {
  uid: string;
  displayName: string;
  role: TreeRole;
  inviteCode?: string;
  joinedAt?: unknown;
}

export interface TreeInvite {
  code: string;
  treeId: string;
  treeTitle: string;
  role: 'editor' | 'viewer';
  active: boolean;
  createdBy: string;
  createdAt?: unknown;
}

export interface Person {
  id: string;
  treeId: string;
  firstName: string;
  lastName: string;
  maidenName?: string;
  gender: Gender;
  isLiving: boolean;
  birthDate?: string;
  birthPlace?: string;
  deathDate?: string;
  deathPlace?: string;
  occupation?: string;
  bio?: string;
  avatarUrl?: string;
  avatarPhotoId?: string;
  parentIds: string[];
  spouseIds: string[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Marriage {
  id: string;
  treeId: string;
  spouseAId: string;
  spouseBId: string;
  marriageDate?: string;
  marriagePlace?: string;
  status: MarriageStatus;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Photo {
  id: string;
  treeId: string;
  title: string;
  caption?: string;
  dateTaken?: string;
  location?: string;
  imageData: string;
  taggedPersonIds: string[];
  tags: string[];
  uploadedBy: string;
  createdAt?: unknown;
}

export interface Citation {
  id: string;
  treeId: string;
  personId: string;
  title: string;
  repository?: string;
  recordType?: string;
  url?: string;
  confidence: CitationConfidence;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface Story {
  id: string;
  treeId: string;
  title: string;
  era?: string;
  year: number;
  location?: string;
  summary?: string;
  content: string;
  coverPhotoUrl?: string;
  linkedPersonIds: string[];
  authorId: string;
  authorName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Hint {
  id: string;
  treeId: string;
  personId: string;
  candidateName: string;
  birthDate?: string;
  birthPlace?: string;
  deathDate?: string;
  deathPlace?: string;
  sourceTitle: string;
  sourceUrl?: string;
  recordType?: string;
  summary?: string;
  status: HintStatus;
  createdBy: string;
  createdAt?: unknown;
}

export interface DnaProfile {
  id: string;
  ownerId: string;
  ownerName: string;
  kitLabel: string;
  provider?: string;
  snpCount: number;
  haplogroupMtdna?: string;
  haplogroupYdna?: string;
  topRegion?: string;
  ethnicityBreakdown: Record<string, number>;
  signatureVector: number[];
  discoverable: boolean;
  createdAt?: unknown;
}

export interface DnaChat {
  id: string;
  participantIds: string[];
  participantNames: Record<string, string>;
  sharedCm: number;
  predictedRelation: string;
  lastMessage?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DnaChatMessage {
  id: string;
  chatId: string;
  senderId: string;
  senderName: string;
  text: string;
  createdAt?: unknown;
}

export interface WebRecordCandidate {
  candidateName: string;
  birthDate: string;
  birthPlace: string;
  deathDate: string;
  deathPlace: string;
  occupation: string;
  spouseName: string;
  parentNames: string;
  summary: string;
  sourceTitle: string;
  sourceUrl: string;
  recordType: string;
  confidence: CitationConfidence;
}

export type TaskPriority = 'low' | 'medium' | 'high';
export type TaskStatus = 'open' | 'done';

export interface ResearchTask {
  id: string;
  treeId: string;
  personId: string;
  title: string;
  notes?: string;
  priority: TaskPriority;
  status: TaskStatus;
  linkedCitationId?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AudioMemory {
  id: string;
  treeId: string;
  personId: string;
  title: string;
  audioData: string;
  mimeType: string;
  durationSec: number;
  transcript?: string;
  uploadedBy: string;
  createdAt?: unknown;
}

export type HeirloomCategory =
  | 'letter'
  | 'recipe'
  | 'military'
  | 'jewelry'
  | 'book'
  | 'photo'
  | 'other';

export interface Heirloom {
  id: string;
  treeId: string;
  title: string;
  category: HeirloomCategory;
  originYear?: string;
  caretaker?: string;
  location?: string;
  story?: string;
  imageData?: string;
  linkedPersonIds: string[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProfileComment {
  id: string;
  treeId: string;
  personId: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt?: unknown;
}

export interface ActivityLogEntry {
  id: string;
  treeId: string;
  actorId: string;
  actorName: string;
  action: string;
  summary: string;
  personId?: string;
  createdAt?: unknown;
}

export type DnaLineSide = 'paternal' | 'maternal' | 'both' | 'unknown';

export interface DnaBranchLink {
  id: string;
  treeId: string;
  personId: string;
  matchName: string;
  sharedCm: number;
  side: DnaLineSide;
  predictedRelation: string;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type RecipeCategory =
  | 'appetizer'
  | 'main'
  | 'side'
  | 'bread'
  | 'dessert'
  | 'drink'
  | 'sauce'
  | 'other';

export interface FamilyRecipe {
  id: string;
  treeId: string;
  title: string;
  category: RecipeCategory;
  ingredients: string;
  instructions: string;
  originYear?: string;
  tradition?: string;
  servings?: string;
  imageData?: string;
  linkedPersonIds: string[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BurialRecord {
  id: string;
  treeId: string;
  personId: string;
  cemeteryName: string;
  cemeteryLocation?: string;
  plotInfo?: string;
  burialDate?: string;
  inscription?: string;
  isVeteran: boolean;
  imageData?: string;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MilitaryRecord {
  id: string;
  treeId: string;
  personId: string;
  conflict: string;
  branch: string;
  rank?: string;
  unit?: string;
  serviceDates?: string;
  stations?: string;
  medals?: string;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type FamilyEventType =
  | 'reunion'
  | 'birthday'
  | 'anniversary'
  | 'memorial'
  | 'holiday'
  | 'other';

export type EventRsvpStatus = 'going' | 'maybe' | 'declined';

export interface FamilyEvent {
  id: string;
  treeId: string;
  title: string;
  eventType: FamilyEventType;
  eventDate: string;
  location?: string;
  description?: string;
  rsvps: Record<string, string>;
  checklist: string[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type HealthTraitCategory =
  | 'condition'
  | 'allergy'
  | 'trait'
  | 'blood_type'
  | 'longevity'
  | 'other';

export interface HealthTrait {
  id: string;
  treeId: string;
  personId: string;
  category: HealthTraitCategory;
  title: string;
  details?: string;
  ageOfOnset?: string;
  inherited: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TimeCapsule {
  id: string;
  treeId: string;
  title: string;
  recipientName: string;
  milestone?: string;
  unlockDate: string;
  message: string;
  linkedPersonIds: string[];
  authorId: string;
  authorName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ResidenceType =
  | 'house'
  | 'farm'
  | 'apartment'
  | 'ranch'
  | 'homestead'
  | 'other';

export interface FamilyResidence {
  id: string;
  treeId: string;
  label: string;
  address?: string;
  cityRegion?: string;
  yearsLived?: string;
  homeType: ResidenceType;
  notes?: string;
  linkedPersonIds: string[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ImmigrationVoyage {
  id: string;
  treeId: string;
  title: string;
  shipOrRoute?: string;
  departurePort?: string;
  arrivalPort?: string;
  departureDate?: string;
  arrivalDate?: string;
  naturalizationDate?: string;
  manifestNotes?: string;
  linkedPersonIds: string[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type TraditionCategory =
  | 'holiday'
  | 'saying'
  | 'ritual'
  | 'music'
  | 'craft'
  | 'other';

export interface FamilyTradition {
  id: string;
  treeId: string;
  title: string;
  category: TraditionCategory;
  seasonOrOccasion?: string;
  originBranch?: string;
  story: string;
  linkedPersonIds: string[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type InterviewCategory =
  | 'childhood'
  | 'family_lore'
  | 'traditions'
  | 'work_life'
  | 'wisdom'
  | 'other';

export interface OralInterview {
  id: string;
  treeId: string;
  personId: string;
  promptCategory: InterviewCategory;
  question: string;
  answer: string;
  interviewDate?: string;
  interviewerName?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FamilyContact {
  id: string;
  treeId: string;
  personId?: string;
  fullName: string;
  relationshipNote?: string;
  phone?: string;
  email?: string;
  mailingAddress?: string;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ClippingType = 'obituary' | 'wedding' | 'birth' | 'article' | 'other';

export interface NewspaperClipping {
  id: string;
  treeId: string;
  title: string;
  clippingType: ClippingType;
  publication?: string;
  publishDate?: string;
  transcript?: string;
  sourceUrl?: string;
  imageData?: string;
  linkedPersonIds: string[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type MilestoneType =
  | 'school'
  | 'degree'
  | 'apprenticeship'
  | 'job'
  | 'business'
  | 'award'
  | 'other';

export interface CareerMilestone {
  id: string;
  treeId: string;
  personId: string;
  milestoneType: MilestoneType;
  title: string;
  institution?: string;
  yearRange?: string;
  location?: string;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type SearchOutcome =
  | 'found'
  | 'not_found'
  | 'in_progress'
  | 'needs_followup';

export interface ArchiveSearchLog {
  id: string;
  treeId: string;
  personId?: string;
  repository: string;
  searchQuery: string;
  searchDate?: string;
  outcome: SearchOutcome;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type EstateRecordType =
  | 'will'
  | 'deed'
  | 'probate'
  | 'inventory'
  | 'trust'
  | 'other';

export interface EstateRecord {
  id: string;
  treeId: string;
  title: string;
  recordType: EstateRecordType;
  recordDate?: string;
  location?: string;
  valueNote?: string;
  transcript?: string;
  imageData?: string;
  linkedPersonIds: string[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type PetSpecies = 'dog' | 'cat' | 'horse' | 'bird' | 'farm' | 'other';

export interface FamilyPet {
  id: string;
  treeId: string;
  name: string;
  species: PetSpecies;
  breed?: string;
  yearsLived?: string;
  story?: string;
  imageData?: string;
  linkedPersonIds: string[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type LandmarkType =
  | 'town'
  | 'church'
  | 'school'
  | 'farm'
  | 'courthouse'
  | 'gathering'
  | 'other';

export interface FamilyLandmark {
  id: string;
  treeId: string;
  name: string;
  placeType: LandmarkType;
  location?: string;
  eraYears?: string;
  story?: string;
  linkedPersonIds: string[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ArchiveRecordType =
  | 'census'
  | 'birth'
  | 'marriage'
  | 'death'
  | 'military'
  | 'newspaper'
  | 'immigration'
  | 'directory'
  | 'probate'
  | 'other';

export interface ArchiveRecord {
  id: string;
  ownerId: string;
  isPublic: boolean;
  fullName: string;
  recordType: ArchiveRecordType;
  eventDate?: string;
  eventYear?: number;
  location?: string;
  collectionTitle?: string;
  repository?: string;
  referenceCode?: string;
  sourceUrl?: string;
  transcript?: string;
  linkedNames: string[];
  tags: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

