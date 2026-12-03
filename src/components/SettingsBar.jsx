import React, { useState } from 'react';
import { SlidersHorizontal, RefreshCw, ChevronDown, ChevronUp } from 'lucide-react';

export default function SettingsBar({
  settings,
  onChange,
  onReExtract,
  isExtracting,
}) {
  const [expanded, setExpanded] = useState(false);

  const update = (key, value) => {
    onChange({ ...settings, [key]: value });
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Primary Quick Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <label className="text-xs font-semibold text-slate-600">Mode:</label>
            <select
              value={settings.mode}
              onChange={(e) => update('mode', e.target.value)}
              className="text-xs font-semibold bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
            >
              <option value="auto">Auto (Smart Hybrid)</option>
              <option value="grid">Bordered Grid Lines</option>
              <option value="whitespace">Borderless Columns</option>
              <option value="lines">Text Lines</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <label className="text-xs font-semibold text-slate-600">Pages:</label>
            <input
              type="text"
              value={settings.pageRange}
              onChange={(e) => update('pageRange', e.target.value)}
              placeholder="all (e.g. 1-3, 5)"
              className="w-28 text-xs font-mono-num bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <label className="text-xs font-semibold text-slate-600">Sheets:</label>
            <select
              value={settings.exportLayout || 'table-wise'}
              onChange={(e) => update('exportLayout', e.target.value)}
              className="text-xs font-semibold bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
            >
              <option value="table-wise">Auto (Table-Wise Sheets)</option>
              <option value="single-sheet">Single Combined Sheet</option>
              <option value="page-by-page">Page-by-Page</option>
            </select>
          </div>

          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer select-none px-2 py-1 rounded-lg hover:bg-slate-50">
            <input
              type="checkbox"
              checked={settings.includeBannerAndFooters}
              onChange={(e) => update('includeBannerAndFooters', e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>Company & Report Headers</span>
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer select-none px-2 py-1 rounded-lg hover:bg-slate-50">
            <input
              type="checkbox"
              checked={settings.includeSummaryRow}
              onChange={(e) => update('includeSummaryRow', e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>Auto Totals Row</span>
          </label>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
            <span>Tuning</span>
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            disabled={isExtracting}
            onClick={onReExtract}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold shadow-xs transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isExtracting ? 'animate-spin' : ''}`} />
            <span>Re-Extract</span>
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="font-semibold text-slate-600">Row Y-Tolerance</span>
              <span className="font-mono-num text-emerald-700 font-bold">{settings.yTolerance} pt</span>
            </div>
            <input
              type="range"
              min="1"
              max="12"
              step="0.5"
              value={settings.yTolerance}
              onChange={(e) => update('yTolerance', parseFloat(e.target.value))}
              className="w-full accent-emerald-600"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="font-semibold text-slate-600">Column Gap Threshold</span>
              <span className="font-mono-num text-emerald-700 font-bold">{settings.xGapThreshold} pt</span>
            </div>
            <input
              type="range"
              min="3"
              max="24"
              step="1"
              value={settings.xGapThreshold}
              onChange={(e) => update('xGapThreshold', parseInt(e.target.value, 10))}
              className="w-full accent-emerald-600"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.stripRepeatedHeaders}
                onChange={(e) => update('stripRepeatedHeaders', e.target.checked)}
                className="rounded border-slate-300 text-emerald-600"
              />
              <span>Strip Repeated Headers (Multi-Page)</span>
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.mergeWrappedRows}
                onChange={(e) => update('mergeWrappedRows', e.target.checked)}
                className="rounded border-slate-300 text-emerald-600"
              />
              <span>Merge Wrapped Description Lines</span>
            </label>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoDetectTypes}
                onChange={(e) => update('autoDetectTypes', e.target.checked)}
                className="rounded border-slate-300 text-emerald-600"
              />
              <span>Auto-Type Numbers & Currency</span>
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.extractImages}
                onChange={(e) => update('extractImages', e.target.checked)}
                className="rounded border-slate-300 text-emerald-600"
              />
              <span>Extract Embedded Images</span>
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.includeMetadataSheet}
                onChange={(e) => update('includeMetadataSheet', e.target.checked)}
                className="rounded border-slate-300 text-emerald-600"
              />
              <span>Include Document Info Sheet</span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
