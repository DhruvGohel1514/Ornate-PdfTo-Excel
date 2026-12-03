import React, { useRef, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  FileText,
  AlertTriangle,
  Columns2,
  Table2,
  Eye,
  CheckCircle2,
  Loader2,
  Files,
  ClipboardCopy,
  FileJson,
  Plus,
} from 'lucide-react';
import Navbar from './components/Navbar';
import DropZone from './components/DropZone';
import PdfThumbnailCard from './components/PdfThumbnailCard';
import ConversionSidebar from './components/ConversionSidebar';
import SuccessDownloadStage from './components/SuccessDownloadStage';
import PdfPreviewPane from './components/PdfPreviewPane';
import SpreadsheetPreview from './components/SpreadsheetPreview';
import SettingsBar from './components/SettingsBar';
import ExportModal from './components/ExportModal';
import { extractPdfDocument } from './engine/universalExtractor';
import { exportToExcel, exportToCsv, exportToJson } from './engine/excelExporter';
import { generateSamplePdf } from './engine/sampleGenerator';

const DEFAULT_SETTINGS = {
  mode: 'auto',
  exportLayout: 'table-wise',
  excelTheme: 'ornate-navy',
  pageRange: 'all',
  yTolerance: 4,
  xGapThreshold: 8,
  mergeWrappedRows: true,
  stripRepeatedHeaders: true,
  autoDetectTypes: true,
  extractImages: true,
  includeBannerAndFooters: true,
  includeIndexSheet: false,
  includeAnalysisSheet: true,
  indianNumberFormat: true,
  fitToPage: true,
  includeMetadataSheet: false,
  includeSummaryRow: true,
};

