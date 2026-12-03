import ExcelJS from 'exceljs';
import { parseSmartCellValue } from './universalExtractor.js';
import { analyzeSheet, computeGroupBy } from './dataAnalyzer.js';

export const EXCEL_THEMES = {
  'ornate-navy': {
    id: 'ornate-navy',
    name: 'Ornate Navy',
    headerBg: 'FF173753',
    headerFg: 'FFFFFFFF',
    accent: 'FF1E496E',
    bannerBg: 'FFEBF3FA',
    bannerFg: 'FF173753',
    subBannerBg: 'FFF4F8FC',
    subBannerFg: 'FF334E68',
    zebraBg: 'FFF8FBFE',
    totalBg: 'FFE2EEF8',
    subTotalBg: 'FFEDF4FB',
    totalFg: 'FF102A43',
    borderLight: 'FFCBD5E1',
    tabColor: '173753',
  },
};

function computeAutoColumnWidths(headers, rows, bannerRows, footerRows, cellImages = {}) {
  const numCols = headers.length;
  const widths = headers.map((h) => Math.max(9, getMaxLineLength(String(h || '')) + 5));

  const inspectRow = (row) => {
    if (!row) return;
    for (let c = 0; c < Math.min(numCols, row.length); c++) {
      const len = getMaxLineLength(String(row[c] ?? ''));
      if (len + 4 > widths[c]) {
        widths[c] = Math.min(54, len + 4);
      }
    }
  };

  rows.forEach(inspectRow);
  footerRows.forEach(inspectRow);
  bannerRows.forEach((b) => {
    if (b.length > 1) inspectRow(b);
  });

  for (const key of Object.keys(cellImages)) {
    const [, colStr] = key.split(':');
    const c = parseInt(colStr, 10);
    if (!Number.isNaN(c) && c >= 0 && c < numCols) {
      widths[c] = Math.max(widths[c], 18);
    }
  }

  return widths.map((w) => Math.max(9, Math.min(54, Math.ceil(w))));
}

function getMaxLineLength(str) {
  if (!str) return 0;
  return str.split(/\r?\n/).reduce((m, line) => Math.max(m, line.length), 0);
}

function computeAutoRowHeight(cells, colWidths, minHeight = 20, hasImage = false) {
  let maxLines = 1;
  for (let c = 0; c < cells.length; c++) {
    const text = String(cells[c] ?? '');
    if (!text) continue;
    const colW = Math.max(8, (colWidths[c] || 14) - 2);
    const lines = text.split(/\r?\n/);
    let totalLines = 0;
    for (const ln of lines) {
      totalLines += Math.max(1, Math.ceil(ln.length / colW));
    }
    if (totalLines > maxLines) maxLines = totalLines;
  }
  const textHeight = Math.max(minHeight, maxLines * 15 + 6);
  return hasImage ? Math.max(textHeight, 84) : textHeight;
}

/**
 * Determine the cleanest Excel number format per column based on header name and observed decimals.
 */
function inferColumnNumberFormat(header, rows, colIdx) {
  const h = String(header || '').toLowerCase();
  if (/^(sr|sl|s\.?\s*no|serial|hsn|sac|pin|zip)/i.test(h)) {
    return '0';
  }
  if (/\b(pcs|qty|quantity|count|label|no\.?\s*of)\b/i.test(h)) {
    return '#,##0';
  }

  let maxDecimals = 0;
  let hasAnyDecimal = false;
  for (const r of rows) {
    const raw = String(r[colIdx] ?? '').trim();
    if (!raw) continue;
    const m = raw.match(/\.(\d+)/);
    if (m) {
      hasAnyDecimal = true;
      if (m[1].length > maxDecimals) maxDecimals = Math.min(4, m[1].length);
    }
  }

  if (/\b(wt|weight|gwt|nwt|carat|gm|gms)\b/i.test(h) || maxDecimals >= 3) {
    return '#,##0.000';
  }
  if (hasAnyDecimal || /\b(amt|amount|rate|cash|bank|card|gpay|chq|rtgs|debit|credit|balance|due|total|gst|cgst|sgst|igst|sale|receipt|payment|price|value|disc)\b/i.test(h)) {
    return '#,##0.00';
  }
  return '#,##0';
}

