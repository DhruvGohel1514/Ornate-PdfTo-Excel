import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  Trash2,
  Plus,
  ArrowUpToLine,
  Hash,
  Type,
  X,
  Eraser,
  Columns,
  ChevronLeft,
  ChevronRight,
  BarChart3,
  CheckCircle2,
  AlertTriangle,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { parseSmartCellValue } from '../engine/universalExtractor';
import { isTotalLikeRow } from '../engine/excelExporter';
import { analyzeSheet, computeGroupBy } from '../engine/dataAnalyzer';

const ROWS_PER_PAGE = 80;

export default function SpreadsheetPreview({
  sheets,
  activeSheetIdx,
  onSelectSheet,
  onUpdateSheet,
  includeBannerAndFooters = true,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [rowPage, setRowPage] = useState(0);
  const [editingCell, setEditingCell] = useState(null);
  const [analyzeOpen, setAnalyzeOpen] = useState(false);
  const [groupColIdx, setGroupColIdx] = useState(-1);
  const [sortState, setSortState] = useState(null);

  const sheet = sheets[activeSheetIdx] || sheets[0];

  const analysis = useMemo(() => analyzeSheet(sheet), [sheet]);

  useEffect(() => {
    setRowPage(0);
    setEditingCell(null);
    setSortState(null);
    setGroupColIdx(analysis.groupCandidates[0]?.colIdx ?? -1);
  }, [sheet?.id, activeSheetIdx]);

  const groupSummary = useMemo(() => {
    if (!analyzeOpen || groupColIdx === -1) return null;
    return computeGroupBy(sheet, groupColIdx, 4);
  }, [analyzeOpen, sheet, groupColIdx]);

  const filteredRowIndices = useMemo(() => {
    if (!sheet) return [];
    const q = searchQuery.trim().toLowerCase();
    let indices = sheet.rows
      .map((r, idx) => ({ r, idx }))
      .filter(({ r }) => !q || r.some((cell) => String(cell).toLowerCase().includes(q)))
      .map(({ idx }) => idx);

    if (sortState && !sheet.rowRoles?.some((r) => r === 'section-title' || r === 'table-header')) {
      const { colIdx, dir } = sortState;
      const bodyIndices = [];
      const tailTotalIndices = [];
      for (const idx of indices) {
        if (isTotalLikeRow(sheet.rows[idx], idx, sheet.rows.length)) {
          tailTotalIndices.push(idx);
        } else {
          bodyIndices.push(idx);
        }
      }
      bodyIndices.sort((aIdx, bIdx) => {
        const va = String(sheet.rows[aIdx][colIdx] ?? '').trim();
        const vb = String(sheet.rows[bIdx][colIdx] ?? '').trim();
        const pa = parseSmartCellValue(va);
        const pb = parseSmartCellValue(vb);
        const aIsNum = pa.type === 'number' || pa.type === 'currency';
        const bIsNum = pb.type === 'number' || pb.type === 'currency';
        let cmp = 0;
        if (aIsNum && bIsNum) {
          cmp = pa.value - pb.value;
        } else {
          cmp = va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' });
        }
        return dir === 'asc' ? cmp : -cmp;
      });
      indices = [...bodyIndices, ...tailTotalIndices];
    }
    return indices;
  }, [sheet, searchQuery, sortState]);

  const totalRowPages = Math.max(1, Math.ceil(filteredRowIndices.length / ROWS_PER_PAGE));
  const safeRowPage = Math.min(rowPage, totalRowPages - 1);
  const pageStart = safeRowPage * ROWS_PER_PAGE;
  const visibleRowIndices = filteredRowIndices.slice(pageStart, pageStart + ROWS_PER_PAGE);

  // Compute live numeric sums for numeric columns (skip when sheet contains stacked multi-summary sub-tables or already has a PDF Total row)
  const hasSubTables = sheet?.rowRoles?.some((r) => r === 'section-title' || r === 'table-header');
  const tailOffset = sheet ? Math.max(0, sheet.rows.length - 4) : 0;
  const alreadyHasTotalRow = sheet
    ? sheet.rows.slice(tailOffset).some((r, idx) => isTotalLikeRow(r, tailOffset + idx, sheet.rows.length))
    : false;
  const columnTotals = useMemo(() => {
    if (!sheet || sheet.isMetadata || hasSubTables || alreadyHasTotalRow) return [];
    return sheet.headers.map((hdr, cIdx) => {
      if (/\b(sr\.?\s*no|sl\.?\s*no|rate|purity|carat|touch|balance|vou\.?\s*no|bill\s*no|date|summary\s*amount)\b/i.test(hdr || '')) {
        return null;
      }
      let sum = 0;
      let numCount = 0;
      let nonEmptyCount = 0;
      for (let rIdx = 0; rIdx < sheet.rows.length; rIdx++) {
        const r = sheet.rows[rIdx];
        if (isTotalLikeRow(r, rIdx, sheet.rows.length)) continue;
        const raw = String(r[cIdx] ?? '').trim();
        if (!raw) continue;
        nonEmptyCount++;
        const parsed = parseSmartCellValue(raw);
        if (parsed.type === 'number' || parsed.type === 'currency') {
          sum += parsed.value;
          numCount++;
        }
      }
      if (numCount >= 2 && numCount >= nonEmptyCount * 0.6) {
        return sum;
      }
      return null;
    });
  }, [sheet, hasSubTables, alreadyHasTotalRow]);

  if (!sheet) return null;

  const handleHeaderEdit = (cIdx, val) => {
    const nextHeaders = [...sheet.headers];
    nextHeaders[cIdx] = val;
    onUpdateSheet(activeSheetIdx, { ...sheet, headers: nextHeaders });
  };

  const handleCellEdit = (rIdx, cIdx, val) => {
    const nextRows = sheet.rows.map((r, i) => {
      if (i !== rIdx) return r;
      const copy = [...r];
      copy[cIdx] = val;
      return copy;
    });
    onUpdateSheet(activeSheetIdx, { ...sheet, rows: nextRows });
  };

  const handleDeleteRow = (rIdx) => {
    const nextRows = sheet.rows.filter((_, i) => i !== rIdx);
    onUpdateSheet(activeSheetIdx, { ...sheet, rows: nextRows });
  };

  const handlePromoteToHeader = (rIdx) => {
    const newHeaders = sheet.rows[rIdx].map((h, i) => h || `Column ${i + 1}`);
    const nextRows = sheet.rows.slice(rIdx + 1);
    onUpdateSheet(activeSheetIdx, { ...sheet, headers: newHeaders, rows: nextRows });
  };

  const handleDeleteColumn = (cIdx) => {
    if (sheet.headers.length <= 1) return;
    const nextHeaders = sheet.headers.filter((_, i) => i !== cIdx);
    const nextTypes = (sheet.types || []).filter((_, i) => i !== cIdx);
    const nextRows = sheet.rows.map((r) => r.filter((_, i) => i !== cIdx));
    onUpdateSheet(activeSheetIdx, {
      ...sheet,
      headers: nextHeaders,
      types: nextTypes,
      rows: nextRows,
    });
  };

  const handleAddRow = () => {
    const blank = new Array(sheet.headers.length).fill('');
    onUpdateSheet(activeSheetIdx, { ...sheet, rows: [...sheet.rows, blank] });
  };

  const handleAddColumn = () => {
    const colName = `Column ${sheet.headers.length + 1}`;
    onUpdateSheet(activeSheetIdx, {
      ...sheet,
      headers: [...sheet.headers, colName],
      types: [...(sheet.types || []), 'text'],
      rows: sheet.rows.map((r) => [...r, '']),
    });
  };

  const handleCleanBlankRows = () => {
    const cleaned = sheet.rows.filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
    onUpdateSheet(activeSheetIdx, { ...sheet, rows: cleaned });
  };

  const handleBannerEdit = (bIdx, nextText) => {
    const nextBanners = (sheet.bannerRows || []).map((row, idx) =>
      idx === bIdx ? [nextText] : row
    );
    onUpdateSheet(activeSheetIdx, { ...sheet, bannerRows: nextBanners });
  };

  const handleDeleteBannerRow = (bIdx) => {
    const nextBanners = (sheet.bannerRows || []).filter((_, idx) => idx !== bIdx);
    onUpdateSheet(activeSheetIdx, { ...sheet, bannerRows: nextBanners });
  };

  const bannerRows = includeBannerAndFooters ? sheet.bannerRows || [] : [];
  const footerRows = includeBannerAndFooters ? sheet.footerRows || [] : [];

  return (
    <div className="flex flex-col h-full bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
      {/* Sheet Tabs & Tools */}
      <div className="bg-slate-50/90 border-b border-slate-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full">
          {sheets.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onSelectSheet(idx)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                idx === activeSheetIdx
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              <span>{s.name}</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono-num ${
                  idx === activeSheetIdx
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                {s.rows.length}
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setRowPage(0);
              }}
              placeholder="Filter rows..."
              className="pl-8 pr-7 py-1.5 w-36 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setRowPage(0);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {totalRowPages > 1 && (
            <div className="inline-flex items-center gap-1 px-2 py-1 rounded-xl border border-slate-200 bg-white text-[11px] font-semibold text-slate-600">
              <button
                type="button"
                disabled={safeRowPage === 0}
                onClick={() => setRowPage((p) => Math.max(0, p - 1))}
                className="p-0.5 rounded hover:bg-slate-100 disabled:opacity-35 cursor-pointer disabled:cursor-default"
                title="Previous rows"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono-num px-1">
                {pageStart + 1}–{Math.min(pageStart + ROWS_PER_PAGE, filteredRowIndices.length)} / {filteredRowIndices.length}
              </span>
              <button
                type="button"
                disabled={safeRowPage >= totalRowPages - 1}
                onClick={() => setRowPage((p) => Math.min(totalRowPages - 1, p + 1))}
                className="p-0.5 rounded hover:bg-slate-100 disabled:opacity-35 cursor-pointer disabled:cursor-default"
                title="Next rows"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              {safeRowPage < totalRowPages - 1 && (
                <button
                  type="button"
                  onClick={() => setRowPage(totalRowPages - 1)}
                  className="ml-0.5 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 hover:bg-rose-100 text-[10px] font-bold cursor-pointer"
                  title="Jump to bottom / Total rows"
                >
                  End
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={handleAddRow}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            title="Add empty row"
          >
            <Plus className="w-3.5 h-3.5 text-emerald-600" />
            <span>Row</span>
          </button>

          <button
            type="button"
            onClick={handleAddColumn}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            title="Add empty column"
          >
            <Columns className="w-3.5 h-3.5 text-emerald-600" />
            <span>Col</span>
          </button>

          <button
            type="button"
            onClick={handleCleanBlankRows}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            title="Remove completely empty rows"
          >
            <Eraser className="w-3.5 h-3.5 text-amber-600" />
            <span className="hidden sm:inline">Clean</span>
          </button>

          <button
            type="button"
            onClick={() => setAnalyzeOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition ${
              analyzeOpen
                ? 'border-indigo-500 bg-indigo-600 text-white shadow-xs'
                : analysis.hasPdfTotal && !analysis.allTotalsMatched
                  ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                  : 'border-indigo-200 bg-indigo-50/70 text-indigo-700 hover:bg-indigo-100'
            }`}
            title="Inspect column totals, PDF reconciliation & Group-By pivot"
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Analyze</span>
            {analysis.hasPdfTotal && (
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                  analyzeOpen
                    ? 'bg-white/20 text-white'
                    : analysis.allTotalsMatched
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-200 text-amber-900'
                }`}
              >
                {analysis.allTotalsMatched ? 'Matched ✓' : `${analysis.mismatchCount} Diff`}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Interactive Data Analysis, Reconciliation & Group-By Drawer */}
      {analyzeOpen && !sheet.isMetadata && (
        <div className="bg-slate-50/95 border-b border-slate-200 px-3.5 py-3 space-y-3 max-h-80 overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-bold text-slate-800">
                {analysis.dataRowCount} Data Rows
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-semibold text-slate-700">
                {analysis.columnStats.filter((c) => c.isNumeric).length} Numeric Cols
              </span>
              {analysis.hasPdfTotal && (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-bold ${
                    analysis.allTotalsMatched
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                  }`}
                >
                  {analysis.allTotalsMatched ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      PDF Totals Reconciled ({analysis.reconciliation.length} cols matched)
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                      {analysis.mismatchCount} Column Total Variance(s) vs PDF
                    </>
                  )}
                </span>
              )}
              {analysis.duplicateKeys.length > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                  {analysis.duplicateKeys.length} Duplicate Voucher/Bill ID(s)
                </span>
              )}
              {analysis.blankRowCount > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-600 font-medium">
                  {analysis.blankRowCount} Blank Row(s)
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setAnalyzeOpen(false)}
              className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              title="Close analysis"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Numeric Column Stats & Reconciliation */}
          {analysis.columnStats.some((c) => c.isNumeric) && (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
              {analysis.columnStats
                .filter((c) => c.isNumeric)
                .slice(0, 12)
                .map((st) => {
                  const rec = analysis.reconciliation.find((r) => r.colIdx === st.colIdx);
                  return (
                    <div
                      key={st.colIdx}
                      className={`p-2 rounded-xl border bg-white text-[11px] ${
                        rec ? (rec.matched ? 'border-emerald-200' : 'border-amber-300 bg-amber-50/40') : 'border-slate-200'
                      }`}
                    >
                      <div className="font-bold text-slate-800 truncate" title={st.header}>
                        {st.header}
                      </div>
                      <div className="font-mono-num font-extrabold text-xs text-slate-900 mt-0.5">
                        {st.sum?.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5 flex items-center justify-between gap-1">
                        <span>Avg: {st.avg?.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                        <span>n={st.numCount}</span>
                      </div>
                      {rec && (
                        <div
                          className={`text-[10px] font-bold mt-1 ${
                            rec.matched ? 'text-emerald-700' : 'text-amber-800'
                          }`}
                        >
                          {rec.matched
                            ? 'PDF Total ✓'
                            : `PDF: ${rec.pdfTotal.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}

          {/* Instant Group-By Pivot */}
          {analysis.groupCandidates.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Instant Group-By Summary
                </span>
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-500 font-medium">Group by:</span>
                  <select
                    value={groupColIdx}
                    onChange={(e) => setGroupColIdx(Number(e.target.value))}
                    className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 focus:outline-none focus:border-indigo-400"
                  >
                    {analysis.groupCandidates.map((gc) => (
                      <option key={gc.colIdx} value={gc.colIdx}>
                        {gc.header} ({gc.distinctCount})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {groupSummary && groupSummary.groups.length > 0 && (
                <div className="overflow-x-auto max-h-40">
                  <table className="w-full text-[11px] border-collapse">
                    <thead>
                      <tr className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                        <th className="px-2 py-1 text-left">{groupSummary.groupHeader}</th>
                        <th className="px-2 py-1 text-right">Rows</th>
                        {groupSummary.numericHeaders.map((nh, i) => (
                          <th key={i} className="px-2 py-1 text-right">{nh}</th>
                        ))}
                        <th className="px-2 py-1 text-right">Share %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {groupSummary.groups.slice(0, 15).map((g, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          <td className="px-2 py-1 font-semibold text-slate-800 max-w-[200px] truncate">{g.key}</td>
                          <td className="px-2 py-1 text-right font-mono-num text-slate-600">{g.count}</td>
                          {g.sums.map((val, j) => (
                            <td key={j} className="px-2 py-1 text-right font-mono-num font-semibold text-slate-800">
                              {val.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                          ))}
                          <td className="px-2 py-1 text-right font-mono-num text-indigo-700 font-bold">
                            {g.sharePct.toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Company Name & Document Header Block (Editable, Exported at Top of Excel) */}
      {(bannerRows.length > 0 || sheet.bannerLogo?.dataUrl) && !sheet.isMetadata && (
        <div className="bg-gradient-to-r from-slate-50 via-amber-50/40 to-emerald-50/30 border-b border-slate-200 px-3 py-2 space-y-1 max-h-36 overflow-y-auto">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-0.5">
            <div className="flex items-center gap-2">
              {sheet.bannerLogo?.dataUrl && (
                <img
                  src={sheet.bannerLogo.dataUrl}
                  alt="Company Logo"
                  className="h-9 w-auto object-contain rounded border border-slate-200 bg-white px-1 shrink-0"
                />
              )}
              <span>Company & Document Headers ({bannerRows.length})</span>
            </div>
            <span className="text-emerald-700 font-semibold normal-case">Included at top of Excel</span>
          </div>
          {bannerRows.map((bRow, bIdx) => {
            const text = bRow.join('  |  ');
            const isSummaryHdr =
              bIdx > 0 &&
              (bIdx === bannerRows.length - 1 || /\b(summary|report|estimate|challan)\b/i.test(text));
            return (
              <div key={bIdx} className="flex items-center gap-1.5 group">
                <input
                  type="text"
                  value={text}
                  onChange={(e) => handleBannerEdit(bIdx, e.target.value)}
                  className={`flex-1 focus:bg-white border rounded px-2 py-0.5 text-xs focus:outline-none ${
                    bIdx === 0
                      ? 'bg-white/70 hover:bg-white font-extrabold text-slate-900 border-transparent focus:border-emerald-400'
                      : isSummaryHdr
                        ? 'bg-[#EBF3FA] hover:bg-[#E2EEF8] font-extrabold text-[#173753] border-[#173753]/25 focus:border-[#173753]'
                        : 'bg-white/70 hover:bg-white font-medium text-slate-700 border-transparent focus:border-emerald-400'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => handleDeleteBannerRow(bIdx)}
                  className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-rose-600 p-0.5 cursor-pointer"
                  title="Remove header line"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Editable Grid */}
      <div className="flex-1 overflow-auto min-h-[420px]">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 z-20 bg-slate-900 text-white">
            <tr>
              <th className="w-16 px-2 py-2.5 text-center font-mono-num text-[10px] text-slate-400 border-r border-slate-700/80 bg-slate-900">
                #
              </th>
              {sheet.headers.map((header, cIdx) => {
                const isNumCol = sheet.types?.[cIdx] === 'number';
                return (
                  <th
                    key={cIdx}
                    className="min-w-[132px] px-2 py-1.5 text-left border-r border-slate-700/80 group relative align-middle"
                  >
                    <div className="flex items-center gap-1">
                      <span
                        className={`shrink-0 ${isNumCol ? 'text-emerald-400' : 'text-slate-400'}`}
                        title={isNumCol ? 'Numeric column' : 'Text column'}
                      >
                        {isNumCol ? <Hash className="w-3 h-3" /> : <Type className="w-3 h-3" />}
                      </span>
                      {editingCell === `hdr:${cIdx}` ? (
                        <input
                          type="text"
                          autoFocus
                          value={header}
                          onChange={(e) => handleHeaderEdit(cIdx, e.target.value)}
                          onBlur={() => setEditingCell(null)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === 'Escape') setEditingCell(null);
                          }}
                          className="w-full bg-slate-800 font-bold text-white text-[11px] focus:outline-none px-1 py-0.5 rounded"
                        />
                      ) : (
                        <div
                          onClick={() => setEditingCell(`hdr:${cIdx}`)}
                          title={`${header} (click to edit)`}
                          className="flex-1 font-bold text-white text-[11px] leading-tight whitespace-normal break-words px-1 py-0.5 cursor-text"
                        >
                          {header}
                        </div>
                      )}
                      {!hasSubTables && (
                        <button
                          type="button"
                          onClick={() =>
                            setSortState((prev) =>
                              prev?.colIdx === cIdx
                                ? prev.dir === 'asc'
                                  ? { colIdx: cIdx, dir: 'desc' }
                                  : null
                                : { colIdx: cIdx, dir: 'asc' }
                            )
                          }
                          className={`p-0.5 rounded transition cursor-pointer ${
                            sortState?.colIdx === cIdx
                              ? 'text-emerald-400 opacity-100'
                              : 'text-slate-400 opacity-0 group-hover:opacity-100 hover:text-white'
                          }`}
                          title="Sort column"
                        >
                          {sortState?.colIdx === cIdx ? (
                            sortState.dir === 'asc' ? (
                              <ArrowUp className="w-3 h-3" />
                            ) : (
                              <ArrowDown className="w-3 h-3" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3" />
                          )}
                        </button>
                      )}
                      {sheet.headers.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleDeleteColumn(cIdx)}
                          className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-rose-400 p-0.5 transition cursor-pointer"
                          title="Delete column"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100">
            {visibleRowIndices.length === 0 ? (
              <tr>
                <td
                  colSpan={sheet.headers.length + 1}
                  className="py-12 text-center text-slate-400 text-xs"
                >
                  No rows match your filter or extraction settings.
                </td>
              </tr>
            ) : (
              visibleRowIndices.map((rIdx) => {
                const row = sheet.rows[rIdx];
                const role = sheet.rowRoles?.[rIdx] || 'data';
                if (role === 'spacer') {
                  return (
                    <tr key={rIdx} className="h-4 bg-slate-100/80 border-y border-slate-200/70">
                      <td className="px-1.5 py-0.5 text-center font-mono-num text-[10px] text-slate-300 bg-slate-100/80 border-r border-slate-200/70 select-none">
                        &nbsp;
                      </td>
                      <td colSpan={sheet.headers.length} className="p-0" />
                    </tr>
                  );
                }
                const isTotalRow = role === 'total' || (role === 'data' && isTotalLikeRow(row, rIdx, sheet.rows.length));
                const isCounterGroupRow =
                  role === 'data' &&
                  !isTotalRow &&
                  /^counter\s*[-:>]+/i.test(String(row[0] || '').trim());
                const rowClass =
                  role === 'section-title'
                    ? 'bg-emerald-100/80 font-bold text-emerald-950 border-t-2 border-emerald-500'
                    : role === 'table-header'
                      ? 'bg-slate-800 text-white font-bold'
                      : isCounterGroupRow
                        ? 'bg-indigo-50/90 font-extrabold text-indigo-950 border-y border-indigo-200'
                        : isTotalRow
                          ? 'bg-[#E2EEF8] font-bold text-[#102A43] border-t border-[#173753]/40 border-b-2 border-[#173753]'
                          : 'hover:bg-emerald-50/40';
                return (
                  <tr key={rIdx} className={`transition-colors group ${rowClass}`}>
                    <td
                      className={`px-1.5 py-1 text-center font-mono-num text-[11px] border-r select-none ${
                        role === 'table-header'
                          ? 'bg-slate-800 text-slate-300 border-slate-700'
                          : 'text-slate-400 bg-slate-50/70 border-slate-200/80'
                      }`}
                    >
                      <div className="flex items-center justify-center gap-1">
                        <span className="group-hover:hidden">{rIdx + 1}</span>
                        <div className="hidden group-hover:flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handlePromoteToHeader(rIdx)}
                            className="text-slate-500 hover:text-emerald-600 cursor-pointer"
                            title="Use this row as table header"
                          >
                            <ArrowUpToLine className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteRow(rIdx)}
                            className="text-slate-400 hover:text-rose-600 cursor-pointer"
                            title="Delete row"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </td>

                    {sheet.headers.map((_, cIdx) => {
                      const val = row[cIdx] ?? '';
                      const cellKey = `${rIdx}:${cIdx}`;
                      const isEditing = editingCell === cellKey;
                      const cellImg = sheet.cellImages?.[cellKey];
                      const isNum = role === 'data' && sheet.types?.[cIdx] === 'number';
                      const cellTextClass =
                        role === 'table-header'
                          ? 'text-white font-bold text-center'
                          : role === 'section-title'
                            ? 'text-emerald-950 font-bold'
                            : isTotalRow
                              ? isNum
                                ? 'text-right font-mono-num font-bold text-[#102A43]'
                                : 'text-left font-bold text-[#102A43]'
                              : isNum
                                ? 'text-right font-mono-num text-slate-800'
                                : 'text-left text-slate-800';
                      return (
                        <td
                          key={cIdx}
                          onClick={() => !cellImg?.dataUrl && setEditingCell(cellKey)}
                          className="border-r border-slate-100 p-0 align-middle cursor-text"
                        >
                          {cellImg?.dataUrl ? (
                            <div className="p-1.5 flex items-center justify-center">
                              <img
                                src={cellImg.dataUrl}
                                alt="Extracted PDF item"
                                className="max-h-20 max-w-[110px] object-contain rounded border border-slate-200 bg-white shadow-2xs"
                              />
                            </div>
                          ) : isEditing ? (
                            <textarea
                              autoFocus
                              rows={Math.max(1, Math.min(4, Math.ceil(String(val).length / 26)))}
                              value={val}
                              onChange={(e) => handleCellEdit(rIdx, cIdx, e.target.value)}
                              onBlur={() => setEditingCell(null)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') setEditingCell(null);
                              }}
                              className={`w-full px-2.5 py-1.5 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-emerald-500/40 resize-none leading-snug ${cellTextClass}`}
                            />
                          ) : (
                            <div className={`px-2.5 py-1.5 text-xs leading-snug whitespace-pre-wrap break-words min-h-[26px] ${cellTextClass}`}>
                              {val}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>

          {/* Live Totals Footer */}
          {columnTotals.some((t) => t !== null) && (
            <tfoot className="sticky bottom-0 z-10 bg-emerald-50 border-t-2 border-emerald-500">
              <tr>
                <td className="px-2 py-2 text-center font-bold text-[10px] text-emerald-800 border-r border-emerald-200">
                  SUM
                </td>
                {columnTotals.map((total, cIdx) => (
                  <td
                    key={cIdx}
                    className="px-2.5 py-2 text-right font-mono-num font-bold text-xs text-emerald-900 border-r border-emerald-200"
                  >
                    {total !== null
                      ? total.toLocaleString('en-IN', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })
                      : ''}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>

        {footerRows.length > 0 && !sheet.isMetadata && (
          <div className="bg-slate-50 border-t border-slate-200 px-3 py-2 space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Document Summary / Footer ({footerRows.length})
            </p>
            {footerRows.map((fRow, idx) => (
              <div key={idx} className="text-xs font-medium text-slate-700">
                {fRow.join('  |  ')}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