export default function App() {
  const fileInputRef = useRef(null);
  const splitContainerRef = useRef(null);

  // stage: 'upload' | 'staging' | 'done' | 'editor'
  const [stage, setStage] = useState('upload');
  const [stagedFiles, setStagedFiles] = useState([]); // { id, name, size, buffer }
  const [documents, setDocuments] = useState([]); // { id, name, buffer, result, customDividers }
  const [activeDocId, setActiveDocId] = useState(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [viewMode, setViewMode] = useState('split'); // 'split' | 'excel' | 'pdf'
  const [pdfWidthPct, setPdfWidthPct] = useState(40);
  const [isExtracting, setIsExtracting] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [progress, setProgress] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  const activeDoc = documents.find((d) => d.id === activeDocId) || documents[0] || null;

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3200);
  };

  const handleFilesSelected = async (files) => {
    const newEntries = [];
    for (const file of files) {
      const buffer = await file.arrayBuffer();
      newEntries.push({
        id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: file.name,
        size: file.size,
        buffer,
      });
    }
    setStagedFiles((prev) => [...prev, ...newEntries]);
    setErrorMsg('');
    setStage('staging');
  };

  const handleRemoveStagedFile = (id) => {
    setStagedFiles((prev) => {
      const next = prev.filter((f) => f.id !== id);
      if (next.length === 0) setStage('upload');
      return next;
    });
  };

  const runBatchConversion = async (targetStage = 'done') => {
    if (!stagedFiles.length) return;
    setIsExtracting(true);
    setErrorMsg('');
    const converted = [];

    try {
      for (let i = 0; i < stagedFiles.length; i++) {
        const item = stagedFiles[i];
        setProgress({
          current: i,
          total: stagedFiles.length,
          message: `Converting ${item.name} (${i + 1} of ${stagedFiles.length})...`,
        });
        const existingDoc = documents.find((d) => d.id === item.id);
        const result = await extractPdfDocument(
          item.buffer,
          item.name,
          { ...settings, customDividers: existingDoc?.customDividers || null },
          (p) =>
            setProgress({
              current: p.current,
              total: p.total,
              message: `${item.name}: ${p.message}`,
            })
        );
        converted.push({
          id: item.id,
          name: item.name,
          buffer: item.buffer,
          result,
          customDividers: existingDoc?.customDividers || null,
        });
      }

      setDocuments(converted);
      setActiveDocId(converted[0]?.id || null);
      setActiveSheetIdx(0);
      setStage(targetStage);
    } catch (err) {
      setErrorMsg(
        err?.message || 'Failed to parse one of the PDF files. Please verify it is a valid PDF.'
      );
    } finally {
      setIsExtracting(false);
      setProgress(null);
    }
  };

  const handleSelectSample = async (tpl) => {
    const buffer = generateSamplePdf(tpl.id);
    const item = {
      id: `${tpl.fileName}-${Date.now()}`,
      name: tpl.fileName,
      size: buffer.byteLength,
      buffer,
    };
    setStagedFiles([item]);
    setIsExtracting(true);
    setErrorMsg('');
    setProgress({ current: 0, total: 1, message: `Converting ${tpl.fileName}...` });

    try {
      const result = await extractPdfDocument(buffer, tpl.fileName, settings, (p) =>
        setProgress(p)
      );
      const entry = {
        id: item.id,
        name: item.name,
        buffer,
        result,
        customDividers: null,
      };
      setDocuments([entry]);
      setActiveDocId(entry.id);
      setActiveSheetIdx(0);
      setStage('done');
    } catch (err) {
      setErrorMsg(err?.message || 'Sample conversion failed.');
    } finally {
      setIsExtracting(false);
      setProgress(null);
    }
  };

  const reExtractActiveDoc = async (nextSettings = settings, nextCustomDivs = activeDoc?.customDividers) => {
    if (!activeDoc) return;
    setIsExtracting(true);
    setErrorMsg('');
    setProgress({ current: 0, total: 1, message: `Re-extracting ${activeDoc.name}...` });
    try {
      const result = await extractPdfDocument(
        activeDoc.buffer,
        activeDoc.name,
        { ...nextSettings, customDividers: nextCustomDivs },
        (p) => setProgress(p)
      );
      setDocuments((prev) =>
        prev.map((d) =>
          d.id === activeDoc.id ? { ...d, result, customDividers: nextCustomDivs } : d
        )
      );
      setActiveSheetIdx(0);
    } catch (err) {
      setErrorMsg(err?.message || 'Re-extraction failed.');
    } finally {
      setIsExtracting(false);
      setProgress(null);
    }
  };

  const handleUpdatePageDividers = async (pageNum, nextDividers) => {
    if (!activeDoc) return;
    const prevMap =
      activeDoc.customDividers && !Array.isArray(activeDoc.customDividers)
        ? activeDoc.customDividers
        : {};
    const nextMap = { ...prevMap, [pageNum]: nextDividers };
    await reExtractActiveDoc(settings, nextMap);
    showToast(`Updated column guides on Page ${pageNum}`);
  };

  const handleAutoDetectDividers = async (pageNum) => {
    if (!activeDoc) return;
    const prevMap =
      activeDoc.customDividers && !Array.isArray(activeDoc.customDividers)
        ? { ...activeDoc.customDividers }
        : {};
    delete prevMap[pageNum];
    const hasRemaining = Object.keys(prevMap).length > 0;
    await reExtractActiveDoc(settings, hasRemaining ? prevMap : null);
    showToast(`Reset Page ${pageNum} to auto-detected guides`);
  };

  const handleUpdateSheet = (sheetIdx, updatedSheet) => {
    if (!activeDoc) return;
    setDocuments((prev) =>
      prev.map((d) => {
        if (d.id !== activeDoc.id) return d;
        const nextSheets = d.result.sheets.map((s, i) => (i === sheetIdx ? updatedSheet : s));
        const totalRows = nextSheets
          .filter((s) => !s.isMetadata)
          .reduce((sum, s) => sum + s.rows.length, 0);
        return {
          ...d,
          result: {
            ...d.result,
            sheets: nextSheets,
            totalRows,
          },
        };
      })
    );
  };

  const exportDocExcel = async (doc, overrideSheets = null, format = 'xlsx') => {
    if (!doc) return;
    const baseName = doc.name.replace(/\.pdf$/i, '');
    const sheetsToWrite = overrideSheets || doc.result.sheets;
    if (format === 'json') {
      exportToJson(sheetsToWrite, `${baseName}_Ornate.json`, Boolean(settings.includeAnalysisSheet));
      showToast(`Downloaded ${baseName}_Ornate.json`);
      return;
    }
    if (format === 'csv') {
      for (const s of sheetsToWrite) {
        exportToCsv(s, `${baseName}_${s.name}.csv`, settings.includeBannerAndFooters);
      }
      showToast(`Downloaded ${sheetsToWrite.length} CSV file(s)`);
      return;
    }
    await exportToExcel(sheetsToWrite, {
      fileName: `${baseName}_Ornate.xlsx`,
      themeId: 'ornate-navy',
      includeSummaryRow: settings.includeSummaryRow,
      includeBannerAndFooters: settings.includeBannerAndFooters,
      includeIndexSheet: Boolean(settings.includeIndexSheet),
      includeAnalysisSheet: Boolean(settings.includeAnalysisSheet),
      indianNumberFormat: Boolean(settings.indianNumberFormat),
      fitToPage: settings.fitToPage !== false,
      autoDetectTypes: settings.autoDetectTypes,
    });
    showToast(`Downloaded ${baseName}_Ornate.xlsx`);
  };

  const handleDownloadAllExcel = async () => {
    for (const doc of documents) {
      await exportDocExcel(doc);
    }
  };

  const handleExportCsv = (doc = activeDoc) => {
    if (!doc) return;
    const sheet = doc.result.sheets[activeSheetIdx] || doc.result.sheets[0];
    if (!sheet) return;
    const baseName = doc.name.replace(/\.pdf$/i, '');
    exportToCsv(sheet, `${baseName}_${sheet.name}.csv`, settings.includeBannerAndFooters);
    showToast('CSV downloaded');
  };

  const handleCopyTsv = async (doc = activeDoc) => {
    if (!doc) return;
    const sheet = doc.result.sheets[activeSheetIdx] || doc.result.sheets[0];
    if (!sheet) return;
    const tsv = [
      sheet.headers.join('\t'),
      ...sheet.rows.map((r) => r.map((c) => String(c ?? '').replace(/\t/g, ' ')).join('\t')),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(tsv);
      showToast('Copied table (TSV) — paste straight into Excel');
    } catch {
      showToast('Clipboard permission denied');
    }
  };

  const handleExportJson = () => {
    if (!activeDoc) return;
    const sheet = activeDoc.result.sheets[activeSheetIdx] || activeDoc.result.sheets[0];
    if (!sheet) return;
    const records = sheet.rows.map((r) =>
      sheet.headers.reduce((obj, h, idx) => {
        obj[h || `col_${idx + 1}`] = r[idx] ?? '';
        return obj;
      }, {})
    );
    const blob = new Blob([JSON.stringify(records, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeDoc.name.replace(/\.pdf$/i, '')}_${sheet.name}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('JSON exported');
  };

  const handleChangeExportLayout = async (nextLayout) => {
    const nextSettings = { ...settings, exportLayout: nextLayout };
    setSettings(nextSettings);
    await reExtractActiveDoc(nextSettings, activeDoc?.customDividers);
  };

  const handleSplitResizeStart = (e) => {
    e.preventDefault();
    const onMove = (moveEvt) => {
      if (!splitContainerRef.current) return;
      const rect = splitContainerRef.current.getBoundingClientRect();
      const pct = ((moveEvt.clientX - rect.left) / rect.width) * 100;
      setPdfWidthPct(Math.max(20, Math.min(70, Math.round(pct))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleStageSwitch = async (targetStage) => {
    if (targetStage === 'editor' && documents.length === 0 && stagedFiles.length > 0) {
      await runBatchConversion('editor');
      return;
    }
    setStage(targetStage);
  };

  const handleReset = () => {
    setStagedFiles([]);
    setDocuments([]);
    setActiveDocId(null);
    setActiveSheetIdx(0);
    setErrorMsg('');
    setStage('upload');
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          if (files.length > 0) handleFilesSelected(files);
          e.target.value = '';
        }}
      />

      <Navbar
        stage={stage}
        onChangeStage={handleStageSwitch}
        onReset={handleReset}
        onSelectSample={handleSelectSample}
        onOpenFilePicker={() => fileInputRef.current?.click()}
      />

      {toastMsg && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold shadow-xl border border-emerald-500/40">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span>{toastMsg}</span>
        </div>
      )}

      {isExtracting && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-2xl border border-slate-200 text-center">
            <Loader2 className="w-9 h-9 text-[#173753] animate-spin mx-auto mb-3" />
            <h3 className="text-sm font-bold text-slate-900">Converting PDF to Excel</h3>
            <p className="text-xs text-slate-500 mt-1">
              {progress?.message || 'Analyzing tables & headers...'}
            </p>
            {progress && progress.total > 0 && (
              <div className="mt-4 w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                <div
                  className="bg-[#173753] h-full transition-all duration-200"
                  style={{ width: `${Math.round((progress.current / progress.total) * 100)}%` }}
                />
              </div>
            )}
          </div>
        </div>
      )}

      <main className="flex-1 flex flex-col">
        {stage === 'upload' && (
          <DropZone
            onFilesSelected={handleFilesSelected}
            onSelectSample={handleSelectSample}
          />
        )}

        {stage === 'staging' && (
          <div className="flex-1 flex flex-col lg:flex-row">
            {/* Left/Center Thumbnail Grid */}
            <div className="flex-1 p-6 sm:p-8 overflow-y-auto relative">
              <div className="max-w-5xl mx-auto">
                <div className="flex items-center justify-between mb-6">
                  <div>
                    <h2 className="text-lg font-extrabold text-slate-900">
                      Ready to Convert ({stagedFiles.length})
                    </h2>
                    <p className="text-xs text-slate-500">
                      Add more PDFs or choose your Excel options on the right
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#173753] hover:bg-[#102940] text-white text-xs font-bold shadow-md shadow-[#173753]/20 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add more files</span>
                  </button>
                </div>

                {errorMsg && (
                  <div className="mb-4 rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 flex items-center gap-2.5 text-xs text-rose-800 font-medium">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div className="flex flex-wrap gap-5 justify-center sm:justify-start">
                  {stagedFiles.map((f) => (
                    <PdfThumbnailCard
                      key={f.id}
                      fileItem={f}
                      onRemove={handleRemoveStagedFile}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Right iLovePDF-Style Options Sidebar */}
            <ConversionSidebar
              fileCount={stagedFiles.length}
              settings={settings}
              onChangeSettings={setSettings}
              onConvert={() => runBatchConversion('done')}
              onOpenEditorFirst={() => runBatchConversion('editor')}
              isConverting={isExtracting}
            />
          </div>
        )}

        {stage === 'done' && (
          <SuccessDownloadStage
            documents={documents}
            onDownloadExcel={(doc) => exportDocExcel(doc)}
            onDownloadAllExcel={handleDownloadAllExcel}
            onDownloadCsv={(doc) => handleExportCsv(doc)}
            onCopyTsv={(doc) => handleCopyTsv(doc)}
            onOpenEditor={(docId) => {
              if (docId) setActiveDocId(docId);
              setActiveSheetIdx(0);
              setStage('editor');
            }}
            onReset={handleReset}
          />
        )}

        {stage === 'editor' && activeDoc && (
          <div className="max-w-[1600px] w-full mx-auto px-4 sm:px-6 py-4 space-y-3">
            {documents.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 shrink-0">
                  <Files className="w-3.5 h-3.5" />
                  <span>Files:</span>
                </span>
                {documents.map((doc) => (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => {
                      setActiveDocId(doc.id);
                      setActiveSheetIdx(0);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition cursor-pointer ${
                      doc.id === activeDoc.id
                        ? 'bg-[#173753] text-white border-[#173753] shadow-xs'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {doc.name}
                  </button>
                ))}
              </div>
            )}

            {/* Document Summary & Export Action Bar */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#EBF3FA] text-[#173753] flex items-center justify-center shrink-0 border border-[#173753]/20">
                  <FileText className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900 truncate">{activeDoc.name}</h2>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 mt-0.5">
                    <span>{activeDoc.result.totalPages} page(s)</span>
                    <span>•</span>
                    <span className="font-semibold text-emerald-700">
                      {activeDoc.result.totalRows} rows
                    </span>
                    <span>•</span>
                    <span>{activeDoc.result.sheets.length} sheet(s)</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setViewMode('split')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      viewMode === 'split' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    <Columns2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Split</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('excel')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      viewMode === 'excel' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('pdf')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      viewMode === 'pdf' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">PDF</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopyTsv(activeDoc)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 transition cursor-pointer"
                  title="Copy as TSV for pasting directly into Excel"
                >
                  <ClipboardCopy className="w-3.5 h-3.5 text-slate-500" />
                  <span className="hidden md:inline">Copy TSV</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleExportCsv(activeDoc)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  <span>CSV</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportJson}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 transition cursor-pointer"
                >
                  <FileJson className="w-3.5 h-3.5 text-amber-600" />
                  <span className="hidden md:inline">JSON</span>
                </button>

                <button
                  type="button"
                  onClick={() => setExportModalOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#173753] hover:bg-[#102940] text-white text-xs font-bold shadow-md shadow-[#173753]/20 transition cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>Export Excel (.xlsx)</span>
                </button>
              </div>
            </div>

            <SettingsBar
              settings={settings}
              onChange={setSettings}
              onReExtract={() => reExtractActiveDoc(settings, activeDoc.customDividers)}
              isExtracting={isExtracting}
            />

            {errorMsg && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 flex items-center gap-2.5 text-xs text-rose-800 font-medium">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {activeDoc.result.scannedPages.length > 0 && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 flex items-center gap-2.5 text-xs text-amber-900 font-medium">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  Page(s) {activeDoc.result.scannedPages.join(', ')} appear to be scanned images with no embedded text layer. Text-based PDFs extract cleanly; scanned images require OCR.
                </span>
              </div>
            )}

            {/* Resizable Split / Single Workspace */}
            <div
              ref={splitContainerRef}
              className="flex flex-col lg:flex-row gap-3 lg:gap-0 items-stretch min-h-[64vh]"
            >
              {(viewMode === 'split' || viewMode === 'pdf') && (
                <div
                  style={viewMode === 'split' ? { width: `${pdfWidthPct}%` } : undefined}
                  className={`${
                    viewMode === 'split' ? 'w-full lg:shrink-0 h-[68vh]' : 'w-full h-[74vh]'
                  }`}
                >
                  <PdfPreviewPane
                    arrayBuffer={activeDoc.buffer}
                    pageSnapshots={activeDoc.result.pageSnapshots}
                    onUpdatePageDividers={handleUpdatePageDividers}
                    onAutoDetectDividers={handleAutoDetectDividers}
                  />
                </div>
              )}

              {viewMode === 'split' && (
                <div
                  onMouseDown={handleSplitResizeStart}
                  onDoubleClick={() => setPdfWidthPct(40)}
                  className="hidden lg:flex w-3.5 items-center justify-center cursor-col-resize group shrink-0 select-none"
                  title="Drag to resize PDF / Excel panes (double-click to reset)"
                >
                  <div className="w-1 h-16 rounded-full bg-slate-300 group-hover:bg-[#173753] transition-colors" />
                </div>
              )}

              {(viewMode === 'split' || viewMode === 'excel') && (
                <div
                  className={`flex-1 min-w-0 ${
                    viewMode === 'split' ? 'h-[68vh]' : 'w-full h-[74vh]'
                  }`}
                >
                  <SpreadsheetPreview
                    sheets={activeDoc.result.sheets}
                    activeSheetIdx={activeSheetIdx}
                    onSelectSheet={setActiveSheetIdx}
                    onUpdateSheet={handleUpdateSheet}
                    includeBannerAndFooters={settings.includeBannerAndFooters}
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-slate-200/80 bg-white/90 py-3 px-4 text-center text-xs text-slate-500">
        Powered By <span className="font-bold text-[#173753]">D&apos;Soft Infotech Private Limited</span>
        <span className="mx-2 text-slate-300">|</span>
        Managed By <span className="font-bold text-[#173753]">Dhruvanshu Gohel</span>
      </footer>

      <ExportModal
        isOpen={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        fileName={activeDoc?.name || ''}
        sheets={activeDoc?.result?.sheets || []}
        settings={settings}
        onChangeSettings={setSettings}
        onChangeLayout={handleChangeExportLayout}
        onConfirmExport={(selectedSheets, format) => exportDocExcel(activeDoc, selectedSheets, format)}
      />
    </div>
  );
}
