import { jsPDF } from 'jspdf';
import type { FamilyContact } from '../types';

function slug(str: string): string {
  return (
    str
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'heritage-ledger'
  );
}

/**
 * Exports a clean, printable Family Contact Directory PDF formatted in two
 * columns for reunions, holiday card lists, and offline keepsake binders.
 */
export function exportFamilyDirectoryPdf(
  treeTitle: string,
  contacts: FamilyContact[]
): void {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 44;
  const maxW = pageW - margin * 2;
  const colGap = 24;
  const colW = (maxW - colGap) / 2;

  const sorted = [...contacts].sort((a, b) => a.fullName.localeCompare(b.fullName));

  const drawHeader = (isFirst: boolean) => {
    doc.setFillColor(6, 78, 59);
    doc.rect(0, 0, pageW, 12, 'F');
    let y = margin;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(113, 113, 122);
    doc.text(`${treeTitle} · Private Family Directory`, margin, y);
    y += 20;

    if (isFirst) {
      doc.setFont('times', 'bold');
      doc.setFontSize(22);
      doc.setTextColor(24, 24, 27);
      doc.text('Family Contact Book', margin, y);
      y += 15;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(82, 82, 91);
      doc.text(
        `${sorted.length} ${sorted.length === 1 ? 'household entry' : 'household entries'} · For private family use only.`,
        margin,
        y
      );
      y += 22;
    } else {
      y += 4;
    }

    doc.setDrawColor(212, 212, 216);
    doc.setLineWidth(0.75);
    doc.line(margin, y, pageW - margin, y);
    return y + 18;
  };

  let startY = drawHeader(true);
  let y = startY;

  if (sorted.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(10);
    doc.setTextColor(113, 113, 122);
    doc.text('No contacts have been saved in this family directory yet.', margin, y);
  } else {
    let col = 0; // 0 = left, 1 = right
    let rowMaxY = y;

    const measureCardHeight = (c: FamilyContact): number => {
      let h = 18; // name line
      if (c.relationshipNote) h += 12;
      if (c.phone) h += 12;
      if (c.email) h += 12;
      if (c.mailingAddress) {
        const lines = doc.splitTextToSize(c.mailingAddress, colW - 18) as string[];
        h += lines.length * 11 + 2;
      }
      if (c.notes) {
        const lines = doc.splitTextToSize(c.notes, colW - 18) as string[];
        h += Math.min(lines.length, 3) * 10.5 + 3;
      }
      return h + 16;
    };

    sorted.forEach((c) => {
      const cardH = measureCardHeight(c);
      if (col === 0 && y + cardH > pageH - margin) {
        doc.addPage();
        startY = drawHeader(false);
        y = startY;
        rowMaxY = y;
      }

      const x = margin + col * (colW + colGap);
      doc.setDrawColor(228, 228, 231);
      doc.setFillColor(250, 250, 249);
      doc.setLineWidth(0.6);
      doc.roundedRect(x, y, colW, cardH - 6, 4, 4, 'FD');

      let cy = y + 15;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(24, 24, 27);
      const nameLine = (doc.splitTextToSize(c.fullName, colW - 16) as string[])[0] || c.fullName;
      doc.text(nameLine, x + 9, cy);
      cy += 12;

      if (c.relationshipNote) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.2);
        doc.setTextColor(6, 95, 70);
        const relLine =
          (doc.splitTextToSize(c.relationshipNote, colW - 16) as string[])[0] || c.relationshipNote;
        doc.text(relLine, x + 9, cy);
        cy += 12;
      }

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(63, 63, 70);

      if (c.phone) {
        doc.text(`Tel: ${c.phone}`, x + 9, cy);
        cy += 12;
      }
      if (c.email) {
        const emailLine =
          (doc.splitTextToSize(`Email: ${c.email}`, colW - 16) as string[])[0] || c.email;
        doc.text(emailLine, x + 9, cy);
        cy += 12;
      }
      if (c.mailingAddress) {
        const lines = doc.splitTextToSize(c.mailingAddress, colW - 18) as string[];
        doc.text(lines, x + 9, cy);
        cy += lines.length * 11 + 2;
      }
      if (c.notes) {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(7.8);
        doc.setTextColor(113, 113, 122);
        const lines = (doc.splitTextToSize(c.notes, colW - 18) as string[]).slice(0, 3);
        doc.text(lines, x + 9, cy);
      }

      rowMaxY = Math.max(rowMaxY, y + cardH + 6);
      if (col === 0) {
        col = 1;
      } else {
        col = 0;
        y = rowMaxY;
      }
    });
  }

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

  doc.save(`${slug(treeTitle)}-family-directory.pdf`);
}
