import { parseSmartCellValue } from './universalExtractor.js';
import { isTotalLikeRow } from './excelExporter.js';

const COUNTER_GROUP_RE = /^counter\s*[-:>]+/i;

function classifySheetRows(sheet) {
  const headers = sheet.headers || [];
  const rows = sheet.rows || [];
  const rowRoles = sheet.rowRoles || null;
  const hasSubTables = Boolean(rowRoles?.some((r) => r === 'section-title' || r === 'table-header'));
  const isDualMetric = headers.some((h) =>
    /\b(gross\s*wt\.?\s*\/\s*net\s*wt\.?|di\.?\s*wt\.?\s*\/\s*st\.?\s*wt\.?|label\s*\/\s*pcs)\b/i.test(String(h || ''))
  );

  const dataRowIndices = [];
  const primaryRowIndices = [];
  const totalRowIndices = [];
  const rowCounterMap = new Map();
  const counterSet = new Set();
  let currentCounter = '';
  let blankRowCount = 0;
  let lastWasTotal = false;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const role = rowRoles?.[i] || 'data';
    if (role === 'section-title' || role === 'table-header' || role === 'spacer') {
      lastWasTotal = false;
      continue;
    }
    if (role === 'total') {
      totalRowIndices.push(i);
      lastWasTotal = true;
      continue;
    }
    const nonEmpty = r.filter((c) => String(c ?? '').trim() !== '').length;
    if (nonEmpty === 0) {
      blankRowCount++;
      lastWasTotal = false;
      continue;
    }

    const c0 = String(r[0] ?? '').trim();
    const c1 = String(r[1] ?? '').trim();
    if (COUNTER_GROUP_RE.test(c0)) {
      const fullCounter = c1 && r.slice(2).every((v) => !String(v ?? '').trim()) ? `${c0} ${c1}` : c0;
      currentCounter = fullCounter.replace(/\s*-+>\s*/g, ' ').replace(/\s+/g, ' ').trim();
      counterSet.add(currentCounter);
      lastWasTotal = false;
      continue;
    }

    const isSecondarySubRow = isDualMetric && !c0 && !c1;

    if (isTotalLikeRow(r, i, rows.length) || (lastWasTotal && isSecondarySubRow)) {
      totalRowIndices.push(i);
      lastWasTotal = true;
      continue;
    }

    lastWasTotal = false;
    dataRowIndices.push(i);
    if (currentCounter) rowCounterMap.set(i, currentCounter);
    if (!isSecondarySubRow) {
      primaryRowIndices.push(i);
    }
  }

  return {
    hasSubTables,
    isDualMetric,
    dataRowIndices,
    primaryRowIndices,
    totalRowIndices,
    rowCounterMap,
    counterSet,
    blankRowCount,
  };
}

/**
 * Compute comprehensive per-column statistics, PDF-vs-Calculated total reconciliation,
 * data quality diagnostics, and best group-by candidates for an extracted sheet.
 */
