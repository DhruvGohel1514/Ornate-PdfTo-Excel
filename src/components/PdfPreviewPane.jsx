import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Columns,
  ScanLine,
  Wand2,
  Trash2,
  X,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';

export default function PdfPreviewPane({
  arrayBuffer,
  pageSnapshots = [],
  onUpdatePageDividers,
  onAutoDetectDividers,
}) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const wrapperRef = useRef(null);

  const [pdfDoc, setPdfDoc] = useState(null);
  const [pageNum, setPageNum] = useState(1);
  const [scale, setScale] = useState(1.0);
  const [showGuides, setShowGuides] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [canvasDims, setCanvasDims] = useState({ width: 0, height: 0, pdfWidth: 595 });
  const [draggingIdx, setDraggingIdx] = useState(null);
  const [dragDividers, setDragDividers] = useState(null);

  useEffect(() => {
    if (!arrayBuffer) return;
    let cancelled = false;
    const task = pdfjsLib.getDocument({ data: arrayBuffer.slice(0) });
    task.promise
      .then((doc) => {
        if (!cancelled) {
          setPdfDoc(doc);
          setPageNum(1);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [arrayBuffer]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    let renderTask = null;

    setRendering(true);
    pdfDoc.getPage(pageNum).then((page) => {
      if (cancelled || !canvasRef.current) return;
      const baseVp = page.getViewport({ scale: 1.0 });
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      const dpr = window.devicePixelRatio || 1;

      const cssW = Math.floor(viewport.width);
      const cssH = Math.floor(viewport.height);
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      setCanvasDims({ width: cssW, height: cssH, pdfWidth: baseVp.width });

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderTask = page.render({ canvasContext: ctx, viewport });
      renderTask.promise
        .then(() => {
          if (!cancelled) setRendering(false);
        })
        .catch(() => setRendering(false));
    });

    return () => {
      cancelled = true;
      if (renderTask) renderTask.cancel();
    };
  }, [pdfDoc, pageNum, scale]);

  const activeSnap = pageSnapshots.find((s) => s.pageNum === pageNum);
  const activeDividers = dragDividers ?? activeSnap?.dividers ?? [];

  const handleFitWidth = () => {
    if (!containerRef.current || !canvasDims.pdfWidth) return;
    const avail = containerRef.current.clientWidth - 36;
    if (avail > 100) {
      const nextScale = Math.max(0.45, Math.min(2.0, +(avail / canvasDims.pdfWidth).toFixed(2)));
      setScale(nextScale);
    }
  };

  // Drag existing vertical column guide line
  useEffect(() => {
    if (draggingIdx === null) return;

    const handleMove = (e) => {
      if (!wrapperRef.current) return;
      const rect = wrapperRef.current.getBoundingClientRect();
      const relX = Math.max(4, Math.min(rect.width - 4, e.clientX - rect.left));
      const pdfX = +(relX / scale).toFixed(2);
      setDragDividers((prev) => {
        const base = prev ?? activeSnap?.dividers ?? [];
        const next = [...base];
        next[draggingIdx] = pdfX;
        return next;
      });
    };

    const handleUp = () => {
      setDragDividers((finalList) => {
        if (finalList && onUpdatePageDividers) {
          onUpdatePageDividers(pageNum, [...finalList].sort((a, b) => a - b));
        }
        return null;
      });
      setDraggingIdx(null);
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [draggingIdx, scale, pageNum, activeSnap, onUpdatePageDividers]);

  const handleRulerClick = (e) => {
    if (!wrapperRef.current || !onUpdatePageDividers) return;
    const rect = wrapperRef.current.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const pdfX = +(relX / scale).toFixed(2);
    if (pdfX <= 2 || pdfX >= canvasDims.pdfWidth - 2) return;
    const next = [...activeDividers, pdfX].sort((a, b) => a - b);
    onUpdatePageDividers(pageNum, next);
  };

  const handleDeleteDivider = (idx, e) => {
    e.stopPropagation();
    if (!onUpdatePageDividers) return;
    const next = activeDividers.filter((_, i) => i !== idx);
    onUpdatePageDividers(pageNum, next);
  };

  const totalPages = pdfDoc?.numPages || 1;

  return (
    <div className="flex flex-col h-full bg-slate-100 rounded-2xl border border-slate-200 overflow-hidden">
      {/* Toolbar */}
      <div className="bg-white border-b border-slate-200 px-2.5 py-2 flex items-center justify-between gap-1.5 flex-wrap">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={pageNum <= 1}
            onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            title="Previous page"
          >
            <ChevronLeft className="w-3.5 h-3.5 text-slate-700" />
          </button>
          <span className="text-xs font-semibold text-slate-700 px-1 font-mono-num">
            {pageNum}/{totalPages}
          </span>
          <button
            type="button"
            disabled={pageNum >= totalPages}
            onClick={() => setPageNum((p) => Math.min(totalPages, p + 1))}
            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            title="Next page"
          >
            <ChevronRight className="w-3.5 h-3.5 text-slate-700" />
          </button>
          {activeSnap && (
            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-bold uppercase text-slate-600">
              {activeSnap.methodUsed}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.5, +(s - 0.15).toFixed(2)))}
            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
            title="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5 text-slate-700" />
          </button>
          <span className="text-[11px] font-mono-num font-semibold text-slate-600 w-9 text-center">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.2, +(s + 0.15).toFixed(2)))}
            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
            title="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5 text-slate-700" />
          </button>
          <button
            type="button"
            onClick={handleFitWidth}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer"
            title="Fit PDF width to pane"
          >
            <ScanLine className="w-3 h-3 text-emerald-600" />
            <span>Fit</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowGuides((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
              showGuides
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-white border-slate-200 text-slate-600'
            }`}
            title="Show/Hide draggable column guides"
          >
            <Columns className="w-3 h-3" />
            <span>Guides</span>
          </button>

          {onAutoDetectDividers && (
            <button
              type="button"
              onClick={() => onAutoDetectDividers(pageNum)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-semibold text-emerald-800 cursor-pointer"
              title="Reset to auto-detected column guides"
            >
              <Wand2 className="w-3 h-3" />
              <span>Auto</span>
            </button>
          )}

          {onUpdatePageDividers && activeDividers.length > 0 && (
            <button
              type="button"
              onClick={() => onUpdatePageDividers(pageNum, [])}
              className="p-1.5 rounded-lg border border-slate-200 hover:bg-rose-50 hover:text-rose-600 text-slate-500 cursor-pointer"
              title="Clear column guides"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Ruler Hint Strip */}
      <div className="bg-emerald-50/80 border-b border-emerald-100 px-3 py-1 flex items-center justify-between text-[10px] text-emerald-900">
        <span>Click the top ruler to add a column split line • Drag green lines to adjust columns</span>
        <span className="font-mono-num font-bold">{activeDividers.length} guides</span>
      </div>

      {/* Canvas + Interactive Ruler Container */}
      <div
        ref={containerRef}
        className="flex-1 overflow-auto p-3.5 flex justify-center items-start relative min-h-[420px]"
      >
        {rendering && (
          <div className="fixed top-28 left-8 z-30 px-2.5 py-1 rounded-full bg-slate-900/80 text-white text-[11px] font-medium">
            Rendering...
          </div>
        )}

        <div
          ref={wrapperRef}
          className="relative inline-block shadow-md rounded bg-white select-none"
          style={{ width: canvasDims.width || 'auto' }}
        >
          {/* Clickable Top Ruler */}
          {showGuides && (
            <div
              onClick={handleRulerClick}
              className="h-5 bg-slate-800 hover:bg-slate-700 border-b border-emerald-500/60 flex items-center px-2 cursor-crosshair relative rounded-t"
              title="Click anywhere on this ruler to add a vertical column divider"
            >
              <span className="text-[9px] font-mono-num text-slate-300 tracking-wide pointer-events-none">
                + CLICK RULER TO ADD COLUMN LINE
              </span>
            </div>
          )}

          <canvas ref={canvasRef} className="block rounded-b" />

          {/* Draggable Vertical Column Guides */}
          {showGuides &&
            canvasDims.height > 0 &&
            activeDividers.map((pdfX, idx) => {
              const leftPx = pdfX * scale;
              return (
                <div
                  key={idx}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    setDraggingIdx(idx);
                  }}
                  style={{ left: `${leftPx}px`, top: '20px', height: `${canvasDims.height}px` }}
                  className="absolute w-3 -ml-1.5 cursor-col-resize group z-20 flex justify-center"
                  title="Drag to move column boundary"
                >
                  <div className="w-[1.5px] h-full bg-emerald-500/80 group-hover:bg-amber-500 group-hover:w-[2px] transition-colors" />
                  <button
                    type="button"
                    onClick={(e) => handleDeleteDivider(idx, e)}
                    className="opacity-0 group-hover:opacity-100 absolute -top-4 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center shadow cursor-pointer"
                    title="Remove this column divider"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              );
            })}
        </div>
      </div>
    </div>
  );
}
