import { jsPDF } from 'jspdf';
import type {
  BurialRecord,
  Citation,
  FamilyTree,
  HealthTrait,
  Marriage,
  MilitaryRecord,
  Person,
  Photo,
} from '../types';

function safeName(p: Person | undefined): string {
  if (!p) return 'Unknown';
  return `${p.firstName} ${p.lastName}`.trim() || 'Unnamed';
}

function lifeLabel(p: Person): string {
  const b = p.birthDate || '?';
  const d = p.isLiving ? 'Living' : p.deathDate || '?';
  return `${b} – ${d}`;
}

function slug(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'heritage-ledger';
}

/**
 * Exports a crisp printable single-person dossier PDF including portrait, vitals,
 * immediate family, biography, sources, burial, military, and private health notes.
 */
export function exportPersonProfilePdf(params: {
  tree: FamilyTree;
  person: Person;
  allPeople: Person[];
  marriages: Marriage[];
  citations: Citation[];
  photos: Photo[];
  burials: BurialRecord[];
  militaryRecords: MilitaryRecord[];
  healthTraits: HealthTrait[];
}): void {
  const {
    tree,
    person,
    allPeople,
    marriages,
    citations,
    photos,
    burials,
    militaryRecords,
    healthTraits,
  } = params;

  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 48;
  const maxW = pageW - margin * 2;
  let y = margin;

  const personMap = new Map(allPeople.map((p) => [p.id, p]));

  const ensureSpace = (needed = 28) => {
    if (y + needed > pageH - margin) {
      doc.addPage();
      y = margin;
    }
  };

  const addSectionHeading = (title: string) => {
    ensureSpace(34);
    y += 10;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(6, 78, 59); // emerald-900
    doc.text(title.toUpperCase(), margin, y);
    y += 5;
    doc.setDrawColor(209, 213, 219);
    doc.setLineWidth(0.75);
    doc.line(margin, y, pageW - margin, y);
    y += 14;
    doc.setTextColor(24, 24, 27);
  };

  const addParagraph = (text: string, fontSize = 10, italic = false) => {
    doc.setFont('helvetica', italic ? 'italic' : 'normal');
    doc.setFontSize(fontSize);
    const lines = doc.splitTextToSize(text, maxW) as string[];
    lines.forEach((line) => {
      ensureSpace(15);
      doc.text(line, margin, y);
      y += fontSize * 1.38;
    });
  };

  // Header band
  doc.setFillColor(6, 78, 59);
  doc.rect(0, 0, pageW, 12, 'F');

  // Optional portrait thumbnail on right
  let avatarData: string | null = null;
  if (person.avatarPhotoId) {
    const ph = photos.find((item) => item.id === person.avatarPhotoId);
    if (ph?.imageData && ph.imageData.startsWith('data:image/')) {
      avatarData = ph.imageData;
    }
  }
  const titleMaxW = avatarData ? maxW - 104 : maxW;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(113, 113, 122);
  doc.text(`${tree.title} · Family Profile Sheet`, margin, y);
  y += 22;

  doc.setFont('times', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(24, 24, 27);
  const fullName = `${person.firstName} ${person.lastName}`.trim();
  const titleLines = doc.splitTextToSize(fullName, titleMaxW) as string[];
  doc.text(titleLines, margin, y);
  y += titleLines.length * 24;

  if (person.maidenName && person.maidenName !== person.lastName) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(10);
    doc.setTextColor(82, 82, 91);
    doc.text(`née ${person.maidenName}`, margin, y);
    y += 14;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(63, 63, 70);
  doc.text(
    `${lifeLabel(person)} · ${person.isLiving ? 'Living' : 'Deceased'}${
      person.occupation ? ` · ${person.occupation}` : ''
    }`,
    margin,
    y
  );
  y += 14;

  if (avatarData) {
    try {
      const fmt = avatarData.includes('image/png') ? 'PNG' : 'JPEG';
      doc.addImage(avatarData, fmt, pageW - margin - 84, margin - 4, 84, 84, undefined, 'FAST');
      y = Math.max(y, margin + 88);
    } catch {
      // Ignore invalid embedded image format
    }
  }

  // Vitals
  addSectionHeading('Vital Information');
  const vitals: string[] = [];
  vitals.push(`Birth: ${[person.birthDate, person.birthPlace].filter(Boolean).join(' — ') || 'Not recorded'}`);
  if (!person.isLiving) {
    vitals.push(`Passing: ${[person.deathDate, person.deathPlace].filter(Boolean).join(' — ') || 'Not recorded'}`);
  }
  vitals.push(`Gender: ${person.gender.charAt(0).toUpperCase() + person.gender.slice(1)}`);
  if (person.occupation) vitals.push(`Occupation: ${person.occupation}`);
  vitals.forEach((line) => addParagraph(line, 10));

  // Immediate Family
  addSectionHeading('Immediate Family');
  const parents = person.parentIds.map((id) => personMap.get(id)).filter((p): p is Person => Boolean(p));
  const spouseIds = Array.from(
    new Set([
      ...person.spouseIds,
      ...allPeople.filter((p) => p.spouseIds.includes(person.id)).map((p) => p.id),
      ...marriages
        .filter((m) => m.spouseAId === person.id || m.spouseBId === person.id)
        .map((m) => (m.spouseAId === person.id ? m.spouseBId : m.spouseAId)),
    ])
  ).filter((id) => id !== person.id);
  const spouses = spouseIds.map((id) => personMap.get(id)).filter((p): p is Person => Boolean(p));
  const siblings = allPeople.filter(
    (other) =>
      other.id !== person.id &&
      person.parentIds.length > 0 &&
      other.parentIds.some((pid) => person.parentIds.includes(pid))
  );
  const children = allPeople.filter((other) => other.parentIds.includes(person.id));

  addParagraph(
    `Parents: ${parents.length > 0 ? parents.map((p) => `${safeName(p)} (${lifeLabel(p)})`).join('; ') : 'None recorded'}`,
    10
  );
  addParagraph(
    `Spouse / Partners: ${
      spouses.length > 0
        ? spouses
            .map((sp) => {
              const mar = marriages.find(
                (m) =>
                  (m.spouseAId === person.id && m.spouseBId === sp.id) ||
                  (m.spouseAId === sp.id && m.spouseBId === person.id)
              );
              const marText = mar?.marriageDate ? `, m. ${mar.marriageDate}` : '';
              return `${safeName(sp)} (${lifeLabel(sp)}${marText})`;
            })
            .join('; ')
        : 'None recorded'
    }`,
    10
  );
  addParagraph(
    `Brothers & Sisters: ${
      siblings.length > 0
        ? siblings.map((p) => `${safeName(p)} (${lifeLabel(p)})`).join('; ')
        : 'None recorded'
    }`,
    10
  );
  addParagraph(
    `Children: ${
      children.length > 0
        ? children.map((p) => `${safeName(p)} (${lifeLabel(p)})`).join('; ')
        : 'None recorded'
    }`,
    10
  );

  // Biography
  if (person.bio?.trim()) {
    addSectionHeading('Biographical Notes');
    addParagraph(person.bio.trim(), 10);
  }

  // Burial
  const personBurials = burials.filter((b) => b.personId === person.id);
  if (personBurials.length > 0) {
    addSectionHeading('Cemetery & Burial');
    personBurials.forEach((b) => {
      addParagraph(
        `${b.cemeteryName}${b.isVeteran ? ' (Veteran)' : ''}${
          b.cemeteryLocation ? ` — ${b.cemeteryLocation}` : ''
        }${b.plotInfo ? ` · Plot: ${b.plotInfo}` : ''}${b.burialDate ? ` · Buried: ${b.burialDate}` : ''}`,
        10
      );
      if (b.inscription) addParagraph(`"${b.inscription}"`, 9.5, true);
    });
  }

  // Military
  const personMilitary = militaryRecords.filter((m) => m.personId === person.id);
  if (personMilitary.length > 0) {
    addSectionHeading('Military & Service Record');
    personMilitary.forEach((m) => {
      addParagraph(
        `${m.branch} — ${m.conflict}${m.rank ? ` · Rank: ${m.rank}` : ''}${
          m.unit ? ` · Unit: ${m.unit}` : ''
        }${m.serviceDates ? ` · ${m.serviceDates}` : ''}`,
        10
      );
      if (m.medals) addParagraph(`Medals / Honors: ${m.medals}`, 9.5);
      if (m.notes) addParagraph(m.notes, 9.5, true);
    });
  }

  // Health Traits
  const personTraits = healthTraits.filter((t) => t.personId === person.id);
  if (personTraits.length > 0) {
    addSectionHeading('Family Health & Traits (Private)');
    personTraits.forEach((t) => {
      addParagraph(
        `${t.title} [${t.category.replace('_', ' ')}${t.inherited ? ', hereditary' : ''}]${
          t.ageOfOnset ? ` · Onset: ${t.ageOfOnset}` : ''
        }${t.details ? ` — ${t.details}` : ''}`,
        9.5
      );
    });
  }

  // Sources
  const personCitations = citations.filter((c) => c.personId === person.id);
  if (personCitations.length > 0) {
    addSectionHeading(`Source Citations (${personCitations.length})`);
    personCitations.forEach((c, idx) => {
      addParagraph(
        `${idx + 1}. ${c.title}${c.repository ? ` — ${c.repository}` : ''} (${c.confidence})`,
        9.5
      );
    });
  }

  // Footer page numbers
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(161, 161, 170);
    doc.text(
      `Generated by Heritage Ledger · ${new Date().toLocaleDateString()} · Page ${i} of ${totalPages}`,
      pageW / 2,
      pageH - 22,
      { align: 'center' }
    );
  }

  doc.save(`${slug(fullName)}-profile-sheet.pdf`);
}

