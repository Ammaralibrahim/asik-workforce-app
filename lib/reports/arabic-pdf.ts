import path from 'node:path';
import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import { ArabicShaper } from 'arabic-persian-reshaper';
import bidiFactory from 'bidi-js';
import type {
  ReportDataset,
  ReportExceptionItem,
  ReportGroupedSection,
  ReportGroupSummarySection,
  ReportSummaryPair,
  ReportTableColumn,
} from './types';

export type {
  ReportDataset,
  ReportExceptionItem,
  ReportGroupedSection,
  ReportGroupSummarySection,
  ReportSummaryPair,
  ReportTableColumn,
};

type BidiInstanceWithMirror = ReturnType<typeof bidiFactory> & {
  getMirroredCharacter?: (ch: string) => string | null;
};

const bidi: BidiInstanceWithMirror = bidiFactory() as BidiInstanceWithMirror;
const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LATIN_OR_SYMBOL_RE =
  /[A-Za-z()[\]{}/\\—·+\-*&%$#@!?_=<>|~`'".,:;]/;

type FontFamilyKey = 'Latin' | 'LatinBold' | 'Arabic' | 'ArabicBold';

interface TextRun {
  fontKey: FontFamilyKey;
  text: string;
}

function resolveFontPath(filename: string): string {
  const localPath = path.join(process.cwd(), 'assets', 'fonts', filename);
  if (fs.existsSync(localPath)) return localPath;
  const sysPath = path.join('/usr/share/fonts/truetype/noto', filename);
  if (fs.existsSync(sysPath)) return sysPath;
  return localPath;
}

export function containsArabic(text: string): boolean {
  return ARABIC_CHAR_RE.test(text);
}

/**
 * Replaces Unicode symbols absent from NotoSans / NotoSansArabic TTFs (e.g. '→')
 * and normalizes line endings so PDFs never render tofu/missing-glyph boxes.
 */
export function sanitizePdfText(input: string): string {
  if (!input) return '';
  return input
    .replace(/\r\n/g, '\n')
    .replace(/\s*\u2192\s*/g, ' to ')
    .replace(/\s*\u2190\s*/g, ' - ')
    .replace(/\u2026/g, '...')
    .replace(/\u200E|\u200F/g, '');
}

/**
 * Shapes Arabic contextual ligatures and applies Unicode Bidi visual reordering
 * (including mirrored RTL odd-level brackets) so PDFKit renders connected,
 * properly ordered RTL Arabic alongside LTR numbers/codes and embedded English.
 */
export function preparePdfText(input: string): string {
  const clean = sanitizePdfText(input);
  if (!clean) return '';
  if (!containsArabic(clean)) return clean;

  const shaped = ArabicShaper.convertArabic(clean);

  return shaped
    .split('\n')
    .map((line) => {
      if (!containsArabic(line)) return line;
      const embedding = bidi.getEmbeddingLevels(line, 'rtl');
      const segments = bidi.getReorderSegments(line, embedding);
      const chars = Array.from(line);

      // Mirror brackets/paired punctuation at odd embedding levels BEFORE visual reordering
      for (let i = 0; i < chars.length; i++) {
        if (embedding.levels[i] % 2 === 1) {
          const mirrored = bidi.getMirroredCharacter?.(chars[i]);
          if (mirrored) chars[i] = mirrored;
        }
      }

      for (const [start, end] of segments) {
        let l = start;
        let r = end;
        while (l < r) {
          const tmp = chars[l];
          chars[l] = chars[r];
          chars[r] = tmp;
          l++;
          r--;
        }
      }
      return chars.join('');
    })
    .join('\n');
}

interface InternalPdfFontHolder {
  _font?: {
    font?: {
      hasGlyphForCodePoint?: (cp: number) => boolean;
    };
  };
}

export async function renderDatasetToPdfBuffer(
  dataset: ReportDataset
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const useLandscape = dataset.columns.length > 6;
    const doc = new PDFDocument({
      size: 'A4',
      layout: useLandscape ? 'landscape' : 'portrait',
      margin: 30,
      bufferPages: true,
      info: {
        Title: sanitizePdfText(dataset.title),
        Author: sanitizePdfText(dataset.companyName),
        Subject: sanitizePdfText(
          `${dataset.projectName} - ${dataset.operationalDate}`
        ),
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fontRegular = resolveFontPath('NotoSans-Regular.ttf');
    const fontBold = resolveFontPath('NotoSans-Bold.ttf');
    const fontArRegular = resolveFontPath('NotoSansArabic-Regular.ttf');
    const fontArBold = resolveFontPath('NotoSansArabic-Bold.ttf');

    const availableFonts = new Set<FontFamilyKey>();
    if (fs.existsSync(fontRegular)) {
      doc.registerFont('Latin', fontRegular);
      availableFonts.add('Latin');
    }
    if (fs.existsSync(fontBold)) {
      doc.registerFont('LatinBold', fontBold);
      availableFonts.add('LatinBold');
    }
    if (fs.existsSync(fontArRegular)) {
      doc.registerFont('Arabic', fontArRegular);
      availableFonts.add('Arabic');
    }
    if (fs.existsSync(fontArBold)) {
      doc.registerFont('ArabicBold', fontArBold);
      availableFonts.add('ArabicBold');
    }

    const glyphCache = new Map<FontFamilyKey, Map<number, boolean>>();

    const selectDocFont = (key: FontFamilyKey) => {
      if (availableFonts.has(key)) {
        doc.font(key);
        return;
      }
      if (key === 'ArabicBold' && availableFonts.has('Arabic')) {
        doc.font('Arabic');
        return;
      }
      if (key === 'LatinBold' && availableFonts.has('Latin')) {
        doc.font('Latin');
        return;
      }
      doc.font(key.includes('Bold') ? 'Helvetica-Bold' : 'Helvetica');
    };

    const hasGlyph = (key: FontFamilyKey, cp: number): boolean => {
      let cache = glyphCache.get(key);
      if (!cache) {
        cache = new Map();
        glyphCache.set(key, cache);
      }
      const cached = cache.get(cp);
      if (cached !== undefined) return cached;

      selectDocFont(key);
      const holder = doc as unknown as InternalPdfFontHolder;
      const fontObj = holder._font?.font;
      const result =
        fontObj && typeof fontObj.hasGlyphForCodePoint === 'function'
          ? Boolean(fontObj.hasGlyphForCodePoint(cp))
          : true;
      cache.set(cp, result);
      return result;
    };

    const pickFontForChar = (
      ch: string,
      bold: boolean,
      currentKey: FontFamilyKey | null,
      preferArabicNeutral: boolean
    ): FontFamilyKey => {
      const latinKey: FontFamilyKey = bold ? 'LatinBold' : 'Latin';
      const arabicKey: FontFamilyKey = bold ? 'ArabicBold' : 'Arabic';
      const cp = ch.codePointAt(0) ?? 32;

      if (ARABIC_CHAR_RE.test(ch)) {
        return availableFonts.has(arabicKey) ? arabicKey : latinKey;
      }

      const inArabic = availableFonts.has(arabicKey) && hasGlyph(arabicKey, cp);
      const inLatin = availableFonts.has(latinKey) && hasGlyph(latinKey, cp);

      if (inLatin && !inArabic) return latinKey;
      if (inArabic && !inLatin) return arabicKey;

      // Shared glyphs (spaces, digits 0-9, '-', ':', '.', ',')
      if (currentKey && hasGlyph(currentKey, cp)) {
        return currentKey;
      }

      if (LATIN_OR_SYMBOL_RE.test(ch) && inLatin) {
        return latinKey;
      }

      if (preferArabicNeutral && inArabic) {
        return arabicKey;
      }

      return inLatin ? latinKey : arabicKey;
    };

    const buildVisualRuns = (logicalLine: string, bold: boolean): TextRun[] => {
      const clean = sanitizePdfText(logicalLine);
      if (!clean) return [];

      const hasAr = containsArabic(clean);
      const visualLine = hasAr ? preparePdfText(clean) : clean;
      const chars = Array.from(visualLine);
      const runs: TextRun[] = [];
      let currentFont: FontFamilyKey | null = null;
      let buf = '';

      for (const ch of chars) {
        const nextFont = pickFontForChar(ch, bold, currentFont, hasAr);
        if (currentFont === null) {
          currentFont = nextFont;
          buf = ch;
        } else if (nextFont === currentFont) {
          buf += ch;
        } else {
          runs.push({ fontKey: currentFont, text: buf });
          currentFont = nextFont;
          buf = ch;
        }
      }
      if (currentFont !== null && buf) {
        runs.push({ fontKey: currentFont, text: buf });
      }
      return runs;
    };

    const measureMixedLineWidth = (
      logicalLine: string,
      fontSize: number,
      bold: boolean
    ): number => {
      const runs = buildVisualRuns(logicalLine, bold);
      if (runs.length === 0) return 0;
      let total = 0;
      doc.fontSize(fontSize);
      for (const r of runs) {
        selectDocFont(r.fontKey);
        total += doc.widthOfString(r.text);
      }
      return total;
    };

    const wrapMixedText = (
      rawText: string,
      maxWidth: number,
      fontSize: number,
      bold: boolean
    ): string[] => {
      const clean = sanitizePdfText(rawText);
      if (!clean) return [''];
      const effectiveWidth = Math.max(12, maxWidth);
      const paragraphs = clean.split('\n');
      const wrappedLines: string[] = [];

      for (const para of paragraphs) {
        if (!para.trim()) {
          wrappedLines.push('');
          continue;
        }
        if (measureMixedLineWidth(para, fontSize, bold) <= effectiveWidth) {
          wrappedLines.push(para);
          continue;
        }

        const words = para.split(/\s+/).filter(Boolean);
        let currentLine = '';

        for (const word of words) {
          const candidate = currentLine ? `${currentLine} ${word}` : word;
          if (measureMixedLineWidth(candidate, fontSize, bold) <= effectiveWidth) {
            currentLine = candidate;
          } else {
            if (currentLine) {
              wrappedLines.push(currentLine);
              currentLine = '';
            }
            if (measureMixedLineWidth(word, fontSize, bold) <= effectiveWidth) {
              currentLine = word;
            } else {
              // Long token fallback: wrap by character in logical order
              let chunk = '';
              for (const ch of Array.from(word)) {
                const next = chunk + ch;
                if (
                  chunk &&
                  measureMixedLineWidth(next, fontSize, bold) > effectiveWidth
                ) {
                  wrappedLines.push(chunk);
                  chunk = ch;
                } else {
                  chunk = next;
                }
              }
              currentLine = chunk;
            }
          }
        }
        if (currentLine) wrappedLines.push(currentLine);
      }

      return wrappedLines.length > 0 ? wrappedLines : [''];
    };

    const drawMixedLine = (
      logicalLine: string,
      x: number,
      y: number,
      width: number,
      options: {
        fontSize: number;
        color: string;
        bold?: boolean;
        align?: 'left' | 'center' | 'right';
      }
    ) => {
      const runs = buildVisualRuns(logicalLine, Boolean(options.bold));
      if (runs.length === 0) return;

      doc.fontSize(options.fontSize);
      const runWidths = runs.map((r) => {
        selectDocFont(r.fontKey);
        return doc.widthOfString(r.text);
      });
      const totalWidth = runWidths.reduce((s, w) => s + w, 0);

      let drawX = x;
      const align = options.align || 'left';
      if (align === 'right') {
        drawX = x + Math.max(0, width - totalWidth);
      } else if (align === 'center') {
        drawX = x + Math.max(0, (width - totalWidth) / 2);
      }

      doc.fillColor(options.color);
      runs.forEach((r, idx) => {
        selectDocFont(r.fontKey);
        doc.text(r.text, drawX, y, { lineBreak: false });
        drawX += runWidths[idx];
      });
    };

    const drawWrappedLines = (
      lines: string[],
      x: number,
      y: number,
      width: number,
      options: {
        fontSize: number;
        lineHeight: number;
        color: string;
        bold?: boolean;
        align?: 'left' | 'center' | 'right';
      }
    ): number => {
      let curY = y;
      for (const line of lines) {
        if (line) {
          drawMixedLine(line, x, curY, width, options);
        }
        curY += options.lineHeight;
      }
      return curY;
    };

    const pageWidth =
      doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const startX = doc.page.margins.left;
    const topMargin = doc.page.margins.top;
    const bottomLimit = doc.page.height - doc.page.margins.bottom - 28;
    const isRtl = Boolean(dataset.rtl);

    const resolveAlign = (
      col: ReportTableColumn,
      rawVal: string
    ): 'left' | 'center' | 'right' => {
      if (col.align) return col.align;
      if (containsArabic(rawVal)) return 'right';
      if (
        col.dataType === 'date' ||
        col.dataType === 'time' ||
        col.dataType === 'seq' ||
        col.dataType === 'duration_minutes' ||
        col.dataType === 'status'
      ) {
        return 'center';
      }
      if (col.isNumeric || col.dataType === 'integer' || col.dataType === 'decimal') {
        return 'right';
      }
      return isRtl ? 'right' : 'left';
    };

    const computePdfColumnWidths = (
      cols: ReportTableColumn[],
      rows: Array<Record<string, string | number>>,
      totalsRow?: Record<string, string | number>
    ): number[] => {
      if (cols.length === 0) return [];
      const sampleRows = rows.slice(0, 150);
      const rawWeights = cols.map((col) => {
        const headerW = Math.min(
          150,
          measureMixedLineWidth(col.header, 8, true) + 12
        );
        let maxContentW = headerW;
        for (const r of sampleRows) {
          const val = String(r[col.key] ?? '');
          if (!val) continue;
          const firstLine = val.split('\n')[0];
          const w = Math.min(185, measureMixedLineWidth(firstLine, 7.8, false) + 10);
          if (w > maxContentW) maxContentW = w;
        }
        if (totalsRow && totalsRow[col.key] !== undefined) {
          const tVal = String(totalsRow[col.key] ?? '');
          const w = Math.min(160, measureMixedLineWidth(tVal, 8, true) + 10);
          if (w > maxContentW) maxContentW = w;
        }

        const hintW = Math.max(26, (col.width || 12) * 4.4);
        const blended = Math.max(26, hintW * 0.45 + maxContentW * 0.55);

        // Enforce readable floors for dates/times/serial numbers
        if (col.dataType === 'seq') return Math.max(24, Math.min(34, blended));
        if (col.dataType === 'date') return Math.max(54, blended);
        if (col.dataType === 'time') return Math.max(36, blended);
        if (col.dataType === 'duration_minutes') return Math.max(44, blended);
        return blended;
      });

      const sumWeights = rawWeights.reduce((s, w) => s + w, 0) || 1;
      return rawWeights.map((w) => (w / sumWeights) * pageWidth);
    };

    // -------------------------------------------------------------------------
    // Section A: Clean Administrative Header
    // -------------------------------------------------------------------------
    let cursorY = topMargin;

    const titleLines = wrapMixedText(dataset.title, pageWidth - 20, 13.5, true);
    const subtitleLines = dataset.subtitle
      ? wrapMixedText(dataset.subtitle, pageWidth - 20, 8.8, false)
      : [];

    const dateRangeLabel =
      dataset.dateRangeEnd && dataset.dateRangeEnd !== dataset.operationalDate
        ? `${dataset.operationalDate} to ${dataset.dateRangeEnd}`
        : dataset.operationalDate;
    const metaLine = `Period: ${dateRangeLabel}  |  Prepared by: ${dataset.preparedBy}  |  Generated: ${dataset.generatedAtText}  |  Records: ${dataset.rows.length}`;
    const metaLines = wrapMixedText(metaLine, pageWidth - 20, 7.8, false);
    const filterLines = dataset.filterSummary
      ? wrapMixedText(`Filters: ${dataset.filterSummary}`, pageWidth - 20, 7.8, true)
      : [];

    const headerHeight =
      14 +
      15 +
      13 +
      titleLines.length * 16 +
      subtitleLines.length * 11 +
      metaLines.length * 10 +
      filterLines.length * 10 +
      10;

    doc
      .rect(startX, cursorY, pageWidth, headerHeight)
      .fillAndStroke('#F8FAFC', '#CBD5E1');
    doc.rect(startX, cursorY, pageWidth, 2.5).fill('#0F172A');

    let hy = cursorY + 9;
    drawMixedLine(dataset.companyName, startX + 10, hy, pageWidth - 20, {
      fontSize: 10,
      color: '#0F172A',
      bold: true,
      align: isRtl || containsArabic(dataset.companyName) ? 'right' : 'left',
    });
    hy += 13;

    const subHeader = `${dataset.projectName} · ${dataset.shiftName}`;
    drawMixedLine(subHeader, startX + 10, hy, pageWidth - 20, {
      fontSize: 8.2,
      color: '#475569',
      bold: false,
      align: isRtl || containsArabic(subHeader) ? 'right' : 'left',
    });
    hy += 14;

    hy = drawWrappedLines(titleLines, startX + 10, hy, pageWidth - 20, {
      fontSize: 13.5,
      lineHeight: 16,
      color: '#0F172A',
      bold: true,
      align: isRtl || containsArabic(dataset.title) ? 'right' : 'left',
    });

    if (subtitleLines.length > 0) {
      hy = drawWrappedLines(subtitleLines, startX + 10, hy, pageWidth - 20, {
        fontSize: 8.8,
        lineHeight: 11,
        color: '#334155',
        bold: false,
        align:
          isRtl || containsArabic(dataset.subtitle || '') ? 'right' : 'left',
      });
    }

    hy += 2;
    hy = drawWrappedLines(metaLines, startX + 10, hy, pageWidth - 20, {
      fontSize: 7.8,
      lineHeight: 10,
      color: '#475569',
      bold: false,
      align: isRtl ? 'right' : 'left',
    });

    if (filterLines.length > 0) {
      hy = drawWrappedLines(filterLines, startX + 10, hy, pageWidth - 20, {
        fontSize: 7.8,
        lineHeight: 10,
        color: '#4C1D95',
        bold: true,
        align: isRtl ? 'right' : 'left',
      });
    }

    cursorY += headerHeight + 10;

    // -------------------------------------------------------------------------
    // Section B: Executive Summary KPI Grid (renders all metrics cleanly)
    // -------------------------------------------------------------------------
    if (dataset.summaryPairs.length > 0) {
      const colsPerRow = Math.min(4, dataset.summaryPairs.length);
      const gap = 6;
      const boxW = (pageWidth - gap * (colsPerRow - 1)) / colsPerRow;

      for (let i = 0; i < dataset.summaryPairs.length; i += colsPerRow) {
        const chunk = dataset.summaryPairs.slice(i, i + colsPerRow);
        const preparedBoxes = chunk.map((pair) => ({
          labelLines: wrapMixedText(pair.label, boxW - 14, 7.2, false).slice(0, 2),
          valueLines: wrapMixedText(pair.value, boxW - 14, 9.8, true).slice(0, 2),
          labelAr: containsArabic(pair.label),
          valueAr: containsArabic(pair.value),
        }));

        const maxLabelH = Math.max(
          9,
          ...preparedBoxes.map((b) => b.labelLines.length * 9)
        );
        const maxValH = Math.max(
          12,
          ...preparedBoxes.map((b) => b.valueLines.length * 12)
        );
        const boxH = maxLabelH + maxValH + 14;

        if (cursorY + boxH > bottomLimit) {
          doc.addPage();
          cursorY = topMargin;
        }

        preparedBoxes.forEach((b, idx) => {
          const visualIdx = isRtl ? chunk.length - 1 - idx : idx;
          const bx = startX + visualIdx * (boxW + gap);
          doc
            .rect(bx, cursorY, boxW, boxH)
            .fillAndStroke('#FFFFFF', '#CBD5E1');
          drawWrappedLines(b.labelLines, bx + 7, cursorY + 6, boxW - 14, {
            fontSize: 7.2,
            lineHeight: 9,
            color: '#64748B',
            bold: false,
            align: isRtl || b.labelAr ? 'right' : 'left',
          });
          drawWrappedLines(
            b.valueLines,
            bx + 7,
            cursorY + 6 + maxLabelH + 2,
            boxW - 14,
            {
              fontSize: 9.8,
              lineHeight: 12,
              color: '#0F172A',
              bold: true,
              align: isRtl || b.valueAr ? 'right' : 'left',
            }
          );
        });

        cursorY += boxH + 6;
      }
      cursorY += 4;
    }

    // -------------------------------------------------------------------------
    // Section C: Main Data Table (RTL visual column order when dataset.rtl)
    // -------------------------------------------------------------------------
    const visualColumns = isRtl
      ? [...dataset.columns].reverse()
      : dataset.columns;
    const allMainRows =
      dataset.groupedSections && dataset.groupedSections.length > 0
        ? dataset.groupedSections.flatMap((s) => s.rows)
        : dataset.rows;
    const colWidths = computePdfColumnWidths(
      visualColumns,
      allMainRows,
      dataset.totalsRow
    );

    const drawStyledHeader = (
      yPos: number,
      cols: ReportTableColumn[],
      widths: number[]
    ): number => {
      const wrappedHeaders = cols.map((col, idx) =>
        wrapMixedText(col.header, Math.max(10, widths[idx] - 8), 8, true)
      );
      const maxLines = Math.max(1, ...wrappedHeaders.map((l) => l.length));
      const headerH = Math.max(22, maxLines * 10 + 8);

      doc.rect(startX, yPos, pageWidth, headerH).fill('#1E293B');
      let cx = startX;
      cols.forEach((col, i) => {
        if (i > 0) {
          doc
            .moveTo(cx, yPos)
            .lineTo(cx, yPos + headerH)
            .lineWidth(0.5)
            .stroke('#334155');
        }
        const align: 'left' | 'center' | 'right' =
          col.align ||
          (containsArabic(col.header) || isRtl ? 'center' : 'left');
        const textBlockH = wrappedHeaders[i].length * 10;
        const textY = yPos + Math.max(4, (headerH - textBlockH) / 2);
        drawWrappedLines(wrappedHeaders[i], cx + 4, textY, widths[i] - 8, {
          fontSize: 8,
          lineHeight: 10,
          color: '#FFFFFF',
          bold: true,
          align,
        });
        cx += widths[i];
      });
      return yPos + headerH;
    };

    const drawStyledRow = (params: {
      row: Record<string, string | number>;
      cols: ReportTableColumn[];
      widths: number[];
      fill: string;
      borderColor: string;
      bold?: boolean;
      repeatHeaderOnBreak: () => number;
    }) => {
      const fontSize = params.bold ? 8 : 7.8;
      const lineHeight = 10.2;
      const cellLines = params.cols.map((col, cIdx) => {
        const rawVal = String(params.row[col.key] ?? '');
        return {
          rawVal,
          lines: wrapMixedText(
            rawVal,
            Math.max(10, params.widths[cIdx] - 8),
            fontSize,
            Boolean(params.bold)
          ),
        };
      });

      const maxLines = Math.max(1, ...cellLines.map((c) => c.lines.length));
      const rowHeight = Math.max(19, maxLines * lineHeight + 7);

      if (cursorY + rowHeight > bottomLimit) {
        doc.addPage();
        cursorY = params.repeatHeaderOnBreak();
      }

      doc
        .rect(startX, cursorY, pageWidth, rowHeight)
        .lineWidth(0.5)
        .fillAndStroke(params.fill, params.borderColor);

      let cx = startX;
      params.cols.forEach((col, cIdx) => {
        if (cIdx > 0) {
          doc
            .moveTo(cx, cursorY)
            .lineTo(cx, cursorY + rowHeight)
            .lineWidth(0.5)
            .stroke('#E2E8F0');
        }
        const cell = cellLines[cIdx];
        if (cell.rawVal) {
          const textBlockH = cell.lines.length * lineHeight;
          const textY = cursorY + Math.max(3.5, (rowHeight - textBlockH) / 2);
          drawWrappedLines(cell.lines, cx + 4, textY, params.widths[cIdx] - 8, {
            fontSize,
            lineHeight,
            color: '#0F172A',
            bold: Boolean(params.bold),
            align: resolveAlign(col, cell.rawVal),
          });
        }
        cx += params.widths[cIdx];
      });

      cursorY += rowHeight;
    };

    const drawGroupBanner = (title: string, count: number) => {
      const label = `${title} (${count})`;
      const lines = wrapMixedText(label, pageWidth - 16, 8.6, true);
      const bannerH = Math.max(21, lines.length * 11 + 7);

      // Ensure banner stays paired with at least 1 row underneath it
      if (cursorY + bannerH + 24 > bottomLimit) {
        doc.addPage();
        cursorY = drawStyledHeader(topMargin, visualColumns, colWidths);
      }

      doc
        .rect(startX, cursorY, pageWidth, bannerH)
        .lineWidth(0.6)
        .fillAndStroke('#E2E8F0', '#94A3B8');
      drawWrappedLines(lines, startX + 8, cursorY + 4.5, pageWidth - 16, {
        fontSize: 8.6,
        lineHeight: 11,
        color: '#0F172A',
        bold: true,
        align: isRtl || containsArabic(label) ? 'right' : 'left',
      });
      cursorY += bannerH;
    };

    cursorY = drawStyledHeader(cursorY, visualColumns, colWidths);

    if (dataset.groupedSections && dataset.groupedSections.length > 0) {
      dataset.groupedSections.forEach((sec) => {
        drawGroupBanner(sec.title, sec.rows.length);
        sec.rows.forEach((row, rIdx) =>
          drawStyledRow({
            row,
            cols: visualColumns,
            widths: colWidths,
            fill: rIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC',
            borderColor: '#CBD5E1',
            repeatHeaderOnBreak: () =>
              drawStyledHeader(topMargin, visualColumns, colWidths),
          })
        );
      });
    } else if (dataset.rows.length === 0) {
      const emptyMsg =
        dataset.emptyMessage || 'No records for this selection.';
      const lines = wrapMixedText(emptyMsg, pageWidth - 20, 8.5, false);
      const boxH = Math.max(28, lines.length * 11 + 12);
      doc
        .rect(startX, cursorY, pageWidth, boxH)
        .fillAndStroke('#FFFFFF', '#E2E8F0');
      drawWrappedLines(lines, startX + 10, cursorY + 8, pageWidth - 20, {
        fontSize: 8.5,
        lineHeight: 11,
        color: '#64748B',
        align: isRtl || containsArabic(emptyMsg) ? 'right' : 'center',
      });
      cursorY += boxH;
    } else {
      dataset.rows.forEach((row, rIdx) =>
        drawStyledRow({
          row,
          cols: visualColumns,
          widths: colWidths,
          fill: rIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC',
          borderColor: '#CBD5E1',
          repeatHeaderOnBreak: () =>
            drawStyledHeader(topMargin, visualColumns, colWidths),
        })
      );
    }

    if (dataset.totalsRow) {
      drawStyledRow({
        row: dataset.totalsRow,
        cols: visualColumns,
        widths: colWidths,
        fill: '#F5F3FF',
        borderColor: '#C4B5FD',
        bold: true,
        repeatHeaderOnBreak: () =>
          drawStyledHeader(topMargin, visualColumns, colWidths),
      });
    }

    // -------------------------------------------------------------------------
    // Section D: Group Summary Table
    // -------------------------------------------------------------------------
    if (dataset.groupSummary && dataset.groupSummary.rows.length > 0) {
      cursorY += 14;
      if (cursorY + 68 > bottomLimit) {
        doc.addPage();
        cursorY = topMargin;
      }

      const gsTitleLines = wrapMixedText(
        dataset.groupSummary.title,
        pageWidth,
        10,
        true
      );
      cursorY = drawWrappedLines(gsTitleLines, startX, cursorY, pageWidth, {
        fontSize: 10,
        lineHeight: 13,
        color: '#0F172A',
        bold: true,
        align:
          isRtl || containsArabic(dataset.groupSummary.title) ? 'right' : 'left',
      });
      cursorY += 4;

      const gsCols = isRtl
        ? [...dataset.groupSummary.columns].reverse()
        : dataset.groupSummary.columns;
      const gsWidths = computePdfColumnWidths(
        gsCols,
        dataset.groupSummary.rows,
        dataset.groupSummary.totalsRow
      );

      cursorY = drawStyledHeader(cursorY, gsCols, gsWidths);

      for (const [rIdx, gRow] of dataset.groupSummary.rows.entries()) {
        drawStyledRow({
          row: gRow,
          cols: gsCols,
          widths: gsWidths,
          fill: rIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC',
          borderColor: '#CBD5E1',
          repeatHeaderOnBreak: () => drawStyledHeader(topMargin, gsCols, gsWidths),
        });
      }

      if (dataset.groupSummary.totalsRow) {
        drawStyledRow({
          row: dataset.groupSummary.totalsRow,
          cols: gsCols,
          widths: gsWidths,
          fill: '#F5F3FF',
          borderColor: '#C4B5FD',
          bold: true,
          repeatHeaderOnBreak: () => drawStyledHeader(topMargin, gsCols, gsWidths),
        });
      }
    }

    // -------------------------------------------------------------------------
    // Section E: Actionable Exceptions Only (omit empty/boilerplate info)
    // -------------------------------------------------------------------------
    const actionableExceptions = (dataset.exceptions || []).filter(
      (e) => e.severity !== 'info'
    );
    if (actionableExceptions.length > 0) {
      cursorY += 12;
      if (cursorY + 42 > bottomLimit) {
        doc.addPage();
        cursorY = topMargin;
      }

      drawMixedLine('Exceptions & Attention Items', startX, cursorY, pageWidth, {
        fontSize: 9.5,
        color: '#0F172A',
        bold: true,
        align: isRtl ? 'right' : 'left',
      });
      cursorY += 14;

      for (const exc of actionableExceptions.slice(0, 15)) {
        const prefix =
          exc.severity === 'blocking' ? 'Action Required —' : 'Attention —';
        const line = `${prefix} ${exc.title}: ${exc.detail}`;
        const lines = wrapMixedText(line, pageWidth - 12, 7.8, false);
        const itemH = lines.length * 10 + 4;
        if (cursorY + itemH > bottomLimit) {
          doc.addPage();
          cursorY = topMargin;
        }
        drawWrappedLines(lines, startX + 6, cursorY, pageWidth - 12, {
          fontSize: 7.8,
          lineHeight: 10,
          color: exc.severity === 'blocking' ? '#B91C1C' : '#92400E',
          align: isRtl || containsArabic(line) ? 'right' : 'left',
        });
        cursorY += itemH;
      }
    }

    // -------------------------------------------------------------------------
    // Notes & Signatures
    // -------------------------------------------------------------------------
    if (dataset.notes && dataset.notes.trim()) {
      cursorY += 8;
      const noteText = `Notes: ${dataset.notes.trim()}`;
      const noteLines = wrapMixedText(noteText, pageWidth, 8.2, false);
      const noteH = noteLines.length * 11 + 4;
      if (cursorY + noteH > bottomLimit) {
        doc.addPage();
        cursorY = topMargin;
      }
      cursorY = drawWrappedLines(noteLines, startX, cursorY, pageWidth, {
        fontSize: 8.2,
        lineHeight: 11,
        color: '#475569',
        align: isRtl || containsArabic(noteText) ? 'right' : 'left',
      });
      cursorY += 4;
    }

    if (dataset.includeSignatures) {
      cursorY += 16;
      if (cursorY + 52 > bottomLimit) {
        doc.addPage();
        cursorY = topMargin + 8;
      }
      const sigWidth = pageWidth / 3;
      const labels = [
        { title: 'Prepared By', name: dataset.preparedBy || '________________' },
        { title: 'Reviewed By', name: dataset.reviewedBy || '________________' },
        { title: 'Approved By', name: dataset.approvedBy || '________________' },
      ];
      labels.forEach((sig, i) => {
        const sx = startX + i * sigWidth;
        drawMixedLine(sig.title, sx, cursorY, sigWidth - 20, {
          fontSize: 8,
          color: '#475569',
          bold: true,
          align: 'left',
        });
        drawMixedLine(sig.name, sx, cursorY + 13, sigWidth - 20, {
          fontSize: 8.8,
          color: '#0F172A',
          bold: false,
          align: 'left',
        });
        doc
          .moveTo(sx, cursorY + 32)
          .lineTo(sx + sigWidth - 24, cursorY + 32)
          .lineWidth(0.6)
          .stroke('#94A3B8');
      });
    }

    // -------------------------------------------------------------------------
    // Page Footers (properly shaped for Arabic & Latin company names)
    // -------------------------------------------------------------------------
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const footerY = doc.page.height - doc.page.margins.bottom + 8;
      doc
        .moveTo(startX, footerY - 4)
        .lineTo(startX + pageWidth, footerY - 4)
        .lineWidth(0.4)
        .stroke('#E2E8F0');
      const footerText = `${dataset.companyName} · ${dataset.shiftName} · Page ${i + 1} of ${range.count}`;
      drawMixedLine(footerText, startX, footerY, pageWidth, {
        fontSize: 7.5,
        color: '#64748B',
        bold: false,
        align: 'center',
      });
    }

    doc.end();
  });
}