export function analyzeSheet(sheet) {
  if (!sheet || !sheet.headers?.length) {
    return {
      dataRowCount: 0,
      totalRowCount: 0,
      columnStats: [],
      reconciliation: [],
      hasPdfTotal: false,
      allTotalsMatched: true,
      mismatchCount: 0,
      blankRowCount: 0,
      genericHeaderCount: 0,
      duplicateKeys: [],
      groupCandidates: [],
      isDualMetric: false,
    };
  }

  const headers = sheet.headers;
  const rows = sheet.rows || [];
  const {
    hasSubTables,
    isDualMetric,
    dataRowIndices,
    primaryRowIndices,
    totalRowIndices,
    counterSet,
    blankRowCount,
  } = classifySheetRows(sheet);

  // For dual-metric stacked tables (Gross/Net, Di/St, Label/Pcs), sum only the primary item rows
  // so Net Wt./St. Wt./Pcs are never added onto Gross Wt./Di. Wt./Label.
  const statIndices = isDualMetric ? primaryRowIndices : dataRowIndices;

  const columnStats = headers.map((hdr, cIdx) => {
    const isIdOrRateCol = /\b(sr\.?\s*no|sl\.?\s*no|rate|purity|carat|touch|vou\.?\s*no|bill\s*no|date|hsn|label\s*no)\b/i.test(
      hdr || ''
    );
    let sum = 0;
    let min = Infinity;
    let max = -Infinity;
    let numCount = 0;
    let nonEmptyCount = 0;
    const distinctText = new Set();

    for (const rIdx of statIndices) {
      const raw = String(rows[rIdx][cIdx] ?? '').trim();
      if (!raw) continue;
      nonEmptyCount++;
      const parsed = parseSmartCellValue(raw);
      if (parsed.type === 'number' || parsed.type === 'currency') {
        sum += parsed.value;
        if (parsed.value < min) min = parsed.value;
        if (parsed.value > max) max = parsed.value;
        numCount++;
      } else {
        distinctText.add(raw);
      }
    }

    const isNumeric = numCount >= 2 && numCount >= nonEmptyCount * 0.55;
    const isSummable = isNumeric && !isIdOrRateCol;
    return {
      colIdx: cIdx,
      header: hdr || `Column ${cIdx + 1}`,
      isNumeric,
      isSummable,
      nonEmptyCount,
      numCount,
      sum: isNumeric ? sum : null,
      avg: isNumeric && numCount > 0 ? sum / numCount : null,
      min: isNumeric && numCount > 0 ? min : null,
      max: isNumeric && numCount > 0 ? max : null,
      distinctCount: distinctText.size,
    };
  });

  // Reconcile bottom PDF Total / Grand Total row against calculated sums (or per-section totals on multi-panel sheets)
  const reconciliation = [];
  let hasPdfTotal = false;
  let mismatchCount = 0;

  const bottomTotalIdx = totalRowIndices.length > 0 ? totalRowIndices[totalRowIndices.length - 1] : -1;
  const bottomIsGrandTotal =
    bottomTotalIdx >= 0 &&
    bottomTotalIdx >= rows.length - 4 &&
    /\bgrand\s*total\b/i.test(String(rows[bottomTotalIdx]?.[0] ?? ''));

  if ((!hasSubTables || bottomIsGrandTotal) && totalRowIndices.length > 0 && statIndices.length > 0) {
    // For dual-metric tables with 2-row Total ("Total :" + secondary row), compare Primary sums against the first Total row
    const targetTotalIdx =
      isDualMetric && totalRowIndices.length >= 2
        ? totalRowIndices[totalRowIndices.length - 2]
        : bottomTotalIdx;
    const totalRow = rows[targetTotalIdx];
    const isBottomTotal = targetTotalIdx >= rows.length - 4;

    if (isBottomTotal) {
      for (const stat of columnStats) {
        if (!stat.isSummable) continue;
        const rawTot = String(totalRow[stat.colIdx] ?? '').trim();
        if (!rawTot) continue;
        const parsedTot = parseSmartCellValue(rawTot);
        if (parsedTot.type !== 'number' && parsedTot.type !== 'currency') continue;

        hasPdfTotal = true;
        const pdfVal = parsedTot.value;
        const calcVal = stat.sum ?? 0;
        const diff = calcVal - pdfVal;
        const tol = Math.max(0.05, Math.abs(pdfVal) * 0.0001);
        const matched = Math.abs(diff) <= tol;
        if (!matched) mismatchCount++;
        reconciliation.push({
          colIdx: stat.colIdx,
          header: stat.header,
          pdfTotal: pdfVal,
          calculatedSum: calcVal,
          diff,
          matched,
        });
      }
    }
  } else if (hasSubTables && totalRowIndices.length > 0) {
    // Per-section total reconciliation for multi-panel summary sheets
    const rowRoles = sheet.rowRoles || [];
    const totalSet = new Set(totalRowIndices);
    let secLabel = 'Summary';
    let secHdrs = [...headers];
    let secSums = new Array(headers.length).fill(0);
    let secCounts = new Array(headers.length).fill(0);
    const resetSec = () => {
      secSums = new Array(headers.length).fill(0);
      secCounts = new Array(headers.length).fill(0);
    };

    for (let i = 0; i < rows.length; i++) {
      const role = rowRoles[i] || 'data';
      if (role === 'spacer') continue;
      const r = rows[i];
      if (role === 'section-title') {
        const lbl = String(r[0] ?? '').trim();
        if (lbl) secLabel = lbl;
        resetSec();
        continue;
      }
      if (role === 'table-header') {
        secHdrs = r.map((c, idx) => String(c || '').trim() || headers[idx] || `Column ${idx + 1}`);
        resetSec();
        continue;
      }
      if (totalSet.has(i)) {
        for (let c = 0; c < headers.length; c++) {
          if (secCounts[c] === 0) continue;
          const hName = secHdrs[c] || headers[c] || '';
          if (/^(no\.?|sr\.?\s*no|vou\.?\s*no|date|rate|purity)/i.test(hName)) continue;
          const rawTot = String(r[c] ?? '').trim();
          if (!rawTot) continue;
          const parsedTot = parseSmartCellValue(rawTot);
          if (parsedTot.type !== 'number' && parsedTot.type !== 'currency') continue;

          hasPdfTotal = true;
          const pdfVal = parsedTot.value;
          const calcVal = secSums[c];
          const diff = calcVal - pdfVal;
          const tol = Math.max(0.05, Math.abs(pdfVal) * 0.0001);
          const matched = Math.abs(diff) <= tol;
          if (!matched) mismatchCount++;
          reconciliation.push({
            colIdx: c,
            header: `${secLabel} — ${hName}`,
            pdfTotal: pdfVal,
            calculatedSum: calcVal,
            diff,
            matched,
          });
        }
        resetSec();
        continue;
      }
      for (let c = 0; c < headers.length; c++) {
        const parsed = parseSmartCellValue(String(r[c] ?? '').trim());
        if (parsed.type === 'number' || parsed.type === 'currency') {
          secSums[c] += parsed.value;
          secCounts[c]++;
        }
      }
    }
  }

  // Check duplicate voucher/bill numbers if a Voucher/Bill/Label column exists
  const duplicateKeys = [];
  const keyColIdx = headers.findIndex((h) =>
    /^(vou\.?\s*no\.?|voucher\s*no\.?|bill\s*no\.?|invoice\s*no\.?)$/i.test(String(h || '').trim())
  );
  if (keyColIdx >= 0 && !hasSubTables) {
    const counts = new Map();
    for (const rIdx of statIndices) {
      const k = String(rows[rIdx][keyColIdx] ?? '').trim();
      if (!k) continue;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    for (const [val, cnt] of counts.entries()) {
      if (cnt > 1) duplicateKeys.push({ value: val, count: cnt });
    }
  }

  const genericHeaderCount = headers.filter((h) => /^column\s+\d+$/i.test(String(h || '').trim())).length;

  // Suggest best text columns for Group-By pivot (prioritize Counter Group if present)
  const groupCandidates = columnStats
    .filter((s) => !s.isNumeric && s.nonEmptyCount >= 2 && s.distinctCount >= 1)
    .sort((a, b) => {
      const score = (st) => {
        let sc = 0;
        if (/\b(carat|purity|item|group|category|party|tran\s*type|mode|prefix|counter)\b/i.test(st.header)) sc += 50;
        if (st.distinctCount >= 2 && st.distinctCount <= 35) sc += 30;
        if (st.distinctCount < st.nonEmptyCount) sc += 20;
        return sc;
      };
      return score(b) - score(a);
    })
    .map((s) => ({ colIdx: s.colIdx, header: s.header, distinctCount: s.distinctCount }));

  if (counterSet.size >= 1) {
    groupCandidates.unshift({
      colIdx: -2,
      header: 'Counter Group',
      distinctCount: counterSet.size,
    });
  }

  return {
    dataRowCount: statIndices.length,
    totalRowCount: totalRowIndices.length,
    columnStats,
    reconciliation,
    hasPdfTotal,
    allTotalsMatched: mismatchCount === 0,
    mismatchCount,
    blankRowCount,
    genericHeaderCount,
    duplicateKeys,
    groupCandidates,
    isDualMetric,
  };
}

/**
 * Group data rows by `groupColIdx` (or `-2` for virtual Counter Group) and aggregate record count + top numeric columns.
 */
export function computeGroupBy(sheet, groupColIdx, maxNumericCols = 4) {
  if (!sheet || (groupColIdx !== -2 && (groupColIdx < 0 || groupColIdx >= (sheet.headers?.length || 0)))) {
    return { groupHeader: '', numericHeaders: [], numericIndices: [], groups: [], grandTotalCount: 0, grandTotals: [] };
  }

  const analysis = analyzeSheet(sheet);
  const { isDualMetric, dataRowIndices, primaryRowIndices, rowCounterMap } = classifySheetRows(sheet);
  const targetIndices = isDualMetric ? primaryRowIndices : dataRowIndices;

  const summableCols = analysis.columnStats
    .filter((s) => s.isSummable && s.colIdx !== groupColIdx)
    .sort((a, b) => {
      const rank = (h) => {
        if (/bill\s*amt|bill\s*amount|total\s*amt|total\s*amount|^amount$/i.test(h)) return 6;
        if (/closing\s+gross\s*wt/i.test(h)) return 5;
        if (/gross\s*wt|net\s*wt/i.test(h)) return 4;
        if (/di\.?\s*wt|st\.?\s*wt|receivable|payable|credit|debit/i.test(h)) return 3;
        if (/pcs|qty|quantity|label/i.test(h)) return 2;
        return 1;
      };
      return rank(b.header) - rank(a.header);
    })
    .slice(0, maxNumericCols);

  const numericIndices = summableCols.map((s) => s.colIdx);
  const numericHeaders = summableCols.map((s) => s.header);
  const rows = sheet.rows || [];

  const map = new Map();
  let grandTotalCount = 0;
  const grandTotals = new Array(numericIndices.length).fill(0);

  for (const i of targetIndices) {
    const r = rows[i];
    const rawKey =
      groupColIdx === -2
        ? rowCounterMap.get(i) || '(Unassigned)'
        : String(r[groupColIdx] ?? '').trim() || '(Blank)';

    if (!map.has(rawKey)) {
      map.set(rawKey, {
        key: rawKey,
        count: 0,
        sums: new Array(numericIndices.length).fill(0),
      });
    }
    const entry = map.get(rawKey);
    entry.count++;
    grandTotalCount++;

    numericIndices.forEach((cIdx, j) => {
      const parsed = parseSmartCellValue(String(r[cIdx] ?? '').trim());
      if (parsed.type === 'number' || parsed.type === 'currency') {
        entry.sums[j] += parsed.value;
        grandTotals[j] += parsed.value;
      }
    });
  }

  const groups = Array.from(map.values())
    .sort((a, b) => {
      if (groupColIdx === -2) {
        return a.key.localeCompare(b.key, undefined, { numeric: true, sensitivity: 'base' });
      }
      if (numericIndices.length > 0 && b.sums[0] !== a.sums[0]) {
        return b.sums[0] - a.sums[0];
      }
      return b.count - a.count;
    })
    .map((g) => ({
      ...g,
      sharePct:
        numericIndices.length > 0 && grandTotals[0] !== 0
          ? (g.sums[0] / grandTotals[0]) * 100
          : grandTotalCount > 0
            ? (g.count / grandTotalCount) * 100
            : 0,
    }));

  return {
    groupHeader: groupColIdx === -2 ? 'Counter Group' : sheet.headers[groupColIdx] || `Column ${groupColIdx + 1}`,
    numericHeaders,
    numericIndices,
    groups,
    grandTotalCount,
    grandTotals,
  };
}