export function isTotalLikeRow(row, rowIdx = -1, totalRows = 0) {
  if (!row || !row.length) return false;
  const checkCols = Math.min(7, row.length);
  for (let c = 0; c < checkCols; c++) {
    const val = String(row[c] ?? '').trim();
    if (
      val &&
      /^(total|grand\s*total|sub\s*total|subtotal|net\s*cash(\s*balance)?|net\s*total|net\s*amount|closing(\s*balance)?|opening\s*balance|balance\s*c\/[df]|balance\s*b\/[df]|balance\s*(dr|cr)\b|previous\s*o\/s|total\s*receipt|total\s*payment|total\s*of\b|round\s*off|gross\s*amount)/i.test(
        val
      )
    ) {
      return true;
    }
  }

  // Detect unlabeled bottom PDF summary total rows (blank leading ID/name columns + formatted numeric totals only)
  if (rowIdx >= 0 && totalRows >= 2 && rowIdx >= totalRows - 2 && row.length >= 3) {
    const leadingEmpty = !String(row[0] ?? '').trim() && !String(row[1] ?? '').trim();
    const hasTextText = row.some((cell) => {
      const s = String(cell ?? '').trim();
      if (!s) return false;
      const p = parseSmartCellValue(s);
      return p.type === 'text' || p.type === 'date';
    });
    const numericCells = row.filter((cell) => {
      const s = String(cell ?? '').trim();
      if (!s) return false;
      const p = parseSmartCellValue(s);
      return p.type === 'number' || p.type === 'currency';
    }).length;
    if (leadingEmpty && !hasTextText && numericCells >= 1) {
      return true;
    }
  }

  return false;
}

/**
 * Export extracted sheets to an executive, print-ready .xlsx workbook via ExcelJS.
 */
