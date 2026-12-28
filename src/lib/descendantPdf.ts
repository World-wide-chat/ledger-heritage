import { jsPDF } from 'jspdf';
import type { Marriage, Person } from '../types';

export interface DescendantRegisterEntry {
  number: number;
  generation: number;
  person: Person;
  spouses: Person[];
  children: Person[];
  parentNumber: number | null;
}

function safeName(p: Person | undefined): string {
  if (!p) return 'Unknown';
  return `${p.firstName} ${p.lastName}`.trim() || 'Unnamed';
}

function lifeLabel(p: Person): string {
  const b = p.birthDate?.trim() || '?';
  const d = p.isLiving ? 'Living' : p.deathDate?.trim() || '?';
  return `${b} – ${d}`;
}

function slug(str: string): string {
  return (
    str
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'heritage-ledger'
  );
}

function parseBirthYear(p: Person): number {
  const m = p.birthDate?.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  return m ? parseInt(m[1], 10) : 9999;
}

/**
 * Builds a deterministic NGSQ-style breadth-first descendant register starting from rootPerson.
 */
export function buildDescendantRegister(
  rootPerson: Person,
  allPeople: Person[],
  marriages: Marriage[],
  maxGenerations = 5
): DescendantRegisterEntry[] {
  const personMap = new Map(allPeople.map((p) => [p.id, p]));
  const visited = new Set<string>([rootPerson.id]);
  const numMap = new Map<string, number>();
  const entries: DescendantRegisterEntry[] = [];

  const queue: Array<{ person: Person; generation: number; parentNumber: number | null }> = [
    { person: rootPerson, generation: 1, parentNumber: null },
  ];

  let counter = 1;
  while (queue.length > 0) {
    const current = queue.shift()!;
    const number = counter++;
    numMap.set(current.person.id, number);

    const spouseIds = Array.from(
      new Set([
        ...current.person.spouseIds,
        ...allPeople
          .filter((p) => p.spouseIds.includes(current.person.id))
          .map((p) => p.id),
        ...marriages
          .filter(
            (m) => m.spouseAId === current.person.id || m.spouseBId === current.person.id
          )
          .map((m) => (m.spouseAId === current.person.id ? m.spouseBId : m.spouseAId)),
      ])
    ).filter((id) => id !== current.person.id);

    const spouses = spouseIds
      .map((id) => personMap.get(id))
      .filter((p): p is Person => Boolean(p));

    const children = allPeople
      .filter((other) => other.parentIds.includes(current.person.id))
      .sort((a, b) => parseBirthYear(a) - parseBirthYear(b));

    entries.push({
      number,
      generation: current.generation,
      person: current.person,
      spouses,
      children,
      parentNumber: current.parentNumber,
    });

    if (current.generation < maxGenerations) {
      children.forEach((child) => {
        if (!visited.has(child.id)) {
          visited.add(child.id);
          queue.push({
            person: child,
            generation: current.generation + 1,
            parentNumber: number,
          });
        }
      });
    }
  }

  return entries;
}

/**
 * Exports a clean printable NGSQ-style descendant register PDF starting from rootPerson.
 */
export function exportDescendantRegisterPdf(
  treeTitle: string,
  rootPerson: Person,
  allPeople: Person[],
  marriages: Marriage[]
): void {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 46;
  const maxW = pageW - margin * 2;
  let y = margin;

  const ensureSpace = (needed = 30) => {
    if (y + needed > pageH - margin) {
      doc.addPage();
      y = margin;
    }
  };

  // Top emerald band
  doc.setFillColor(6, 78, 59);
  doc.rect(0, 0, pageW, 12, 'F');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(113, 113, 122);
  doc.text(`${treeTitle} · Descendant Register Report`, margin, y);
  y += 22;

  doc.setFont('times', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(24, 24, 27);
  doc.text(`Descendants of ${safeName(rootPerson)}`, margin, y);
  y += 18;

  const entries = buildDescendantRegister(rootPerson, allPeople, marriages, 6);
  const maxGen = entries.reduce((acc, e) => Math.max(acc, e.generation), 1);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(82, 82, 91);
  doc.text(
    `${entries.length} ${entries.length === 1 ? 'person' : 'people'} across ${maxGen} ${
      maxGen === 1 ? 'generation' : 'generations'
    }`,
    margin,
    y
  );
  y += 22;

  let currentGen = 0;
  entries.forEach((entry) => {
    if (entry.generation !== currentGen) {
      currentGen = entry.generation;
      ensureSpace(36);
      y += 8;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(6, 78, 59);
      doc.text(`GENERATION ${currentGen}`, margin, y);
      y += 4;
      doc.setDrawColor(209, 213, 219);
      doc.setLineWidth(0.75);
      doc.line(margin, y, pageW - margin, y);
      y += 14;
    }

    ensureSpace(44);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(24, 24, 27);
    doc.text(`${entry.number}. ${safeName(entry.person)}`, margin, y);
    y += 13;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(63, 63, 70);
    const vitals = [
      lifeLabel(entry.person),
      entry.person.birthPlace ? `b. ${entry.person.birthPlace}` : '',
      entry.person.occupation || '',
    ]
      .filter(Boolean)
      .join(' · ');
    const vitalLines = doc.splitTextToSize(vitals, maxW - 14) as string[];
    vitalLines.forEach((line) => {
      ensureSpace(14);
      doc.text(line, margin + 14, y);
      y += 13;
    });

    if (entry.spouses.length > 0) {
      const spouseLine = `Spouse: ${entry.spouses
        .map((sp) => `${safeName(sp)} (${lifeLabel(sp)})`)
        .join('; ')}`;
      const lines = doc.splitTextToSize(spouseLine, maxW - 14) as string[];
      doc.setFont('helvetica', 'italic');
      lines.forEach((line) => {
        ensureSpace(14);
        doc.text(line, margin + 14, y);
        y += 13;
      });
    }

    if (entry.children.length > 0) {
      const childLine = `Children (${entry.children.length}): ${entry.children
        .map((c) => `${safeName(c)} (${c.birthDate?.slice(0, 4) || '?'})`)
        .join(', ')}`;
      const lines = doc.splitTextToSize(childLine, maxW - 14) as string[];
      doc.setFont('helvetica', 'normal');
      lines.forEach((line) => {
        ensureSpace(14);
        doc.text(line, margin + 14, y);
        y += 13;
      });
    }

    y += 8;
  });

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

  doc.save(`${slug(safeName(rootPerson))}-descendants.pdf`);
}
