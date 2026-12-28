import { jsPDF } from 'jspdf';
import type { FamilyRecipe, FamilyTree, Person } from '../types';

export function exportCookbookPdf(
  tree: FamilyTree,
  recipes: FamilyRecipe[],
  people: Person[]
): void {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 56;
  const contentWidth = pageWidth - margin * 2;
  const personMap = new Map(people.map((p) => [p.id, p]));

  const getName = (id: string) => {
    const p = personMap.get(id);
    return p ? `${p.firstName} ${p.lastName}`.trim() : '';
  };

  // Cover page
  doc.setFillColor(120, 53, 15);
  doc.rect(0, 0, pageWidth, 14, 'F');
  doc.rect(0, pageHeight - 14, pageWidth, 14, 'F');
  doc.setDrawColor(146, 64, 14);
  doc.setLineWidth(0.75);
  doc.rect(36, 36, pageWidth - 72, pageHeight - 72);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(120, 53, 15);
  doc.text('HERITAGE LEDGER  ·  FAMILY COOKBOOK', pageWidth / 2, 200, { align: 'center' });

  doc.setFont('times', 'bold');
  doc.setFontSize(34);
  doc.setTextColor(24, 24, 27);
  const titleLines = doc.splitTextToSize(`${tree.title} Cookbook`, contentWidth - 40);
  doc.text(titleLines, pageWidth / 2, 260, { align: 'center' });

  const afterTitle = 260 + titleLines.length * 38;
  doc.setFont('times', 'italic');
  doc.setFontSize(13);
  doc.setTextColor(82, 82, 91);
  doc.text(
    `Treasured recipes, traditions & flavors passed through the generations`,
    pageWidth / 2,
    afterTitle + 28,
    { align: 'center' }
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(113, 113, 122);
  doc.text(
    `${recipes.length} Family Recipe${recipes.length === 1 ? '' : 's'}  ·  Compiled ${new Date().toLocaleDateString()}`,
    pageWidth / 2,
    pageHeight - 130,
    { align: 'center' }
  );

  // Recipe pages
  const sorted = [...recipes].sort((a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title));

  sorted.forEach((r) => {
    doc.addPage();
    let y = 72;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(146, 64, 14);
    const headerMeta = [r.category.toUpperCase(), r.originYear, r.servings ? `SERVES ${r.servings}` : '']
      .filter(Boolean)
      .join('  ·  ');
    doc.text(headerMeta, margin, y);
    y += 22;

    doc.setFont('times', 'bold');
    doc.setFontSize(22);
    doc.setTextColor(24, 24, 27);
    const rTitleLines = doc.splitTextToSize(r.title, contentWidth);
    doc.text(rTitleLines, margin, y);
    y += rTitleLines.length * 24 + 4;

    const linkedNames = r.linkedPersonIds.map(getName).filter(Boolean);
    if (linkedNames.length > 0) {
      doc.setFont('times', 'italic');
      doc.setFontSize(11);
      doc.setTextColor(82, 82, 91);
      doc.text(`From the kitchen of: ${linkedNames.join(', ')}`, margin, y);
      y += 18;
    }

    doc.setDrawColor(212, 212, 216);
    doc.line(margin, y, pageWidth - margin, y);
    y += 20;

    if (r.imageData && r.imageData.startsWith('data:image/')) {
      try {
        const format = r.imageData.includes('image/png') ? 'PNG' : 'JPEG';
        doc.addImage(r.imageData, format, pageWidth - margin - 140, y, 140, 110);
      } catch {
        // Skip invalid image
      }
    }

    const introWidth = r.imageData ? contentWidth - 158 : contentWidth;
    if (r.tradition) {
      doc.setFont('times', 'italic');
      doc.setFontSize(10.5);
      doc.setTextColor(63, 63, 70);
      const tLines = doc.splitTextToSize(r.tradition, introWidth);
      doc.text(tLines, margin, y + 10);
      y += Math.max(tLines.length * 14 + 18, r.imageData ? 124 : 0);
    } else if (r.imageData) {
      y += 124;
    }

    // Ingredients
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(120, 53, 15);
    doc.text('INGREDIENTS', margin, y);
    y += 16;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(39, 39, 42);
    const ingLines = doc.splitTextToSize(r.ingredients, contentWidth);
    ingLines.forEach((line: string) => {
      if (y > pageHeight - 64) {
        doc.addPage();
        y = 64;
      }
      doc.text(line, margin, y);
      y += 14;
    });

    y += 16;
    if (y > pageHeight - 90) {
      doc.addPage();
      y = 64;
    }

    // Instructions
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(120, 53, 15);
    doc.text('PREPARATION', margin, y);
    y += 16;

    doc.setFont('times', 'normal');
    doc.setFontSize(11);
    doc.setTextColor(24, 24, 27);
    const instLines = doc.splitTextToSize(r.instructions, contentWidth);
    instLines.forEach((line: string) => {
      if (y > pageHeight - 64) {
        doc.addPage();
        y = 64;
      }
      doc.text(line, margin, y);
      y += 15;
    });
  });

  // Page numbers
  const totalPages = doc.getNumberOfPages();
  for (let p = 2; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(161, 161, 170);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth / 2, pageHeight - 28, { align: 'center' });
  }

  const slug =
    tree.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'family';
  doc.save(`${slug}-heritage-cookbook.pdf`);
}
