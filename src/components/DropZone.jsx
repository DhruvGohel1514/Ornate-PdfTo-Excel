import React, { useState } from 'react';
import {
  UploadCloud,
  FileSpreadsheet,
  Table2,
  Layers,
  SlidersHorizontal,
  ArrowRight,
} from 'lucide-react';
import { SAMPLE_TEMPLATES } from '../engine/sampleGenerator';

export default function DropZone({ onFilesSelected, onSelectSample }) {
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files || []).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (files.length > 0) onFilesSelected(files);
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
      {/* Classic iLovePDF-inspired Centered Hero */}
      <div className="text-center max-w-2xl mx-auto mb-8">
        <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-slate-900 leading-tight">
          Convert <span className="text-[#173753]">PDF</span> to{' '}
          <span className="text-sky-700">EXCEL</span>
        </h1>
        <p className="text-sm sm:text-base text-slate-600 mt-3 leading-relaxed">
          Pull data straight from PDFs into clean, editable Excel spreadsheets in seconds. Powered by <strong>Ornate</strong> — 100% private in your browser.
        </p>
      </div>

      {/* Giant Centered Upload Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`relative rounded-3xl border-2 border-dashed p-10 sm:p-14 text-center transition-all duration-200 bg-white shadow-sm ${
          dragging
            ? 'border-[#173753] bg-[#173753]/5 scale-[1.01] shadow-xl shadow-[#173753]/10'
            : 'border-slate-300 hover:border-[#173753]/60 hover:shadow-md'
        }`}
      >
        <div className="w-16 h-16 rounded-2xl bg-[#173753] text-white flex items-center justify-center mx-auto mb-5 shadow-lg shadow-[#173753]/25">
          <UploadCloud className="w-8 h-8" />
        </div>

        <label className="inline-flex items-center gap-2.5 px-9 py-4 rounded-2xl bg-[#173753] hover:bg-[#102940] text-white text-base font-extrabold shadow-xl shadow-[#173753]/25 transition transform active:scale-95 cursor-pointer">
          <FileSpreadsheet className="w-5 h-5" />
          <span>Select PDF files</span>
          <input
            type="file"
            accept=".pdf,application/pdf"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              if (files.length > 0) onFilesSelected(files);
              e.target.value = '';
            }}
          />
        </label>

        <p className="text-xs sm:text-sm text-slate-500 mt-4">
          or drop PDFs here • supports multiple PDFs, multi-summary reports, invoices, ledgers & images
        </p>
      </div>

      {/* 3 Compact Capability Pills */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-8">
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs">
          <div className="w-9 h-9 rounded-xl bg-[#EBF3FA] text-[#173753] flex items-center justify-center mb-3">
            <Table2 className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-bold text-slate-900">Table-Wise Clean Sheets</h3>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">
            Detects separate summary panels & multi-page tables automatically and names each Excel tab.
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center mb-3">
            <Layers className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-bold text-slate-900">Faithful Headers & Images</h3>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">
            Preserves company headers, totals, embedded images, and auto-calculates column widths & heights.
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs">
          <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center mb-3">
            <SlidersHorizontal className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-bold text-slate-900">Interactive Live Editor</h3>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">
            Adjust draggable column guides on the PDF preview and edit any cell before downloading .xlsx.
          </p>
        </div>
      </div>

      {/* Instant Sample Tryouts */}
      <div className="mt-8 bg-slate-100/80 border border-slate-200/80 rounded-2xl p-5">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Try Sample Documents Instantly
            </h3>
            <p className="text-xs text-slate-500">Test Ornate without uploading a file</p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {SAMPLE_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => onSelectSample(tpl)}
              className="group bg-white hover:bg-[#EBF3FA]/60 border border-slate-200 hover:border-[#173753]/40 rounded-xl p-3.5 text-left transition flex items-center justify-between gap-2 cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-800 group-hover:text-[#173753] truncate">
                  {tpl.title}
                </p>
                <p className="text-[11px] text-slate-500 truncate mt-0.5">{tpl.subtitle}</p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#173753] shrink-0 group-hover:translate-x-0.5 transition-transform" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
