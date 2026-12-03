import React, { useState, useRef, useEffect } from 'react';
import {
  FileSpreadsheet,
  FolderOpen,
  ChevronDown,
  Upload,
  ShieldCheck,
  Table2,
  SlidersHorizontal,
} from 'lucide-react';
import { SAMPLE_TEMPLATES } from '../engine/sampleGenerator';

export default function Navbar({
  stage,
  onChangeStage,
  onReset,
  onSelectSample,
  onOpenFilePicker,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    const handleClick = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/90 shadow-xs">
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        {/* Ornate Brand Identity */}
        <button
          type="button"
          onClick={onReset}
          className="flex items-center gap-3 text-left group cursor-pointer"
        >
          <img
            src="/ornate-logo.png"
            alt="Ornate"
            className="h-8 w-auto object-contain group-hover:opacity-90 transition-opacity"
          />
          <div className="border-l border-slate-200 pl-3">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#173753]/10 text-[#173753] border border-[#173753]/20">
                PDF to EXCEL
              </span>
            </div>
            <p className="text-[11px] text-slate-500 hidden sm:block mt-0.5">
              Fast, Accurate PDF to Excel Utility • 100% Client-Side
            </p>
          </div>
        </button>

        {/* Stage Switcher Pills when files are loaded */}
        {stage !== 'upload' && (
          <div className="hidden md:flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => onChangeStage('staging')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                stage === 'staging'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#173753]" />
              <span>Options</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeStage('editor')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                stage === 'editor'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table2 className="w-3.5 h-3.5 text-[#173753]" />
              <span>Preview & Edit</span>
            </button>
          </div>
        )}

        {/* Right Actions */}
        <div className="flex items-center gap-2.5">
          <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100/80 text-slate-600 text-xs font-medium">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>100% Private</span>
          </div>

          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shadow-xs transition cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#173753]" />
              <span>Sample PDFs</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                  menuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {menuOpen && (
              <div className="absolute right-0 mt-2 w-76 bg-white rounded-2xl shadow-xl border border-slate-200 py-2 z-50">
                <div className="px-3.5 py-1.5 border-b border-slate-100 mb-1">
                  <p className="text-xs font-bold text-slate-900">Try Sample PDF Documents</p>
                  <p className="text-[11px] text-slate-400">Load & convert immediately</p>
                </div>
                {SAMPLE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onSelectSample(tpl);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[#EBF3FA]/70 flex items-start gap-2.5 transition cursor-pointer"
                  >
                    <div className="w-8 h-8 rounded-lg bg-[#EBF3FA] text-[#173753] flex items-center justify-center shrink-0 mt-0.5">
                      <FileSpreadsheet className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-800">{tpl.title}</p>
                      <p className="text-[11px] text-slate-500 truncate">{tpl.subtitle}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {stage !== 'upload' && (
            <button
              type="button"
              onClick={onOpenFilePicker}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#173753] hover:bg-[#102940] text-white text-xs font-semibold shadow-sm transition cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-sky-200" />
              <span>Add PDF</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
