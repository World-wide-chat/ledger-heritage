import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';

function makeId(prefix: string): string {
  return doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || `${prefix}_${Date.now()}`;
}

export async function createStarterChronicle(uid: string, displayName: string): Promise<string> {
  const treeId = `tree_${makeId('tr')}`;
  const treeBatch = writeBatch(db);
  const contentBatch = writeBatch(db);

  const gpMaleId = `p_${makeId('gp1')}`;
  const gpFemaleId = `p_${makeId('gp2')}`;
  const parentId = `p_${makeId('par')}`;
  const spouseId = `p_${makeId('sp')}`;
  const childAId = `p_${makeId('ch1')}`;
  const childBId = `p_${makeId('ch2')}`;

  // 1. Tree Document
  const treeRef = doc(db, 'trees', treeId);
  treeBatch.set(treeRef, {
    id: treeId,
    title: 'The Vance & Mercer Heritage Chronicle',
    description: 'Three generations spanning maritime New England, architectural woodworking, and coastal homesteads.',
    ownerId: uid,
    rootPersonId: gpMaleId,
    memberIds: [uid],
    editorIds: [uid],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 2. Owner Membership
  treeBatch.set(doc(db, 'trees', treeId, 'members', uid), {
    uid,
    displayName: displayName || 'Tree Custodian',
    role: 'owner',
    joinedAt: serverTimestamp(),
  });

  // 3. People (6 individuals across 3 generations)
  const people = [
    {
      id: gpMaleId,
      firstName: 'Alden',
      lastName: 'Vance',
      maidenName: '',
      gender: 'male',
      isLiving: false,
      birthDate: '1904-04-12',
      birthPlace: 'Portland, Maine',
      deathDate: '1981-11-03',
      deathPlace: 'Camden, Maine',
      occupation: 'Master Shipwright & Harbor Surveyor',
      bio: 'Arrived along the Maine coast in his youth and established a timber framing and boatbuilding yard in Camden Harbor.',
      avatarUrl: '',
      avatarPhotoId: '',
      parentIds: [],
      spouseIds: [gpFemaleId],
    },
    {
      id: gpFemaleId,
      firstName: 'Clara',
      lastName: 'Vance',
      maidenName: 'Mercer',
      gender: 'female',
      isLiving: false,
      birthDate: '1908-09-21',
      birthPlace: 'Liverpool, England',
      deathDate: '1994-02-14',
      deathPlace: 'Camden, Maine',
      occupation: 'Botanical Illustrator & Archivist',
      bio: 'Crossed the Atlantic as a young woman aboard a passenger steamship and documented coastal flora across Maine for forty years.',
      avatarUrl: '/src/assets/images/portrait_matriarch_sample_1798302598321.jpg',
      avatarPhotoId: '',
      parentIds: [],
      spouseIds: [gpMaleId],
    },
    {
      id: parentId,
      firstName: 'Arthur',
      lastName: 'Vance',
      maidenName: '',
      gender: 'male',
      isLiving: false,
      birthDate: '1934-06-18',
      birthPlace: 'Camden, Maine',
      deathDate: '2016-08-29',
      deathPlace: 'Boston, Massachusetts',
      occupation: 'Civil Engineer & Historian',
      bio: 'Preserved his parents’ maritime journals and designed stone coastal bridges across New England.',
      avatarUrl: '',
      avatarPhotoId: '',
      parentIds: [gpMaleId, gpFemaleId],
      spouseIds: [spouseId],
    },
    {
      id: spouseId,
      firstName: 'Eleanor',
      lastName: 'Vance',
      maidenName: 'Hayes',
      gender: 'female',
      isLiving: true,
      birthDate: '1939-03-08',
      birthPlace: 'Burlington, Vermont',
      deathDate: '',
      deathPlace: '',
      occupation: 'University Archivist (Emerita)',
      bio: 'Curated the family photographic archive and digitized letters from the 1920s homestead.',
      avatarUrl: '/src/assets/images/portrait_matriarch_sample_1798302598321.jpg',
      avatarPhotoId: '',
      parentIds: [],
      spouseIds: [parentId],
    },
    {
      id: childAId,
      firstName: 'Julian',
      lastName: 'Vance',
      maidenName: '',
      gender: 'male',
      isLiving: true,
      birthDate: '1968-10-14',
      birthPlace: 'Boston, Massachusetts',
      deathDate: '',
      deathPlace: '',
      occupation: 'Architectural Restorer',
      bio: 'Currently restoring the 1920s cedar homestead and maintaining the shared family archive.',
      avatarUrl: '',
      avatarPhotoId: '',
      parentIds: [parentId, spouseId],
      spouseIds: [],
    },
    {
      id: childBId,
      firstName: 'Miriam',
      lastName: 'Vance',
      maidenName: '',
      gender: 'female',
      isLiving: true,
      birthDate: '1972-01-27',
      birthPlace: 'Boston, Massachusetts',
      deathDate: '',
      deathPlace: '',
      occupation: 'Geneticist & Genealogist',
      bio: 'Lead researcher coordinating autosomal DNA triangulation for distant Mercer cousins.',
      avatarUrl: '',
      avatarPhotoId: '',
      parentIds: [parentId, spouseId],
      spouseIds: [],
    },
  ];

  people.forEach((p) => {
    contentBatch.set(doc(db, 'trees', treeId, 'people', p.id), {
      ...p,
      treeId,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  // 4. Marriages
  const mar1Id = `mar_${makeId('m1')}`;
  const mar2Id = `mar_${makeId('m2')}`;
  contentBatch.set(doc(db, 'trees', treeId, 'marriages', mar1Id), {
    id: mar1Id,
    treeId,
    spouseAId: gpMaleId,
    spouseBId: gpFemaleId,
    marriageDate: '1929-06-15',
    marriagePlace: 'Portland, Maine',
    status: 'widowed',
    notes: 'Married at First Parish Meetinghouse shortly before building the Camden homestead.',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  contentBatch.set(doc(db, 'trees', treeId, 'marriages', mar2Id), {
    id: mar2Id,
    treeId,
    spouseAId: parentId,
    spouseBId: spouseId,
    marriageDate: '1963-09-07',
    marriagePlace: 'Burlington, Vermont',
    status: 'widowed',
    notes: 'Ceremony held at Lake Champlain overlook.',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 5. Citations
  const cit1Id = `cit_${makeId('c1')}`;
  const cit2Id = `cit_${makeId('c2')}`;
  contentBatch.set(doc(db, 'trees', treeId, 'citations', cit1Id), {
    id: cit1Id,
    treeId,
    personId: gpFemaleId,
    title: 'Liverpool to Boston Passenger Manifest (1926)',
    repository: 'National Archives & Harbor Maritime Index',
    recordType: 'Immigration Manifest',
    url: 'https://www.archives.gov/research/immigration',
    confidence: 'primary',
    notes: 'Lists Clara Mercer, age 18, traveling with botanical sketchbook trunk.',
    createdBy: uid,
    createdAt: serverTimestamp(),
  });
  contentBatch.set(doc(db, 'trees', treeId, 'citations', cit2Id), {
    id: cit2Id,
    treeId,
    personId: gpMaleId,
    title: '1940 U.S. Federal Census — Knox County, Maine',
    repository: 'Library of Congress & NARA Census Collection',
    recordType: 'Federal Census',
    url: 'https://www.loc.gov/collections/',
    confidence: 'primary',
    notes: 'Confirms Alden Vance occupation as Master Shipwright and residence in Camden.',
    createdBy: uid,
    createdAt: serverTimestamp(),
  });

  // 6. Stories
  const st1Id = `st_${makeId('s1')}`;
  const st2Id = `st_${makeId('s2')}`;
  contentBatch.set(doc(db, 'trees', treeId, 'stories', st1Id), {
    id: st1Id,
    treeId,
    title: 'The Atlantic Crossing from Liverpool',
    era: 'Interwar Migration',
    year: 1926,
    location: 'Boston Harbor, Massachusetts',
    summary: 'Clara Mercer arrived at dawn carrying pressed botanical specimens and letters of introduction.',
    content:
      'In the misty autumn of 1926, eighteen-year-old Clara Mercer stepped onto the timber pier after an eleven-day North Atlantic crossing from Liverpool. Preserved letters in the family trunk describe the foghorns echoing across the harbor and her determination to build a quiet life along the Maine coast where timber shipyards and wild pines met the sea.',
    coverPhotoUrl: '/src/assets/images/story_harbor_voyage_1798302597259.jpg',
    linkedPersonIds: [gpFemaleId],
    authorId: uid,
    authorName: displayName || 'Tree Custodian',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  contentBatch.set(doc(db, 'trees', treeId, 'stories', st2Id), {
    id: st2Id,
    treeId,
    title: 'Building the Cedar Homestead in Camden',
    era: 'Great Depression Era',
    year: 1931,
    location: 'Camden, Maine',
    summary: 'Alden and Clara raised the cedar-shingled farmhouse framed with hand-hewn ship knees.',
    content:
      'Two years after their wedding in Portland, Alden Vance and neighbors from the Camden shipyard cleared fieldstone along the pine ridge to lay a dry-stacked wall and frame a cedar clapboard home. Arthur Vance was born beneath its gabled roof three summers later, and the stone wall still borders the driveway today.',
    coverPhotoUrl: '/src/assets/images/story_homestead_1920_1798302596785.jpg',
    linkedPersonIds: [gpMaleId, gpFemaleId, parentId],
    authorId: uid,
    authorName: displayName || 'Tree Custodian',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 7. Photos
  const ph1Id = `ph_${makeId('p1')}`;
  const ph2Id = `ph_${makeId('p2')}`;
  contentBatch.set(doc(db, 'trees', treeId, 'photos', ph1Id), {
    id: ph1Id,
    treeId,
    title: 'Camden Cedar Homestead',
    caption: 'The family homestead framed by tall eastern white pines and hand-laid stone wall.',
    dateTaken: '1932',
    location: 'Camden, Maine',
    imageData: '/src/assets/images/story_homestead_1920_1798302596785.jpg',
    taggedPersonIds: [gpMaleId, gpFemaleId],
    tags: ['homestead', 'maine', 'architecture'],
    uploadedBy: uid,
    createdAt: serverTimestamp(),
  });
  contentBatch.set(doc(db, 'trees', treeId, 'photos', ph2Id), {
    id: ph2Id,
    treeId,
    title: 'Harbor Arrival Pier',
    caption: 'Archival steamship arrival print documenting the 1926 Atlantic crossing.',
    dateTaken: '1926',
    location: 'Boston Harbor',
    imageData: '/src/assets/images/story_harbor_voyage_1798302597259.jpg',
    taggedPersonIds: [gpFemaleId],
    tags: ['voyage', 'immigration', '1926'],
    uploadedBy: uid,
    createdAt: serverTimestamp(),
  });

  try {
    await treeBatch.commit();
    await contentBatch.commit();
    return treeId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}`);
  }
}

export async function createEmptyTree(uid: string, displayName: string, title: string, description: string): Promise<string> {
  const treeId = `tree_${makeId('tr')}`;
  const rootId = `p_${makeId('root')}`;
  const treeBatch = writeBatch(db);
  const contentBatch = writeBatch(db);

  treeBatch.set(doc(db, 'trees', treeId), {
    id: treeId,
    title: title.trim() || 'My Family Chronicle',
    description: description.trim(),
    ownerId: uid,
    rootPersonId: rootId,
    memberIds: [uid],
    editorIds: [uid],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  treeBatch.set(doc(db, 'trees', treeId, 'members', uid), {
    uid,
    displayName: displayName || 'Tree Custodian',
    role: 'owner',
    joinedAt: serverTimestamp(),
  });

  const nameParts = (displayName || 'Root Ancestor').trim().split(/\s+/);
  const firstName = nameParts[0] || 'Root';
  const lastName = nameParts.slice(1).join(' ') || 'Member';

  contentBatch.set(doc(db, 'trees', treeId, 'people', rootId), {
    id: rootId,
    treeId,
    firstName,
    lastName,
    maidenName: '',
    gender: 'unknown',
    isLiving: true,
    birthDate: '',
    birthPlace: '',
    deathDate: '',
    deathPlace: '',
    occupation: '',
    bio: 'Starting member of this family chronicle.',
    avatarUrl: '',
    avatarPhotoId: '',
    parentIds: [],
    spouseIds: [],
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await treeBatch.commit();
    await contentBatch.commit();
    return treeId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}`);
  }
}
