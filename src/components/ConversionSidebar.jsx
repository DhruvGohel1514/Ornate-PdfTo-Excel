import React from 'react';
import { ArrowRight, Check, SlidersHorizontal, Sparkles } from 'lucide-react';

export default function ConversionSidebar({
  fileCount,
  settings,
  onChangeSettings,
  onConvert,
  onOpenEditorFirst,
  isConverting,
}) {
  const update = (key, val) => onChangeSettings({ ...settings, [key]: val });

  return (
    <aside className="w-full lg:w-[360px] shrink-0 bg-white border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col justify-between">
      <div className="p-6 space-y-5 overflow-y-auto">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 tracking-tight">
            PDF to EXCEL Options
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {fileCount} {fileCount === 1 ? 'file' : 'files'} ready for conversion
          </p>
        </div>

        {/* iLovePDF-style Sheet Organization Cards */}
        <div className="space-y-2.5">
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Sheet Organization
          </label>
          {[
            {
              id: 'table-wise',
              title: 'Separate Sheet per Table / Report',
              desc: 'Best for multi-summary PDFs (Cash, Bank, Sales) — auto-names each worksheet',
            },
            {
              id: 'single-sheet',
              title: 'One Continuous Excel Sheet',
              desc: 'Combines all pages into a single unified worksheet',
            },
            {
              id: 'page-by-page',
              title: 'One Sheet per PDF Page',
              desc: 'Keeps every PDF page on its own worksheet tab',
            },
          ].map((opt) => {
            const active = settings.exportLayout === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => update('exportLayout', opt.id)}
                className={`w-full p-3.5 rounded-2xl border text-left transition flex items-start gap-3 cursor-pointer ${
                  active
                    ? 'border-[#173753] bg-[#EBF3FA]/70 ring-1 ring-[#173753]'
                    : 'border-slate-200 hover:border-slate-300 bg-white'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                    active ? 'bg-[#173753] text-white' : 'border-2 border-slate-300'
                  }`}
                >
                  {active && <Check className="w-3 h-3" />}
                </div>
                <div>
                  <p className="text-xs font-bold text-slate-900">{opt.title}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{opt.desc}</p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Conversion Toggles */}
        <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-200/80 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#173753]" />
            <span>Extraction Options</span>
          </div>

          {[
            ['includeBannerAndFooters', 'Preserve Company & Report Headers'],
            ['autoDetectTypes', 'Smart Numbers, Weights & Currency'],
            ['extractImages', 'Extract & Embed PDF Images'],
            ['includeSummaryRow', 'Add Auto SUM Totals Row'],
            ['includeIndexSheet', 'Add Workbook Overview Index Tab'],
          ].map(([key, label]) => (
            <label
              key={key}
              className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none"
            >
              <input
                type="checkbox"
                checked={Boolean(settings[key])}
                onChange={(e) => update(key, e.target.checked)}
                className="rounded border-slate-300 text-[#173753] focus:ring-[#173753]"
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Bottom Action Buttons */}
      <div className="p-5 border-t border-slate-200 bg-slate-50/80 space-y-2.5">
        <button
          type="button"
          disabled={isConverting}
          onClick={onConvert}
          className="w-full py-3.5 px-5 rounded-2xl bg-[#173753] hover:bg-[#102940] disabled:opacity-50 text-white font-extrabold text-sm shadow-lg shadow-[#173753]/25 flex items-center justify-center gap-2 transition cursor-pointer"
        >
          <span>{isConverting ? 'Converting to Excel...' : 'Convert to EXCEL'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>

        <button
          type="button"
          disabled={isConverting}
          onClick={onOpenEditorFirst}
          className="w-full py-2.5 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 flex items-center justify-center gap-1.5 transition cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
          <span>Preview & Adjust Column Guides First</span>
        </button>
      </div>
    </aside>
  );
}
