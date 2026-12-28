import { jsPDF } from 'jspdf';
import type { Citation, FamilyTree, Marriage, Person, Story } from '../types';

export interface PdfExportOptions {
  maskLiving?: boolean;
}

export function exportTreeToPdf(
  tree: FamilyTree,
  people: Person[],
  marriages: Marriage[],
  citations: Citation[],
  stories: Story[],
  options?: PdfExportOptions
): void {
  const maskLiving = Boolean(options?.maskLiving);
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 52;
  const contentWidth = pageWidth - margin * 2;
  let y = 64;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 56) {
      doc.addPage();
      y = 56;
    }
  };

  const displayPersonName = (p: Person | undefined): string => {
    if (!p) return 'Unknown';
    if (maskLiving && p.isLiving) {
      const init = (p.firstName || '').trim()[0]?.toUpperCase();
      return init ? `Living (${init}.)` : 'Living';
    }
    return `${p.firstName} ${p.lastName}`.trim() || 'Unknown';
  };

  const getName = (id: string) => displayPersonName(people.find((item) => item.id === id));

  // Cover / Header
  doc.setFont('times', 'bold');
  doc.setFontSize(24);
  doc.setTextColor(24, 24, 27);
  doc.text(tree.title, margin, y);
  y += 22;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(113, 113, 122);
  doc.text(
    `Archival Family Lineage Dossier  ·  ${people.length} Individuals  ·  ${marriages.length} Marriages  ·  ${citations.length} Citations${
      maskLiving ? '  ·  Privacy Mode ON' : ''
    }`,
    margin,
    y
  );
  y += 14;

  if (tree.description) {
    const descLines = doc.splitTextToSize(tree.description, contentWidth);
    doc.text(descLines, margin, y);
    y += descLines.length * 13 + 8;
  }

  doc.setDrawColor(212, 212, 216);
  doc.line(margin, y, pageWidth - margin, y);
  y += 24;

  // Section 1: Family Directory
  doc.setFont('times', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(20, 83, 45);
  doc.text('I. Individual Profiles & Lineage', margin, y);
  y += 18;

  people.forEach((p) => {
    const isMasked = maskLiving && p.isLiving;
    ensureSpace(isMasked ? 46 : 78);
    doc.setFont('times', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(24, 24, 27);
    const fullName = isMasked
      ? displayPersonName(p)
      : `${p.firstName} ${p.lastName}${p.maidenName ? ` (née ${p.maidenName})` : ''}`.trim();
    doc.text(fullName, margin, y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(82, 82, 91);
    const lifeSpan = isMasked
      ? 'Living · Details redacted'
      : p.isLiving
      ? `b. ${p.birthDate || 'Unknown'} · Living`
      : `b. ${p.birthDate || '?'} — d. ${p.deathDate || '?'}`;
    doc.text(lifeSpan, pageWidth - margin, y, { align: 'right' });
    y += 14;

    const details: string[] = [];
    if (!isMasked) {
      if (p.birthPlace) details.push(`Birthplace: ${p.birthPlace}`);
      if (!p.isLiving && p.deathPlace) details.push(`Place of passing: ${p.deathPlace}`);
      if (p.occupation) details.push(`Occupation: ${p.occupation}`);
    }
    if (p.parentIds.length > 0) {
      details.push(`Parents: ${p.parentIds.map(getName).join(' & ')}`);
    }
    if (p.spouseIds.length > 0) {
      details.push(`Spouse(s): ${p.spouseIds.map(getName).join(', ')}`);
    }

    if (details.length > 0) {
      const detailLines = doc.splitTextToSize(details.join('  ·  '), contentWidth);
      doc.text(detailLines, margin, y);
      y += detailLines.length * 12;
    }

    if (!isMasked && p.bio) {
      const bioLines = doc.splitTextToSize(p.bio.slice(0, 420), contentWidth);
      doc.setTextColor(63, 63, 70);
      doc.text(bioLines, margin, y + 3);
      y += bioLines.length * 12 + 4;
    }

    y += 10;
  });

  // Section 2: Marriages
  if (marriages.length > 0) {
    ensureSpace(60);
    y += 6;
    doc.setFont('times', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(20, 83, 45);
    doc.text('II. Marriage & Union Registry', margin, y);
    y += 18;

    marriages.forEach((m) => {
      const spA = people.find((item) => item.id === m.spouseAId);
      const spB = people.find((item) => item.id === m.spouseBId);
      const redactMarriage = maskLiving && Boolean(spA?.isLiving || spB?.isLiving);
      ensureSpace(32);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(24, 24, 27);
      doc.text(`${displayPersonName(spA)} & ${displayPersonName(spB)}`, margin, y);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(82, 82, 91);
      const info = redactMarriage
        ? `${m.status.toUpperCase()} · Date & place redacted (living spouse)`
        : `${m.status.toUpperCase()} · ${m.marriageDate || 'Date unrecorded'}${
            m.marriagePlace ? ` · ${m.marriagePlace}` : ''
          }`;
      doc.text(info, margin, y + 13);
      y += 28;
    });
  }

  // Section 3: Family Chronicles
  const exportStories = maskLiving
    ? stories.filter((s) => !s.linkedPersonIds.some((pid) => people.find((p) => p.id === pid)?.isLiving))
    : stories;

  if (exportStories.length > 0) {
    ensureSpace(60);
    y += 8;
    doc.setFont('times', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(20, 83, 45);
    doc.text('III. Family Chronicles & Milestones', margin, y);
    y += 18;

    exportStories.forEach((s) => {
      ensureSpace(65);
      doc.setFont('times', 'bold');
      doc.setFontSize(11.5);
      doc.setTextColor(24, 24, 27);
      doc.text(`${s.year} — ${s.title}`, margin, y);
      y += 14;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(63, 63, 70);
      const bodyLines = doc.splitTextToSize(s.content.slice(0, 750), contentWidth);
      doc.text(bodyLines, margin, y);
      y += bodyLines.length * 12 + 12;
    });
  }

  // Section 4: Source Citations
  const exportCitations = maskLiving
    ? citations.filter((c) => !people.find((p) => p.id === c.personId)?.isLiving)
    : citations;

  if (exportCitations.length > 0) {
    ensureSpace(60);
    y += 8;
    doc.setFont('times', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(20, 83, 45);
    doc.text('IV. Verified Source Citations', margin, y);
    y += 18;

    exportCitations.forEach((c) => {
      ensureSpace(34);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(24, 24, 27);
      doc.text(`[${c.confidence.toUpperCase()}] ${c.title} (${getName(c.personId)})`, margin, y);
      y += 12;
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(82, 82, 91);
      const meta = [c.repository, c.recordType, c.url].filter(Boolean).join(' · ');
      if (meta) {
        const metaLines = doc.splitTextToSize(meta, contentWidth);
        doc.text(metaLines, margin, y);
        y += metaLines.length * 11 + 6;
      } else {
        y += 6;
      }
    });
  }

  const slug =
    tree.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'family-dossier';
  doc.save(`${slug}${maskLiving ? '-private' : ''}-dossier.pdf`);
}
