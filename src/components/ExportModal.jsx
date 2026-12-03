import React, { useState, useEffect } from 'react';
import {
  X,
  FileSpreadsheet,
  CheckCircle2,
  Layers,
  Image as ImageIcon,
  Table2,
  Download,
} from 'lucide-react';

export default function ExportModal({
  isOpen,
  onClose,
  fileName,
  sheets,
  settings,
  onChangeSettings,
  onChangeLayout,
  onConfirmExport,
}) {
  const [selectedIds, setSelectedIds] = useState([]);
  const [customNames, setCustomNames] = useState({});
  const [exportFormat, setExportFormat] = useState('xlsx');
  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedIds(sheets.map((s) => s.id));
    const names = {};
    sheets.forEach((s) => {
      names[s.id] = s.name;
    });
    setCustomNames(names);
  }, [isOpen, sheets]);

  if (!isOpen) return null;

  const toggleSheet = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const activeSheets = sheets
    .filter((s) => selectedIds.includes(s.id))
    .map((s) => ({
      ...s,
      name: (customNames[s.id] || s.name).trim() || s.name,
    }));

  const totalRows = activeSheets.reduce((sum, s) => sum + s.rows.length, 0);
  const totalImages = activeSheets.reduce(
    (sum, s) => sum + Object.keys(s.cellImages || {}).length,
    0
  );

  const handleExportClick = async () => {
    if (!activeSheets.length) return;
    setIsExporting(true);
    try {
      await onConfirmExport(activeSheets, exportFormat);
      onClose();
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold">Export Executive Excel Workbook (.xlsx)</h3>
              <p className="text-[11px] text-slate-300 truncate max-w-md">{fileName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {/* Export Layout Selector */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
              1. Worksheet Organization
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {[
                {
                  id: 'table-wise',
                  title: 'Table-Wise Sheets',
                  desc: 'Separate sheet per report/summary with auto names',
                },
                {
                  id: 'single-sheet',
                  title: 'Single Combined Sheet',
                  desc: 'All compatible pages merged into 1 sheet',
                },
                {
                  id: 'page-by-page',
                  title: 'Page-by-Page Sheets',
                  desc: 'One separate Excel tab for each PDF page',
                },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeLayout(opt.id)}
                  className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                    settings.exportLayout === opt.id
                      ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <p className="text-xs font-bold text-slate-900">{opt.title}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{opt.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Formatting Options */}
          <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.includeBannerAndFooters}
                onChange={(e) =>
                  onChangeSettings({ ...settings, includeBannerAndFooters: e.target.checked })
                }
                className="rounded border-slate-300 text-emerald-600"
              />
              <span>Include Company & Main Headers</span>
            </label>

            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.includeSummaryRow}
                onChange={(e) =>
                  onChangeSettings({ ...settings, includeSummaryRow: e.target.checked })
                }
                className="rounded border-slate-300 text-emerald-600"
              />
              <span>Add Dynamic SUM Totals Row</span>
            </label>

            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settings.includeIndexSheet)}
                onChange={(e) =>
                  onChangeSettings({ ...settings, includeIndexSheet: e.target.checked })
                }
                className="rounded border-slate-300 text-emerald-600"
              />
              <span>Workbook Overview Index Tab (2+ sheets)</span>
            </label>

            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.fitToPage !== false}
                onChange={(e) =>
                  onChangeSettings({ ...settings, fitToPage: e.target.checked })
                }
                className="rounded border-slate-300 text-emerald-600"
              />
              <span>Print-Ready Fit-to-Page & Repeat Headers</span>
            </label>

            <label className="flex items-center gap-2 text-xs font-semibold text-indigo-800 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.includeAnalysisSheet !== false}
                onChange={(e) =>
                  onChangeSettings({ ...settings, includeAnalysisSheet: e.target.checked })
                }
                className="rounded border-slate-300 text-indigo-600"
              />
              <span>Include Data Analysis & Audit Sheet</span>
            </label>

            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.indianNumberFormat !== false}
                onChange={(e) =>
                  onChangeSettings({ ...settings, indianNumberFormat: e.target.checked })
                }
                className="rounded border-slate-300 text-emerald-600"
              />
              <span>Indian Currency Format (Lakhs/Crores)</span>
            </label>

            <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Export Format:
              </span>
              <div className="flex items-center gap-1.5">
                {[
                  { id: 'xlsx', label: 'Excel (.xlsx)' },
                  { id: 'csv', label: 'CSV (.csv)' },
                  { id: 'json', label: 'JSON + Analytics (.json)' },
                ].map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => setExportFormat(fmt.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                      exportFormat === fmt.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="sm:col-span-2 flex items-center gap-2 text-[11px] font-semibold text-emerald-700 pt-1 border-t border-slate-200/70">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>
                Auto Column Width, Dynamic Row Height, Smart Weight/Currency Precision & Total Row Styling Active
              </span>
            </div>
          </div>

          {/* Sheet Review & Editable Names */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-600">
                2. Sheets to Export ({activeSheets.length} of {sheets.length})
              </label>
              <span className="text-[11px] text-slate-500">
                Click any sheet name to rename before download
              </span>
            </div>

            <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100 max-h-52 overflow-y-auto">
              {sheets.map((s) => {
                const checked = selectedIds.includes(s.id);
                const imgCount = Object.keys(s.cellImages || {}).length;
                return (
                  <div
                    key={s.id}
                    className={`px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                      checked ? 'bg-white' : 'bg-slate-50/70 opacity-60'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 flex-1 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSheet(s.id)}
                        className="rounded border-slate-300 text-emerald-600 cursor-pointer"
                      />
                      <input
                        type="text"
                        maxLength={31}
                        value={customNames[s.id] ?? s.name}
                        onChange={(e) =>
                          setCustomNames((prev) => ({ ...prev, [s.id]: e.target.value }))
                        }
                        className="flex-1 min-w-0 text-xs font-bold text-slate-900 bg-slate-50 hover:bg-slate-100 focus:bg-white border border-slate-200 focus:border-emerald-500 rounded-lg px-2.5 py-1 focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center gap-2 text-[11px] text-slate-500 shrink-0 font-mono-num">
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-sans font-medium">
                        {s.pageRange}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Table2 className="w-3 h-3 text-slate-400" />
                        {s.headers.length}c × {s.rows.length}r
                      </span>
                      {imgCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                          <ImageIcon className="w-3 h-3" />
                          {imgCount}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer Summary & Download */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-600 font-medium">
            <Layers className="w-4 h-4 text-emerald-600" />
            <span>
              <strong>{activeSheets.length}</strong> data sheet(s)
              {settings.includeIndexSheet && activeSheets.length >= 2 ? ' + Overview' : ''} •{' '}
              <strong>{totalRows}</strong> rows
              {totalImages > 0 ? ` • ${totalImages} image(s)` : ''}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!activeSheets.length || isExporting}
              onClick={handleExportClick}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#173753] hover:bg-[#102940] disabled:opacity-50 text-white text-xs font-bold shadow-md shadow-[#173753]/20 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>
                {isExporting
                  ? 'Generating...'
                  : exportFormat === 'json'
                    ? 'Download .json'
                    : exportFormat === 'csv'
                      ? 'Download .csv'
                      : 'Download .xlsx Now'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
