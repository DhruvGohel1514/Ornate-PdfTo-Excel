import React from 'react';
import {
  CheckCircle2,
  Download,
  Table2,
  ArrowLeft,
  FileSpreadsheet,
  ClipboardCopy,
  FileText,
} from 'lucide-react';

export default function SuccessDownloadStage({
  documents,
  onDownloadExcel,
  onDownloadAllExcel,
  onDownloadCsv,
  onCopyTsv,
  onOpenEditor,
  onReset,
}) {
  const totalSheets = documents.reduce((sum, d) => sum + (d.result?.sheets?.length || 0), 0);
  const totalRows = documents.reduce((sum, d) => sum + (d.result?.totalRows || 0), 0);
  const totalImages = documents.reduce(
    (sum, d) =>
      sum +
      (d.result?.sheets || []).reduce(
        (s2, sh) => s2 + Object.keys(sh.cellImages || {}).length,
        0
      ),
    0
  );
  const allSheets = documents.flatMap((d) => (d.result?.sheets || []).filter((s) => !s.isMetadata));
  const avgAlign = allSheets.length
    ? Math.round(
        allSheets.reduce((sum, s) => sum + (s.verification?.alignmentScore ?? 100), 0) / allSheets.length
      )
    : 100;
  const allVerified = allSheets.length > 0 && allSheets.every((s) => s.verification?.status !== 'review');

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 sm:py-16 text-center">
      <div className="bg-white rounded-3xl border border-slate-200 shadow-lg p-8 sm:p-10">
        <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto mb-5">
          <CheckCircle2 className="w-9 h-9" />
        </div>

        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
          {documents.length === 1
            ? 'Your PDF has been converted to EXCEL!'
            : `All ${documents.length} PDFs have been converted to EXCEL!`}
        </h1>
        <p className="text-sm text-slate-500 mt-2">
          Extracted <strong>{totalSheets}</strong> worksheet(s) • <strong>{totalRows}</strong> rows
          {totalImages > 0 ? ` • ${totalImages} embedded image(s)` : ''}
        </p>
        {allSheets.length > 0 && (
          <div className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>
              {allVerified ? 'Data Verified' : 'Extraction Ready'} • {avgAlign}% Column Alignment
            </span>
          </div>
        )}

        {/* Primary Download CTA */}
        <div className="mt-7 flex flex-col sm:flex-row items-center justify-center gap-3">
          {documents.length === 1 ? (
            <button
              type="button"
              onClick={() => onDownloadExcel(documents[0])}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-8 py-4 rounded-2xl bg-[#173753] hover:bg-[#102940] text-white font-extrabold text-base shadow-xl shadow-[#173753]/25 transition cursor-pointer"
            >
              <Download className="w-5 h-5" />
              <span>Download EXCEL (.xlsx)</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onDownloadAllExcel}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-8 py-4 rounded-2xl bg-[#173753] hover:bg-[#102940] text-white font-extrabold text-base shadow-xl shadow-[#173753]/25 transition cursor-pointer"
            >
              <Download className="w-5 h-5" />
              <span>Download All EXCEL Files ({documents.length})</span>
            </button>
          )}
        </div>

        {/* Per-file quick list when batch converting */}
        {documents.length > 1 && (
          <div className="mt-6 border border-slate-200 rounded-2xl divide-y divide-slate-100 text-left">
            {documents.map((doc) => (
              <div key={doc.id} className="px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">{doc.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {doc.result.sheets.length} sheet(s) • {doc.result.totalRows} rows
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenEditor(doc.id)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => onDownloadExcel(doc)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                  >
                    .xlsx
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Secondary Tools: Edit in Grid, CSV, Copy TSV, Back */}
        <div className="mt-7 pt-6 border-t border-slate-100 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => onOpenEditor(documents[0]?.id)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-sm transition cursor-pointer"
          >
            <Table2 className="w-4 h-4 text-emerald-400" />
            <span>Preview & Edit Tables / Column Guides</span>
          </button>

          <button
            type="button"
            onClick={() => onDownloadCsv(documents[0])}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-slate-500" />
            <span>Download CSV</span>
          </button>

          <button
            type="button"
            onClick={() => onCopyTsv(documents[0])}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <ClipboardCopy className="w-3.5 h-3.5 text-slate-500" />
            <span>Copy TSV</span>
          </button>

          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-[#EBF3FA] hover:text-[#173753] hover:border-[#173753]/30 text-xs font-bold text-slate-600 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Convert another PDF</span>
          </button>
        </div>
      </div>
    </div>
  );
}
