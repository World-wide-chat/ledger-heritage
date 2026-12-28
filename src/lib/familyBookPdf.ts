import { jsPDF } from 'jspdf';
import type {
  Citation,
  FamilyTree,
  Heirloom,
  Marriage,
  Person,
  Story,
} from '../types';

export interface FamilyBookOptions {
  maskLiving?: boolean;
}

function extractYear(dateStr?: string): number | null {
  if (!dateStr) return null;
  const m = dateStr.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

export function exportFamilyBookPdf(
  tree: FamilyTree,
  people: Person[],
  marriages: Marriage[],
  citations: Citation[],
  stories: Story[],
  heirlooms: Heirloom[],
  options?: FamilyBookOptions
): void {
  const maskLiving = Boolean(options?.maskLiving);
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 56;
  const contentWidth = pageWidth - margin * 2;
  let y = 70;

  const displayName = (p: Person | undefined): string => {
    if (!p) return 'Unknown';
    if (maskLiving && p.isLiving) {
      const init = (p.firstName || '').trim()[0]?.toUpperCase();
      return init ? `Living (${init}.)` : 'Living';
    }
    return `${p.firstName} ${p.lastName}`.trim() || 'Unknown';
  };

  const getName = (id: string) => displayName(people.find((item) => item.id === id));

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 62) {
      doc.addPage();
      y = 66;
    }
  };

  const startChapterPage = (numeral: string, title: string): number => {
    doc.addPage();
    const pageNum = doc.getNumberOfPages();
    y = 74;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(20, 83, 45);
    doc.text(`CHAPTER ${numeral}`, margin, y);
    y += 22;

    doc.setFont('times', 'bold');
    doc.setFontSize(22);
    doc.setTextColor(24, 24, 27);
    doc.text(title, margin, y);
    y += 12;

    doc.setDrawColor(20, 83, 45);
    doc.setLineWidth(1.2);
    doc.line(margin, y, margin + 68, y);
    doc.setLineWidth(0.5);
    doc.setDrawColor(212, 212, 216);
    doc.line(margin + 74, y, pageWidth - margin, y);
    y += 26;
    return pageNum;
  };

  // ==================== COVER PAGE ====================
  doc.setFillColor(20, 62, 42);
  doc.rect(0, 0, pageWidth, 14, 'F');
  doc.rect(0, pageHeight - 14, pageWidth, 14, 'F');

  doc.setDrawColor(20, 83, 45);
  doc.setLineWidth(0.75);
  doc.rect(36, 36, pageWidth - 72, pageHeight - 72);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(20, 83, 45);
  doc.text('HERITAGE LEDGER  ·  KEEPSAKE EDITION', pageWidth / 2, 190, { align: 'center' });

  doc.setFont('times', 'bold');
  doc.setFontSize(34);
  doc.setTextColor(24, 24, 27);
  const titleLines = doc.splitTextToSize(tree.title, contentWidth - 40);
  doc.text(titleLines, pageWidth / 2, 250, { align: 'center' });

  const afterTitleY = 250 + titleLines.length * 38;
  doc.setDrawColor(161, 161, 170);
  doc.line(pageWidth / 2 - 50, afterTitleY, pageWidth / 2 + 50, afterTitleY);

  if (tree.description) {
    doc.setFont('times', 'italic');
    doc.setFontSize(13);
    doc.setTextColor(82, 82, 91);
    const descLines = doc.splitTextToSize(tree.description, contentWidth - 80);
    doc.text(descLines, pageWidth / 2, afterTitleY + 34, { align: 'center' });
  }

  const birthYears = people.map((p) => extractYear(p.birthDate)).filter((v): v is number => v !== null);
  const yearSpan =
    birthYears.length > 0 ? `${Math.min(...birthYears)} – ${Math.max(...birthYears)}` : 'Recorded Lineage';

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(63, 63, 70);
  doc.text(yearSpan, pageWidth / 2, pageHeight - 170, { align: 'center' });

  doc.setFontSize(9.5);
  doc.setTextColor(113, 113, 122);
  doc.text(
    `${people.length} Relatives  ·  ${marriages.length} Unions  ·  ${stories.length} Chronicles  ·  ${heirlooms.length} Heirlooms  ·  ${citations.length} Citations`,
    pageWidth / 2,
    pageHeight - 142,
    { align: 'center' }
  );

  const editionDate = new Date().toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  doc.text(
    `Compiled ${editionDate}${maskLiving ? '  ·  Living-Person Privacy Mode Active' : ''}`,
    pageWidth / 2,
    pageHeight - 118,
    { align: 'center' }
  );

  // ==================== TOC PLACEHOLDER PAGE ====================
  doc.addPage();
  const tocPage = doc.getNumberOfPages();

  // ==================== CHAPTER I: OVERVIEW & STATS ====================
  const chOverviewPage = startChapterPage('I', 'Family Overview & Lineage Summary');

  const livingCount = people.filter((p) => p.isLiving).length;
  const sourcedIds = new Set(citations.map((c) => c.personId));
  const sourcedPct =
    people.length > 0 ? Math.round((sourcedIds.size / people.length) * 100) : 0;

  const surnameCounts = new Map<string, number>();
  people.forEach((p) => {
    if (maskLiving && p.isLiving) return;
    const ln = (p.lastName || '').trim();
    if (!ln) return;
    surnameCounts.set(ln, (surnameCounts.get(ln) || 0) + 1);
  });
  const topSurnames = [...surnameCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);

  const statsRows: [string, string][] = [
    ['Recorded Individuals', String(people.length)],
    ['Living / Deceased', `${livingCount} living · ${people.length - livingCount} deceased`],
    ['Marriages & Unions', String(marriages.length)],
    ['Earliest–Latest Birth Year', yearSpan],
    ['Family Chronicles', String(stories.length)],
    ['Cataloged Heirlooms', String(heirlooms.length)],
    ['Source Citations', `${citations.length} (${sourcedPct}% of profiles sourced)`],
  ];

  statsRows.forEach(([label, val]) => {
    doc.setFillColor(244, 244, 245);
    doc.rect(margin, y - 11, contentWidth, 24, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(63, 63, 70);
    doc.text(label, margin + 12, y + 4);
    doc.setFont('times', 'normal');
    doc.setFontSize(11);
    doc.setTextColor(24, 24, 27);
    doc.text(val, pageWidth - margin - 12, y + 4, { align: 'right' });
    y += 30;
  });

  if (topSurnames.length > 0) {
    y += 18;
    doc.setFont('times', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(20, 83, 45);
    doc.text('Prominent Family Surnames', margin, y);
    y += 18;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(63, 63, 70);
    doc.text(
      topSurnames.map(([name, cnt]) => `${name} (${cnt})`).join('   ·   '),
      margin,
      y
    );
    y += 20;
  }

  // ==================== CHAPTER II: DIRECTORY ====================
  const chDirPage = startChapterPage('II', 'Family Member Directory');
  const sortedPeople = [...people].sort((a, b) => {
    const ya = extractYear(a.birthDate) ?? 9999;
    const yb = extractYear(b.birthDate) ?? 9999;
    if (ya !== yb) return ya - yb;
    return `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`);
  });

  sortedPeople.forEach((p) => {
    const isMasked = maskLiving && p.isLiving;
    ensureSpace(isMasked ? 48 : 88);

    doc.setFont('times', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(24, 24, 27);
    const fullName = isMasked
      ? displayName(p)
      : `${p.firstName} ${p.lastName}${p.maidenName ? ` (née ${p.maidenName})` : ''}`.trim();
    doc.text(fullName, margin, y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(82, 82, 91);
    const span = isMasked
      ? 'Living · Details private'
      : p.isLiving
      ? `b. ${p.birthDate || 'Unknown'} · Living`
      : `${p.birthDate || '?'} — ${p.deathDate || '?'}`;
    doc.text(span, pageWidth - margin, y, { align: 'right' });
    y += 14;

    const metaParts: string[] = [];
    if (!isMasked) {
      if (p.birthPlace) metaParts.push(`Born: ${p.birthPlace}`);
      if (!p.isLiving && p.deathPlace) metaParts.push(`Died: ${p.deathPlace}`);
      if (p.occupation) metaParts.push(`Occupation: ${p.occupation}`);
    }
    if (p.parentIds.length > 0) {
      metaParts.push(`Parents: ${p.parentIds.map(getName).join(' & ')}`);
    }
    if (p.spouseIds.length > 0) {
      metaParts.push(`Spouse(s): ${p.spouseIds.map(getName).join(', ')}`);
    }
    if (metaParts.length > 0) {
      doc.setFontSize(9.2);
      doc.setTextColor(82, 82, 91);
      const lines = doc.splitTextToSize(metaParts.join('  ·  '), contentWidth);
      doc.text(lines, margin, y);
      y += lines.length * 12;
    }

    if (!isMasked && p.bio) {
      doc.setFont('times', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(39, 39, 42);
      const bioLines = doc.splitTextToSize(p.bio.slice(0, 900), contentWidth);
      ensureSpace(bioLines.length * 12 + 12);
      doc.text(bioLines, margin, y + 3);
      y += bioLines.length * 12 + 6;
    }

    doc.setDrawColor(228, 228, 231);
    doc.line(margin, y + 2, pageWidth - margin, y + 2);
    y += 16;
  });

  // ==================== CHAPTER III: CHRONICLES ====================
  const visibleStories = (
    maskLiving
      ? stories.filter(
          (s) => !s.linkedPersonIds.some((pid) => people.find((p) => p.id === pid)?.isLiving)
        )
      : stories
  ).sort((a, b) => a.year - b.year);

  const chStoriesPage =
    visibleStories.length > 0 ? startChapterPage('III', 'Family Chronicles & Stories') : null;

  visibleStories.forEach((s) => {
    ensureSpace(84);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(20, 83, 45);
    doc.text(
      `${s.year}${s.location ? ` · ${s.location.toUpperCase()}` : ''}${
        s.era ? ` · ${s.era.toUpperCase()}` : ''
      }`,
      margin,
      y
    );
    y += 16;

    doc.setFont('times', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(24, 24, 27);
    doc.text(s.title, margin, y);
    y += 16;

    doc.setFont('times', 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor(39, 39, 42);
    const paragraphs = doc.splitTextToSize(s.content.slice(0, 2200), contentWidth);
    paragraphs.forEach((line: string) => {
      ensureSpace(16);
      doc.text(line, margin, y);
      y += 14;
    });
    y += 18;
  });

  // ==================== CHAPTER IV: HEIRLOOM VAULT ====================
  const chHeirloomsPage =
    heirlooms.length > 0 ? startChapterPage('IV', 'Heirloom & Artifact Vault') : null;

  heirlooms.forEach((h) => {
    const hasPhoto = Boolean(h.imageData && h.imageData.startsWith('data:image/'));
    ensureSpace(hasPhoto ? 120 : 68);
    const textX = hasPhoto ? margin + 96 : margin;
    const textWidth = hasPhoto ? contentWidth - 96 : contentWidth;
    const startY = y;

    if (hasPhoto && h.imageData) {
      try {
        const format = h.imageData.includes('image/png') ? 'PNG' : 'JPEG';
        doc.addImage(h.imageData, format, margin, startY - 6, 82, 82);
      } catch {
        // Skip invalid image safely
      }
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(20, 83, 45);
    doc.text(
      `${h.category.toUpperCase()}${h.originYear ? ` · ${h.originYear}` : ''}`,
      textX,
      y
    );
    y += 14;

    doc.setFont('times', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(24, 24, 27);
    doc.text(h.title, textX, y);
    y += 14;

    const keeperMeta = [
      h.caretaker ? `Caretaker: ${h.caretaker}` : '',
      h.location ? `Location: ${h.location}` : '',
      h.linkedPersonIds.length > 0
        ? `Linked: ${h.linkedPersonIds.map(getName).join(', ')}`
        : '',
    ]
      .filter(Boolean)
      .join('  ·  ');
    if (keeperMeta) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(82, 82, 91);
      const kmLines = doc.splitTextToSize(keeperMeta, textWidth);
      doc.text(kmLines, textX, y);
      y += kmLines.length * 12;
    }

    if (h.story) {
      doc.setFont('times', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(39, 39, 42);
      const stLines = doc.splitTextToSize(h.story.slice(0, 600), textWidth);
      doc.text(stLines, textX, y + 3);
      y += stLines.length * 12 + 4;
    }

    if (hasPhoto && y < startY + 86) y = startY + 86;
    doc.setDrawColor(228, 228, 231);
    doc.line(margin, y + 4, pageWidth - margin, y + 4);
    y += 20;
  });

  // ==================== CHAPTER V: CITATIONS ====================
  const visibleCitations = maskLiving
    ? citations.filter((c) => !people.find((p) => p.id === c.personId)?.isLiving)
    : citations;

  const chCitationsPage =
    visibleCitations.length > 0 ? startChapterPage('V', 'Source Citation Index') : null;

  visibleCitations.forEach((c) => {
    ensureSpace(38);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(24, 24, 27);
    doc.text(`[${c.confidence.toUpperCase()}] ${c.title} — ${getName(c.personId)}`, margin, y);
    y += 12;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(82, 82, 91);
    const meta = [c.repository, c.recordType, c.url].filter(Boolean).join(' · ');
    if (meta) {
      const mLines = doc.splitTextToSize(meta, contentWidth);
      doc.text(mLines, margin, y);
      y += mLines.length * 11 + 6;
    } else {
      y += 6;
    }
  });

  // ==================== FILL TABLE OF CONTENTS ====================
  doc.setPage(tocPage);
  doc.setFont('times', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(24, 24, 27);
  doc.text('Contents', margin, 90);
  doc.setDrawColor(20, 83, 45);
  doc.setLineWidth(1);
  doc.line(margin, 102, margin + 52, 102);

  const tocEntries: { label: string; page: number }[] = [
    { label: 'I.  Family Overview & Lineage Summary', page: chOverviewPage },
    { label: 'II.  Family Member Directory', page: chDirPage },
  ];
  if (chStoriesPage) tocEntries.push({ label: 'III.  Family Chronicles & Stories', page: chStoriesPage });
  if (chHeirloomsPage) tocEntries.push({ label: 'IV.  Heirloom & Artifact Vault', page: chHeirloomsPage });
  if (chCitationsPage) tocEntries.push({ label: 'V.  Source Citation Index', page: chCitationsPage });

  let tocY = 148;
  tocEntries.forEach((entry) => {
    doc.setFont('times', 'normal');
    doc.setFontSize(13);
    doc.setTextColor(39, 39, 42);
    doc.text(entry.label, margin, tocY);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.setTextColor(113, 113, 122);
    doc.text(String(entry.page), pageWidth - margin, tocY, { align: 'right' });
    doc.setDrawColor(228, 228, 231);
    doc.setLineDashPattern([2, 3], 0);
    doc.line(margin, tocY + 6, pageWidth - margin, tocY + 6);
    doc.setLineDashPattern([], 0);
    tocY += 34;
  });

  // ==================== RUNNING HEADERS & FOOTERS ====================
  const totalPages = doc.getNumberOfPages();
  for (let p = 2; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(161, 161, 170);
    if (p > 2) {
      doc.text(tree.title, margin, 34);
      doc.text('Heritage Ledger Family Book', pageWidth - margin, 34, { align: 'right' });
      doc.setDrawColor(228, 228, 231);
      doc.setLineWidth(0.4);
      doc.line(margin, 42, pageWidth - margin, 42);
    }
    doc.text(`Page ${p} of ${totalPages}`, pageWidth / 2, pageHeight - 28, { align: 'center' });
  }

  const slug =
    tree.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'family-book';
  doc.save(`${slug}${maskLiving ? '-private' : ''}-family-book.pdf`);
}