export async function exportToExcel(sheets, options = {}) {
  const {
    fileName = 'Ornate_Export.xlsx',
    themeId = 'ornate-navy',
    includeSummaryRow = true,
    includeBannerAndFooters = true,
    includeIndexSheet = false,
    includeAnalysisSheet = false,
    indianNumberFormat = false,
    fitToPage = true,
    freezeHeader = true,
    autoFilter = true,
    autoDetectTypes = true,
    returnBuffer = false,
  } = options;

  const theme = EXCEL_THEMES[themeId] || EXCEL_THEMES['ornate-navy'];
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Ornate PDF to Excel';
  workbook.company = 'Ornate';
  workbook.created = new Date();
  workbook.modified = new Date();

  const usedNames = new Set();
  const resolvedSheets = [];

  // Pre-resolve unique safe Excel worksheet names (max 31 chars)
  for (const sheetData of sheets) {
    let safeName =
      (sheetData.name || 'Sheet')
        .replace(/[[\]:*?/\\]/g, ' ')
        .trim()
        .slice(0, 31) || 'Sheet';
    let counter = 2;
    while (usedNames.has(safeName.toLowerCase())) {
      const suffix = ` (${counter++})`;
      safeName = `${safeName.slice(0, 31 - suffix.length)}${suffix}`;
    }
    usedNames.add(safeName.toLowerCase());
    resolvedSheets.push({ sheetData, safeName });
  }

  // Optional Executive Overview / Index Sheet when exporting 2+ worksheets
  if (includeIndexSheet && resolvedSheets.length >= 2) {
    usedNames.add('overview');
    const idxWs = workbook.addWorksheet('Overview', {
      properties: { tabColor: { argb: theme.headerBg.slice(2) } },
      views: [{ showGridLines: true, state: 'frozen', ySplit: 4 }],
    });

    const titleRow = idxWs.addRow(['ORNATE — WORKBOOK REPORT INDEX']);
    titleRow.height = 30;
    idxWs.mergeCells(1, 1, 1, 6);
    const tCell = titleRow.getCell(1);
    tCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    tCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.headerBg } };
    tCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    const subRow = idxWs.addRow([
      `Source: ${fileName.replace(/_Ornate\.xlsx$/i, '.pdf')}   •   Worksheets: ${resolvedSheets.length}   •   Generated: ${new Date().toLocaleDateString()}`,
    ]);
    subRow.height = 20;
    idxWs.mergeCells(2, 1, 2, 6);
    subRow.getCell(1).font = { name: 'Calibri', size: 10, italic: true, color: { argb: theme.subBannerFg } };
    subRow.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.bannerBg } };
    subRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    idxWs.addRow([]).height = 8;

    const idxHdr = idxWs.addRow(['#', 'Worksheet Name', 'Source Pages', 'Columns', 'Data Rows', 'Quick Link']);
    idxHdr.height = 24;
    idxHdr.eachCell((cell) => {
      cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: theme.headerFg } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.headerBg } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = { bottom: { style: 'medium', color: { argb: theme.accent } } };
    });

    resolvedSheets.forEach(({ sheetData, safeName }, i) => {
      const r = idxWs.addRow([
        i + 1,
        safeName,
        sheetData.pageRange || 'Page 1',
        sheetData.headers?.length || 0,
        sheetData.rows?.length || 0,
        { text: 'Open Sheet →', hyperlink: `#'${safeName.replace(/'/g, "''")}'!A1` },
      ]);
      r.height = 22;
      r.eachCell((cell, colNum) => {
        cell.font = {
          name: 'Calibri',
          size: 10.5,
          bold: colNum === 2,
          color: { argb: colNum === 6 ? theme.accent : 'FF1E293B' },
          underline: colNum === 6,
        };
        if (i % 2 === 1) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.zebraBg } };
        }
        cell.alignment = {
          vertical: 'middle',
          horizontal: colNum === 1 || colNum >= 4 ? 'center' : 'left',
        };
        cell.border = {
          bottom: { style: 'thin', color: { argb: theme.borderLight } },
        };
      });
    });

    idxWs.columns = [
      { width: 6 },
      { width: 34 },
      { width: 16 },
      { width: 12 },
      { width: 12 },
      { width: 16 },
    ];
  }

  const imageIdCache = new Map();

  for (const { sheetData, safeName } of resolvedSheets) {
    const headers = sheetData.headers || [];
    const rows = sheetData.rows || [];
    const rowRoles = sheetData.rowRoles || null;
    const cellImages = sheetData.cellImages || {};
    const bannerRows = includeBannerAndFooters ? sheetData.bannerRows || [] : [];
    const footerRows = includeBannerAndFooters ? sheetData.footerRows || [] : [];
    if (!headers.length) continue;

    const ws = workbook.addWorksheet(safeName, {
      properties: { tabColor: { argb: theme.tabColor } },
      views: [{ showGridLines: true }],
    });

    const colWidths = computeAutoColumnWidths(headers, rows, bannerRows, footerRows, cellImages);
    const colFormats = headers.map((h, c) => {
      const fmt = inferColumnNumberFormat(h, rows, c);
      if (indianNumberFormat && fmt === '#,##0.00') {
        return '[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00';
      }
      return fmt;
    });

    // 1. Company Name / Document Main Header Block
    const hasBannerLogo = Boolean(includeBannerAndFooters && sheetData.bannerLogo?.dataUrl && !sheetData.isMetadata);
    if ((bannerRows.length > 0 || hasBannerLogo) && !sheetData.isMetadata) {
      const mergeSpan = Math.max(1, headers.length);
      const effectiveBannerRows = bannerRows.length > 0 ? bannerRows : [['']];
      effectiveBannerRows.forEach((bRow, bIdx) => {
        const displayStr = bRow.filter(Boolean).join('   |   ');
        if (!displayStr && !(bIdx === 0 && hasBannerLogo)) return;
        const r = ws.addRow([displayStr || ' ']);
        const isCompany = bIdx === 0;
        const isReportTitle =
          (bIdx === effectiveBannerRows.length - 1 && effectiveBannerRows.length >= 2) ||
          (bIdx > 0 && /\b(summary|report|details|register|ledger|estimate|challan)\b/i.test(displayStr));
        const isSummaryHeading =
          bIdx > 0 && /\b(summary|mode\s*summary|group\s*summary|total\s*sales|receipt|payment)\b/i.test(displayStr);
        if (mergeSpan > 1) {
          ws.mergeCells(r.number, 1, r.number, mergeSpan);
        }
        const combinedWidth = colWidths.slice(0, mergeSpan).reduce((a, b) => a + b, 0);
        let rowH = computeAutoRowHeight([displayStr], [combinedWidth], isCompany ? 28 : isSummaryHeading ? 24 : 20);
        if (isCompany && hasBannerLogo) {
          rowH = Math.max(rowH, 42);
        }
        r.height = rowH;

        const cell = r.getCell(1);
        cell.font = {
          name: 'Calibri',
          size: isCompany ? 14 : isReportTitle || isSummaryHeading ? 11.5 : 10,
          bold: isCompany || isReportTitle || isSummaryHeading || bIdx <= 2,
          color: { argb: isCompany ? theme.bannerFg : isSummaryHeading ? theme.totalFg : isReportTitle ? theme.accent : theme.subBannerFg },
        };
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: isCompany ? theme.bannerBg : isSummaryHeading ? theme.totalBg : theme.subBannerBg },
        };
        cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: isCompany && hasBannerLogo ? 7 : 1 };
        if (isCompany) {
          cell.border = { top: { style: 'medium', color: { argb: theme.accent } } };
        } else if (isSummaryHeading || isReportTitle) {
          cell.border = {
            top: { style: 'thin', color: { argb: theme.accent } },
            bottom: { style: 'medium', color: { argb: theme.accent } },
          };
        }

        if (isCompany && hasBannerLogo) {
          const logo = sheetData.bannerLogo;
          let imgId = imageIdCache.get(logo.dataUrl);
          if (imgId === undefined) {
            const match = String(logo.dataUrl).match(/^data:image\/(png|jpe?g|gif);base64,(.+)$/i);
            if (match) {
              const ext = match[1].toLowerCase() === 'jpg' ? 'jpeg' : match[1].toLowerCase();
              imgId = workbook.addImage({ base64: match[2], extension: ext });
              imageIdCache.set(logo.dataUrl, imgId);
            }
          }
          if (imgId !== undefined) {
            const aspect = (logo.width && logo.height) ? logo.width / logo.height : 1.8;
            const logoH = 38;
            const logoW = Math.min(110, Math.max(36, Math.round(logoH * aspect)));
            ws.addImage(imgId, {
              tl: { col: 0.12, row: r.number - 1 + 0.08 },
              ext: { width: logoW, height: logoH },
              editAs: 'oneCell',
            });
          }
        }
      });
      ws.addRow([]).height = 8;
    }

    // 2. Primary Table Header Row
    const cleanHeaders = headers.map((h, i) => String(h || '').trim() || `Column ${i + 1}`);
    const headerRow = ws.addRow(cleanHeaders);
    const headerRowIdx = headerRow.number;
    headerRow.height = computeAutoRowHeight(cleanHeaders, colWidths, 27);
    headerRow.eachCell((cell) => {
      cell.font = {
        name: 'Calibri',
        size: 11,
        bold: true,
        color: { argb: theme.headerFg },
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: theme.headerBg },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: 'center',
        wrapText: true,
      };
      cell.border = {
        top: { style: 'thin', color: { argb: theme.accent } },
        bottom: { style: 'medium', color: { argb: theme.accent } },
        left: { style: 'thin', color: { argb: 'FF334155' } },
        right: { style: 'thin', color: { argb: 'FF334155' } },
      };
    });

    if (freezeHeader) {
      ws.views = [{ showGridLines: true, state: 'frozen', ySplit: headerRowIdx }];
    }

    const colSums = new Array(headers.length).fill(0);
    const colNumCounts = new Array(headers.length).fill(0);
    const colNonEmptyCounts = new Array(headers.length).fill(0);
    const dataStartRow = headerRowIdx + 1;

    // 3. Data Rows
    rows.forEach((rawRow, rIdx) => {
      const role = rowRoles?.[rIdx] || 'data';
      if (role === 'spacer') {
        const spacerRow = ws.addRow(new Array(headers.length).fill(''));
        spacerRow.height = 14;
        return;
      }
      const isPdfTotal = role === 'total' || (role === 'data' && isTotalLikeRow(rawRow, rIdx, rows.length));
      const isGrandOrBottomTotal =
        isPdfTotal &&
        (!rawRow.slice(0, Math.min(6, rawRow.length)).some((v) => /^(opening|total receipt|total payment)\b/i.test(String(v || '').trim())));
      const typedValues = [];
      const cellMeta = [];

      const hasAnyTotalKeyword = rawRow.some((cell) =>
        /^(total|grand\s*total|sub\s*total|subtotal|net|closing|opening|balance)/i.test(String(cell ?? '').trim())
      );

      for (let c = 0; c < headers.length; c++) {
        let rawVal = rawRow[c] ?? '';
        // Label unlabeled bottom total rows clearly in column 0 if column 0 is non-numeric and blank
        if (isPdfTotal && !hasAnyTotalKeyword && c === 0 && !String(rawVal).trim() && colFormats[0] !== '#,##0.00' && colFormats[0] !== '0') {
          rawVal = 'TOTAL';
        }
        const trimmed = String(rawVal).trim();
        if (role === 'data' && !isPdfTotal && trimmed) colNonEmptyCounts[c]++;

        if (autoDetectTypes && !sheetData.isMetadata && (role === 'data' || role === 'total')) {
          const parsed = parseSmartCellValue(rawVal);
          typedValues.push(parsed.value);
          cellMeta.push(parsed);
          if (role === 'data' && !isPdfTotal && (parsed.type === 'number' || parsed.type === 'currency')) {
            colSums[c] += parsed.value;
            colNumCounts[c]++;
          }
        } else {
          typedValues.push(rawVal);
          cellMeta.push({ value: rawVal, type: 'text' });
        }
      }

      const rowHasImage = headers.some((_, c) => Boolean(cellImages[`${rIdx}:${c}`]?.dataUrl));
      const row = ws.addRow(typedValues);
      row.height = computeAutoRowHeight(
        rawRow,
        colWidths,
        role === 'section-title' || role === 'table-header' || isPdfTotal ? 25 : 20,
        rowHasImage
      );

      const isCounterGroupRow =
        role === 'data' &&
        !isPdfTotal &&
        /^counter\s*[-:>]+/i.test(String(rawRow[0] || '').trim());

      if (role === 'section-title') {
        row.eachCell({ includeEmpty: true }, (cell) => {
          cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: theme.totalFg } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.totalBg } };
          cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
          cell.border = {
            top: { style: 'medium', color: { argb: theme.accent } },
            bottom: { style: 'thin', color: { argb: theme.accent } },
          };
        });
      } else if (role === 'table-header') {
        row.eachCell({ includeEmpty: true }, (cell) => {
          cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: theme.headerFg } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.headerBg } };
          cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
          cell.border = {
            top: { style: 'thin', color: { argb: theme.accent } },
            bottom: { style: 'medium', color: { argb: theme.accent } },
            left: { style: 'thin', color: { argb: 'FF334155' } },
            right: { style: 'thin', color: { argb: 'FF334155' } },
          };
        });
      } else if (isCounterGroupRow) {
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          const meta = cellMeta[colNumber - 1] || { type: 'text' };
          const colFmt = colFormats[colNumber - 1] || '#,##0.00';
          cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF1E3A8A' } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E7FF' } };
          cell.border = {
            top: { style: 'thin', color: { argb: 'FF6366F1' } },
            bottom: { style: 'thin', color: { argb: 'FF6366F1' } },
            left: { style: 'thin', color: { argb: theme.borderLight } },
            right: { style: 'thin', color: { argb: theme.borderLight } },
          };
          if (meta.type === 'number' || meta.type === 'currency' || meta.type === 'percent') {
            cell.alignment = { vertical: 'middle', horizontal: 'right' };
            cell.numFmt = meta.type === 'percent' ? '0.00%' : colFmt;
          } else {
            cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
          }
        });
      } else if (isPdfTotal) {
        const bgColor = isGrandOrBottomTotal ? theme.totalBg : theme.subTotalBg || theme.totalBg;
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          const meta = cellMeta[colNumber - 1] || { type: 'text' };
          const colFmt = colFormats[colNumber - 1] || '#,##0.00';
          cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: theme.totalFg } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgColor } };
          cell.border = {
            top: { style: isGrandOrBottomTotal ? 'medium' : 'thin', color: { argb: theme.accent } },
            bottom: { style: isGrandOrBottomTotal ? 'double' : 'thin', color: { argb: theme.accent } },
            left: { style: 'thin', color: { argb: theme.borderLight } },
            right: { style: 'thin', color: { argb: theme.borderLight } },
          };
          if (meta.type === 'number' || meta.type === 'currency' || meta.type === 'percent') {
            cell.alignment = { vertical: 'middle', horizontal: 'right' };
            cell.numFmt = meta.type === 'percent' ? '0.00%' : colFmt;
          } else {
            cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
          }
        });
      } else {
        const isZebra = rIdx % 2 === 1;
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          const meta = cellMeta[colNumber - 1] || { type: 'text' };
          const colFmt = colFormats[colNumber - 1] || '#,##0.00';
          cell.font = { name: 'Calibri', size: 10.5, color: { argb: 'FF1E293B' } };
          if (isZebra) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.zebraBg } };
          }
          cell.border = {
            top: { style: 'thin', color: { argb: theme.borderLight } },
            bottom: { style: 'thin', color: { argb: theme.borderLight } },
            left: { style: 'thin', color: { argb: theme.borderLight } },
            right: { style: 'thin', color: { argb: theme.borderLight } },
          };

          if (meta.type === 'number' || meta.type === 'currency' || meta.type === 'percent') {
            cell.alignment = { vertical: 'middle', horizontal: colFmt === '0' ? 'center' : 'right' };
            cell.numFmt = meta.type === 'percent' ? '0.00%' : colFmt;
          } else {
            cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
          }
        });
      }

      // Embed images belonging to cells in this row
      for (let c = 0; c < headers.length; c++) {
        const imgObj = cellImages[`${rIdx}:${c}`];
        if (!imgObj?.dataUrl) continue;
        try {
          let imageId = imageIdCache.get(imgObj.dataUrl);
          if (imageId === undefined) {
            const isPng = imgObj.dataUrl.startsWith('data:image/png');
            imageId = workbook.addImage({
              base64: imgObj.dataUrl,
              extension: isPng ? 'png' : 'jpeg',
            });
            imageIdCache.set(imgObj.dataUrl, imageId);
          }
          const maxW = 92;
          const maxH = 74;
          const ratio = Math.min(maxW / (imgObj.width || 100), maxH / (imgObj.height || 100), 1);
          const drawW = Math.max(24, Math.round((imgObj.width || 80) * ratio));
          const drawH = Math.max(24, Math.round((imgObj.height || 80) * ratio));

          ws.addImage(imageId, {
            tl: { col: c + 0.08, row: row.number - 1 + 0.08 },
            ext: { width: drawW, height: drawH },
            editAs: 'oneCell',
          });
        } catch {
          // Non-fatal
        }
      }
    });

    const dataEndRow = headerRowIdx + rows.length;

    // 4. Optional Auto-Totals Row
    const isNumericTotalCol = (c) =>
      !/\b(sr\.?\s*no|sl\.?\s*no|rate|purity|carat|touch|balance|vou\.?\s*no|bill\s*no|date)\b/i.test(headers[c] || '') &&
      colFormats[c] !== '0' &&
      colNumCounts[c] >= 2 &&
      colNumCounts[c] >= colNonEmptyCounts[c] * 0.6;
    const hasSubTables = rowRoles?.some((r) => r === 'section-title' || r === 'table-header');
    const tailOffset = Math.max(0, rows.length - 4);
    const alreadyHasTotalRow = rows
      .slice(tailOffset)
      .some((r, idx) => isTotalLikeRow(r, tailOffset + idx, rows.length));

    if (
      includeSummaryRow &&
      !sheetData.isMetadata &&
      !hasSubTables &&
      !alreadyHasTotalRow &&
      rows.length >= 2 &&
      headers.some((_, c) => isNumericTotalCol(c))
    ) {
      const totalRowVals = headers.map((_, c) => {
        if (c === 0 && !isNumericTotalCol(0)) return 'TOTAL';
        if (isNumericTotalCol(c)) {
          const colLetter = getExcelColLetter(c + 1);
          return {
            formula: `SUM(${colLetter}${dataStartRow}:${colLetter}${dataEndRow})`,
            result: colSums[c],
          };
        }
        return '';
      });

      const totalRow = ws.addRow(totalRowVals);
      totalRow.height = 25;
      totalRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        const idx = colNumber - 1;
        cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: theme.totalFg } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.totalBg } };
        cell.border = {
          top: { style: 'medium', color: { argb: theme.accent } },
          bottom: { style: 'double', color: { argb: theme.accent } },
          left: { style: 'thin', color: { argb: theme.borderLight } },
          right: { style: 'thin', color: { argb: theme.borderLight } },
        };
        if (isNumericTotalCol(idx)) {
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.numFmt = colFormats[idx] || '#,##0.00';
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
        }
      });
    }

    // 5. Footer / Tax Summary Block
    if (footerRows.length > 0 && !sheetData.isMetadata) {
      ws.addRow([]).height = 8;
      footerRows.forEach((fRow) => {
        const r = ws.addRow(fRow);
        r.height = computeAutoRowHeight(fRow, colWidths, 20);
        r.eachCell((cell) => {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: theme.subBannerFg } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.subBannerBg } };
          cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
        });
      });
    }

    // 6. Auto Column Widths, AutoFilter & Print-Ready Page Setup
    ws.columns.forEach((col, i) => {
      col.width = colWidths[i] || 14;
    });

    if (autoFilter && rows.length > 0 && !hasSubTables) {
      ws.autoFilter = {
        from: { row: headerRowIdx, column: 1 },
        to: { row: headerRowIdx, column: headers.length },
      };
    }

    if (fitToPage) {
      ws.pageSetup = {
        orientation: headers.length >= 7 ? 'landscape' : 'portrait',
        paperSize: 9, // A4
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        printTitlesRow: `1:${headerRowIdx}`,
        margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 },
      };
      ws.headerFooter = {
        oddFooter: `&LOrnate PDF to Excel&C${safeName}&RPage &P of &N`,
      };
    }
  }

  // Optional Executive Data Analysis & Reconciliation Audit Sheet
  if (includeAnalysisSheet && resolvedSheets.length > 0) {
    let auditName = 'Analysis & Audit';
    if (usedNames.has(auditName.toLowerCase())) {
      auditName = 'Data Audit';
    }
    const auditWs = workbook.addWorksheet(auditName, {
      properties: { tabColor: { argb: 'FF4F46E5' } },
      views: [{ showGridLines: true }],
    });

    const titleR = auditWs.addRow(['ORNATE — DATA ANALYSIS & RECONCILIATION AUDIT']);
    auditWs.mergeCells(titleR.number, 1, titleR.number, 9);
    titleR.height = 28;
    const tCell = titleR.getCell(1);
    tCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: theme.headerFg } };
    tCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.headerBg } };
    tCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    auditWs.addRow([]).height = 8;

    const hdrR = auditWs.addRow([
      'Worksheet',
      'Column Name',
      'Count',
      'Calculated Sum',
      'Average',
      'Min',
      'Max',
      'PDF Total',
      'Reconciliation',
    ]);
    hdrR.height = 24;
    hdrR.eachCell((cell) => {
      cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: theme.headerFg } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.headerBg } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });

    const numFmt = indianNumberFormat
      ? '[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00'
      : '#,##0.00';

    for (const { sheetData, safeName } of resolvedSheets) {
      if (sheetData.isMetadata) continue;
      const analysis = analyzeSheet(sheetData);
      for (const st of analysis.columnStats) {
        if (!st.isNumeric) continue;
        const rec = analysis.reconciliation.find((r) => r.colIdx === st.colIdx);
        const statusStr = rec
          ? rec.matched
            ? 'Matched ✓'
            : `Diff: ${(rec.diff >= 0 ? '+' : '') + rec.diff.toFixed(2)}`
          : 'No PDF Total';
        const r = auditWs.addRow([
          safeName,
          st.header,
          st.numCount,
          st.sum ?? 0,
          st.avg ?? 0,
          st.min ?? 0,
          st.max ?? 0,
          rec ? rec.pdfTotal : '',
          statusStr,
        ]);
        r.height = 20;
        r.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF1E293B' } };
          cell.border = {
            bottom: { style: 'thin', color: { argb: theme.borderLight } },
            left: { style: 'thin', color: { argb: theme.borderLight } },
            right: { style: 'thin', color: { argb: theme.borderLight } },
          };
          if (colNumber >= 3 && colNumber <= 8 && typeof cell.value === 'number') {
            cell.alignment = { vertical: 'middle', horizontal: 'right' };
            cell.numFmt = colNumber === 3 ? '#,##0' : numFmt;
          } else if (colNumber === 9) {
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
            if (rec) {
              cell.font = {
                name: 'Calibri',
                size: 10,
                bold: true,
                color: { argb: rec.matched ? 'FF065F46' : 'FF92400E' },
              };
              cell.fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: rec.matched ? 'FFD1FAE5' : 'FFFEF3C7' },
              };
            }
          } else {
            cell.alignment = { vertical: 'middle', horizontal: 'left' };
          }
        });
      }
    }

    // Add Auto Group-By Pivot for primary sheet if a grouping candidate exists
    const primarySheet = resolvedSheets.find((s) => !s.sheetData.isMetadata)?.sheetData;
    if (primarySheet) {
      const pAnalysis = analyzeSheet(primarySheet);
      if (pAnalysis.groupCandidates.length > 0) {
        const pivot = computeGroupBy(primarySheet, pAnalysis.groupCandidates[0].colIdx, 4);
        if (pivot.groups.length > 0) {
          auditWs.addRow([]).height = 10;
          const pTitle = auditWs.addRow([`GROUP-BY SUMMARY — ${primarySheet.name} (by ${pivot.groupHeader})`]);
          const span = Math.max(4, pivot.numericHeaders.length + 3);
          auditWs.mergeCells(pTitle.number, 1, pTitle.number, span);
          pTitle.height = 24;
          pTitle.getCell(1).font = { name: 'Calibri', size: 11, bold: true, color: { argb: theme.totalFg } };
          pTitle.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.totalBg } };

          const pHdr = auditWs.addRow([pivot.groupHeader, 'Rows', ...pivot.numericHeaders, 'Share %']);
          pHdr.height = 22;
          pHdr.eachCell((cell) => {
            cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: theme.headerFg } };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.headerBg } };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
          });

          for (const g of pivot.groups.slice(0, 30)) {
            const gr = auditWs.addRow([g.key, g.count, ...g.sums, g.sharePct / 100]);
            gr.height = 19;
            gr.eachCell((cell, colNumber) => {
              cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF1E293B' } };
              if (colNumber === 2) {
                cell.alignment = { vertical: 'middle', horizontal: 'right' };
                cell.numFmt = '#,##0';
              } else if (colNumber > 2 && colNumber < 3 + pivot.numericHeaders.length) {
                cell.alignment = { vertical: 'middle', horizontal: 'right' };
                cell.numFmt = numFmt;
              } else if (colNumber === 3 + pivot.numericHeaders.length) {
                cell.alignment = { vertical: 'middle', horizontal: 'right' };
                cell.numFmt = '0.0%';
              }
            });
          }
        }
      }
    }

    auditWs.columns = [
      { width: 24 },
      { width: 24 },
      { width: 10 },
      { width: 18 },
      { width: 16 },
      { width: 15 },
      { width: 15 },
      { width: 18 },
      { width: 18 },
    ];
    auditWs.pageSetup = {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  if (returnBuffer) return buffer;
  triggerDownload(
    new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`
  );
  return buffer;
}

export function exportToCsv(sheetData, fileName = 'Ornate_Export.csv', includeBanner = true) {
  const escape = (val) => {
    const s = String(val ?? '');
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [];
  if (includeBanner && sheetData.bannerRows?.length) {
    for (const br of sheetData.bannerRows) {
      lines.push(br.map(escape).join(','));
    }
    lines.push('');
  }
  lines.push(sheetData.headers.map(escape).join(','));
  for (const r of sheetData.rows) {
    lines.push(r.map(escape).join(','));
  }
  if (includeBanner && sheetData.footerRows?.length) {
    lines.push('');
    for (const fr of sheetData.footerRows) {
      lines.push(fr.map(escape).join(','));
    }
  }
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, fileName.endsWith('.csv') ? fileName : `${fileName}.csv`);
}

export function exportToJson(sheets, fileName = 'Ornate_Export.json', includeAnalysis = true) {
  const payload = {
    exportedAt: new Date().toISOString(),
    generator: 'Ornate PDF to Excel Pro',
    sheetCount: sheets.length,
    sheets: sheets.map((s) => {
      const headers = s.headers || [];
      const records = (s.rows || []).map((r) => {
        const obj = {};
        headers.forEach((h, i) => {
          const val = r[i] ?? '';
          const parsed = parseSmartCellValue(String(val));
          obj[h || `Column ${i + 1}`] =
            parsed.type === 'number' || parsed.type === 'currency' ? parsed.value : val;
        });
        return obj;
      });
      return {
        name: s.name,
        pageRange: s.pageRange,
        bannerRows: s.bannerRows || [],
        headers,
        rowCount: records.length,
        records,
        ...(includeAnalysis ? { analysis: analyzeSheet(s) } : {}),
      };
    }),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8;',
  });
  triggerDownload(blob, fileName.endsWith('.json') ? fileName : `${fileName}.json`);
}

function getExcelColLetter(colNum) {
  let temp = '';
  let n = colNum;
  while (n > 0) {
    const rem = (n - 1) % 26;
    temp = String.fromCharCode(65 + rem) + temp;
    n = Math.floor((n - 1) / 26);
  }
  return temp;
}

function triggerDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