/**
 * Exports a landscape 4-generation Ahnentafel pedigree chart PDF rooted on a chosen person.
 */
export function exportPedigreePdf(
  treeTitle: string,
  rootPerson: Person,
  allPeople: Person[]
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'letter' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 34;
  const topY = 66;
  const chartH = pageH - topY - 36;
  const maxGen = 3; // 4 columns (1, 2, 4, 8 slots)
  const colGap = 24;
  const colW = (pageW - marginX * 2 - colGap * maxGen) / (maxGen + 1);

  const personMap = new Map(allPeople.map((p) => [p.id, p]));
  const bySlot = new Map<number, Person | null>();
  bySlot.set(1, rootPerson);

  for (let gen = 0; gen < maxGen; gen++) {
    const start = Math.pow(2, gen);
    const count = Math.pow(2, gen);
    for (let pos = 0; pos < count; pos++) {
      const slot = start + pos;
      const p = bySlot.get(slot);
      if (!p) continue;
      const parents = p.parentIds
        .map((id) => personMap.get(id))
        .filter((x): x is Person => Boolean(x));
      bySlot.set(slot * 2, parents[0] || null);
      bySlot.set(slot * 2 + 1, parents[1] || null);
    }
  }

  // Title banner
  doc.setFillColor(6, 78, 59);
  doc.rect(0, 0, pageW, 10, 'F');
  doc.setFont('times', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(24, 24, 27);
  doc.text(`4-Generation Pedigree Chart — ${safeName(rootPerson)}`, marginX, 38);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(113, 113, 122);
  doc.text(`${treeTitle} · Ahnentafel ancestor numbering (#1–#15)`, marginX, 52);

  // Connectors
  doc.setDrawColor(180, 185, 192);
  doc.setLineWidth(1);
  for (let gen = 1; gen <= maxGen; gen++) {
    const start = Math.pow(2, gen);
    const count = Math.pow(2, gen);
    const parentCount = Math.pow(2, gen - 1);
    const xRight = marginX + gen * (colW + colGap);
    const xLeft = marginX + (gen - 1) * (colW + colGap) + colW;
    const xMid = (xLeft + xRight) / 2;

    for (let pos = 0; pos < count; pos++) {
      const ySelf = topY + ((pos + 0.5) / count) * chartH;
      const yChild = topY + ((Math.floor(pos / 2) + 0.5) / parentCount) * chartH;
      doc.line(xLeft, yChild, xMid, yChild);
      doc.line(xMid, yChild, xMid, ySelf);
      doc.line(xMid, ySelf, xRight, ySelf);
    }
    void start;
  }

  // Boxes
  for (let gen = 0; gen <= maxGen; gen++) {
    const start = Math.pow(2, gen);
    const count = Math.pow(2, gen);
    const x = marginX + gen * (colW + colGap);
    const boxH = gen === 3 ? 46 : gen === 2 ? 56 : 64;

    for (let pos = 0; pos < count; pos++) {
      const slot = start + pos;
      const p = bySlot.get(slot) || null;
      const yCenter = topY + ((pos + 0.5) / count) * chartH;
      const y = yCenter - boxH / 2;

      doc.setFillColor(p ? 255 : 248, p ? 255 : 248, p ? 255 : 248);
      if (gen === 0) {
        doc.setDrawColor(6, 78, 59);
        doc.setLineWidth(1.5);
      } else {
        doc.setDrawColor(200, 204, 210);
        doc.setLineWidth(0.75);
      }
      doc.roundedRect(x, y, colW, boxH, 4, 4, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(113, 113, 122);
      doc.text(`#${slot}`, x + 7, y + 12);

      if (p) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(gen === 3 ? 9 : 10);
        doc.setTextColor(24, 24, 27);
        const nameLine = doc.splitTextToSize(safeName(p), colW - 14)[0] || safeName(p);
        doc.text(nameLine, x + 7, y + 25);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(82, 82, 91);
        doc.text(lifeLabel(p), x + 7, y + 36);

        if (gen < 3 && p.birthPlace) {
          const placeLine = doc.splitTextToSize(p.birthPlace, colW - 14)[0] || p.birthPlace;
          doc.setFontSize(7.2);
          doc.setTextColor(113, 113, 122);
          doc.text(placeLine, x + 7, y + 48);
        }
      } else {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(8.5);
        doc.setTextColor(161, 161, 170);
        doc.text('Unknown ancestor', x + 7, y + boxH / 2 + 3);
      }
    }
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(161, 161, 170);
  doc.text(
    `Generated by Heritage Ledger · ${new Date().toLocaleDateString()}`,
    pageW / 2,
    pageH - 14,
    { align: 'center' }
  );

  doc.save(`${slug(safeName(rootPerson))}-pedigree-chart.pdf`);
}
