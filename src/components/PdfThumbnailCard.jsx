import React, { useEffect, useRef, useState } from 'react';
import { FileText, X } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';

export default function PdfThumbnailCard({ fileItem, onRemove }) {
  const canvasRef = useRef(null);
  const [pageCount, setPageCount] = useState(fileItem.pageCount || null);

  useEffect(() => {
    if (!fileItem?.buffer || !canvasRef.current) return;
    let cancelled = false;
    const task = pdfjsLib.getDocument({ data: fileItem.buffer.slice(0) });
    task.promise
      .then(async (doc) => {
        if (cancelled) return;
        setPageCount(doc.numPages);
        const page = await doc.getPage(1);
        if (cancelled || !canvasRef.current) return;
        const baseVp = page.getViewport({ scale: 1.0 });
        const scale = Math.min(180 / baseVp.width, 220 / baseVp.height);
        const vp = page.getViewport({ scale });
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [fileItem]);

  const sizeKb = fileItem.size ? `${(fileItem.size / 1024).toFixed(1)} KB` : '';

  return (
    <div className="group relative bg-white rounded-2xl border border-slate-200 hover:border-[#173753]/40 shadow-xs hover:shadow-md transition-all p-3.5 flex flex-col items-center w-52">
      <button
        type="button"
        onClick={() => onRemove(fileItem.id)}
        className="opacity-0 group-hover:opacity-100 absolute -top-2 -right-2 w-7 h-7 rounded-full bg-slate-900 hover:bg-rose-600 text-white flex items-center justify-center shadow-md transition cursor-pointer z-10"
        title="Remove file"
      >
        <X className="w-3.5 h-3.5" />
      </button>

      {/* Thumbnail Stage */}
      <div className="w-full h-52 bg-slate-100 rounded-xl border border-slate-200/80 flex items-center justify-center overflow-hidden mb-3 relative">
        <canvas ref={canvasRef} className="max-w-full max-h-full shadow-xs bg-white" />
        {pageCount && (
          <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-slate-900/80 text-white text-[10px] font-bold">
            {pageCount} {pageCount === 1 ? 'page' : 'pages'}
          </span>
        )}
      </div>

      {/* File Name & Size */}
      <div className="w-full flex items-start gap-2">
        <FileText className="w-4 h-4 text-[#173753] shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1 text-left">
          <p className="text-xs font-bold text-slate-800 truncate" title={fileItem.name}>
            {fileItem.name}
          </p>
          {sizeKb && <p className="text-[10px] text-slate-400 font-medium mt-0.5">{sizeKb}</p>}
        </div>
      </div>
    </div>
  );
}
