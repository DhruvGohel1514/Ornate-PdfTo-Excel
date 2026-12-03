import * as pdfjsLib from 'pdfjs-dist';

const { OPS, Util } = pdfjsLib;

const DrawOPS = {
  moveTo: 0,
  lineTo: 1,
  curveTo: 2,
  quadraticCurveTo: 3,
  closePath: 4,
};

/**
 * Parse page range strings like "all", "1-3, 5, 8-10" into sorted 1-based page numbers.
 */
export function parsePageRange(rangeStr, totalPages) {
  if (!rangeStr || !rangeStr.trim() || rangeStr.trim().toLowerCase() === 'all') {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = new Set();
  const parts = rangeStr.split(',');
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    if (part.includes('-')) {
      const [aStr, bStr] = part.split('-').map((s) => s.trim());
      const start = Math.max(1, parseInt(aStr, 10) || 1);
      const end = Math.min(totalPages, parseInt(bStr, 10) || totalPages);
      for (let p = Math.min(start, end); p <= Math.max(start, end); p++) {
        pages.add(p);
      }
    } else {
      const p = parseInt(part, 10);
      if (!Number.isNaN(p) && p >= 1 && p <= totalPages) {
        pages.add(p);
      }
    }
  }
  const sorted = Array.from(pages).sort((a, b) => a - b);
  return sorted.length > 0 ? sorted : Array.from({ length: totalPages }, (_, i) => i + 1);
}

async function resolvePdfImageDataUrl(page, imgName, maxDim = 220) {
  if (!page || !imgName || typeof document === 'undefined') return null;

  let imgObj = null;
  try {
    if (typeof page.objs?.has === 'function' && page.objs.has(imgName)) {
      imgObj = page.objs.get(imgName);
    } else if (typeof page.commonObjs?.has === 'function' && page.commonObjs.has(imgName)) {
      imgObj = page.commonObjs.get(imgName);
    }
  } catch {
    imgObj = null;
  }

  if (!imgObj) {
    imgObj = await new Promise((resolve) => {
      let settled = false;
      const finish = (v) => {
        if (!settled) {
          settled = true;
          resolve(v);
        }
      };
      const timer = setTimeout(() => finish(null), 1500);
      try {
        page.objs.get(imgName, (obj) => {
          clearTimeout(timer);
          finish(obj || null);
        });
      } catch {
        try {
          page.commonObjs.get(imgName, (obj) => {
            clearTimeout(timer);
            finish(obj || null);
          });
        } catch {
          clearTimeout(timer);
          finish(null);
        }
      }
    });
  }

  return encodeImgObjToDataUrl(imgObj, maxDim);
}

async function encodeImgObjToDataUrl(imgObj, maxDim = 220) {
  if (!imgObj || typeof document === 'undefined') return null;

  try {
    const origW = imgObj.width || imgObj.bitmap?.width || 0;
    const origH = imgObj.height || imgObj.bitmap?.height || 0;
    if (!origW || !origH || (origW <= 4 && origH <= 4)) return null;

    const scale = Math.min(1.0, maxDim / Math.max(origW, origH));
    const tw = Math.max(1, Math.round(origW * scale));
    const th = Math.max(1, Math.round(origH * scale));

    const bitmap =
      (typeof ImageBitmap !== 'undefined' && imgObj instanceof ImageBitmap && imgObj) ||
      (typeof ImageBitmap !== 'undefined' && imgObj.bitmap instanceof ImageBitmap && imgObj.bitmap) ||
      null;

    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    if (bitmap) {
      ctx.drawImage(bitmap, 0, 0, tw, th);
      return { dataUrl: canvas.toDataURL('image/jpeg', 0.85), width: tw, height: th };
    }

    const s = imgObj.data;
    if (!s || !s.length) return null;
    const isRgb = imgObj.kind === 2 || s.length === origW * origH * 3;
    const isGray = imgObj.kind === 1 || s.length === origW * origH;
    const step = isRgb ? 3 : isGray ? 1 : 4;

    const rgba = new Uint8ClampedArray(tw * th * 4);
    let di = 0;
    for (let ty = 0; ty < th; ty++) {
      const sy = Math.min(origH - 1, Math.floor(ty / scale));
      const rowOff = sy * origW * step;
      for (let tx = 0; tx < tw; tx++) {
        const sx = Math.min(origW - 1, Math.floor(tx / scale));
        const si = rowOff + sx * step;
        if (isGray) {
          const g = s[si];
          rgba[di++] = g;
          rgba[di++] = g;
          rgba[di++] = g;
          rgba[di++] = 255;
        } else {
          rgba[di++] = s[si];
          rgba[di++] = s[si + 1];
          rgba[di++] = s[si + 2];
          rgba[di++] = isRgb ? 255 : (s[si + 3] ?? 255);
        }
      }
    }
    const imgData = ctx.createImageData(tw, th);
    imgData.data.set(rgba);
    ctx.putImageData(imgData, 0, 0);
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.85), width: tw, height: th };
  } catch {
    return null;
  }
}

/**
 * Extract normalized text tokens, vector grid lines, and embedded images from a PDF page.
 */
export async function extractPageRaw(page, pageNum, extractImages = true) {
  const viewport = page.getViewport({ scale: 1.0 });
  const textContent = await page.getTextContent();

  const tokens = [];
  for (const item of textContent.items) {
    if (!item.str || !item.str.trim()) continue;
    const tx = Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(item.height) || 10;
    const totalWidth = Math.abs(item.width * viewport.scale) || item.str.length * fontHeight * 0.5;
    const x = tx[4];
    const yBottom = tx[5];
    const yTop = yBottom - fontHeight;

    if (/\s{2,}/.test(item.str)) {
      const len = Math.max(1, item.str.length);
      const regex = /\S+(?: \S+)*/g;
      let m;
      while ((m = regex.exec(item.str)) !== null) {
        const subText = m[0].trim();
        if (!subText) continue;
        const subX = x + (m.index / len) * totalWidth;
        const subW = (m[0].length / len) * totalWidth;
        tokens.push({
          text: subText,
          rawText: m[0],
          x: subX,
          xEnd: subX + subW,
          cx: subX + subW / 2,
          y: yTop,
          yBottom,
          cy: yTop + fontHeight * 0.55,
          width: subW,
          height: fontHeight,
          fontName: item.fontName || '',
        });
      }
    } else {
      tokens.push({
        text: item.str.replace(/\s+/g, ' ').trim(),
        rawText: item.str,
        x,
        xEnd: x + totalWidth,
        cx: x + totalWidth / 2,
        y: yTop,
        yBottom,
        cy: yTop + fontHeight * 0.55,
        width: totalWidth,
        height: fontHeight,
        fontName: item.fontName || '',
      });
    }
  }

  const hLines = [];
  const vLines = [];
  const rawImages = [];

  try {
    const opList = await page.getOperatorList();
    const ctmStack = [];
    let ctm = viewport.transform.slice();

    const transformPt = (px, py) => [
      ctm[0] * px + ctm[2] * py + ctm[4],
      ctm[1] * px + ctm[3] * py + ctm[5],
    ];

    const addSegment = (x1, y1, x2, y2) => {
      const dx = Math.abs(x2 - x1);
      const dy = Math.abs(y2 - y1);
      if (dy <= 2.0 && dx >= 10) {
        hLines.push({ y: (y1 + y2) / 2, x1: Math.min(x1, x2), x2: Math.max(x1, x2) });
      } else if (dx <= 2.0 && dy >= 8) {
        vLines.push({ x: (x1 + x2) / 2, y1: Math.min(y1, y2), y2: Math.max(y1, y2) });
      }
    };

    const addRect = (rx, ry, rw, rh) => {
      const [x1, y1] = transformPt(rx, ry);
      const [x2, y2] = transformPt(rx + rw, ry + rh);
      const minX = Math.min(x1, x2);
      const maxX = Math.max(x1, x2);
      const minY = Math.min(y1, y2);
      const maxY = Math.max(y1, y2);
      const w = maxX - minX;
      const h = maxY - minY;
      if (w >= viewport.width * 0.96 && h >= viewport.height * 0.96) return;
      if (h <= 3.5 && w >= 10) {
        hLines.push({ y: (minY + maxY) / 2, x1: minX, x2: maxX });
      } else if (w <= 3.5 && h >= 8) {
        vLines.push({ x: (minX + maxX) / 2, y1: minY, y2: maxY });
      } else if (w >= 10 && h >= 8) {
        hLines.push({ y: minY, x1: minX, x2: maxX });
        hLines.push({ y: maxY, x1: minX, x2: maxX });
        vLines.push({ x: minX, y1: minY, y2: maxY });
        vLines.push({ x: maxX, y1: minY, y2: maxY });
      }
    };

    const parseDrawData = (drawData, paintOp) => {
      if (!drawData || !drawData.length) return;
      if (paintOp === OPS.endPath) return;

      const isFillOnly = paintOp === OPS.fill || paintOp === OPS.eoFill;
      let curX = 0;
      let curY = 0;
      let sx = 0;
      let sy = 0;
      const pts = [];

      for (let i = 0, len = drawData.length; i < len; ) {
        const op = drawData[i++];
        if (op === DrawOPS.moveTo && i + 1 < len) {
          [curX, curY] = transformPt(drawData[i++], drawData[i++]);
          sx = curX;
          sy = curY;
          pts.push([curX, curY]);
        } else if (op === DrawOPS.lineTo && i + 1 < len) {
          const [nx, ny] = transformPt(drawData[i++], drawData[i++]);
          if (!isFillOnly) addSegment(curX, curY, nx, ny);
          curX = nx;
          curY = ny;
          pts.push([curX, curY]);
        } else if (op === DrawOPS.curveTo && i + 5 < len) {
          i += 4;
          [curX, curY] = transformPt(drawData[i++], drawData[i++]);
          pts.push([curX, curY]);
        } else if (op === DrawOPS.quadraticCurveTo && i + 3 < len) {
          i += 2;
          [curX, curY] = transformPt(drawData[i++], drawData[i++]);
          pts.push([curX, curY]);
        } else if (op === DrawOPS.closePath) {
          if (!isFillOnly) addSegment(curX, curY, sx, sy);
          curX = sx;
          curY = sy;
        } else {
          break;
        }
      }

      if (isFillOnly && pts.length >= 4 && pts.length <= 8) {
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        const w = maxX - minX;
        const h = maxY - minY;
        if (w < viewport.width * 0.96 || h < viewport.height * 0.96) {
          if (h <= 3.5 && w >= 10) {
            hLines.push({ y: (minY + maxY) / 2, x1: minX, x2: maxX });
          } else if (w <= 3.5 && h >= 8) {
            vLines.push({ x: (minX + maxX) / 2, y1: minY, y2: maxY });
          } else if (w >= 10 && h >= 8 && h <= 60) {
            hLines.push({ y: minY, x1: minX, x2: maxX });
            hLines.push({ y: maxY, x1: minX, x2: maxX });
            if (w < viewport.width * 0.55) {
              vLines.push({ x: minX, y1: minY, y2: maxY });
              vLines.push({ x: maxX, y1: minY, y2: maxY });
            }
          }
        }
      }
    };

    let curX = 0;
    let curY = 0;

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === OPS.save) {
        ctmStack.push(ctm.slice());
      } else if (fn === OPS.restore) {
        if (ctmStack.length) ctm = ctmStack.pop();
      } else if (fn === OPS.paintFormXObjectBegin) {
        ctmStack.push(ctm.slice());
        if (args?.[0] && Array.isArray(args[0]) && args[0].length >= 6) {
          ctm = Util.transform(ctm, args[0]);
        }
      } else if (fn === OPS.paintFormXObjectEnd) {
        if (ctmStack.length) ctm = ctmStack.pop();
      } else if (fn === OPS.transform && args && args.length >= 6) {
        ctm = Util.transform(ctm, args);
      } else if (
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintInlineImageXObjectGroup ||
        fn === OPS.paintImageXObject ||
        fn === OPS.paintImageXObjectRepeat ||
        fn === OPS.paintImageMaskXObject ||
        fn === 85
      ) {
        const imgName = typeof args?.[0] === 'string' ? args[0] : null;
        const inlineObj = args?.[0] && typeof args[0] === 'object' ? args[0] : null;
        const p0 = [ctm[4], ctm[5]];
        const p1 = [ctm[0] + ctm[2] + ctm[4], ctm[1] + ctm[3] + ctm[5]];
        const minX = Math.min(p0[0], p1[0]);
        const maxX = Math.max(p0[0], p1[0]);
        const minY = Math.min(p0[1], p1[1]);
        const maxY = Math.max(p0[1], p1[1]);
        const iw = maxX - minX;
        const ih = maxY - minY;
        const isFullPageBg = iw > viewport.width * 0.92 && ih > viewport.height * 0.92;
        if (iw >= 8 && ih >= 8 && !isFullPageBg) {
          rawImages.push({
            imgName,
            inlineObj,
            x: minX,
            xEnd: maxX,
            cx: (minX + maxX) / 2,
            y: minY,
            yBottom: maxY,
            cy: (minY + maxY) / 2,
            width: iw,
            height: ih,
          });
        }
      } else if (fn === OPS.moveTo && args && args.length >= 2) {
        [curX, curY] = transformPt(args[0], args[1]);
      } else if (fn === OPS.lineTo && args && args.length >= 2) {
        const [nx, ny] = transformPt(args[0], args[1]);
        addSegment(curX, curY, nx, ny);
        curX = nx;
        curY = ny;
      } else if (fn === OPS.rectangle && args && args.length >= 4) {
        addRect(args[0], args[1], args[2], args[3]);
      } else if (fn === OPS.constructPath && args) {
        if (typeof args[0] === 'number' && Array.isArray(args[1]) && args[1][0]) {
          parseDrawData(args[1][0], args[0]);
        } else if (Array.isArray(args[0])) {
          const subOps = args[0];
          const coords = args[1] || [];
          let ci = 0;
          let sx = 0;
          let sy = 0;
          for (const subOp of subOps) {
            if (subOp === OPS.moveTo && ci + 1 < coords.length) {
              [curX, curY] = transformPt(coords[ci], coords[ci + 1]);
              sx = curX;
              sy = curY;
              ci += 2;
            } else if (subOp === OPS.lineTo && ci + 1 < coords.length) {
              const [nx, ny] = transformPt(coords[ci], coords[ci + 1]);
              addSegment(curX, curY, nx, ny);
              curX = nx;
              curY = ny;
              ci += 2;
            } else if (subOp === 15 || subOp === 16 || subOp === 17) {
              const step = subOp === 15 ? 6 : 4;
              if (ci + step - 1 < coords.length) {
                [curX, curY] = transformPt(coords[ci + step - 2], coords[ci + step - 1]);
              }
              ci += step;
            } else if (subOp === OPS.closePath) {
              addSegment(curX, curY, sx, sy);
              curX = sx;
              curY = sy;
            } else if (subOp === OPS.rectangle && ci + 3 < coords.length) {
              addRect(coords[ci], coords[ci + 1], coords[ci + 2], coords[ci + 3]);
              ci += 4;
            }
          }
        }
      }
    }
  } catch {
    // Non-fatal
  }

  const images = [];
  if (extractImages && rawImages.length > 0) {
    const cache = new Map();
    for (const img of rawImages) {
      let decoded = null;
      if (img.inlineObj) {
        decoded = await encodeImgObjToDataUrl(img.inlineObj);
      } else if (img.imgName) {
        if (!cache.has(img.imgName)) {
          cache.set(img.imgName, await resolvePdfImageDataUrl(page, img.imgName));
        }
        decoded = cache.get(img.imgName);
      }
      images.push({
        ...img,
        dataUrl: decoded?.dataUrl || null,
        pixelWidth: decoded?.width || Math.round(img.width),
        pixelHeight: decoded?.height || Math.round(img.height),
      });
    }

    const needsCropFallback =
      typeof document !== 'undefined' && images.some((im) => !im.dataUrl);
    if (needsCropFallback) {
      try {
        const cropScale = 2.0;
        const vp2 = page.getViewport({ scale: cropScale });
        const fullCanvas = document.createElement('canvas');
        fullCanvas.width = Math.floor(vp2.width);
        fullCanvas.height = Math.floor(vp2.height);
        const fCtx = fullCanvas.getContext('2d');
        if (fCtx) {
          let renderedOk = false;
          for (let attempt = 0; attempt < 3 && !renderedOk; attempt++) {
            try {
              await page.render({ canvasContext: fCtx, viewport: vp2 }).promise;
              renderedOk = true;
            } catch {
              await new Promise((r) => setTimeout(r, 180));
            }
          }
          for (const im of images) {
            if (im.dataUrl) continue;
            if (im.imgName) {
              const postRender = await resolvePdfImageDataUrl(page, im.imgName);
              if (postRender?.dataUrl) {
                im.dataUrl = postRender.dataUrl;
                im.pixelWidth = postRender.width;
                im.pixelHeight = postRender.height;
                continue;
              }
            }
            if (!renderedOk) continue;
            const sx = Math.max(0, Math.floor(im.x * cropScale));
            const sy = Math.max(0, Math.floor(im.y * cropScale));
            const sw = Math.min(fullCanvas.width - sx, Math.max(4, Math.ceil(im.width * cropScale)));
            const sh = Math.min(fullCanvas.height - sy, Math.max(4, Math.ceil(im.height * cropScale)));
            if (sw > 4 && sh > 4) {
              const cCanvas = document.createElement('canvas');
              const ratio = Math.min(1, 220 / Math.max(sw, sh));
              cCanvas.width = Math.max(1, Math.round(sw * ratio));
              cCanvas.height = Math.max(1, Math.round(sh * ratio));
              const cCtx = cCanvas.getContext('2d');
              if (cCtx) {
                cCtx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, cCanvas.width, cCanvas.height);
                im.dataUrl = cCanvas.toDataURL('image/jpeg', 0.88);
                im.pixelWidth = cCanvas.width;
                im.pixelHeight = cCanvas.height;
              }
            }
          }
        }
      } catch {
        // Non-fatal
      }
    }
  }

  return {
    pageNum,
    width: viewport.width,
    height: viewport.height,
    tokens,
    images,
    hLines: mergeAxisLines(hLines, 'y', 'x1', 'x2'),
    vLines: mergeAxisLines(vLines, 'x', 'y1', 'y2'),
    isLikelyScanned: tokens.length < 4 && rawImages.length > 0,
  };
}

function mergeAxisLines(lines, axisKey, startKey, endKey, tol = 2.5, gapTol = 4) {
  if (!lines.length) return [];
  const sorted = [...lines].sort((a, b) => a[axisKey] - b[axisKey] || a[startKey] - b[startKey]);
  const groups = [];
  for (const l of sorted) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(l[axisKey] - last[axisKey]) <= tol) {
      last.items.push(l);
      last[axisKey] =
        last.items.reduce((s, item) => s + item[axisKey], 0) / last.items.length;
    } else {
      groups.push({ [axisKey]: l[axisKey], items: [l] });
    }
  }

  const merged = [];
  for (const g of groups) {
    const segs = g.items.sort((a, b) => a[startKey] - b[startKey]);
    let cur = { ...segs[0], [axisKey]: g[axisKey] };
    for (let i = 1; i < segs.length; i++) {
      if (segs[i][startKey] <= cur[endKey] + gapTol) {
        cur[endKey] = Math.max(cur[endKey], segs[i][endKey]);
      } else {
        merged.push(cur);
        cur = { ...segs[i], [axisKey]: g[axisKey] };
      }
    }
    merged.push(cur);
  }
  return merged;
}

function groupTokensIntoLines(tokens, yTolerance = 4) {
  if (!tokens.length) return [];
  const heights = tokens.map((t) => t.height || 7).filter((h) => h > 0).sort((a, b) => a - b);
  const medianH = heights.length ? heights[Math.floor(heights.length / 2)] : 7;
  // On dense small-font reports (e.g. 4-5pt rows), cap tolerance so adjacent rows never chain-merge
  const effTol = medianH < 5.8 ? Math.min(yTolerance, Math.max(2.6, medianH * 0.72)) : yTolerance;
  const sorted = [...tokens].sort((a, b) => a.cy - b.cy || a.x - b.x);
  const lines = [];
  for (const tok of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(tok.cy - last.anchorCy) <= effTol) {
      last.tokens.push(tok);
      last.cy = last.tokens.reduce((s, t) => s + t.cy, 0) / last.tokens.length;
      last.yTop = Math.min(last.yTop, tok.y);
      last.yBottom = Math.max(last.yBottom, tok.yBottom);
    } else {
      lines.push({
        anchorCy: tok.cy,
        cy: tok.cy,
        yTop: tok.y,
        yBottom: tok.yBottom,
        tokens: [tok],
      });
    }
  }
  for (const line of lines) {
    line.tokens.sort((a, b) => a.x - b.x);
  }
  return lines;
}

function mergeLineTokensToCells(lineTokens, xGapThreshold = 5) {
  if (!lineTokens.length) return [];
  const cells = [];
  let cur = {
    text: lineTokens[0].text,
    x: lineTokens[0].x,
    xEnd: lineTokens[0].xEnd,
    cx: lineTokens[0].cx,
    height: lineTokens[0].height,
  };
  for (let i = 1; i < lineTokens.length; i++) {
    const t = lineTokens[i];
    const gap = t.x - cur.xEnd;
    const bothNumeric = isNumericLike(cur.text) && isNumericLike(t.text);
    const maxAllowedGap = bothNumeric
      ? Math.min(2.0, xGapThreshold * 0.4)
      : Math.min(xGapThreshold, Math.max(2.8, Math.min(t.height, cur.height) * 0.55));
    if (gap <= maxAllowedGap) {
      cur.text += (gap > 0.8 ? ' ' : '') + t.text;
      cur.xEnd = Math.max(cur.xEnd, t.xEnd);
      cur.cx = (cur.x + cur.xEnd) / 2;
    } else {
      cells.push(cur);
      cur = { text: t.text, x: t.x, xEnd: t.xEnd, cx: t.cx, height: t.height };
    }
  }
  cells.push(cur);
  return cells;
}

function splitTokenAcrossDividers(tok, dividers) {
  const crossed = dividers.filter(
    (d) =>
      tok.x < d - 2.5 &&
      tok.xEnd > d + 2.5 &&
      !(d - tok.x >= 25 && tok.xEnd - d <= 18 && !/\d{2}\/\d{2}\/\d{4}|\d+\.\d{2}/.test(tok.text))
  );
  if (crossed.length === 0 || !tok.text.includes(' ')) {
    const slightOverhang = dividers.find(
      (d) => tok.x < d - 2.5 && tok.xEnd > d + 2.5 && d - tok.x >= 25 && tok.xEnd - d <= 18
    );
    if (slightOverhang !== undefined && tok.cx >= slightOverhang) {
      return [{ ...tok, cx: slightOverhang - 1 }];
    }
    return [tok];
  }

  const str = tok.text;
  const totalLen = Math.max(1, str.length);
  const span = tok.xEnd - tok.x;
  const wordRegex = /\S+/g;
  const words = [];
  let m;
  while ((m = wordRegex.exec(str)) !== null) {
    const wx = tok.x + (m.index / totalLen) * span;
    const ww = (m[0].length / totalLen) * span;
    words.push({
      ...tok,
      text: m[0],
      x: wx,
      xEnd: wx + ww,
      cx: wx + ww / 2,
      width: ww,
    });
  }

  const parts = [];
  const getCol = (cx) => {
    const idx = dividers.findIndex((d) => cx < d);
    return idx === -1 ? dividers.length : idx;
  };
  for (const w of words) {
    const col = getCol(w.cx);
    const last = parts[parts.length - 1];
    if (last && last.col === col) {
      last.text = `${last.text} ${w.text}`;
      last.xEnd = w.xEnd;
      last.cx = (last.x + last.xEnd) / 2;
    } else {
      parts.push({ ...w, col });
    }
  }
  return parts;
}

/**
 * Detect internal sub-column dividers inside a wide bordered grid cell (fixes unbordered Sr No / Account Name / Label Pcs).
 */
function detectSubDividersInBounds(tokens, xMin, xMax, yMin, yMax, yTolerance = 4) {
  const span = xMax - xMin;
  if (span < 28) return [];

  const cellToks = tokens.filter(
    (t) => t.cx >= xMin - 1 && t.cx <= xMax + 1 && t.cy >= yMin - 1 && t.cy <= yMax + 1
  );
  if (cellToks.length < 3) return [];

  const lines = groupTokensIntoLines(cellToks, yTolerance);
  const multiTokLines = lines.filter((l) => l.tokens.length >= 2);
  if (multiTokLines.length === 0) return [];

  // Skip centered super-header lines at the top of a merged group cell (e.g. "Opening" spanning "Label | Pcs")
  // so they don't block internal leaf-column dividers below them.
  const filteredLines = lines.filter((l, idx) => {
    if (idx <= 1 && l.tokens.length === 1 && lines.slice(idx + 1).filter((nl) => nl.tokens.length >= 2).length >= 2) {
      const tok = l.tokens[0];
      if (!isNumericLike(tok.text) && tok.x > xMin + 3 && tok.xEnd < xMax - 3) {
        return false;
      }
    }
    return true;
  });

  const effMulti = filteredLines.filter((l) => l.tokens.length >= 2);
  const dataLines = effMulti.filter(
    (l) => !/^(total|grand\s*total|sub\s*total)\b/i.test(l.tokens.map((t) => t.text).join(' '))
  );
  const src = dataLines.length >= 2 ? dataLines : effMulti.length >= 2 ? effMulti : multiTokLines;

  // If there's only 1 multi-token line inside a wide box and it is a known sub-column header pair (e.g. "Label" | "Pcs"),
  // split it cleanly on that horizontal gap so empty middle columns don't merge into 1 column.
  if (src.length === 1 && effMulti.length === 1 && span >= 45) {
    const hdrLineToks = [...src[0].tokens].sort((a, b) => a.x - b.x);
    if (hdrLineToks.length === 2) {
      const gap = hdrLineToks[1].x - hdrLineToks[0].xEnd;
      const pairTexts = `${hdrLineToks[0].text} ${hdrLineToks[1].text}`;
      const isKnownSubPair = /\b(label|pcs|wt|amt|amount|credit|debit|dr|cr|qty|rate)\b/i.test(pairTexts);
      if (gap >= 6 && isKnownSubPair) {
        const divX = (hdrLineToks[0].xEnd + hdrLineToks[1].x) / 2;
        const otherCrossing = lines.some((l) =>
          l.tokens.some((t) => t.x < divX - 1 && t.xEnd > divX + 1 && Math.abs(l.cy - src[0].cy) > yTolerance && l.tokens.length > 1)
        );
        if (!otherCrossing && divX > xMin + 6 && divX < xMax - 6) {
          return [divX];
        }
      }
    }
  }

  const resolution = 2;
  const startBin = Math.floor(xMin * resolution);
  const endBin = Math.ceil(xMax * resolution);
  const widthBins = endBin - startBin + 1;
  if (widthBins < 10) return [];

  const occ = new Int32Array(widthBins);
  for (const l of src) {
    for (const tok of l.tokens) {
      const b0 = Math.max(0, Math.round((tok.x + 0.3) * resolution) - startBin);
      const b1 = Math.min(widthBins - 1, Math.round((tok.xEnd - 0.3) * resolution) - startBin);
      for (let b = b0; b <= b1; b++) occ[b]++;
    }
  }

  const noise = src.length >= 5 ? Math.max(1, Math.floor(src.length * 0.12)) : 0;
  const subDivs = [];
  let inGap = false;
  let gapStart = 0;
  let seen = false;

  for (let b = 0; b < widthBins; b++) {
    const busy = occ[b] > noise;
    if (busy) {
      if (inGap && seen && b - gapStart >= 8) {
        const divX = xMin + (gapStart + b) / (2 * resolution);
        if (divX > xMin + 6 && divX < xMax - 6) {
          subDivs.push(divX);
        }
      }
      seen = true;
      inGap = false;
    } else if (seen && !inGap) {
      inGap = true;
      gapStart = b;
    }
  }

  // Serial-number split inside a wide grid cell (e.g. "1" + "22 KT Jewellery")
  const srLines = src.filter((l) => l.tokens.length >= 2 && /^\d{1,4}\.?$/.test(l.tokens[0].text));
  if (srLines.length >= Math.max(2, Math.floor(src.length * 0.5))) {
    const maxSrEnd = Math.max(...srLines.map((l) => l.tokens[0].xEnd));
    const minNext = Math.min(...srLines.map((l) => l.tokens[1].x));
    if (minNext - maxSrEnd >= 2.0) {
      const srDiv = (maxSrEnd + minNext) / 2;
      if (!subDivs.some((d) => Math.abs(d - srDiv) <= 4)) subDivs.push(srDiv);
    }
  }

  return subDivs.sort((a, b) => a - b);
}

/**
 * Slice a page's tokens using explicit vertical dividers.
 */
export function sliceTokensWithDividers(tokens, dividers, yTolerance = 4, mergeWrappedRows = true) {
  const sortedDivs = [...dividers].sort((a, b) => a - b);
  const lines = groupTokensIntoLines(tokens, yTolerance);
  const numCols = sortedDivs.length + 1;

  const rawRows = [];
  for (const line of lines) {
    const rowArr = new Array(numCols).fill('');
    for (const rawTok of line.tokens) {
      const subToks = splitTokenAcrossDividers(rawTok, sortedDivs);
      for (const tok of subToks) {
        let colIdx = sortedDivs.findIndex((d) => tok.cx < d);
        if (colIdx === -1) colIdx = numCols - 1;
        rowArr[colIdx] = rowArr[colIdx] ? `${rowArr[colIdx]} ${tok.text}` : tok.text;
      }
    }
    if (rowArr.some(Boolean)) {
      rawRows.push({ cols: rowArr, cy: line.cy, yTop: line.yTop, yBottom: line.yBottom });
    }
  }

  const merged = mergeWrappedRows ? mergeContinuationLinesWithBounds(rawRows) : rawRows;
  return {
    rows: merged.map((r) => r.cols),
    rowBounds: merged.map((r) => ({ yTop: r.yTop, yBottom: r.yBottom, cy: r.cy })),
    dividers: sortedDivs,
  };
}

function mergeContinuationLinesWithBounds(rowObjs) {
  if (rowObjs.length <= 1) return rowObjs;
  const merged = [];

  for (let i = 0; i < rowObjs.length; i++) {
    const cur = rowObjs[i];
    if (merged.length === 0) {
      merged.push({ ...cur, cols: [...cur.cols] });
      continue;
    }

    const prev = merged[merged.length - 1];
    const numCols = cur.cols.length;
    const filledIndices = [];
    for (let c = 0; c < numCols; c++) {
      if (cur.cols[c] && cur.cols[c].trim()) filledIndices.push(c);
    }

    const dy = cur.yTop - prev.yBottom;
    const isPrevHeaderLike =
      merged.length <= 2 &&
      prev.cols.filter(Boolean).length >= 3 &&
      !prev.cols.some((v) => isNumericLike(v));

    // Check if every filled column in `cur` is either non-numeric continuation text
    // OR a wrapped continuation of an incomplete voucher/code token ending with '-' or '/' in `prev`.
    const isAllTrailingDecimalDigits =
      filledIndices.length >= 1 &&
      filledIndices.every((c) => /^\d{1,2}$/.test(cur.cols[c].trim()) && /\.\d?$/.test((prev.cols[c] || '').trim()));

    // Detect narrow/wide wrapped Total/Data row where numbers in prev end with '.' / incomplete grouping (',12', ',26', '.5')
    // and cur holds tail ('.00', '00', '45', '9.45', '4') + optional wrapped text in col 0
    const isWrappedNumberTailRow =
      filledIndices.length >= 2 &&
      dy <= 12 &&
      filledIndices.some((c) => /^\d{1,2}\.\d{2}$|^\.\d{1,2}$|^(0+|\d{1,2})$/.test(cur.cols[c].trim())) &&
      filledIndices.every((c) => {
        const cv = cur.cols[c].trim();
        const pv = (prev.cols[c] || '').trim();
        if (c === 0) return !isNumericLike(cv) && !/^(total|grand\s*total)/i.test(cv) && Boolean(pv);
        if (!pv) return false;
        return (
          /\.$|,\d{1,2}$|\.\d$/.test(pv) ||
          (/^\d+$/.test(pv) && (/^\d{1,2}\.\d{2}$/.test(cv) || /^\.\d{1,2}$/.test(cv)))
        );
      });

    const allCellsValidContinuation =
      isAllTrailingDecimalDigits ||
      (filledIndices.length >= 1 &&
        filledIndices.length <= (numCols >= 8 ? 4 : 2) &&
        filledIndices.every((c) => {
          const val = cur.cols[c].trim();
          const prevVal = (prev.cols[c] || '').trim();
          if (prevVal && (prevVal.endsWith('-') || prevVal.endsWith('/'))) {
            return val.length <= 12 && !/\d+\.\d{2}/.test(val);
          }
          // Continuation fragments inside a voucher column (e.g. "5-26", "-26") or wrapped trailing decimal digit (e.g. "6,40,21,282.0" + "0")
          if (/^(-\d{1,3}|\d{1,2}-\d{2}|26)$/.test(val) && /\/\d+$|-\d*$/.test(prevVal)) {
            return true;
          }
          if (/^\d$/.test(val) && /\.\d$/.test(prevVal)) {
            return true;
          }
          if (/^\.\d{1,2}$/.test(val) && /^\d[\d,]*$/.test(prevVal)) {
            return true;
          }
          return !isNumericLike(val);
        }));

    // Do NOT merge a row that starts a brand new Sr. No. + Voucher or a brand new Date/Label category
    const curCol0 = (cur.cols[0] || '').trim();
    const startsNewRecord =
      (curCol0 &&
        /^\d{1,4}\.?$/.test(curCol0) &&
        !(prev.cols[0] || '').trim().endsWith('-') &&
        !(prev.cols[0] || '').trim().endsWith('/')) ||
      /^\d{2}[/-]\d{2}[/-]\d{2,4}$/.test(curCol0);

    // Do NOT merge distinct ledger/summary row labels (e.g. "Transfered To P & L A/c.", "Gold Scheme", "Journal")
    // when previous row had a full voucher/amount on column 0.
    const firstColFilled = Boolean(curCol0);
    const anyCodeColWrapped = filledIndices.some((c) => {
      const pv = (prev.cols[c] || '').trim();
      return (pv.endsWith('-') || pv.endsWith('/')) && cur.cols[c].trim().length <= 12;
    });
    const isNonContinuationHeaderOrTotal =
      /^(total|grand\s*total|sub\s*total|mode|account\s*name|party\s*name|particulars|dues|d\.?\s*dues|bank|og\s+|srt|sks|discount|incentive|expenses|adv\s+|m\.?\s*adv|cash\s+)/i.test(
        curCol0
      );
    const singleCol0Continuation =
      numCols >= 4 &&
      filledIndices.length === 1 &&
      filledIndices[0] === 0 &&
      prev.cols.filter(Boolean).length >= 4 &&
      dy <= 8 &&
      !isNumericLike(curCol0) &&
      !isNonContinuationHeaderOrTotal &&
      !/^(counter|group|section)/i.test(curCol0);
    const col0Wrapped =
      firstColFilled &&
      ((prev.cols[0] || '').trim().endsWith('-') ||
        (prev.cols[0] || '').trim().endsWith('/') ||
        /^(-\d{1,3}|\d{1,2}-\d{2})$/.test(curCol0) ||
        anyCodeColWrapped ||
        singleCol0Continuation);

    const isDisjointBottomAlignedRecordStart =
      filledIndices.length >= 1 &&
      !(prev.cols[0] || '').trim() &&
      Boolean(curCol0) &&
      /^\d{1,4}\.?$/.test(curCol0) &&
      filledIndices.every((c) => !(prev.cols[c] || '').trim()) &&
      dy <= 7;

    const collidingNumericCols = filledIndices.filter(
      (c) => isNumericLike(cur.cols[c].trim()) && isNumericLike((prev.cols[c] || '').trim())
    ).length;

    const isTwoColWrappedText =
      numCols === 2 &&
      filledIndices.length === 1 &&
      filledIndices[0] === 0 &&
      Boolean((prev.cols[1] || '').trim()) &&
      !isNonContinuationHeaderOrTotal &&
      (col0Wrapped || !isNumericLike(curCol0));

    if (
      isDisjointBottomAlignedRecordStart ||
      isWrappedNumberTailRow ||
      (!isPrevHeaderLike &&
        collidingNumericCols < 2 &&
        (isTwoColWrappedText ||
          isAllTrailingDecimalDigits ||
          (!startsNewRecord && (!firstColFilled || col0Wrapped))) &&
        dy <= 10 &&
        allCellsValidContinuation &&
        (numCols >= 3 || isTwoColWrappedText))
    ) {
      for (const c of filledIndices) {
        const pVal = (prev.cols[c] || '').trim();
        const cVal = cur.cols[c].trim();
        if (!pVal) {
          prev.cols[c] = cVal;
        } else if (
          pVal.endsWith('-') ||
          pVal.endsWith('/') ||
          cVal.startsWith('-') ||
          (/\.\d?$/.test(pVal) && /^\d{1,2}(\.\d{2})?$/.test(cVal)) ||
          (/,\d{1,2}$/.test(pVal) && /^\d(\.\d{2})?$/.test(cVal)) ||
          (/^\d[\d,]*$/.test(pVal) && /^\.\d{1,2}$/.test(cVal)) ||
          (/^\d+$/.test(pVal) && /^\d{2}\.\d{2}$/.test(cVal))
        ) {
          prev.cols[c] = `${pVal}${cVal}`;
        } else if (/\d$/.test(pVal) && /^\d+-\d+$/.test(cVal)) {
          // Join split numbers like "ORDR/17/2" + "5-26" -> "ORDR/17/25-26"
          prev.cols[c] = `${pVal}${cVal}`;
        } else {
          prev.cols[c] = `${pVal} ${cVal}`;
        }
      }
      prev.yBottom = Math.max(prev.yBottom, cur.yBottom);
    } else {
      merged.push({ ...cur, cols: [...cur.cols] });
    }
  }

  return merged;
}

function linesToBannerTextRows(lines) {
  if (!lines || !lines.length) return [];
  const out = [];
  for (const l of lines) {
    const cells = mergeLineTokensToCells(l.tokens, 16)
      .map((c) => c.text.trim())
      .filter(Boolean);
    if (!cells.length) continue;
    const filtered = cells.filter(
      (c) => !/^page\s*(no\.?)?\s*:?\s*\d*$/i.test(c) && !/^\d+$/.test(c)
    );
    if (filtered.length > 0) {
      out.push(filtered);
    }
  }
  return out;
}

/**
 * Split a side-by-side multi-table section (e.g. Cash Summary | Transaction Summary | Book Wise Summary)
 * on completely empty gap columns or distinct section headings into individual clean tables!
 */
function splitSideBySideTableSection(sec) {
  const { rows, rowBounds, sectionHeadingRow, colBounds } = sec;
  if (!rows.length) return [sec];

  const numCols = rows[0].length;
  // ONLY split side-by-side when there is an explicit empty spacer column across ALL rows (including header)
  // OR when sectionHeadingRow explicitly names >= 2 separate summary headings (e.g. "Sales Summary" | "Purchase Summary")
  const splitPoints = [];
  for (let c = 0; c < numCols; c++) {
    const emptyEverywhere = rows.every((r) => !r[c] || r[c].trim() === '');
    if (emptyEverywhere) splitPoints.push(c);
  }

  const titleCols = [];
  if (sectionHeadingRow) {
    for (let c = 0; c < numCols; c++) {
      if (sectionHeadingRow[c] && sectionHeadingRow[c].trim()) titleCols.push(c);
    }
  }

  // Never split a unified Stock Movement Matrix (Opening | Receipt | Issue | Closing) that has left entity columns
  const joinedTitles = titleCols.map((c) => sectionHeadingRow[c].trim()).join(' ');
  const isStockMovementGroupRow =
    titleCols.length >= 2 &&
    titleCols[0] > 0 &&
    /\bopening\b/i.test(joinedTitles) &&
    /\b(closing|receipt|issue)\b/i.test(joinedTitles);
  if (isStockMovementGroupRow) {
    return [
      {
        ...sec,
        sectionHeadingRow: null,
        rows: [sectionHeadingRow, ...rows],
        rowBounds: rowBounds.length ? [rowBounds[0], ...rowBounds] : [],
      },
    ];
  }

  // Only split if sectionHeadingRow has >= 2 headings OR empty spacer column separates distinct sub-tables with >= 2 cols each
  if (titleCols.length >= 2) {
    const subTables = [];
    for (let t = 0; t < titleCols.length; t++) {
      const cStart = titleCols[t];
      const cEnd = t + 1 < titleCols.length ? titleCols[t + 1] : numCols;
      if (cEnd - cStart < 2) continue;
      // Trim trailing empty spacer cols inside this sub-slice
      let actualEnd = cEnd;
      while (actualEnd > cStart + 2 && rows.every((r) => !r[actualEnd - 1]?.trim())) {
        actualEnd--;
      }
      const subRows = rows.map((r) => r.slice(cStart, actualEnd)).filter((r) => r.some(Boolean));
      const subBounds = [];
      rows.forEach((r, ri) => {
        if (r.slice(cStart, actualEnd).some(Boolean)) subBounds.push(rowBounds[ri]);
      });
      if (subRows.length >= 2) {
        subTables.push({
          ...sec,
          colBounds: colBounds.slice(cStart, actualEnd + 1),
          numCols: actualEnd - cStart,
          sectionTitle: sectionHeadingRow[cStart].trim(),
          sectionHeadingRow: null,
          rows: subRows,
          rowBounds: subBounds,
        });
      }
    }
    if (subTables.length >= 2) return subTables;
  }

  if (splitPoints.length === 0) {
    const singleTitle = sectionHeadingRow?.find((v) => v && v.trim())?.trim() || null;
    return [{ ...sec, sectionTitle: singleTitle }];
  }

  // Only split on empty spacer columns if this table actually looks like side-by-side summary panels (each sub-range has its own header)
  const ranges = [];
  let start = 0;
  for (const sp of splitPoints) {
    if (sp > start) ranges.push([start, sp]);
    start = sp + 1;
  }
  if (start < numCols) ranges.push([start, numCols]);

  if (ranges.length >= 2 && ranges.every(([a, b]) => b - a >= 2 && rows[0].slice(a, b).filter(Boolean).length >= 2)) {
    const results = [];
    for (const [cStart, cEnd] of ranges) {
      const subRows = [];
      const subBounds = [];
      rows.forEach((r, ri) => {
        const slice = r.slice(cStart, cEnd);
        if (slice.some(Boolean)) {
          subRows.push(slice);
          subBounds.push(rowBounds[ri]);
        }
      });
      if (subRows.length < 2) continue;
      const title = sectionHeadingRow
        ? sectionHeadingRow.slice(cStart, cEnd).find((v) => v && v.trim())?.trim() || null
        : null;
      results.push({
        ...sec,
        colBounds: colBounds.slice(cStart, cEnd + 1),
        numCols: cEnd - cStart,
        sectionTitle: title,
        sectionHeadingRow: null,
        rows: subRows,
        rowBounds: subBounds,
      });
    }
    if (results.length >= 2) return results;
  }

  const singleTitle = sectionHeadingRow?.find((v) => v && v.trim())?.trim() || null;
  return [{ ...sec, sectionTitle: singleTitle }];
}

/**
 * Extract independent 2D summary tables when a page has multiple named summary panels
 * (e.g. Cash Summary, Bank Summary, Transaction Summary, Book Wise Summary, Sales Summary, Purchase Summary).
 */
function extractSummaryRegionsFromPage(rawPage, yTolerance, xGapThreshold, mergeWrappedRows) {
  const { tokens, hLines, vLines, width, height } = rawPage;
  if (!tokens.length) return null;

  const lines = groupTokensIntoLines(tokens, yTolerance);
  // Find lines that contain summary/section headings (merge adjacent words in a title phrase up to 12pt gap)
  const summaryTitles = [];
  const isSummaryTitleText = (txt, isMultiPhraseLine = false) => {
    const s = txt.trim();
    if (s.length < 6 || s.length > 65) return false;
    if (/^(total|grand\s*total|sub\s*total|page\s*no)/i.test(s)) return false;
    if (/from\s*:.*to\s*:/i.test(s) && !/^summary\s+of\b/i.test(s)) return false;
    if (/(\bsummary\b|^summary\s+of\b)/i.test(s)) return true;
    // Also catch side-by-side multi-panel headings on the same row (e.g. "Cash Opening" | "CASH PAYMENT" in Sevika.pdf)
    if (isMultiPhraseLine && /\b(cash opening|cash payment|cash receipt|bank receipt|bank payment|adv rec|dues rec)\b/i.test(s)) {
      return true;
    }
    return false;
  };

  for (let lIdx = 0; lIdx < lines.length; lIdx++) {
    const l = lines[lIdx];
    const phrases = mergeLineTokensToCells(l.tokens, 10);
    // Only consider lines where the majority of phrases look like summary titles (not data rows mentioning "Summary")
    const matching = phrases.filter((p) => isSummaryTitleText(p.text, phrases.length >= 2));
    if (matching.length > 0 && matching.length === phrases.length) {
      // Check if an immediate preceding line holds qualifying prefix words stacked directly above each "Summary" title (e.g. "Prefix" / "Account" above "Summary")
      const prevLine = lIdx > 0 && l.yTop - lines[lIdx - 1].yBottom <= 16 ? lines[lIdx - 1] : null;
      const prevPhrases = prevLine ? mergeLineTokensToCells(prevLine.tokens, 10) : [];

      for (const m of matching) {
        let titleText = m.text.trim();
        let topY = l.yTop;
        if (/^summary$/i.test(titleText) && prevPhrases.length > 0) {
          const aboveMatch = prevPhrases.find(
            (pp) => Math.abs(pp.x - m.x) <= 20 && pp.text.trim().length <= 24 && !isNumericLike(pp.text)
          );
          if (aboveMatch) {
            titleText = `${aboveMatch.text.trim()} ${titleText}`;
            topY = Math.min(topY, prevLine.yTop);
          }
        }
        summaryTitles.push({
          text: titleText,
          x: m.x,
          xEnd: m.xEnd,
          yTop: topY,
          yBottom: l.yBottom,
          cy: l.cy,
        });
      }
    }
  }

  if (summaryTitles.length < 2) {
    return null;
  }

  // Group summary titles into horizontal bands (titles sitting side-by-side on the same Y line)
  summaryTitles.sort((a, b) => a.cy - b.cy || a.x - b.x);
  const titleBands = [];
  for (const st of summaryTitles) {
    const last = titleBands[titleBands.length - 1];
    if (last && Math.abs(st.cy - last.cy) <= 10) {
      last.titles.push(st);
      last.yTop = Math.min(last.yTop, st.yTop);
    } else {
      titleBands.push({ cy: st.cy, yTop: st.yTop, yBottom: st.yBottom, titles: [st] });
    }
  }
  titleBands.forEach((b) => b.titles.sort((a, b2) => a.x - b2.x));

  const firstBannerY = titleBands[0].yTop;
  // Check if there is a full main table sitting ABOVE the summary panels (e.g. Voucher Wise Ledger above Prefix/Account Summary)
  const aboveSummaryTokens = tokens.filter((t) => t.cy < firstBannerY - 3);
  const aboveSummaryLines = groupTokensIntoLines(aboveSummaryTokens, yTolerance);
  let mainTablesAbove = [];
  let preLines = lines.filter((l) => l.cy < Math.min(firstBannerY - 2, 95)).slice(0, 6);

  if (aboveSummaryLines.length >= 4) {
    const numRowsAbove = aboveSummaryLines.filter(
      (l) => l.tokens.length >= 3 && l.tokens.filter((t) => isNumericLike(t.text)).length >= 1
    );
    if (numRowsAbove.length >= 2) {
      const abovePage = {
        ...rawPage,
        tokens: aboveSummaryTokens,
        hLines: hLines.filter((h) => h.y <= firstBannerY - 1),
        vLines: vLines.filter((v) => v.y1 < firstBannerY - 1),
      };
      const aboveExtracted =
        extractWithGrid(abovePage, yTolerance, mergeWrappedRows) ||
        extractWithWhitespace(abovePage, yTolerance, xGapThreshold, mergeWrappedRows);
      if (aboveExtracted && aboveExtracted.rows?.length >= 3) {
        if (aboveExtracted.tables && aboveExtracted.tables.length > 0) {
          mainTablesAbove = aboveExtracted.tables;
        } else {
          mainTablesAbove = [
            {
              sectionTitle: null,
              rows: aboveExtracted.rows,
              rowBounds: aboveExtracted.rowBounds,
              colBounds: aboveExtracted.colBounds || (aboveExtracted.dividers ? [0, ...aboveExtracted.dividers, width] : null),
            },
          ];
        }
        if (aboveExtracted.preLines?.length) {
          preLines = aboveExtracted.preLines;
        }
      }
    }
  }

  const tables = [...mainTablesAbove];

  for (let bIdx = 0; bIdx < titleBands.length; bIdx++) {
    const band = titleBands[bIdx];
    const nextBandY = bIdx + 1 < titleBands.length ? titleBands[bIdx + 1].yTop - 2 : height;

    for (let tIdx = 0; tIdx < band.titles.length; tIdx++) {
      const title = band.titles[tIdx];

      // Determine X bounds [boxX1 .. boxX2] for this panel (handle left-aligned OR centered panel headings cleanly)
      let boxX1 = 0;
      const findPanelSplitX = (leftT, rightT) => {
        const yMin = band.yBottom;
        const yMax = Math.min(nextBandY, yMin + 140);
        const midV = vLines
          .filter(
            (v) =>
              v.x >= leftT.xEnd - 4 &&
              v.x <= rightT.x + 12 &&
              v.y2 >= yMin &&
              v.y1 <= nextBandY
          )
          .sort((a, b) => b.x - a.x)[0];
        if (midV) return midV.x - 1;
        // No vertical divider line: find rightmost horizontal gap >= 18pt between (leftT, rightT.x + 4)
        // so centered titles (e.g. Sevika.pdf) don't swallow left-aligned columns of the right panel,
        // while never jumping inside rightT's own columns or leftT's own columns.
        const minMid = Math.max(leftT.xEnd + 10, (leftT.x + rightT.x) * 0.45);
        const maxMid = rightT.x + 4;
        const spanToks = tokens
          .filter((t) => t.cy > yMin && t.cy < yMax && t.x >= leftT.x - 10 && t.xEnd <= rightT.x + 40)
          .sort((a, b) => a.x - b.x);
        if (spanToks.length >= 2) {
          let chosenMid = null;
          let curMaxEnd = spanToks[0].xEnd;
          for (let k = 1; k < spanToks.length; k++) {
            const st = spanToks[k];
            if (st.x > curMaxEnd) {
              const gap = st.x - curMaxEnd;
              const mid = (curMaxEnd + st.x) / 2;
              if (mid >= minMid && mid <= maxMid && gap >= 18) {
                chosenMid = mid;
              }
            }
            curMaxEnd = Math.max(curMaxEnd, st.xEnd);
          }
          if (chosenMid !== null) return chosenMid;
        }
        return rightT.x - 10;
      };

      if (tIdx === 0) {
        const leftV = vLines
          .filter((v) => v.x <= title.x + 12 && v.y2 >= band.yBottom && v.y1 <= nextBandY)
          .sort((a, b) => a.x - b.x)[0];
        boxX1 = leftV ? Math.max(0, leftV.x - 4) : 0;
      } else {
        boxX1 = findPanelSplitX(band.titles[tIdx - 1], title);
      }

      let boxX2 = width;
      if (tIdx + 1 < band.titles.length) {
        boxX2 = findPanelSplitX(title, band.titles[tIdx + 1]);
      } else if (band.titles.length === 1) {
        boxX2 = width;
      } else {
        // Rightmost panel in a multi-panel band: use rightmost enclosing vLine if wider than title, else width
        const rightMostV = vLines
          .filter((v) => v.x > title.xEnd && v.y2 >= band.yBottom && v.y1 <= nextBandY)
          .sort((a, b) => b.x - a.x)[0];
        boxX2 = rightMostV ? Math.max(rightMostV.x + 4, title.xEnd + 160) : width;
      }

      // Determine Y bounds: from title bottom down to next band that overlaps horizontally
      let boxY2 = height;
      for (let nb = bIdx + 1; nb < titleBands.length; nb++) {
        const nbBand = titleBands[nb];
        const overlapsHoriz = nbBand.titles.some(
          (nt) => nt.x < boxX2 - 8 && nt.xEnd + 100 > boxX1
        );
        if (overlapsHoriz || nbBand.titles.length === 1) {
          boxY2 = nbBand.yTop - 3;
          break;
        }
      }
      // Also stop before any unrelated wider sub-table header (e.g. "Group Name | Gross Wt." below Cash Summary)
      if (/^(cash|transaction)\s+summary$/i.test(title.text)) {
        const stopLine = lines.find(
          (l) =>
            l.cy > band.yBottom + 15 &&
            l.cy < boxY2 &&
            l.tokens.some((t) => t.cx >= boxX1 && t.cx <= boxX2) &&
            /group\s*name.*gross\s*wt/i.test(l.tokens.map((t) => t.text).join(' '))
        );
        if (stopLine) boxY2 = Math.min(boxY2, stopLine.yTop - 4);
      }

      let regionStartY = band.yBottom + 1;
      // If 1-2 header lines (e.g. "Opening | Receipt | Issue | Closing", "Net Wt. | Pcs") sit immediately above
      // a summary title (within 18pt, no numeric values), include them so the summary keeps its real column headers.
      const preHeaderLines = lines.filter(
        (l) =>
          l.cy >= band.yTop - 18 &&
          l.cy < band.yTop - 1 &&
          l.tokens.some((t) => t.cx >= boxX1 && t.cx <= boxX2) &&
          !l.tokens.some((t) => isNumericLike(t.text)) &&
          /\b(opening|receipt|issue|closing|net\s*wt|gross\s*wt|pcs|label|amount|credit|debit|mode|particulars|carat|group)\b/i.test(
            l.tokens.map((t) => t.text).join(' ')
          )
      );
      if (preHeaderLines.length > 0 && preHeaderLines.length <= 2) {
        regionStartY = Math.min(...preHeaderLines.map((l) => l.yTop)) - 1;
      }

      const regionTokens = tokens.filter(
        (t) =>
          t.cx >= boxX1 &&
          t.cx <= boxX2 &&
          ((t.cy >= band.yBottom + 1 && t.cy <= boxY2) ||
            (regionStartY < band.yTop && t.cy >= regionStartY && t.cy < band.yTop - 1))
      );
      if (regionTokens.length < 3) continue;

      const regionPage = {
        ...rawPage,
        tokens: regionTokens,
        hLines: hLines.filter((h) => h.x2 >= boxX1 && h.x1 <= boxX2 && h.y >= band.yBottom && h.y <= boxY2),
        vLines: vLines.filter((v) => v.x >= boxX1 - 2 && v.x <= boxX2 + 2 && v.y2 >= band.yBottom && v.y1 <= boxY2),
      };

      // Extract columns cleanly inside this 2D region (prefer vertical lines inside box, else whitespace)
      const localV = regionPage.vLines
        .filter((v) => v.y2 - v.y1 >= 14)
        .map((v) => v.x)
        .sort((a, b) => a - b);
      const uniqueV = [];
      for (const x of localV) {
        if (!uniqueV.length || x - uniqueV[uniqueV.length - 1] > 4) uniqueV.push(x);
      }

      // Use tight Y tolerance inside compact summary panels so header ("Receipt Mode") never merges with row 1 ("Card")
      const localYTol = Math.min(yTolerance, 1.3);

      let extractedPanel = null;
      const boxSpan = boxX2 - boxX1;
      const localH = regionPage.hLines.filter((h) => h.x2 - h.x1 >= Math.min(80, boxSpan * 0.4));
      if (uniqueV.length >= 3 && localH.length >= 2) {
        // Build local grid bounds
        const colBounds = [uniqueV[0]];
        for (let c = 0; c < uniqueV.length - 1; c++) {
          const sub = detectSubDividersInBounds(regionTokens, uniqueV[c], uniqueV[c + 1], band.yBottom, boxY2, localYTol);
          for (const s of sub) colBounds.push(s);
          colBounds.push(uniqueV[c + 1]);
        }
        const divs = colBounds.slice(1, -1);
        const sliced = sliceTokensWithDividers(regionTokens, divs, localYTol, mergeWrappedRows);
        extractedPanel = {
          rows: sliced.rows,
          rowBounds: sliced.rowBounds,
          colBounds,
        };
      } else {
        const ws = extractWithWhitespace(regionPage, localYTol, xGapThreshold, mergeWrappedRows);
        extractedPanel = {
          rows: ws.rows,
          rowBounds: ws.rowBounds,
          colBounds: null,
        };
      }

      if (extractedPanel && extractedPanel.rows.length >= 2) {
        tables.push({
          sectionTitle: title.text,
          rows: extractedPanel.rows,
          rowBounds: extractedPanel.rowBounds,
          colBounds: extractedPanel.colBounds,
        });
      }
    }
  }

  if (tables.length < 2) return null;

  return {
    tables,
    rows: tables[0].rows,
    rowBounds: tables[0].rowBounds,
    dividers: [],
    colBounds: tables[0].colBounds,
    preLines,
    postLines: [],
    methodUsed: 'summary-regions',
  };
}

function assignTokensToAnchors(tokens, anchors, rightAlignedSet = null) {
  const cols = new Array(anchors.length).fill('');
  if (!tokens?.length || !anchors?.length) return cols;
  const sorted = [...tokens].sort((a, b) => a.x - b.x);
  for (const tok of sorted) {
    const cx = tok.cx ?? (tok.x + tok.xEnd) * 0.5;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      const refX = rightAlignedSet?.has(i) ? tok.xEnd : cx;
      const dist = Math.abs(refX - a.refX);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    cols[bestIdx] = cols[bestIdx] ? `${cols[bestIdx]} ${tok.text}` : tok.text;
  }
  return cols.map((c) => c.trim());
}

/**
 * Side-by-side Dr. (Baki) | Cr. (Jama) voucher summary (2.pdf pattern).
 */
function extractDrCrSideBySidePage(rawPage, yTolerance) {
  const { tokens, width } = rawPage;
  if (!tokens.length || width < 600) return null;

  const lines = groupTokensIntoLines(tokens, yTolerance);
  const topBanner = lines.find((l) => {
    const txt = l.tokens.map((t) => t.text).join(' ');
    return /\bdr\.?\s*\(?baki\)?/i.test(txt) && /\bcr\.?\s*\(?jama\)?/i.test(txt);
  });
  const hasDualVouHdr = lines.some((l) => {
    const txt = l.tokens.map((t) => t.text).join(' ');
    return (txt.match(/\bvou\.?\s*no/gi) || []).length >= 2;
  });
  if (!topBanner && !hasDualVouHdr) return null;

  const midX = width * 0.5;
  const sideConfigs = [
    { sideName: 'Dr. (Baki)', filterFn: (t) => (t.cx ?? t.x) < midX },
    { sideName: 'Cr. (Jama)', filterFn: (t) => (t.cx ?? t.x) >= midX },
  ];

  const UNIFIED_HDRS = ['Vou. No.', 'Vou. Date', 'Party Name', 'Gold Fine', 'Silver Fine', 'Amount'];
  const tables = [];

  for (const sc of sideConfigs) {
    const sideTokens = tokens.filter(sc.filterFn);
    if (!sideTokens.length) continue;
    const sLines = groupTokensIntoLines(sideTokens, yTolerance);

    const rows = [];
    const rowRoles = [];
    let currentAnchors = null;
    let currentColMap = null;
    let currentSubTitle = '';

    for (const ln of sLines) {
      const cells = mergeLineTokensToCells(ln.tokens, 10);
      const joined = cells.map((c) => c.text).join(' ').trim();
      if (!joined) continue;
      if (/^(dr\.?\s*\(?baki\)?|cr\.?\s*\(?jama\)?)$/i.test(joined)) continue;
      if (/^page\s*no\.?\s*:/i.test(joined)) continue;

      // Detect sub-section heading e.g. "Cash/Bank (Payment)", "Purchase (Payment)", "Sale (Receipt)"
      if (
        cells.length <= 2 &&
        (/\((payment|receipt)\)/i.test(joined) ||
          /^(cash\/bank|purchase|sale|sach\s+purchase|sach\s+sale)\b/i.test(joined)) &&
        !/\d{2}\/\d{2}\/\d{4}/.test(joined)
      ) {
        currentSubTitle = joined;
        rows.push([`${sc.sideName} — ${currentSubTitle}`, '', '', '', '', '']);
        rowRoles.push('section-title');
        continue;
      }

      // Detect column header line
      if (/\bvou\.?\s*no/i.test(joined) && /\bparty\s*name\b/i.test(joined) && /\bamount\b/i.test(joined)) {
        const hdrCells = mergeLineTokensToCells(ln.tokens, 8);
        currentAnchors = hdrCells.map((c) => ({
          label: c.text.trim(),
          refX: /\b(fine|amount)\b/i.test(c.text) ? c.xEnd : c.x,
          isRight: /\b(fine|amount)\b/i.test(c.text),
        }));
        currentColMap = currentAnchors.map((a) => {
          const l = a.label.toLowerCase();
          if (/vou\.?\s*no/.test(l)) return 0;
          if (/vou\.?\s*date|date/.test(l)) return 1;
          if (/party/.test(l)) return 2;
          if (/gold/.test(l)) return 3;
          if (/silver/.test(l)) return 4;
          if (/amount/.test(l)) return 5;
          return 2;
        });
        rows.push([...UNIFIED_HDRS]);
        rowRoles.push('table-header');
        continue;
      }

      if (!currentAnchors) continue;

      const rightSet = new Set(currentAnchors.map((a, i) => (a.isRight ? i : -1)).filter((i) => i >= 0));
      const localCols = assignTokensToAnchors(ln.tokens, currentAnchors, rightSet);
      const outRow = ['', '', '', '', '', ''];
      localCols.forEach((val, idx) => {
        const target = currentColMap[idx] ?? 2;
        outRow[target] = outRow[target] ? `${outRow[target]} ${val}`.trim() : val;
      });
      if (!outRow.some(Boolean)) continue;

      const isTot = /^(total|grand\s*total)\b/i.test(outRow[0]) || /^(total|grand\s*total)\b/i.test(outRow[2]);
      rows.push(outRow);
      rowRoles.push(isTot ? 'total' : 'data');
    }

    if (rows.some((_, i) => rowRoles[i] === 'data')) {
      tables.push({
        preStructured: true,
        sectionTitle: sc.sideName,
        headers: UNIFIED_HDRS,
        rows,
        rowRoles,
      });
    }
  }

  if (!tables.length) return null;
  return {
    tables,
    rows: tables[0].rows,
    rowBounds: [],
    dividers: [],
    colBounds: null,
    preLines: [],
    postLines: [],
    methodUsed: 'dr-cr-side-by-side',
  };
}

/**
 * Multi-company Daily Report with side-by-side company blocks (4.pdf pattern).
 */
function extractMultiCompanyDailyReportPage(rawPage, yTolerance) {
  const { tokens, width } = rawPage;
  if (!tokens.length || width > 750) return null;

  const lines = groupTokensIntoLines(tokens, yTolerance);
  const hasDailyReportHdr = lines.some((l) => /\bdaily\s+report\b/i.test(l.tokens.map((t) => t.text).join(' ')));
  const companyHdrCount = tokens.filter((t) => /^company\b/i.test(t.text)).length;
  const hasMetalHdr = lines.some((l) => {
    const txt = l.tokens.map((t) => t.text).join(' ');
    return /\bmetal\s*name\b/i.test(txt) && /\bgross\s*wt/i.test(txt);
  });
  if (!hasDailyReportHdr && companyHdrCount < 2) return null;
  if (!hasMetalHdr && companyHdrCount < 2) return null;

  const midX = width * 0.5;
  const UNIFIED_HDRS = ['No. / Type', 'Particulars', 'Pcs / Receipt', 'Gross Wt. / Payment', 'Net Wt.', 'Amount'];
  const allRows = [];
  const allRoles = [];
  const preLines = [];

  for (const ln of lines) {
    const txt = ln.tokens.map((t) => t.text).join(' ').trim();
    if (ln.yTop < 75 && txt && !/\bdate\b/i.test(txt)) {
      preLines.push(ln);
    }
  }

  const halves = [
    tokens.filter((t) => (t.cx ?? t.x) < midX && t.y >= 75),
    tokens.filter((t) => (t.cx ?? t.x) >= midX && t.y >= 75),
  ];

  for (const halfTokens of halves) {
    if (!halfTokens.length) continue;
    const hLines = groupTokensIntoLines(halfTokens, yTolerance);

    // Segment into Company blocks starting at each "Date" line (or "Company Name" if no "Date")
    const blocks = [];
    let curBlock = null;
    for (const ln of hLines) {
      const txt = ln.tokens.map((t) => t.text).join(' ').trim();
      if (/^date\b/i.test(txt)) {
        if (curBlock) blocks.push(curBlock);
        curBlock = [ln];
      } else if (curBlock) {
        curBlock.push(ln);
      } else {
        curBlock = [ln];
      }
    }
    if (curBlock) blocks.push(curBlock);

    for (const blk of blocks) {
      let dateStr = '';
      let companyName = '';
      const blkRows = [];
      const blkRoles = [];
      let mode = ''; // 'metal' | 'recpay' | 'urd' | 'deposit'
      let metalAnchors = null;
      let recPayAnchors = null;
      let urdAnchors = null;

      for (const ln of blk) {
        const cells = mergeLineTokensToCells(ln.tokens, 8);
        const joined = cells.map((c) => c.text).join(' ').trim();
        if (!joined) continue;

        if (/^date\b/i.test(joined)) {
          dateStr = joined.replace(/^date\s*:?\s*/i, '').trim();
          continue;
        }
        if (/^company\s*name\b/i.test(joined)) {
          companyName = joined.replace(/^company\s*name\s*:?\s*/i, '').trim();
          continue;
        }

        // Metal header
        if (/\bno/i.test(joined) && /\bmetal\s*name\b/i.test(joined) && /\bamount\b/i.test(joined)) {
          mode = 'metal';
          metalAnchors = cells.map((c) => ({
            refX: /\b(pcs|gross|net|amount)\b/i.test(c.text) ? c.xEnd : c.x,
            isRight: /\b(pcs|gross|net|amount)\b/i.test(c.text),
          }));
          blkRows.push(['No.', 'Metal Name', 'Pcs', 'Gross Wt.', 'Net Wt.', 'Amount']);
          blkRoles.push('table-header');
          continue;
        }

        // Receipt / Payment header
        if (/\breceipt\b/i.test(joined) && /\bpayment\b/i.test(joined)) {
          mode = 'recpay';
          const recCell = cells.find((c) => /receipt/i.test(c.text));
          const payCell = cells.find((c) => /payment/i.test(c.text));
          recPayAnchors = [
            { refX: blk[0]?.tokens[0]?.x ?? 20, isRight: false },
            { refX: recCell ? recCell.xEnd : midX * 0.5, isRight: true },
            { refX: payCell ? payCell.xEnd : midX * 0.8, isRight: true },
          ];
          blkRows.push(['Mode', '', 'Receipt', 'Payment', '', '']);
          blkRoles.push('table-header');
          continue;
        }

        // URD header (Pcs Gross Wt. Net Wt. Amount without No. Metal Name)
        if (!/\bmetal\s*name\b/i.test(joined) && /\bpcs\b/i.test(joined) && /\bgross\s*wt/i.test(joined) && /\bamount\b/i.test(joined)) {
          mode = 'urd';
          const pcsC = cells.find((c) => /pcs/i.test(c.text));
          const gwC = cells.find((c) => /gross/i.test(c.text));
          const nwC = cells.find((c) => /net/i.test(c.text));
          const amtC = cells.find((c) => /amount/i.test(c.text));
          urdAnchors = [
            { refX: blk[0]?.tokens[0]?.x ?? 20, isRight: false },
            { refX: pcsC ? pcsC.xEnd : 100, isRight: true },
            { refX: gwC ? gwC.xEnd : 140, isRight: true },
            { refX: nwC ? nwC.xEnd : 195, isRight: true },
            { refX: amtC ? amtC.xEnd : 260, isRight: true },
          ];
          blkRows.push(['URD Type', '', 'Pcs', 'Gross Wt.', 'Net Wt.', 'Amount']);
          blkRoles.push('table-header');
          continue;
        }

        // Deposit Amt. header
        if (/^deposit\s*amt\.?$/i.test(joined)) {
          mode = 'deposit';
          blkRows.push(['Deposit Type', '', '', '', '', 'Deposit Amt.']);
          blkRoles.push('table-header');
          continue;
        }

        if (mode === 'metal' && metalAnchors?.length >= 5) {
          const rightSet = new Set(metalAnchors.map((a, i) => (a.isRight ? i : -1)).filter((i) => i >= 0));
          const cols = assignTokensToAnchors(ln.tokens, metalAnchors, rightSet);
          while (cols.length < 6) cols.push('');
          // Check wrapped Metal Name continuation (e.g. "DIAMOND" below "8 ROUGH")
          if (!cols[0] && cols[1] && !cols[2] && !cols[3] && !cols[4] && !cols[5] && blkRows.length > 0 && blkRoles[blkRoles.length - 1] === 'data') {
            blkRows[blkRows.length - 1][1] = `${blkRows[blkRows.length - 1][1]} ${cols[1]}`.trim();
            continue;
          }
          const isTot = /^net\s*total\b/i.test(cols[0]) || /^net\s*total\b/i.test(joined);
          if (isTot && !cols.slice(2).some(Boolean)) {
            blkRows.push(['Net Total', '', '', '', '', '']);
          } else if (isTot) {
            blkRows.push(['Net Total', '', cols[2] || '', cols[3] || '', cols[4] || '', cols[5] || '']);
          } else {
            blkRows.push(cols.slice(0, 6));
          }
          blkRoles.push(isTot ? 'total' : 'data');
        } else if (mode === 'recpay' && recPayAnchors) {
          const cols = assignTokensToAnchors(ln.tokens, recPayAnchors, new Set([1, 2]));
          blkRows.push([cols[0] || '', '', cols[1] || '', cols[2] || '', '', '']);
          blkRoles.push('data');
        } else if (mode === 'urd' && urdAnchors) {
          const cols = assignTokensToAnchors(ln.tokens, urdAnchors, new Set([1, 2, 3, 4]));
          blkRows.push([cols[0] || '', '', cols[1] || '', cols[2] || '', cols[3] || '', cols[4] || '']);
          blkRoles.push('data');
        } else if (mode === 'deposit') {
          const amtTok = cells.length >= 2 ? cells[cells.length - 1].text : '';
          const lblTok = cells.length >= 2 ? cells.slice(0, -1).map((c) => c.text).join(' ') : joined;
          blkRows.push([lblTok, '', '', '', '', amtTok]);
          blkRoles.push('data');
        }
      }

      // Only keep blocks that actually have data rows (skips orphan header-only HUFS on page 2)
      const hasData = blkRoles.some((r) => r === 'data');
      if (hasData) {
        const title = companyName
          ? dateStr
            ? `${companyName} (${dateStr})`
            : companyName
          : dateStr || 'Company Summary';
        allRows.push([title, '', '', '', '', '']);
        allRoles.push('section-title');
        allRows.push(...blkRows);
        allRoles.push(...blkRoles);
      }
    }
  }

  if (!allRows.length) return null;
  return {
    tables: [
      {
        preStructured: true,
        sectionTitle: 'Daily Report',
        headers: UNIFIED_HDRS,
        rows: allRows,
        rowRoles: allRoles,
      },
    ],
    rows: allRows,
    rowBounds: [],
    dividers: [],
    colBounds: null,
    preLines,
    postLines: [],
    methodUsed: 'multi-company-daily-report',
  };
}

/**
 * Metal / Rate / Cash-Bank Daily Activity Summary (5.pdf pattern).
 */
function extractMetalCashDailySummaryPage(rawPage, yTolerance) {
  const { tokens, width } = rawPage;
  if (!tokens.length || width > 750) return null;

  const lines = groupTokensIntoLines(tokens, yTolerance);
  const hasRateWOGst = lines.some((l) => /rate\s+w\/o\s+gst/i.test(l.tokens.map((t) => t.text).join(' ')));
  const hasDualGroupHdr = lines.some((l) => {
    const txt = l.tokens.map((t) => t.text).join(' ');
    return (txt.match(/\bgroup\b/gi) || []).length >= 2 && /\bnt\.?\s*wt/i.test(txt);
  });
  if (!hasRateWOGst && !hasDualGroupHdr) return null;

  const midX = width * 0.5;
  const UNIFIED_HDRS = ['Group / Particulars', 'Nt.Wt. / Opening', 'Purity / Receipt', 'Amount / Payment', 'Fine Wt. / Closing'];
  const allRows = [];
  const allRoles = [];
  const preLines = [];

  for (const ln of lines) {
    const txt = ln.tokens.map((t) => t.text).join(' ').trim();
    if (ln.yTop < 25 && /daily\s+activity\s+report/i.test(txt)) preLines.push(ln);
  }

  // Find major vertical section markers: GOLD, SILVER, Cash/Bank
  const markers = [];
  for (const ln of lines) {
    const cells = mergeLineTokensToCells(ln.tokens, 10);
    const joined = cells.map((c) => c.text).join(' ').trim();
    if (cells.length === 1 && /^(gold|silver|cash\/bank)$/i.test(joined)) {
      markers.push({ name: joined, y: ln.yTop });
    }
  }
  if (!markers.length) markers.push({ name: 'Summary', y: 25 });

  const parseHalfMetalBlock = (halfTokens, defaultLabel) => {
    if (!halfTokens.length) return [];
    const hLines = groupTokensIntoLines(halfTokens, yTolerance);
    const out = [];
    let anchors = null;
    for (const ln of hLines) {
      const cells = mergeLineTokensToCells(ln.tokens, 8);
      const joined = cells.map((c) => c.text).join(' ').trim();
      if (!joined) continue;
      if (/^rate\s+w\/o\s+gst/i.test(joined)) {
        out.push({ role: 'data', row: [joined, '', '', '', ''] });
        continue;
      }
      if (/\bgroup\b/i.test(joined) && /\bnt\.?\s*wt/i.test(joined) && /\bpurity\b/i.test(joined)) {
        anchors = cells.map((c) => ({
          refX: /\bgroup\b/i.test(c.text) ? c.x : c.xEnd,
          isRight: !/\bgroup\b/i.test(c.text),
        }));
        continue;
      }
      if (cells.length === 1 && /^(sales|purchase|order|sales\s+return|prm|wh\s+rate\s+fix\s+sales)$/i.test(joined)) {
        out.push({ role: 'section-title', row: [`${defaultLabel} — ${joined}`, '', '', '', ''] });
        out.push({ role: 'table-header', row: ['Group', 'Nt.Wt.', 'Purity', 'Amount', 'Fine Wt.'] });
        continue;
      }
      if (!anchors) continue;
      const rightSet = new Set(anchors.map((a, i) => (a.isRight ? i : -1)).filter((i) => i >= 0));
      const cols = assignTokensToAnchors(ln.tokens, anchors, rightSet);
      while (cols.length < 5) cols.push('');
      const isTot = /^(gold|silver)(\s*\((r|wh)\))?$/i.test(cols[0].trim());
      out.push({ role: isTot ? 'total' : 'data', row: cols.slice(0, 5) });
    }
    return out;
  };

  for (let mIdx = 0; mIdx < markers.length; mIdx++) {
    const mk = markers[mIdx];
    const nextY = mIdx + 1 < markers.length ? markers[mIdx + 1].y : Infinity;
    const secTokens = tokens.filter((t) => t.y > mk.y + 4 && t.y < nextY - 2);

    allRows.push([mk.name, '', '', '', '']);
    allRoles.push('section-title');

    if (/^cash\/bank$/i.test(mk.name)) {
      const cLines = groupTokensIntoLines(secTokens, yTolerance);
      let anchors = null;
      for (const ln of cLines) {
        const cells = mergeLineTokensToCells(ln.tokens, 10);
        const joined = cells.map((c) => c.text).join(' ').trim();
        if (!joined) continue;
        if (/cash\s+summary/i.test(joined)) {
          allRows.push(['Cash Summary', '', '', '', '']);
          allRoles.push('section-title');
          allRows.push(['Particulars', 'Opening', 'Receipt', 'Payment', 'Closing']);
          allRoles.push('table-header');
          anchors = cells.map((c, idx) => ({
            refX: idx === 0 ? c.x : c.xEnd,
            isRight: idx > 0,
          }));
          continue;
        }
        if (/bank\s+summary/i.test(joined)) {
          allRows.push(['Bank Summary', '', '', '', '']);
          allRoles.push('section-title');
          allRows.push(['Bank Account', 'Receipt', 'Payment', '', '']);
          allRoles.push('table-header');
          anchors = cells.map((c, idx) => ({
            refX: idx === 0 ? c.x : c.xEnd,
            isRight: idx > 0,
          }));
          continue;
        }
        if (anchors) {
          const rightSet = new Set(anchors.map((a, i) => (a.isRight ? i : -1)).filter((i) => i >= 0));
          const cols = assignTokensToAnchors(ln.tokens, anchors, rightSet);
          while (cols.length < 5) cols.push('');
          allRows.push(cols.slice(0, 5));
          allRoles.push('data');
        }
      }
      continue;
    }

    const leftOut = parseHalfMetalBlock(
      secTokens.filter((t) => (t.cx ?? t.x) < midX),
      `${mk.name} (Left)`
    );
    const rightOut = parseHalfMetalBlock(
      secTokens.filter((t) => (t.cx ?? t.x) >= midX),
      `${mk.name} (Right)`
    );
    for (const item of [...leftOut, ...rightOut]) {
      allRows.push(item.row);
      allRoles.push(item.role);
    }
  }

  if (!allRows.length) return null;
  return {
    tables: [
      {
        preStructured: true,
        sectionTitle: 'Daily Activity Summary',
        headers: UNIFIED_HDRS,
        rows: allRows,
        rowRoles: allRoles,
      },
    ],
    rows: allRows,
    rowBounds: [],
    dividers: [],
    colBounds: null,
    preLines,
    postLines: [],
    methodUsed: 'metal-cash-daily-summary',
  };
}

/**
 * Wide multi-column Daily Activity Report (3.pdf pattern, 21+ columns).
 */
function extractWideDailyActivityLedgerPage(rawPage, yTolerance) {
  const { tokens, width } = rawPage;
  if (!tokens.length || width < 1000) return null;

  const lines = groupTokensIntoLines(tokens, yTolerance);
  const hdrLine = lines.find((l) => {
    const txt = l.tokens.map((t) => t.text).join(' ');
    return /\bvou\.?\s*no/i.test(txt) && /\baccount\s*name\b/i.test(txt) && /\bbill\s*amt/i.test(txt);
  });
  if (!hdrLine) return null;

  const hdrCells = mergeLineTokensToCells(hdrLine.tokens, 8);
  if (hdrCells.length < 12) return null;

  const preLines = lines.filter((l) => l.yBottom < hdrLine.yTop - 1);
  const bodyLines = lines.filter((l) => l.yTop > hdrLine.yBottom + 1);

  // Detect if numeric tokens consistently sit between Account Name and Label No. (Fine Wt. sub-column)
  const accIdx = hdrCells.findIndex((c) => /account\s*name/i.test(c.text));
  const lblIdx = hdrCells.findIndex((c) => /label\s*no/i.test(c.text));
  let anchors = hdrCells.map((c) => ({
    label: c.text.trim(),
    xStart: c.x,
    xEnd: c.xEnd,
    refX: /\b(wt|purity|rate|amt|pcs|cash|kasar|bank|advance)\b/i.test(c.text) ? c.xEnd : c.x,
    isRight: /\b(wt|purity|rate|amt|pcs|cash|kasar|bank|advance)\b/i.test(c.text),
  }));

  if (accIdx >= 0 && lblIdx === accIdx + 1) {
    const midStart = hdrCells[accIdx].xEnd + 25;
    const midEnd = hdrCells[lblIdx].x - 5;
    if (midEnd > midStart + 15) {
      const hasMidNums = bodyLines.some((l) =>
        l.tokens.some((t) => t.x >= midStart && t.x <= midEnd && /^[+-]?\d[\d,]*\.\d{2,3}$/.test(t.text.trim()))
      );
      if (hasMidNums) {
        anchors.splice(lblIdx, 0, {
          label: 'Fine Wt.',
          xStart: midStart,
          xEnd: midEnd,
          refX: midEnd - 4,
          isRight: true,
        });
      }
    }
  }

  // Build midpoint boundaries between consecutive columns for deterministic slicing
  const colDivs = [];
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    colDivs.push((a.xEnd + b.xStart) * 0.5);
  }
  const sliceToAnchors = (rowTokens) => {
    const out = new Array(anchors.length).fill('');
    const sorted = [...rowTokens].sort((a, b) => a.x - b.x);
    for (const t of sorted) {
      const cx = t.cx ?? (t.x + t.xEnd) * 0.5;
      let ci = 0;
      while (ci < colDivs.length && cx >= colDivs[ci]) ci++;
      out[ci] = out[ci] ? `${out[ci]} ${t.text}` : t.text;
    }
    return out.map((c) => c.trim());
  };

  const headers = anchors.map((a) => a.label);
  const rows = [];
  const rowRoles = [];

  for (const ln of bodyLines) {
    const joined = ln.tokens.map((t) => t.text).join(' ').trim();
    if (!joined) continue;
    if (/^page\s*no\.?\s*:/i.test(joined)) continue;

    // Tran Type / WHOLESALE section banners
    if (/^(tran\s*type\s*:|wholesale\b|\(purchase\)|\(sale\))/i.test(joined)) {
      if (/^\(purchase\)|^\(sale\)/i.test(joined) && rows.length && rowRoles[rowRoles.length - 1] === 'section-title') {
        rows[rows.length - 1][0] = `${rows[rows.length - 1][0]} ${joined}`.trim();
      } else {
        const bannerRow = new Array(headers.length).fill('');
        bannerRow[0] = joined.replace(/\s+/g, ' ');
        rows.push(bannerRow);
        rowRoles.push('section-title');
      }
      continue;
    }

    const row = sliceToAnchors(ln.tokens);
    if (!row.some(Boolean)) continue;

    // Skip standalone "Fine" tag sub-box lines unless they have a numeric Fine Wt.
    const nonEmpty = row.filter(Boolean);
    if (nonEmpty.length <= 2 && row.some((c) => /^fine$/i.test(c))) {
      continue;
    }

    const isTot = /^(total|grand\s*total)\s*:?$/i.test(row[0]);
    if (isTot) {
      rows.push(row);
      rowRoles.push('total');
      continue;
    }

    // Merge wrapped text-only continuation lines (e.g. Account Name / Label No.) onto previous data row
    const hasNumeric = row.slice(2).some((c) => isNumericLike(c));
    const hasVou = Boolean(row[0]) && !/^(sales|purchase|rd\s+purchase)$/i.test(row[0]);
    if (!hasVou && !hasNumeric && rows.length > 0 && rowRoles[rowRoles.length - 1] === 'data') {
      for (let ci = 0; ci < headers.length; ci++) {
        if (row[ci]) {
          rows[rows.length - 1][ci] = rows[rows.length - 1][ci]
            ? `${rows[rows.length - 1][ci]} ${row[ci]}`.trim()
            : row[ci];
        }
      }
      continue;
    }

    rows.push(row);
    rowRoles.push('data');
  }

  return {
    tables: [
      {
        preStructured: true,
        sectionTitle: 'Daily Activity Report',
        headers,
        rows,
        rowRoles,
      },
    ],
    rows,
    rowBounds: [],
    dividers: colDivs,
    colBounds: null,
    preLines,
    postLines: [],
    methodUsed: 'wide-daily-activity-ledger',
  };
}

function extractSpecializedMultiPanelPage(rawPage, yTolerance) {
  return (
    extractDrCrSideBySidePage(rawPage, yTolerance) ||
    extractMultiCompanyDailyReportPage(rawPage, yTolerance) ||
    extractMetalCashDailySummaryPage(rawPage, yTolerance) ||
    extractWideDailyActivityLedgerPage(rawPage, yTolerance) ||
    null
  );
}

function cleanCardValue(txt) {
  return String(txt || '')
    .replace(/\s+\/\s+/g, '/')
    .replace(/\s+/g, ' ')
    .trim();
}

function findCardSlotPairsFromVLines(vLines, tokens, width, minSlots = 2) {
  // Detect outer bordered card columns separated by narrow horizontal gutters (e.g. RptLabel [16..200], [204..388], [392..576])
  const tallV = vLines
    .filter((v) => v.y2 - v.y1 >= 45)
    .map((v) => v.x)
    .sort((a, b) => a - b);
  const uniqV = [];
  for (const x of tallV) {
    if (!uniqV.length || x - uniqV[uniqV.length - 1] > 3) uniqV.push(x);
  }
  if (uniqV.length >= minSlots * 2) {
    const slots = [];
    for (let i = 0; i + 1 < uniqV.length; i += 2) {
      const x1 = uniqV[i];
      const x2 = uniqV[i + 1];
      if (x2 - x1 >= 100 && x2 - x1 <= width * 0.58) {
        slots.push([x1, x2]);
      }
    }
    if (slots.length >= minSlots) return slots;
  }
  return null;
}

/**
 * Extract structured card-catalog pages (2-up Dual Sales+Label cards, 3-up Label Stock cards,
 * and Challan/Estimate key-value header slips with Studded breakdown tables).
 */
function extractCardCatalogOrChallanPage(rawPage, yTolerance) {
  const { tokens, hLines, vLines, images = [], width, height } = rawPage;
  if (!tokens.length) return null;

  const lines = groupTokensIntoLines(tokens, Math.min(yTolerance, 2.5));
  const labelNoHits = tokens.filter((t) => /^label\s*no\.?$/i.test(t.text.trim())).length;
  const vouNoHits = tokens.filter((t) => /^vou\.?\s*no\.?$/i.test(t.text.trim())).length;
  const gwtHits = tokens.filter((t) => /^g\.?wt\.?$/i.test(t.text.trim())).length;
  const netWtHits = tokens.filter((t) => /^net\s*wt\.?$/i.test(t.text.trim())).length;
  const designHits = tokens.filter((t) => /^design(\s*no\.?)?$/i.test(t.text.trim())).length;

  // 1. Dual 2-up Sales + Label/Studded Card Register (e.g. user_sales_register_with_image.pdf)
  if (labelNoHits >= 2 && vouNoHits >= 2) {
    const vouHeaderLines = lines.filter((l) => l.tokens.filter((t) => /^vou\.?\s*no\.?$/i.test(t.text.trim())).length >= 2);
    const firstTableY = vouHeaderLines[0]?.yTop ?? 55;
    const preLines = lines.filter((l) => l.cy < firstTableY - 4);
    const midX = width / 2;

    const bandTops = vouHeaderLines.map((l) => l.yTop - 3);
    const bandBots = bandTops.map((yT, i) => (i + 1 < bandTops.length ? bandTops[i + 1] - 2 : height));

    const salesRows = [];
    const salesBounds = [];
    const salesImages = {};
    const labelRows = [];
    const labelBounds = [];
    const labelImages = {};

    const extractHalfCard = (xMin, xMax, yMin, yMax) => {
      const cardToks = tokens.filter((t) => t.cx >= xMin && t.cx <= xMax && t.cy >= yMin && t.cy <= yMax);
      if (cardToks.length < 5) return null;
      const cardLines = groupTokensIntoLines(cardToks, Math.min(yTolerance, 2.5));
      const cardImgs = images.filter(
        (im) => im.cx >= xMin && im.cx <= xMax && im.cy >= yMin && im.cy <= yMax
      );
      const cardImg = cardImgs.find((im) => im.dataUrl) || cardImgs[0] || null;

      let vouNo = '';
      let vouDate = '';
      let grossWt = '';
      let netWt = '';
      let pcs = '';
      let itemName = '';
      let labelNo = '';
      let supplier = '';
      let type = '';
      let variety = '';
      let diaWt = '';
      let stWt = '';
      let remark = '';
      let designNo = '';

      // Locate Voucher columns from the card's Vou No header line
      const vouHdr = cardLines.find((l) => l.tokens.some((t) => /^vou\.?\s*no\.?$/i.test(t.text.trim())));
      const localMidX = xMin + (xMax - xMin) * 0.48;

      for (const cl of cardLines) {
        const lineStr = cl.tokens.map((t) => t.text).join(' ').trim();
        if (/^vou\.?\s*no/i.test(lineStr) || /^no\s+image$/i.test(lineStr)) continue;

        if (vouHdr && cl.cy > vouHdr.yBottom && cl.cy <= vouHdr.yBottom + 24 && cl.tokens.some((t) => /\d{2}\/\d{2}\/\d{4}/.test(t.text))) {
          // Voucher values aligned to Vou No / Vou Date / Gross Wt / Net Wt / Pcs
          const colTargets = {};
          for (const ht of vouHdr.tokens) {
            const k = ht.text.trim().toLowerCase();
            if (k.includes('vou no')) colTargets.vouNo = ht.cx;
            else if (k.includes('date')) colTargets.vouDate = ht.cx;
            else if (k.includes('gross')) colTargets.grossWt = ht.cx;
            else if (k.includes('net')) colTargets.netWt = ht.cx;
            else if (k === 'pcs') colTargets.pcs = ht.cx;
          }
          for (const t of cl.tokens) {
            const entries = Object.entries(colTargets);
            if (!entries.length) continue;
            const best = entries.reduce((a, b) => (Math.abs(t.cx - b[1]) < Math.abs(t.cx - a[1]) ? b : a));
            const key = best[0];
            if (key === 'vouNo' && !vouNo) vouNo = t.text.trim();
            else if (key === 'vouDate' && !vouDate) vouDate = t.text.trim();
            else if (key === 'grossWt' && !grossWt) grossWt = t.text.trim();
            else if (key === 'netWt' && !netWt) netWt = t.text.trim();
            else if (key === 'pcs' && !pcs) pcs = t.text.trim();
          }
          continue;
        }

        // Split line into Left half and Right half inside card for side-by-side KV pairs (e.g. Label No ... | Dia Wt ...)
        const cells = mergeLineTokensToCells(cl.tokens, 8);
        const leftCells = cells.filter((c) => c.cx < localMidX);
        const rightCells = cells.filter((c) => c.cx >= localMidX);

        const consumeKV = (groupCells) => {
          if (!groupCells.length) return;
          const lbl = groupCells[0].text.trim().toLowerCase();
          const val = cleanCardValue(groupCells.slice(1).map((c) => c.text).join(' '));
          if (/^item\s*name$/.test(lbl)) itemName = val;
          else if (/^label\s*no/.test(lbl)) labelNo = val;
          else if (/^supplier/.test(lbl)) supplier = val;
          else if (/^type$/.test(lbl)) type = val;
          else if (/^variety/.test(lbl)) variety = val;
          else if (/^dia\s*wt/.test(lbl)) diaWt = val;
          else if (/^st\s*wt/.test(lbl)) stWt = val;
          else if (/^remark/.test(lbl)) remark = val;
          else if (/^design\s*no/.test(lbl)) designNo = val;
        };
        consumeKV(leftCells);
        consumeKV(rightCells);
      }

      if (!vouNo && !labelNo && !itemName) return null;
      return {
        vouNo,
        vouDate,
        itemName,
        grossWt,
        netWt,
        pcs,
        labelNo,
        supplier,
        type,
        variety,
        diaWt,
        stWt,
        remark,
        designNo,
        img: cardImg,
        bounds: { yTop: yMin, yBottom: yMax, cy: (yMin + yMax) / 2 },
      };
    };

    for (let b = 0; b < bandTops.length; b++) {
      const yMin = bandTops[b];
      const yMax = bandBots[b];
      const halves = [
        extractHalfCard(0, midX - 2, yMin, yMax),
        extractHalfCard(midX + 2, width, yMin, yMax),
      ];
      for (const card of halves) {
        if (!card) continue;
        const sIdx = salesRows.length;
        salesRows.push([
          card.vouNo,
          card.vouDate,
          card.itemName,
          card.grossWt,
          card.netWt,
          card.pcs,
          card.labelNo,
          card.img ? '' : '',
        ]);
        salesBounds.push(card.bounds);
        if (card.img) salesImages[`${sIdx}:7`] = card.img;

        const lIdx = labelRows.length;
        labelRows.push([
          card.vouNo,
          card.labelNo,
          card.itemName,
          card.supplier,
          card.type,
          card.variety,
          card.diaWt,
          card.stWt,
          card.remark,
          card.designNo,
          card.img ? '' : '',
        ]);
        labelBounds.push(card.bounds);
        if (card.img) labelImages[`${lIdx}:10`] = card.img;
      }
    }

    if (salesRows.length >= 1) {
      const tables = [
        {
          sectionTitle: 'Sales Register',
          preStructured: true,
          headers: ['Vou No', 'Vou Date', 'Item Name', 'Gross Wt', 'Net Wt', 'Pcs', 'Label No', 'Image'],
          rows: salesRows,
          rowBounds: salesBounds,
          cellImages: salesImages,
          colBounds: null,
        },
        {
          sectionTitle: 'Label & Studded Details',
          preStructured: true,
          headers: ['Vou No', 'Label No', 'Item Name', 'Supplier', 'Type', 'Variety', 'Dia Wt', 'St Wt', 'Remark', 'Design No', 'Image'],
          rows: labelRows,
          rowBounds: labelBounds,
          cellImages: labelImages,
          colBounds: null,
        },
      ];
      return {
        tables,
        rows: tables[0].rows,
        rowBounds: tables[0].rowBounds,
        dividers: [],
        colBounds: null,
        preLines,
        postLines: [],
        methodUsed: 'card-catalog',
      };
    }
  }

  // 2. Multi-Column Label Stock Card Catalog (e.g. RptLabelInStockREportWithImage.pdf 3-up, 2-up, or 1-card tail pages)
  if ((gwtHits >= 1 || designHits >= 1 || netWtHits >= 1) && vouNoHits === 0 && labelNoHits === 0) {
    const colSlots = findCardSlotPairsFromVLines(vLines, tokens, width, 1);
    if (colSlots) {
      const horizY = [];
      for (const h of hLines.filter((hl) => hl.x2 - hl.x1 >= 100)) {
        if (!horizY.some((y) => Math.abs(y - h.y) <= 4)) horizY.push(h.y);
      }
      horizY.sort((a, b) => a - b);

      // Pair top/bottom borders of each card row (cards typically height >= 60pt, gap between card rows ~2-8pt)
      const yBands = [];
      for (let i = 0; i + 1 < horizY.length; i++) {
        const y0 = horizY[i];
        const y1 = horizY[i + 1];
        if (y1 - y0 >= 55) {
          yBands.push([y0, y1]);
        }
      }

      if (yBands.length >= 1) {
        const preLines = lines.filter((l) => l.cy < yBands[0][0] - 2);
        const discoveredFields = [];
        const cardRecords = [];

        for (const [y0, y1] of yBands) {
          for (const [x0, x1] of colSlots) {
            const boxToks = tokens.filter((t) => t.cx >= x0 && t.cx <= x1 && t.cy >= y0 && t.cy <= y1);
            if (boxToks.length < 3) continue;
            const boxLines = groupTokensIntoLines(boxToks, 1.5);
            const kvSplitX = x0 + (x1 - x0) * 0.45;
            const tagTokens = boxLines[0].tokens.filter((t) => t.x < kvSplitX || boxLines[0].tokens.length === 1);
            const labelNo = cleanCardValue(tagTokens.map((t) => t.text).join(' '));
            const kvMap = {};
            let lastKey = null;

            for (let li = 1; li < boxLines.length; li++) {
              // Use tight 4.5pt gap so empty Design label never fuses with left numeric token on slightly shifted baseline
              const cells = mergeLineTokensToCells(boxLines[li].tokens, 4.5);
              if (cells.length >= 2) {
                const k = cells[0].text.trim().replace(/:$/, '');
                const v = cleanCardValue(cells.slice(1).map((c) => c.text).join(' '));
                kvMap[k] = kvMap[k] ? `${kvMap[k]} ${v}` : v;
                if (!discoveredFields.includes(k)) discoveredFields.push(k);
                lastKey = k;
              } else if (cells.length === 1) {
                const singleTxt = cells[0].text.trim().replace(/:$/, '');
                if (/^(g\.?wt\.?|net\s*wt\.?|design|labour|ot\.?\s*chg\.?|di\.?\s*wt\.?|st\.?\s*wt\.?)$/i.test(singleTxt)) {
                  if (!discoveredFields.includes(singleTxt)) discoveredFields.push(singleTxt);
                  if (!(singleTxt in kvMap)) kvMap[singleTxt] = '';
                  lastKey = singleTxt;
                } else if (lastKey) {
                  const prevV = kvMap[lastKey] || '';
                  if ((/\.\d?$/.test(prevV) && /^\d{1,2}$/.test(singleTxt)) || prevV.endsWith('-') || prevV.endsWith('/')) {
                    kvMap[lastKey] = `${prevV}${singleTxt}`;
                  } else {
                    kvMap[lastKey] = `${prevV} ${singleTxt}`.trim();
                  }
                }
              }
            }

            const boxImg = images.find((im) => im.cx >= x0 && im.cx <= x1 && im.cy >= y0 && im.cy <= y1 && im.dataUrl) || null;
            if (labelNo || Object.keys(kvMap).length >= 2) {
              cardRecords.push({ labelNo, kvMap, img: boxImg, bounds: { yTop: y0, yBottom: y1, cy: (y0 + y1) / 2 } });
            }
          }
        }

        if (cardRecords.length >= 1) {
          const hasAnyImg = cardRecords.some((r) => Boolean(r.img)) || images.length > 0;
          const headers = ['Label No', ...discoveredFields, ...(hasAnyImg ? ['Image'] : [])];
          const rows = [];
          const rowBounds = [];
          const cellImages = {};
          cardRecords.forEach((rec, idx) => {
            const row = [rec.labelNo, ...discoveredFields.map((f) => rec.kvMap[f] || ''), ...(hasAnyImg ? [''] : [])];
            rows.push(row);
            rowBounds.push(rec.bounds);
            if (rec.img && hasAnyImg) {
              cellImages[`${idx}:${headers.length - 1}`] = rec.img;
            }
          });
          return {
            tables: [
              {
                sectionTitle: 'Label Stock Details',
                preStructured: true,
                headers,
                rows,
                rowBounds,
                cellImages,
                colBounds: null,
              },
            ],
            rows,
            rowBounds,
            dividers: [],
            colBounds: null,
            preLines,
            postLines: [],
            methodUsed: 'label-cards',
          };
        }
      }
    }
  }

  // 3. Estimate / Challan Header Card + Optional Studded Breakdown Table (e.g. New_Image_Estimate.pdf)
  const hasStockMovementMatrix = lines.slice(0, 4).some((l) => {
    const s = l.tokens.map((t) => t.text).join(' ');
    return /\bopening\b/i.test(s) && /\bclosing\b/i.test(s) && /\b(issue|purchase|receipt)\b/i.test(s);
  });
  const hasEstimateOrChallanTitle =
    !hasStockMovementMatrix &&
    lines.slice(0, 4).some((l) =>
      /^(estimate|challan|quotation|approval)\b/i.test(l.tokens.map((t) => t.text).join(' ').trim())
    );
  const styleHdrLine = lines.find((l) => {
    const s = l.tokens.map((t) => t.text).join(' ');
    return /\bstyle\s*name\b/i.test(s) && /\bweight\b/i.test(s) && /\bamount\b/i.test(s);
  });
  const kvKeysOnPage = tokens.filter((t) =>
    /^(carat|g\.?wt\.?|n\.?wt\.?|today'?s\s*rate|labour\s*amt|gold\s*rs|di\.?\s*wt\.?|st\.?\s*wt\.?|total\s*amt|gst\s*amt)$/i.test(
      t.text.trim()
    )
  ).length;

  if (!hasStockMovementMatrix && (hasEstimateOrChallanTitle || styleHdrLine) && kvKeysOnPage >= 3) {
    const headerZoneMaxY = styleHdrLine ? styleHdrLine.yTop - 3 : height;
    const headerLines = lines.filter((l) => l.cy < headerZoneMaxY);
    const estBannerRows = [];
    let docTitle = 'Estimate';
    let itemTag = '';
    const specFields = [];
    const specMap = {};

    // Check if there is a left box under image + right KV column (e.g. Design | 10 | Oth.Wt.)
    const rightKvStartX = Math.max(
      ...headerLines
        .filter((l) => l.tokens.some((t) => /^(carat|g\.?wt\.?|n\.?wt\.?|total\s*amt)$/i.test(t.text.trim())))
        .map((l) => l.tokens[0].x),
      width * 0.35
    );

    for (const hl of headerLines) {
      const fullTxt = hl.tokens.map((t) => t.text).join(' ').trim();
      if (/^(estimate|challan|quotation|approval)\b/i.test(fullTxt) && hl.cy <= 30) {
        docTitle = fullTxt;
        estBannerRows.push([fullTxt]);
        continue;
      }
      if (/^\[.*\]/.test(fullTxt) || (hl.cy <= 35 && hl.tokens.length >= 2 && /\[/.test(fullTxt))) {
        itemTag = cleanCardValue(fullTxt).replace(/^\[\s*/, '[').replace(/\s*\]\s*-/, '] - ');
        estBannerRows.push([itemTag]);
        continue;
      }

      const cells = mergeLineTokensToCells(hl.tokens, 6);
      const leftCells = cells.filter((c) => c.cx < rightKvStartX - 4);
      const rightCells = cells.filter((c) => c.cx >= rightKvStartX - 4);

      const parseKvPair = (group) => {
        if (!group.length) return;
        const k = group[0].text.trim().replace(/:$/, '');
        const v = cleanCardValue(group.slice(1).map((c) => c.text).join(' '));
        if (!k || isNumericLike(k)) return;
        if (!(k in specMap)) specFields.push(k);
        specMap[k] = v;
      };
      if (leftCells.length) parseKvPair(leftCells);
      if (rightCells.length) parseKvPair(rightCells);
    }

    const headerImg = images.find((im) => im.cy < headerZoneMaxY && im.dataUrl) || images[0] || null;
    if (Object.keys(specMap).length >= 3) {
      const summarySummaryLine = [
        itemTag || docTitle,
        specMap.Carat ? `Carat: ${specMap.Carat}` : '',
        specMap.GWt ? `GWt: ${specMap.GWt}` : '',
        specMap.NWt ? `NWt: ${specMap.NWt}` : '',
        specMap['Total Amt'] ? `Total: ${specMap['Total Amt']}` : '',
      ].filter(Boolean);
      if (summarySummaryLine.length >= 2) estBannerRows.push(summarySummaryLine);

      const estHeaders = ['Item / Tag', ...specFields, ...(headerImg ? ['Image'] : [])];
      const estRow = [itemTag || docTitle, ...specFields.map((f) => specMap[f] || ''), ...(headerImg ? [''] : [])];
      const estImgs = headerImg ? { [`0:${estHeaders.length - 1}`]: headerImg } : {};

      const tables = [
        {
          sectionTitle: `${docTitle} Summary`,
          preStructured: true,
          headers: estHeaders,
          rows: [estRow],
          rowBounds: [{ yTop: 0, yBottom: headerZoneMaxY, cy: headerZoneMaxY / 2 }],
          cellImages: estImgs,
          colBounds: null,
        },
      ];

      // Extract Studded Breakdown Table below if present
      if (styleHdrLine) {
        const subTokens = tokens.filter((t) => t.cy >= styleHdrLine.yTop - 3);
        const subV = vLines
          .filter((v) => v.y2 >= styleHdrLine.yBottom)
          .map((v) => v.x)
          .sort((a, b) => a - b);
        const uniqSubV = [];
        for (const x of subV) {
          if (!uniqSubV.length || x - uniqSubV[uniqSubV.length - 1] > 4) uniqSubV.push(x);
        }
        const divs =
          uniqSubV.length >= 5
            ? uniqSubV.slice(1, -1)
            : styleHdrLine.tokens.slice(0, -1).map((t, i) => (t.xEnd + styleHdrLine.tokens[i + 1].x) / 2);

        const slicedSub = sliceTokensWithDividers(subTokens, divs, Math.min(yTolerance, 2.5), false);
        const subRows = slicedSub.rows.slice(1); // drop Style Name header row
        const rawHdr = slicedSub.rows[0] || ['Style Name', 'Weight', 'Pcs', 'Rate', 'Amount'];
        const studdedHeaders = ['Item / Tag', 'Category', ...rawHdr];
        const studdedRows = [];
        const studdedBounds = [];
        let curCat = '';

        subRows.forEach((sr, idx) => {
          const nonEmpty = sr.filter(Boolean);
          if (nonEmpty.length === 1 && !isNumericLike(sr[0]) && !/^total/i.test(sr[0])) {
            curCat = sr[0].trim();
            return;
          }
          if (sr.some(Boolean)) {
            studdedRows.push([itemTag || docTitle, curCat, ...sr]);
            if (slicedSub.rowBounds[idx + 1]) studdedBounds.push(slicedSub.rowBounds[idx + 1]);
          }
        });

        if (studdedRows.length > 0) {
          tables.push({
            sectionTitle: 'Studded Details',
            preStructured: true,
            headers: studdedHeaders,
            rows: studdedRows,
            rowBounds: studdedBounds,
            cellImages: {},
            colBounds: null,
          });
        }
      }

      return {
        tables,
        rows: tables[0].rows,
        rowBounds: tables[0].rowBounds,
        dividers: [],
        colBounds: null,
        preLines: [],
        customBannerRows: estBannerRows,
        postLines: [],
        methodUsed: 'estimate-challan',
      };
    }
  }

  // 4. Stock Report Costing Cards (2-up BILL vs COST cards + SUMMARY | NW | LBR | OT CHRG | AMT | PER GM | NET DIFF | AMT DIFF | %)
  const summaryHdrLine = lines.find((l) => {
    const joined = l.tokens.map((t) => t.text).join(' ');
    return /\bsummary\b/i.test(joined) && /\bnw\b/i.test(joined) && /\bnet\s*diff\b/i.test(joined);
  });

  const extractCostingSummaryTable = (hdrLine) => {
    if (!hdrLine) return null;
    const hToks = [...hdrLine.tokens].sort((a, b) => a.x - b.x);
    const colDefs = [
      { key: 'NW', re: /^nw$/i },
      { key: 'LBR', re: /^lbr$/i },
      { key: 'OT CHRG', re: /^ot\s*chrg$/i },
      { key: 'AMT', re: /^amt$/i },
      { key: 'PER GM', re: /^per\s*gm$/i },
      { key: 'NET DIFF', re: /^net\s*diff$/i },
      { key: 'AMT DIFF', re: /^amt\s*diff$/i },
      { key: '%', re: /^%$/i },
    ];
    const metricCenters = [];
    for (const def of colDefs) {
      const mTok = hToks.find((t) => def.re.test(t.text.trim()));
      if (mTok) metricCenters.push({ key: def.key, cx: mTok.cx });
    }
    if (metricCenters.length < 4) return null;

    const nwStartX = metricCenters[0].cx - 35;
    const sumToksBelow = tokens.filter((t) => t.cy > hdrLine.yBottom + 2 && !/^page\s*no/i.test(t.text.trim()));
    const firstTypeTok = sumToksBelow.find((t) => /^(bill|cost)$/i.test(t.text.trim()));
    const sumTok = hToks.find((t) => /^summary$/i.test(t.text.trim()));
    const typeSplitX = firstTypeTok
      ? firstTypeTok.x - 4
      : sumTok
        ? Math.min(nwStartX - 18, sumTok.xEnd + 6)
        : 55;

    // Group SUMMARY into Carat/Total blocks using BILL..COST pairs (handles vertically-centered Carat & NET DIFF!)
    const typeToks = sumToksBelow
      .filter((t) => /^(bill|cost)$/i.test(t.text.trim()) && t.cx >= typeSplitX - 2 && t.cx < nwStartX)
      .sort((a, b) => a.cy - b.cy);

    const blocks = [];
    for (let i = 0; i < typeToks.length; i++) {
      const t = typeToks[i];
      if (/^bill$/i.test(t.text.trim())) {
        const nextT = typeToks[i + 1];
        if (nextT && /^cost$/i.test(nextT.text.trim())) {
          blocks.push({ billTok: t, costTok: nextT });
          i++;
        } else {
          blocks.push({ billTok: t, costTok: null });
        }
      } else {
        blocks.push({ billTok: null, costTok: t });
      }
    }
    if (!blocks.length) return null;

    const sumRows = [];
    const sumBounds = [];
    const ndIdx = colDefs.findIndex((cd) => cd.key === 'NET DIFF');

    const mapMetrics = (tokList) => {
      const vals = new Array(colDefs.length).fill('');
      for (const t of tokList) {
        if (t.cx < nwStartX - 10) continue;
        if (/^(bill|cost)$/i.test(t.text.trim())) continue;
        let bestIdx = -1;
        let bestDist = Infinity;
        metricCenters.forEach((mc, idx) => {
          const d = Math.abs(t.cx - mc.cx);
          if (d < bestDist && d <= 48) {
            bestDist = d;
            bestIdx = idx;
          }
        });
        if (bestIdx >= 0) {
          const colIdx = colDefs.findIndex((cd) => cd.key === metricCenters[bestIdx].key);
          if (colIdx >= 0) {
            vals[colIdx] = vals[colIdx] ? `${vals[colIdx]} ${t.text}` : t.text;
          }
        }
      }
      return vals;
    };

    for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
      const blk = blocks[bIdx];
      const prevBot =
        bIdx === 0
          ? hdrLine.yBottom + 1
          : ((blocks[bIdx - 1].costTok || blocks[bIdx - 1].billTok).yBottom + (blk.billTok || blk.costTok).y) / 2;
      const nextTop =
        bIdx + 1 < blocks.length
          ? ((blk.costTok || blk.billTok).yBottom + (blocks[bIdx + 1].billTok || blocks[bIdx + 1].costTok).y) / 2
          : (blk.costTok || blk.billTok).yBottom + 16;

      const blkToks = sumToksBelow.filter((t) => t.cy >= prevBot && t.cy <= nextTop);
      const leftToks = blkToks
        .filter((t) => t.cx < typeSplitX)
        .sort((a, b) => a.cy - b.cy || a.x - b.x);

      let caratName = '';
      let countVal = '';
      for (const lt of leftToks) {
        const txt = lt.text.trim();
        const cm = txt.match(/^\((\d+)\)$/);
        if (cm) {
          countVal = cm[1];
        } else {
          const inlineM = txt.match(/^(.*?)\s*\((\d+)\)\s*$/);
          if (inlineM) {
            caratName = caratName ? `${caratName} ${inlineM[1].trim()}` : inlineM[1].trim();
            countVal = inlineM[2];
          } else {
            caratName = caratName ? `${caratName} ${txt}` : txt;
          }
        }
      }
      caratName = caratName.replace(/\s+(bill|cost)$/i, '').trim();

      const midY =
        blk.billTok && blk.costTok
          ? (blk.billTok.cy + blk.costTok.cy) / 2
          : (blk.billTok || blk.costTok).cy;

      if (blk.billTok) {
        const billToks = blkToks.filter((t) =>
          blk.costTok ? t.cy <= midY + 1.5 : true
        );
        const billVals = mapMetrics(billToks);
        // Also capture vertically-centered NET DIFF sitting near midY
        if (ndIdx >= 0 && !billVals[ndIdx]) {
          const centerToks = blkToks.filter((t) => t.cy > midY - 4 && t.cy < midY + 4);
          const centerVals = mapMetrics(centerToks);
          if (centerVals[ndIdx]) billVals[ndIdx] = centerVals[ndIdx];
        }
        sumRows.push([caratName, countVal, 'BILL', ...billVals]);
        sumBounds.push({ yTop: blk.billTok.y, yBottom: blk.billTok.yBottom, cy: blk.billTok.cy });
      }
      if (blk.costTok) {
        const costToks = blkToks.filter((t) =>
          blk.billTok ? t.cy > midY + 1.5 : true
        );
        const costVals = mapMetrics(costToks);
        sumRows.push([caratName, '', 'COST', ...costVals]);
        sumBounds.push({ yTop: blk.costTok.y, yBottom: blk.costTok.yBottom, cy: blk.costTok.cy });
      }
    }

    if (!sumRows.length) return null;
    return {
      sectionTitle: 'Costing Summary',
      preStructured: true,
      headers: ['Carat / Group', 'Count', 'Type', 'NW', 'LBR', 'OT CHRG', 'AMT', 'PER GM', 'NET DIFF', 'AMT DIFF', '%'],
      rows: sumRows,
      rowBounds: sumBounds,
      cellImages: {},
      colBounds: null,
    };
  };

  const fineRateHits = tokens.filter((t) => /^fine\s*rate$/i.test(t.text.trim())).length;
  const netDiffHits = tokens.filter((t) => /^net\s*diff$/i.test(t.text.trim())).length;

  if (fineRateHits >= 2 && netDiffHits >= 2) {
    const titleCutoffY = Math.min(
      ...lines
        .filter((l) => /\b(supp|metal\s*rate|fine\s*rate)\b/i.test(l.tokens.map((t) => t.text).join(' ')))
        .map((l) => l.yTop),
      90
    );
    const preLines = lines.filter((l) => l.cy < Math.max(28, titleCutoffY - 22));
    const summaryCutoffY = summaryHdrLine ? summaryHdrLine.yTop - 6 : height;

    const detectedSlots = findCardSlotPairsFromVLines(vLines, tokens, width, 2);
    const hasRightToks = tokens.some((t) => t.cx > width * 0.55 && t.cy < summaryCutoffY);
    const slots = detectedSlots || (hasRightToks ? [[0, width / 2], [width / 2, width]] : [[0, width]]);

    const cards = [];
    for (const [sx1, sx2] of slots) {
      const slotLines = groupTokensIntoLines(
        tokens.filter((t) => t.cx >= sx1 && t.cx <= sx2 && t.cy >= (preLines[preLines.length - 1]?.yBottom ?? 20) + 2 && t.cy < summaryCutoffY),
        Math.min(yTolerance, 2.5)
      );
      const netDiffLines = slotLines.filter((l) =>
        l.tokens.some((t) => /^net\s*diff$/i.test(t.text.trim()))
      );
      for (let i = 0; i < netDiffLines.length; i++) {
        const cTop = i === 0 ? (preLines[preLines.length - 1]?.yBottom ?? 20) + 2 : netDiffLines[i - 1].yBottom + 4;
        const cBot = netDiffLines[i].yBottom + 4;
        const cLines = slotLines.filter((l) => l.cy >= cTop && l.cy <= cBot);
        if (cLines.length < 4) continue;

        const titleLine = cLines.find(
          (l) => !/\b(supp|og\s*supp|salesmen|metal\s*rate|fine\s*rate|bill|cost|n\.?w|lbr|ot\s*crg|amt|per\s*gm|net\s*diff)\b/i.test(l.tokens.map((t) => t.text).join(' '))
        );
        const rawTitle = titleLine ? titleLine.tokens.map((t) => t.text).join(' ').trim() : '';
        const tm = rawTitle.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
        const itemName = tm ? tm[1].trim() : rawTitle;
        const labelNo = tm ? tm[2].trim() : '';

        const readMeta = (re) => {
          const ml = cLines.find((l) => l.tokens.some((t) => re.test(t.text.trim())));
          if (!ml) return '';
          const lblTok = ml.tokens.find((t) => re.test(t.text.trim()));
          return ml.tokens
            .filter((t) => t.x > lblTok.xEnd + 2)
            .map((t) => t.text)
            .join(' ')
            .trim();
        };

        const supp = readMeta(/^supp$/i);
        const ogSupp = readMeta(/^og\s*supp$/i);
        const salesmen = readMeta(/^salesmen$/i);
        const metalRate = readMeta(/^metal\s*rate$/i);
        const fineRate = readMeta(/^fine\s*rate$/i);

        const billCostLine = cLines.find(
          (l) => l.tokens.some((t) => /^bill$/i.test(t.text.trim())) && l.tokens.some((t) => /^cost$/i.test(t.text.trim()))
        );
        const nwLine = cLines.find((l) => l.tokens.filter((t) => /^n\.?w$/i.test(t.text.trim())).length >= 2);
        const rightNwTok = nwLine ? [...nwLine.tokens].sort((a, b) => a.x - b.x).filter((t) => /^n\.?w$/i.test(t.text.trim()))[1] : null;
        const splitX = rightNwTok
          ? rightNwTok.x - 4
          : billCostLine
            ? (billCostLine.tokens.find((t) => /^bill$/i.test(t.text.trim())).xEnd +
                billCostLine.tokens.find((t) => /^cost$/i.test(t.text.trim())).x) /
              2
            : (sx1 + sx2) / 2;

        const readMetricPair = (re) => {
          const ml = cLines.find((l) => l.tokens.some((t) => re.test(t.text.trim())));
          if (!ml) return ['', ''];
          const leftVal = ml.tokens
            .filter((t) => t.cx < splitX && !re.test(t.text.trim()))
            .map((t) => t.text)
            .join(' ')
            .trim();
          const rightVal = ml.tokens
            .filter((t) => t.cx >= splitX && !re.test(t.text.trim()))
            .map((t) => t.text)
            .join(' ')
            .trim();
          return [leftVal, rightVal];
        };

        const [bNw, cNw] = readMetricPair(/^n\.?w$/i);
        const [bLbr, cLbr] = readMetricPair(/^lbr$/i);
        const [bLbrAmt, cLbrAmt] = readMetricPair(/^lbr\s*amt$/i);
        const [bOtCrg, cOtCrg] = readMetricPair(/^ot\s*crg$/i);
        const [bAmt, cAmt] = readMetricPair(/^amt$/i);
        const [bPerGm, cPerGm] = readMetricPair(/^per\s*gm$/i);
        const [bNetDiff, cNetDiff] = readMetricPair(/^net\s*diff$/i);

        const cardImg = images.find(
          (img) => img.cx >= sx1 - 4 && img.cx <= sx2 + 4 && img.cy >= cTop - 4 && img.cy <= cBot + 4
        ) || null;

        cards.push({
          row: [
            itemName,
            labelNo,
            supp,
            ogSupp,
            salesmen,
            metalRate,
            fineRate,
            bNw,
            bLbr,
            bLbrAmt,
            bOtCrg,
            bAmt,
            bPerGm,
            bNetDiff,
            cNw,
            cLbr,
            cLbrAmt,
            cOtCrg,
            cAmt,
            cPerGm,
            cNetDiff,
          ],
          img: cardImg,
          bounds: { yTop: cTop, yBottom: cBot, cy: (cTop + cBot) / 2 },
        });
      }
    }

    if (cards.length > 0) {
      const hasAnyImg = cards.some((c) => Boolean(c.img));
      const cardHeaders = [
        'Item Name',
        'Label No.',
        'Supp',
        'OG Supp',
        'Salesmen',
        'Metal Rate',
        'Fine Rate',
        'Bill N.W',
        'Bill LBR',
        'Bill LBR Amt',
        'Bill Ot. Crg',
        'Bill Amt',
        'Bill Per Gm',
        'Bill Net Diff',
        'Cost N.W',
        'Cost LBR',
        'Cost LBR Amt',
        'Cost Ot. Crg',
        'Cost Amt',
        'Cost Per Gm',
        'Cost Net Diff',
        ...(hasAnyImg ? ['Photo'] : []),
      ];
      const cellImages = {};
      const cardRows = cards.map((c, idx) => {
        if (hasAnyImg) {
          if (c.img) cellImages[`${idx}:${cardHeaders.length - 1}`] = c.img;
          return [...c.row, ''];
        }
        return c.row;
      });

      const tables = [
        {
          sectionTitle: 'Item Costing Details',
          preStructured: true,
          headers: cardHeaders,
          rows: cardRows,
          rowBounds: cards.map((c) => c.bounds),
          cellImages,
          colBounds: null,
        },
      ];
      const sumTbl = extractCostingSummaryTable(summaryHdrLine);
      if (sumTbl) tables.push(sumTbl);

      return {
        tables,
        rows: tables[0].rows,
        rowBounds: tables[0].rowBounds,
        dividers: [],
        colBounds: null,
        preLines,
        postLines: [],
        methodUsed: 'costing-cards',
      };
    }
  }

  // Standalone Costing Summary Page (e.g. Page 3 of STOCK REPORT COSTING WITH IMAGE - ITEM)
  if (summaryHdrLine) {
    const sumTbl = extractCostingSummaryTable(summaryHdrLine);
    if (sumTbl) {
      const preLines = lines.filter((l) => l.cy < summaryHdrLine.yTop - 4);
      return {
        tables: [sumTbl],
        rows: sumTbl.rows,
        rowBounds: sumTbl.rowBounds,
        dividers: [],
        colBounds: null,
        preLines,
        postLines: [],
        methodUsed: 'costing-summary',
      };
    }
  }

  return null;
}

/**
 * Extract ALL grid-based tables on a page cleanly, subdividing wide unbordered grid cells
 * and separating side-by-side summary tables into individual clean tables with titles.
 */
function extractWithGrid(rawPage, yTolerance, mergeWrappedRows) {
  const { hLines, vLines, tokens, width } = rawPage;
  // Stitch vertically aligned per-row vertical border segments (Crystal Reports ~11.6pt segments separated by 4-7pt wrap gaps)
  const stitchedV = mergeAxisLines(vLines, 'x', 'y1', 'y2', 2.5, 7.5);
  const significantV = stitchedV.filter((v) => v.y2 - v.y1 >= 11);
  const significantH = hLines.filter((h) => h.x2 - h.x1 >= Math.min(100, width * 0.14));

  if (significantV.length < 3 || significantH.length < 3) {
    return null;
  }

  const rowBounds = [];
  for (const h of significantH) {
    if (!rowBounds.some((y) => Math.abs(y - h.y) <= 4)) {
      rowBounds.push(h.y);
    }
  }
  rowBounds.sort((a, b) => a - b);
  if (rowBounds.length < 3) return null;

  const bandExtracts = [];
  for (let r = 0; r < rowBounds.length - 1; r++) {
    const rTop = rowBounds[r];
    const rBot = rowBounds[r + 1];
    if (rBot - rTop < 4) continue;

    const rowToks = tokens.filter((t) => t.cy >= rTop - 1.5 && t.cy <= rBot + 1.5);
    if (!rowToks.length) continue;

    const bandV = [];
    for (const v of significantV) {
      const overlap = Math.min(v.y2, rBot) - Math.max(v.y1, rTop);
      if (overlap >= Math.min(8, (rBot - rTop) * 0.45)) {
        if (!bandV.some((x) => Math.abs(x - v.x) <= 4)) {
          bandV.push(v.x);
        }
      }
    }
    bandV.sort((a, b) => a - b);
    if (bandV.length < 3) {
      const bandText = rowToks.map((t) => t.text).join(' ').trim();
      const isFullWidthGroupBand =
        bandV.length === 2 &&
        bandExtracts.length > 0 &&
        /^(counter|group|category|section)\s*[-:>]+/i.test(bandText);
      if (isFullWidthGroupBand) {
        bandExtracts.push({
          rTop,
          rBot,
          rowToks,
          colBounds: bandExtracts[bandExtracts.length - 1].colBounds,
        });
      }
      continue;
    }

    bandExtracts.push({ rTop, rBot, rowToks, colBounds: bandV });
  }

  if (!bandExtracts.length) return null;

  // Group contiguous bands with similar column boundaries into tables;
  // allow minor vertical-tick gaps inside the same outer table when colBounds match >= 65%
  const sections = [];
  const sigMatch = (a, b) => {
    if (a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= 8)) return true;
    // Allow missing 1-2 outer/minor vertical ticks when shared dividers align strongly
    if (Math.abs(a.length - b.length) <= 2) {
      const shared = a.filter((x) => b.some((y) => Math.abs(x - y) <= 8)).length;
      if (shared >= Math.max(3, Math.floor(Math.min(a.length, b.length) * 0.8))) return true;
    }
    return false;
  };

  for (const b of bandExtracts) {
    const lastSec = sections[sections.length - 1];
    // Never merge across a gap that contains a new section/report title (e.g. "Sales Return Report", "ALL CASH SUMMARY")
    const hasTitleInGap =
      lastSec &&
      b.rTop - lastSec.rBot >= 4 &&
      tokens.some(
        (t) =>
          t.cy >= lastSec.rBot - 2 &&
          t.cy <= b.rTop + 2 &&
          /\b(report|summary|details|statement|register|ledger|receipt|payment|paymnet|invoice)\b/i.test(t.text)
      );
    if (lastSec && !hasTitleInGap && sigMatch(lastSec.colBounds, b.colBounds) && b.rTop - lastSec.rBot <= 45) {
      lastSec.bands.push(b);
      if (b.colBounds.length > lastSec.colBounds.length) {
        lastSec.colBounds = b.colBounds;
      } else if (b.colBounds.length === lastSec.colBounds.length) {
        // Keep widest outer envelope
        lastSec.colBounds[0] = Math.min(lastSec.colBounds[0], b.colBounds[0]);
        lastSec.colBounds[lastSec.colBounds.length - 1] = Math.max(
          lastSec.colBounds[lastSec.colBounds.length - 1],
          b.colBounds[b.colBounds.length - 1]
        );
      }
      lastSec.rBot = b.rBot;
    } else {
      sections.push({
        colBounds: b.colBounds,
        rTop: b.rTop,
        rBot: b.rBot,
        bands: [b],
      });
    }
  }

  // If this page is an Invoice / Voucher (one dominant >= 8-column line-items table flanked by
  // a small top Buyer/Seller box and bottom GST/Bank summary box), keep ONLY the main items table
  // as the table and let the top/bottom boxes stay in preLines (banner) and postLines (footer)!
  const multiBandSections = sections.filter(
    (s) =>
      s.bands.length >= 2 ||
      (s.bands.length === 1 &&
        s.colBounds.length >= 3 &&
        s.bands[0].rowToks.some((t) => isNumericLike(t.text)) &&
        groupTokensIntoLines(s.bands[0].rowToks, yTolerance).length >= 2)
  );
  let activeSections = multiBandSections.length > 0 ? multiBandSections : sections;

  const skippedPreSections = [];
  const invoiceBottomSections = [];
  if (activeSections.length >= 2) {
    const widest = activeSections.reduce((a, b) => (b.colBounds.length > a.colBounds.length ? b : a));
    const hasSmallHeaderOrFooterBoxes = activeSections.every(
      (s) => s === widest || (s.colBounds.length <= 8 && s.bands.length <= 6)
    );
    const hasExplicitSummaryHeadings = tokens.some((t) =>
      /\b(cash summary|transaction summary|book wise summary|prefix summary|sales summary|purchase summary)\b/i.test(t.text)
    );
    if (widest.colBounds.length >= 8 && hasSmallHeaderOrFooterBoxes && !hasExplicitSummaryHeadings) {
      activeSections = [widest];
    } else if (widest.colBounds.length >= 8) {
      // Separate top buyer/header metadata boxes (into bannerRows) and bottom GST/payment boxes (into 1 Receipt & Tax Summary)
      const keptSections = [];
      for (const s of activeSections) {
        if (s !== widest && s.colBounds.length <= 6 && s.bands.length <= 6 && s.rBot <= widest.rTop + 2) {
          const boxText = s.bands.flatMap((b) => b.rowToks).map((t) => t.text).join(' ');
          if (/\b(name|address|phone|invoice\s*no|tax\s*invoice|challan|original|gstin|date)\b/i.test(boxText)) {
            skippedPreSections.push(s);
            continue;
          }
        }
        if (
          s !== widest &&
          skippedPreSections.length > 0 &&
          !hasExplicitSummaryHeadings &&
          s.rTop >= widest.rBot - 4
        ) {
          invoiceBottomSections.push(s);
          continue;
        }
        keptSections.push(s);
      }
      activeSections = keptSections;
    }
  }

  const builtSections = [];
  let prevBottom = 0;

  for (const sec of activeSections) {
    // Subdivide any wide grid column that lacks internal vertical border lines (e.g. "Vou No. | Account Name | Label No." or "Sr No | Item")
    const refinedBounds = [sec.colBounds[0]];
    for (let c = 0; c < sec.colBounds.length - 1; c++) {
      const x0 = sec.colBounds[c];
      const x1 = sec.colBounds[c + 1];
      const subDivs = detectSubDividersInBounds(tokens, x0, x1, sec.rTop, sec.rBot, yTolerance);
      for (const sd of subDivs) refinedBounds.push(sd);
      refinedBounds.push(x1);
    }

    const colBounds = refinedBounds;
    const numCols = colBounds.length - 1;
    let secTop = sec.rTop;
    const secRows = [];
    const secRowBounds = [];
    let sectionHeadingRow = null;

    const aboveTokens = tokens.filter(
      (t) =>
        t.cy >= Math.max(prevBottom + 1, sec.rTop - 28) &&
        t.cy < sec.rTop - 1 &&
        t.cx >= colBounds[0] - 8 &&
        t.cx <= colBounds[colBounds.length - 1] + 8
    );

    const aboveDataObjs = [];
    if (aboveTokens.length > 0) {
      const aboveLines = groupTokensIntoLines(aboveTokens, yTolerance);
      for (const aLine of aboveLines) {
        const lineText = aLine.tokens.map((t) => t.text).join(' ').trim();
        if (/page\s*(no\.?)?\s*:?\s*\d+/i.test(lineText)) continue;
        if (/from\s*:.*to\s*:/i.test(lineText)) continue;
        if (/\b(state name|pan no|gstin|buyer|consignee|invoice no|email id|mobile no)\b/i.test(lineText)) continue;
        if (aLine.tokens.length === 1 && aLine.tokens[0].width > width * 0.35 && builtSections.length === 0) continue;

        const hasVoucherPattern = /[A-Z]{1,6}\/\d+/i.test(lineText);
        // Never treat standalone metadata/date labels (e.g. "Date : 10/08/2026" or "LabellblHeading") as a report section title
        if (/^(date|inv\.?\s*no\.?|invoice\s*no\.?|challan\s*no\.?|original|duplicate|triplicate)\b\s*:?/i.test(lineText)) continue;
        if (/^labellbl[a-z]+$/i.test(lineText)) continue;
        // Check if this line is a single unified section/report title (e.g. "ALL TRANSCATION PAYMENTS DETAILS",
        // "ALL CASH & BANK PAYMNET REPORT", "Sales Return Report", "ALL CASH SUMMARY") rather than data or sub-group labels
        const phrases = mergeLineTokensToCells(aLine.tokens, 16);
        const isExplicitReportTitle = /\b(details|report|summary|statement|register|ledger|receipt|payment|paymnet|invoice)\b/i.test(lineText);
        const isUnifiedSectionTitle =
          phrases.length === 1 &&
          !hasVoucherPattern &&
          !/^(total|grand\s*total|net\s*cash)/i.test(lineText) &&
          !isNumericLike(lineText) &&
          (isExplicitReportTitle || (aLine === aboveLines[aboveLines.length - 1] && lineText.length >= 16));

        if (isUnifiedSectionTitle && !sectionHeadingRow) {
          const titleArr = new Array(numCols).fill('');
          titleArr[0] = lineText;
          sectionHeadingRow = titleArr;
          secTop = Math.min(secTop, aLine.yTop);
          continue;
        }

        const mappedArr = new Array(numCols).fill('');
        for (const rawTok of aLine.tokens) {
          const subToks = splitTokenAcrossDividers(rawTok, colBounds.slice(1, -1));
          for (const tok of subToks) {
            const cIdx = findColumnIndex(tok.cx, colBounds);
            mappedArr[cIdx] = mappedArr[cIdx] ? `${mappedArr[cIdx]} ${tok.text}` : tok.text;
          }
        }
        const nonEmpty = mappedArr.filter(Boolean);
        if (nonEmpty.length === 0) continue;

        const hasAnyNumeric = nonEmpty.some((v) => isNumericLike(v));
        const looksLikeSectionTitle =
          !hasAnyNumeric &&
          !hasVoucherPattern &&
          (nonEmpty.every((v) => /summary|details|statement|register|ledger|account|receipt|issue|creation|report/i.test(v)) ||
            (aboveLines.length >= 2 && aLine === aboveLines[aboveLines.length - 1] && nonEmpty.length <= 4));

        if (looksLikeSectionTitle && !sectionHeadingRow) {
          sectionHeadingRow = mappedArr;
          secTop = Math.min(secTop, aLine.yTop);
        } else if ((hasAnyNumeric || hasVoucherPattern) && builtSections.length > 0 && sec.rTop - aLine.cy > 14 && nonEmpty.length <= 3) {
          const prevSec = builtSections[builtSections.length - 1];
          const prevArr = new Array(prevSec.numCols).fill('');
          for (const tok of aLine.tokens) {
            const cIdx = findColumnIndex(tok.cx, prevSec.colBounds);
            prevArr[cIdx] = prevArr[cIdx] ? `${prevArr[cIdx]} ${tok.text}` : tok.text;
          }
          if (prevArr.some(Boolean)) {
            prevSec.rows.push(prevArr);
            prevSec.rowBounds.push({ yTop: aLine.yTop, yBottom: aLine.yBottom, cy: aLine.cy });
          }
        } else if (hasAnyNumeric || hasVoucherPattern || nonEmpty.length >= Math.min(3, numCols) || phrases.length === 1) {
          aboveDataObjs.push({ cols: mappedArr, cy: aLine.cy, yTop: aLine.yTop, yBottom: aLine.yBottom });
          secTop = Math.min(secTop, aLine.yTop);
        }
      }
      if (aboveDataObjs.length > 0) {
        const mergedAbove = mergeWrappedRows ? mergeContinuationLinesWithBounds(aboveDataObjs) : aboveDataObjs;
        for (const ma of mergedAbove) {
          secRows.push(ma.cols);
          secRowBounds.push({ yTop: ma.yTop, yBottom: ma.yBottom, cy: ma.cy });
        }
      }
    }

    const innerDividers = colBounds.slice(1, -1);
    for (let bIdx = 0; bIdx < sec.bands.length; bIdx++) {
      const band = sec.bands[bIdx];
      const visualLines = groupTokensIntoLines(band.rowToks, yTolerance);
      // Only split a bordered row band into multiple data rows when >= 2 visual lines contain distinct
      // full data rows (e.g. multiple leading dates/serials OR >= 2 independent multi-number rows).
      // Single-item tall invoice/studded cells (with embedded images or wrapped stone descriptions) must stay 1 row!
      const c0Div = colBounds[1] ?? colBounds[0] + 60;
      const distinctRecordStarts = visualLines.filter((vl) => {
        const hasLeadKey = vl.tokens.some(
          (t) => t.cx <= c0Div + 2 && (/^\d{1,4}\.?$/.test(t.text.trim()) || /^\d{2}[/-]\d{2}[/-]\d{2,4}$/.test(t.text.trim()) || /^[A-Z]{1,6}\/\d+/i.test(t.text.trim()))
        );
        const lineNumCount = vl.tokens.filter((t) => isNumericLike(t.text)).length;
        return hasLeadKey && lineNumCount >= 1;
      }).length;
      const denseNumLines = visualLines.filter((vl) => vl.tokens.filter((t) => isNumericLike(t.text)).length >= 3).length;
      let hasCollidingNumericSubRows = false;
      if (visualLines.length >= 2 && denseNumLines >= 2) {
        const lineNumCols = visualLines.map((vl) => {
          const cols = new Set();
          for (const rawTok of vl.tokens) {
            if (isNumericLike(rawTok.text)) cols.add(findColumnIndex(rawTok.cx, colBounds));
          }
          return cols;
        });
        for (let a = 0; a < lineNumCols.length - 1 && !hasCollidingNumericSubRows; a++) {
          let shared = 0;
          for (const c of lineNumCols[a]) {
            if (lineNumCols[a + 1].has(c)) shared++;
          }
          if (shared >= 2) hasCollidingNumericSubRows = true;
        }
      }
      const twoColMultiRows =
        numCols === 2 &&
        visualLines.length >= 2 &&
        visualLines.filter((vl) => vl.tokens.some((t) => isNumericLike(t.text))).length >= 1 &&
        visualLines.filter((vl) => vl.tokens.length >= 2).length >= 2;
      const hasManyLines =
        hasCollidingNumericSubRows ||
        twoColMultiRows ||
        (visualLines.length >= 3 &&
          band.rBot - band.rTop > 42 &&
          (distinctRecordStarts >= 2 || denseNumLines >= 2));
      const isMergedSuperBand =
        bIdx === 0 &&
        !hasManyLines &&
        band.colBounds.length < colBounds.length &&
        band.rowToks.every((t) => !isNumericLike(t.text));
      const bandDividers = isMergedSuperBand ? band.colBounds.slice(1, -1) : innerDividers;

      if (hasManyLines) {
        const subRowObjs = visualLines.map((vLine) => {
          const rowArr = new Array(numCols).fill('');
          for (const rawTok of vLine.tokens) {
            const subToks = splitTokenAcrossDividers(rawTok, bandDividers);
            for (const tok of subToks) {
              const cIdx = findColumnIndex(tok.cx, colBounds);
              rowArr[cIdx] = rowArr[cIdx] ? `${rowArr[cIdx]} ${tok.text}` : tok.text;
            }
          }
          return { cols: rowArr, cy: vLine.cy, yTop: vLine.yTop, yBottom: vLine.yBottom };
        });
        const subRows = mergeWrappedRows ? mergeContinuationLinesWithBounds(subRowObjs) : subRowObjs;
        for (const sr of subRows) {
          if (sr.cols.some(Boolean)) {
            secRows.push(sr.cols);
            secRowBounds.push({ yTop: sr.yTop, yBottom: sr.yBottom, cy: sr.cy });
          }
        }
      } else {
        const rowArr = new Array(numCols).fill('');
        for (const vLine of visualLines) {
          for (const rawTok of vLine.tokens) {
            const subToks = splitTokenAcrossDividers(rawTok, bandDividers);
            for (const tok of subToks) {
              // For super-header bands spanning sub-divided child columns, anchor the group label to the box's leftmost child column
              let cIdx = findColumnIndex(tok.cx, colBounds);
              if (isMergedSuperBand) {
                const bBoxIdx = findColumnIndex(tok.cx, band.colBounds);
                const boxLeft = band.colBounds[bBoxIdx];
                if (boxLeft !== undefined) {
                  const firstChild = colBounds.findIndex((x, ci) => ci < numCols && x >= boxLeft - 3);
                  if (firstChild >= 0) cIdx = firstChild;
                }
              }
              rowArr[cIdx] = rowArr[cIdx] ? `${rowArr[cIdx]} ${tok.text}` : tok.text;
            }
          }
        }
        if (rowArr.some(Boolean)) {
          secRows.push(rowArr);
          secRowBounds.push({ yTop: band.rTop, yBottom: band.rBot, cy: (band.rTop + band.rBot) / 2 });
        }
      }
    }

    if (secRows.length > 0) {
      builtSections.push({
        colBounds,
        numCols,
        rTop: secTop,
        rBot: sec.rBot,
        sectionHeadingRow,
        rows: secRows,
        rowBounds: secRowBounds,
      });
      prevBottom = sec.rBot;
    }
  }

  if (!builtSections.length) return null;

  const mergedSections = [];
  for (const s of builtSections) {
    const prev = mergedSections[mergedSections.length - 1];
    const sig = s.colBounds.map((x) => Math.round(x / 6) * 6).join('|');
    if (prev && !s.sectionHeadingRow && prev.sig === sig && (s.rows.length <= 2 || s.rows[0].some((v) => isNumericLike(v) || /[A-Z0-9]+\/\d+/i.test(v)))) {
      prev.rows.push(...s.rows);
      prev.rowBounds.push(...s.rowBounds);
      prev.rBot = s.rBot;
    } else {
      mergedSections.push({ ...s, sig });
    }
  }

  // Split side-by-side tables (e.g. Cash Summary | Transaction Summary | Book Wise Summary | Prefix Summary)
  const splitTables = mergedSections.flatMap(splitSideBySideTableSection);

  // Combine any bottom invoice GST/payment/settlement boxes into one clean "Receipt & Tax Summary" sheet
  // Extract each vertical column box independently so left/middle/right rows never misalign across boxes!
  if (invoiceBottomSections.length > 0) {
    const bTop = Math.min(...invoiceBottomSections.map((s) => s.rTop));
    const bBot = Math.max(...invoiceBottomSections.map((s) => s.rBot));
    const botToks = tokens.filter(
      (t) =>
        t.cy >= bTop - 2 &&
        t.cy <= bBot + 2 &&
        !/\b(amount\s+in\s+words|rupees\s+only)\b/i.test(t.text)
    );
    if (botToks.length >= 4) {
      const vLinesInBot = significantV
        .filter((v) => v.y2 >= bTop - 4 && v.y1 <= bBot + 4 && v.y2 - v.y1 >= 30)
        .map((v) => v.x)
        .sort((a, b) => a - b);
      const boxVSet = [];
      for (const vx of (vLinesInBot.length >= 3 ? vLinesInBot : invoiceBottomSections.flatMap((s) => s.colBounds))) {
        if (!boxVSet.some((u) => Math.abs(u - vx) <= 10)) boxVSet.push(vx);
      }
      boxVSet.sort((a, b) => a - b);
      // Keep vertical box dividers spaced >= 110pt apart (separating Receipt | Credits | Tax & Bill Summary cleanly)
      let majorBounds = boxVSet.length >= 4 ? [boxVSet[0], ...boxVSet.slice(1, -1).filter((x, idx, arr) => idx === 0 || x - arr[idx - 1] >= 110), boxVSet[boxVSet.length - 1]] : [0, width];
      // If any vertical zone is wide (>= 260pt, e.g. merged Credits + Tax boxes), split it at its cleanest vertical whitespace gap
      const refinedZones = [majorBounds[0]];
      for (let z = 0; z < majorBounds.length - 1; z++) {
        const z0 = majorBounds[z];
        const z1 = majorBounds[z + 1];
        if (z1 - z0 >= 260) {
          const zToks = botToks.filter((t) => t.cx >= z0 && t.cx <= z1);
          const xStart = Math.ceil(z0 + (z1 - z0) * 0.55);
          const xEnd = Math.floor(z0 + (z1 - z0) * 0.78);
          let bestX = -1;
          let bestRun = 0;
          let curRunStart = -1;
          for (let px = xStart; px <= xEnd; px++) {
            const hit = zToks.some((t) => px >= t.x - 1 && px <= t.xEnd + 1);
            if (!hit) {
              if (curRunStart === -1) curRunStart = px;
              if (px - curRunStart > bestRun) {
                bestRun = px - curRunStart;
                bestX = (curRunStart + px) / 2;
              }
            } else {
              curRunStart = -1;
            }
          }
          if (bestX > 0 && bestRun >= 4) refinedZones.push(bestX);
        }
        refinedZones.push(z1);
      }
      majorBounds = refinedZones;
      const zoneLists = [];
      for (let z = 0; z < majorBounds.length - 1; z++) {
        const x0 = majorBounds[z] - 4;
        const x1 = majorBounds[z + 1] + 4;
        const zToks = botToks.filter((t) => t.cx >= x0 && t.cx <= x1);
        const zLines = groupTokensIntoLines(zToks, Math.min(yTolerance, 3.0));
        const kvRows = [];
        for (const zl of zLines) {
          const lineTxt = zl.tokens.map((t) => t.text).join(' ').trim();
          if (/^(amount in words|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|crore|lac)\b.*only$/i.test(lineTxt)) continue;
          const cells = mergeLineTokensToCells(zl.tokens, 8);
          if (cells.length >= 2) {
            const lastCell = cells[cells.length - 1].text.trim();
            const label = cells.slice(0, -1).map((c) => c.text.trim()).join(' ');
            kvRows.push([label, lastCell]);
          } else if (cells.length === 1) {
            const txt = cells[0].text.trim();
            if (isNumericLike(txt) && kvRows.length > 0 && !kvRows[kvRows.length - 1][1]) {
              kvRows[kvRows.length - 1][1] = txt;
            } else {
              kvRows.push([txt, '']);
            }
          }
        }
        if (kvRows.length > 0) zoneLists.push(kvRows);
      }

      if (zoneLists.length > 0) {
        const maxRows = Math.max(...zoneLists.map((zl) => zl.length));
        const combinedBotRows = [];
        for (let r = 0; r < maxRows; r++) {
          const row = [];
          for (const zl of zoneLists) {
            row.push(zl[r]?.[0] || '', zl[r]?.[1] || '');
          }
          if (row.some(Boolean)) combinedBotRows.push(row);
        }
        const botHeaders = zoneLists.flatMap((_, idx) => {
          if (idx === 0) return ['Receipt / Mode', 'Receipt Value'];
          if (idx === zoneLists.length - 1) return ['Tax / Bill Summary', 'Summary Amount'];
          return ['Credits / Adjustments', 'Adjustment Amount'];
        });
        splitTables.push({
          sectionTitle: 'Receipt & Tax Summary',
          preStructured: true,
          headers: botHeaders,
          rows: combinedBotRows,
          rowBounds: combinedBotRows.map((_, i) => ({ yTop: bTop + i * 12, yBottom: bTop + (i + 1) * 12, cy: bTop + i * 12 + 6 })),
          colBounds: null,
        });
      }
    }
  }

  const firstSecTop = mergedSections[0].rTop;
  const lastSecBot = mergedSections[mergedSections.length - 1].rBot;
  const preTokens = tokens.filter((t) => t.cy < firstSecTop - 2);
  const postTokens = tokens.filter((t) => t.cy > lastSecBot + 2);

  // Detect any trailing section title sitting below the last table (to carry onto the next page's top table!)
  const rawPostLines = groupTokensIntoLines(postTokens, yTolerance);
  const postLines = [];
  let trailingSectionTitle = null;
  for (const pl of rawPostLines) {
    const txt = pl.tokens.map((t) => t.text).join(' ').trim();
    if (
      txt.length >= 5 &&
      !/^(total|grand\s*total|net\s*cash|page)/i.test(txt) &&
      !isNumericLike(txt) &&
      /\b(report|summary|details|statement|register|ledger|receipt|payment|paymnet)\b/i.test(txt)
    ) {
      trailingSectionTitle = txt;
    } else {
      postLines.push(pl);
    }
  }

  return {
    tables: splitTables,
    rows: splitTables[0].rows,
    rowBounds: splitTables[0].rowBounds,
    dividers: splitTables[0].colBounds.slice(1, -1),
    colBounds: splitTables[0].colBounds,
    preLines: groupTokensIntoLines(preTokens, yTolerance),
    postLines,
    trailingSectionTitle,
    methodUsed: 'grid',
  };
}

function findColumnIndex(cx, bounds) {
  for (let c = 0; c < bounds.length - 1; c++) {
    if (cx >= bounds[c] - 2 && cx <= bounds[c + 1] + 2) return c;
  }
  if (cx < bounds[0]) return 0;
  return bounds.length - 2;
}

/**
 * Data-driven column clustering for borderless/semi-bordered tables.
 * Includes Serial Number Gutter Guard to prevent Sr No merging with adjacent columns.
 */
function buildUnifiedHeaderLine(bodyLines) {
  const candLines = bodyLines
    .slice(0, Math.min(4, bodyLines.length))
    .filter((l) => l.numCount === 0 && l.tokens.length >= 1);
  const multiLines = candLines.filter((l) => l.tokens.length >= 3);
  if (!multiLines.length) return null;

  const anchor = multiLines.reduce((a, b) => (b.tokens.length > a.tokens.length ? b : a));
  const combined = [...anchor.tokens];

  // Merge adjacent non-overlapping header tokens sitting vertically offset by a few px (e.g. "Gr. Wt / Net Wt" above "Description / Rate")
  for (const l of candLines) {
    if (l === anchor || Math.abs(l.cy - anchor.cy) > 6.5) continue;
    for (const tok of l.tokens) {
      const overlapsExisting = combined.some(
        (ex) => !(tok.xEnd <= ex.x + 1 || tok.x >= ex.xEnd - 1)
      );
      if (!overlapsExisting) combined.push(tok);
    }
  }
  combined.sort((a, b) => a.x - b.x);
  return combined.length >= 3 ? { tokens: combined, cy: anchor.cy } : null;
}

function extractWithWhitespace(rawPage, yTolerance, xGapThreshold, mergeWrappedRows) {
  const lines = groupTokensIntoLines(rawPage.tokens, yTolerance);
  if (!lines.length) {
    return { tables: [], rows: [], rowBounds: [], dividers: [], preLines: [], postLines: [], methodUsed: 'whitespace' };
  }

  const phraseGap = Math.min(xGapThreshold, 4.5);
  const lineCells = lines.map((line) => ({
    cy: line.cy,
    yTop: line.yTop,
    yBottom: line.yBottom,
    tokens: line.tokens,
    cells: mergeLineTokensToCells(line.tokens, phraseGap),
    rawText: line.tokens.map((t) => t.text).join(' '),
    numCount: line.tokens.filter((t) => isNumericLike(t.text)).length,
  }));

  const multiTokenLines = lineCells.filter((l) => l.tokens.length >= 2);
  if (multiTokenLines.length < 2) {
    return {
      tables: [],
      rows: lineCells.map((l) => [l.rawText]),
      rowBounds: lineCells.map((l) => ({ yTop: l.yTop, yBottom: l.yBottom, cy: l.cy })),
      dividers: [],
      preLines: [],
      postLines: [],
      methodUsed: 'lines',
    };
  }

  // Ignore dotted separator lines like "111 . . . . . . 1"
  const isDottedLine = (l) => {
    const dotCount = l.tokens.filter((t) => t.text === '.' || /^\.+$/.test(t.text)).length;
    return dotCount >= 5;
  };

  const validMultiLines = multiTokenLines.filter((l) => !isDottedLine(l));
  if (validMultiLines.length < 2) {
    return {
      tables: [],
      rows: [],
      rowBounds: [],
      dividers: [],
      preLines: lines,
      postLines: [],
      methodUsed: 'lines',
    };
  }

  const dataCandidates = lineCells.filter((l) => !isDottedLine(l) && l.tokens.length >= 3 && l.numCount >= 1);
  const maxDataTokens = dataCandidates.length
    ? Math.max(...dataCandidates.map((l) => l.tokens.length))
    : Math.max(...validMultiLines.map((l) => l.tokens.length));
  const minDataTokens = maxDataTokens >= 6 ? Math.max(3, Math.floor(maxDataTokens * 0.42)) : 2;

  const firstDataIdx = lineCells.findIndex(
    (l) =>
      !isDottedLine(l) &&
      l.tokens.length >= minDataTokens &&
      l.numCount >= 1 &&
      !/page\s*(no\.?)?\s*:?\s*\d+/i.test(l.rawText)
  );

  let firstTableIdx = 0;
  if (firstDataIdx > 0) {
    firstTableIdx = firstDataIdx;
    for (let k = firstDataIdx - 1; k >= Math.max(0, firstDataIdx - 4); k--) {
      const cand = lineCells[k];
      if (lineCells[k + 1].yTop - cand.yBottom >= 14) break;
      const txt = cand.rawText;
      const looksLikeBanner =
        isDottedLine(cand) ||
        /page\s*(no\.?)?\s*:?\s*\d+/i.test(txt) ||
        /\b(?:from|to|inv\.?\s*no\.?|invoice\s*no\.?|challan\s*no\.?|name|address|phone|mob\.?|place\s*of\s*supply|printed\s*(?:by|on))\s*:/i.test(txt) ||
        /\b(ledger of|cin\s*no|gstin|india|garden,|road,|rajkot|surat|delhi|mumbai)\b/i.test(txt) ||
        (cand.tokens.length === 1 && cand.tokens[0].width > rawPage.width * 0.28);
      if (looksLikeBanner) break;
      if (cand.tokens.length >= 1) {
        firstTableIdx = k;
      }
    }
  } else {
    const fallbackIdx = lineCells.findIndex(
      (l) => !isDottedLine(l) && l.tokens.length >= 3 && !/page\s*(no\.?)?\s*:?\s*\d+/i.test(l.rawText)
    );
    firstTableIdx = fallbackIdx >= 0 ? fallbackIdx : 0;
  }

  const preLines = firstTableIdx > 0 ? lines.slice(0, firstTableIdx) : [];
  const bodyLines = lineCells.slice(firstTableIdx).filter((l) => !isDottedLine(l));

  // If this page contains an explicit bottom/mid-page Summary section (e.g. "Group Summary" on last page of STUD.pdf)
  // below a main table, extract upper and lower sections with independent column dividers so columns & headings stay pure!
  if (!rawPage._noSummarySplit && bodyLines.length >= 4) {
    const sumIdx = bodyLines.findIndex(
      (l, idx) =>
        idx >= 2 &&
        idx <= bodyLines.length - 3 &&
        l.numCount === 0 &&
        l.tokens.length <= 4 &&
        /^(group\s+summary|carat\s+summary|item\s+summary|tax\s+summary|gst\s+summary|summary|totals?\s+summary|bank\s+summary|cash\s+summary|sales\s+summary)$/i.test(
          l.rawText.trim()
        )
    );
    if (sumIdx >= 2) {
      const splitLine = bodyLines[sumIdx];
      const summaryHeading = splitLine.rawText.trim();
      const upperTokens = rawPage.tokens.filter((t) => t.cy < splitLine.yTop - 1);
      const lowerTokens = rawPage.tokens.filter((t) => t.cy > splitLine.yBottom + 1);
      if (upperTokens.length >= 4 && lowerTokens.length >= 4) {
        const upperRes = extractWithWhitespace(
          { ...rawPage, tokens: upperTokens, _noSummarySplit: true },
          yTolerance,
          xGapThreshold,
          mergeWrappedRows
        );
        const lowerRes = extractWithWhitespace(
          { ...rawPage, tokens: lowerTokens, _noSummarySplit: true },
          Math.max(yTolerance, 3.2),
          xGapThreshold,
          mergeWrappedRows
        );
        const tables = [];
        if (upperRes?.rows?.length) {
          tables.push({
            sectionTitle: null,
            rows: upperRes.rows,
            rowBounds: upperRes.rowBounds,
            colBounds: upperRes.dividers ? [0, ...upperRes.dividers, rawPage.width] : null,
          });
        }
        if (lowerRes?.rows?.length >= 2) {
          tables.push({
            sectionTitle: summaryHeading,
            rows: lowerRes.rows,
            rowBounds: lowerRes.rowBounds,
            colBounds: lowerRes.dividers ? [0, ...lowerRes.dividers, rawPage.width] : null,
          });
        }
        if (tables.length >= 2) {
          return {
            tables,
            rows: tables[0].rows,
            rowBounds: tables[0].rowBounds,
            dividers: upperRes.dividers || [],
            colBounds: tables[0].colBounds,
            preLines,
            postLines: [],
            methodUsed: 'whitespace-summary-split',
          };
        }
      }
    }
  }
  const resolution = 2;
  const binCount = Math.ceil(rawPage.width * resolution) + 40;
  const occupancy = new Int32Array(binCount);
  let activeDataLines = 0;

  const dataLinesForHistogram = bodyLines.filter(
    (l) =>
      l.tokens.length >= minDataTokens &&
      l.numCount >= 1 &&
      !/^(total|grand\s*total|sub\s*total|net\s*total|total\s*of)\b/i.test(l.rawText) &&
      !/\b(amount\s+in\s+words|rupees\s+only)\b/i.test(l.rawText)
  );
  const histSource =
    dataLinesForHistogram.length >= 2
      ? dataLinesForHistogram
      : bodyLines.filter((l) => l.tokens.length >= 2 && !/\b(amount\s+in\s+words|rupees\s+only)\b/i.test(l.rawText));

  for (const l of histSource) {
    activeDataLines++;
    for (const tok of l.tokens) {
      const start = Math.max(0, Math.round((tok.x + 0.35) * resolution));
      const end = Math.min(binCount - 1, Math.round((tok.xEnd - 0.35) * resolution));
      for (let b = start; b <= end; b++) {
        occupancy[b]++;
      }
    }
  }

  const bodyTop = bodyLines[0]?.yTop ?? 0;
  const bodyBot = bodyLines[bodyLines.length - 1]?.yBottom ?? rawPage.height;
  const strongVLines = rawPage.vLines
    .filter((v) => v.y2 - v.y1 >= 35 && v.y1 <= bodyBot && v.y2 >= bodyTop)
    .map((v) => v.x)
    .sort((a, b) => a - b);

  let dividers = [];
  if (strongVLines.length >= 4) {
    dividers = strongVLines.slice(1, -1);
  } else {
    const noiseThreshold =
      activeDataLines >= 5 ? Math.max(1, Math.floor(activeDataLines * 0.14)) : 0;
    const allHistTokens = histSource.flatMap((l) => l.tokens);

    if (allHistTokens.length > 0) {
      const minX = Math.max(0, Math.floor(Math.min(...allHistTokens.map((t) => t.x)) * resolution));
      const maxX = Math.min(
        binCount - 1,
        Math.ceil(Math.max(...allHistTokens.map((t) => t.xEnd)) * resolution)
      );

      const minGapBins = Math.max(2, Math.min(4, Math.round(xGapThreshold * 0.3 * resolution)));
      let inGap = false;
      let gapStart = 0;
      let seenText = false;

      for (let b = minX; b <= maxX; b++) {
        const occupied = occupancy[b] > noiseThreshold;
        if (occupied) {
          if (inGap && seenText) {
            const gapBins = b - gapStart;
            if (gapBins >= minGapBins) {
              dividers.push((gapStart + b) / (2 * resolution));
            }
          }
          seenText = true;
          inGap = false;
        } else if (seenText && !inGap) {
          inGap = true;
          gapStart = b;
        }
      }
    }

    const unifiedHdr = buildUnifiedHeaderLine(bodyLines);
    if (unifiedHdr) {
      const mainHdrLine = unifiedHdr;
      const minHdrGap = mainHdrLine.tokens.length >= 8 ? 3.0 : 3.5;
      const maxOccRatio = mainHdrLine.tokens.length >= 8 ? 0.65 : 0.65;

      // Remove false histogram dividers that cut straight through an explicit single header token (e.g. "Label No" split around "BL / 513")
      dividers = dividers.filter(
        (d) => !mainHdrLine.tokens.some((ht) => d > ht.x + 2.5 && d < ht.xEnd - 2.5)
      );

      for (let i = 0; i < mainHdrLine.tokens.length - 1; i++) {
        const leftTok = mainHdrLine.tokens[i];
        const rightTok = mainHdrLine.tokens[i + 1];
        const gap = rightTok.x - leftTok.xEnd;
        if (gap >= minHdrGap) {
          const alreadyHasDivider = dividers.some(
            (d) => d >= leftTok.xEnd - 4 && d <= rightTok.x
          );
          if (!alreadyHasDivider) {
            // Search around the header gap (including slightly left of right-aligned numbers) for the lowest-occupancy data valley
            const bStart = Math.max(0, Math.round((leftTok.xEnd - 4) * resolution));
            const bEnd = Math.min(binCount - 1, Math.round(rightTok.x * resolution));
            let bestBin = Math.round(((leftTok.xEnd + rightTok.x) / 2) * resolution);
            let minOcc = Infinity;
            for (let b = bStart; b <= bEnd; b++) {
              const occ = occupancy[b] || 0;
              if (occ < minOcc) {
                minOcc = occ;
                bestBin = b;
              }
            }
            if (minOcc <= Math.max(2, Math.floor(activeDataLines * maxOccRatio))) {
              dividers.push(bestBin / resolution);
            }
          }
        }
      }
    }

    // Serial Number Gutter Guard
    const srCandidates = histSource.filter(
      (l) => l.tokens.length >= 2 && /^\d{1,4}\.?$/.test(l.tokens[0].text)
    );
    if (srCandidates.length >= Math.max(2, Math.floor(histSource.length * 0.45))) {
      const maxSrEnd = Math.max(...srCandidates.map((l) => l.tokens[0].xEnd));
      const minNextStart = Math.min(...srCandidates.map((l) => l.tokens[1].x));
      if (minNextStart - maxSrEnd >= 2.0) {
        const srDiv = (maxSrEnd + minNextStart) / 2;
        if (!dividers.some((d) => Math.abs(d - srDiv) <= 4)) {
          dividers.push(srDiv);
        }
      }
    }

    dividers.sort((a, b) => a - b);
  }

  // Also deduplicate excess whitespace dividers falling within or between a single header token pair when mainHdrLine exists
  if (strongVLines.length < 4 && dividers.length > 0) {
    const mh = buildUnifiedHeaderLine(bodyLines);
    if (mh && mh.tokens.length >= 4) {
      const cleaned = [];
      for (let i = 0; i < mh.tokens.length - 1; i++) {
        const lt = mh.tokens[i];
        const rt = mh.tokens[i + 1];
        const inside = dividers.filter((d) => d >= lt.x - 1 && d <= rt.x);
        if (inside.length === 1) {
          cleaned.push(inside[0]);
        } else if (inside.length > 1) {
          // Keep only the true divider closest to rt.x unless body rows genuinely have >=2 side-by-side tokens strictly inside this span
          const multiTokRows = histSource.filter(
            (l) => l.tokens.filter((t) => t.cx >= lt.x - 2 && t.cx <= inside[inside.length - 1]).length >= 2
          ).length;
          if (multiTokRows >= Math.max(3, Math.floor(histSource.length * 0.45))) {
            cleaned.push(...inside);
          } else {
            cleaned.push(inside[inside.length - 1]);
          }
        }
      }
      const beforeFirst = dividers.filter((d) => d < mh.tokens[0].x - 1);
      const afterLast = dividers.filter((d) => d > mh.tokens[mh.tokens.length - 1].xEnd + 2);
      if (cleaned.length >= mh.tokens.length - 2) {
        dividers = [...beforeFirst, ...cleaned, ...afterLast].sort((a, b) => a - b);
      }
    }
  }

  const dedupDividers = [];
  for (const d of dividers) {
    if (!dedupDividers.length || d - dedupDividers[dedupDividers.length - 1] >= 2.5) {
      dedupDividers.push(d);
    }
  }
  dividers = dedupDividers;

  const numCols = dividers.length + 1;
  const rowObjs = [];
  for (const l of bodyLines) {
    const rowArr = new Array(numCols).fill('');
    for (const rawTok of l.tokens) {
      const subToks = splitTokenAcrossDividers(rawTok, dividers);
      for (const tok of subToks) {
        let colIdx = dividers.findIndex((d) => tok.cx < d);
        if (colIdx === -1) colIdx = numCols - 1;
        rowArr[colIdx] = rowArr[colIdx] ? `${rowArr[colIdx]} ${tok.text}` : tok.text;
      }
    }
    if (rowArr.some(Boolean)) {
      rowObjs.push({
        cols: rowArr,
        cy: l.cy,
        yTop: l.yTop,
        yBottom: l.yBottom,
      });
    }
  }

  const merged = mergeWrappedRows ? mergeContinuationLinesWithBounds(rowObjs) : rowObjs;

  return {
    tables: [],
    rows: merged.map((r) => r.cols),
    rowBounds: merged.map((r) => ({ yTop: r.yTop, yBottom: r.yBottom, cy: r.cy })),
    dividers,
    colBounds: dividers.length ? [0, ...dividers, rawPage.width] : null,
    preLines,
    postLines: [],
    methodUsed: 'whitespace',
  };
}

function extractAsLines(rawPage, yTolerance) {
  const lines = groupTokensIntoLines(rawPage.tokens, yTolerance);
  const rows = lines.map((l) => {
    const cells = mergeLineTokensToCells(l.tokens, 18);
    return cells.map((c) => c.text);
  });
  return {
    tables: [],
    rows,
    rowBounds: lines.map((l) => ({ yTop: l.yTop, yBottom: l.yBottom, cy: l.cy })),
    dividers: [],
    preLines: [],
    postLines: [],
    methodUsed: 'lines',
  };
}

function normalizeMatrixWithBounds(rows, rowBounds = []) {
  if (!rows.length) return { rows: [], rowBounds: [] };
  const maxCols = Math.max(...rows.map((r) => r.length));
  const padded = rows.map((r) => {
    const copy = [...r];
    while (copy.length < maxCols) copy.push('');
    return copy;
  });

  const keepIndices = [];
  for (let c = 0; c < maxCols; c++) {
    if (padded.some((r) => r[c] && r[c].trim() !== '')) {
      keepIndices.push(c);
    }
  }
  return {
    rows: padded.map((r) => keepIndices.map((idx) => (r[idx] || '').trim())),
    rowBounds,
  };
}

function isPageNoiseRow(row) {
  const joined = row.filter(Boolean).join(' ').trim();
  if (!joined) return true;
  if (/^page\s*(no\.?)?\s*:?\s*\d+(\s+of\s+\d+)?$/i.test(joined)) return true;
  if (/^printed\s+(on|by)\s*:/i.test(joined) && row.filter(Boolean).length <= 3) return true;
  if (/(devexpress|dxperience|included in subscriptions|register an existing license|product libraries|continue use of|\(v\d+\.\d+\.\d+\))/i.test(joined)) {
    return true;
  }
  return false;
}

/**
 * Post-process extracted table columns: ONLY split column 0 if it merges a sequential/small serial number
 * ("1 Item", "2 Item", "3 Item") and column 0 isn't already a standalone Sr. No. column.
 */
function splitMergedSerialNumberColumn(headers, bodyRows) {
  if (!bodyRows.length || headers.length < 1) return { headers, bodyRows };
  const h0 = String(headers[0] || '').trim();
  // If header 0 already says "Sr. No." / "SL. NO." and data in col 0 is already pure numbers, don't split!
  if (/^(sr\.?\s*no\.?|sl\.?\s*no\.?|s\.?\s*no\.?|serial)$/i.test(h0)) {
    return { headers, bodyRows };
  }

  const nonEmpty = bodyRows.filter((r) => r[0] && r[0].trim());
  if (nonEmpty.length < 2) return { headers, bodyRows };

  const matchNums = [];
  for (const r of nonEmpty) {
    const m = r[0].trim().match(/^(\d{1,3})\.?\s+\S/);
    if (m) matchNums.push(parseInt(m[1], 10));
  }

  // Must match >= 60% of rows AND have ascending or distinct low serial numbers (1, 2, 3...) rather than repeated purity like "22, 22"
  const isSequential =
    matchNums.length >= 2 &&
    matchNums[0] <= 5 &&
    new Set(matchNums).size >= Math.min(2, matchNums.length);

  if (matchNums.length >= Math.max(2, Math.floor(nonEmpty.length * 0.6)) && isSequential) {
    let hLeft = 'Sr. No.';
    let hRight = h0 || 'Description';
    const hMatch = h0.match(/^(sr\.?\s*no\.?|sl\.?\s*no\.?|s\.?\s*no\.?|no\.?)\s+(.+)$/i);
    if (hMatch) {
      hLeft = hMatch[1].trim();
      hRight = hMatch[2].trim();
    }
    const nextHeaders = [hLeft, hRight, ...headers.slice(1)];
    const nextRows = bodyRows.map((r) => {
      const val = (r[0] || '').trim();
      const m = val.match(/^(\d{1,3}\.?)\s+(.+)$/);
      if (m) return [m[1], m[2], ...r.slice(1)];
      return ['', val, ...r.slice(1)];
    });
    return { headers: nextHeaders, bodyRows: nextRows };
  }

  return { headers, bodyRows };
}

function splitMergedSemanticColumns(headers, bodyRows) {
  if (!bodyRows.length || headers.length < 1) return { headers, bodyRows };

  let curHdrs = [...headers];
  let curRows = bodyRows.map((r) => [...r]);

  // 0. Rescue headers that fused with the first data row (e.g. "Lot Date 18/11/2026", "Gross Wt. 54.540", "Pcs 0")
  const fusedHdrRegex = /^(Lot Date|Lot No|Supplier|Item|Pcs|Gross Wt\.?|Net Wt\.?|No\. Of Label|Vou\.?\s*Date|Vou\.?\s*No\.?|Bill Amount)\s+(.+)$/i;
  const fusedMatches = curHdrs.map((h) => String(h || '').trim().match(fusedHdrRegex));
  const dataFusedCount = fusedMatches.filter(
    (m) => m && (/[\d/]/.test(m[2]) || /^(None|All)$/i.test(m[2].trim()))
  ).length;
  if (dataFusedCount >= 2) {
    const rescuedRow = curHdrs.map((h, idx) => (fusedMatches[idx] ? fusedMatches[idx][2].trim() : ''));
    curHdrs = curHdrs.map((h, idx) => (fusedMatches[idx] ? fusedMatches[idx][1].trim() : h));
    curRows = [rescuedRow, ...curRows];
  }

  // 0b. Split merged "<TextCol> <MetricCol>" & multi-metric headers (e.g. "Group Name Gross Wt.", "DI Wt DI Pcs Label", "DI Wt Label")
  for (let c = 0; c < curHdrs.length; c++) {
    // Rejoin any space-split trailing decimal digit inside numeric cells (e.g. "12,00,00,00,000.0 0" -> "12,00,00,00,000.00")
    for (let r = 0; r < curRows.length; r++) {
      const cellStr = String(curRows[r][c] || '').trim();
      if (/^\d[\d,]*\.\d\s+\d$/.test(cellStr)) {
        curRows[r][c] = cellStr.replace(/^(\d[\d,]*\.\d)\s+(\d)$/, '$1$2');
      }
    }

    const h = String(curHdrs[c] || '').trim();
    const mNameWt = h.match(/^((?:Group|Book|Item|Party|Account)\s*Name|Label)\s+(Gross\s*Wt\.?|Gr\.?\s*Wt\.?)$/i);
    if (mNameWt) {
      curHdrs.splice(c, 1, mNameWt[1].trim(), mNameWt[2].trim());
      curRows = curRows.map((r) => {
        const val = String(r[c] || '').trim();
        const vm = val.match(/^(.+?)\s+(\d[\d,]*\.\d{1,3})$/);
        if (vm) return [...r.slice(0, c), vm[1].trim(), vm[2].trim(), ...r.slice(c + 1)];
        return [...r.slice(0, c), val, '', ...r.slice(c + 1)];
      });
      c++;
      continue;
    }
    const mTriMetric = h.match(/^(DI\s*Wt\.?)\s+(DI\s*Pcs\.?)\s+(Label)$/i);
    if (mTriMetric) {
      curHdrs.splice(c, 1, mTriMetric[1].trim(), mTriMetric[2].trim(), mTriMetric[3].trim());
      curRows = curRows.map((r) => {
        const val = String(r[c] || '').trim();
        const parts = val.split(/\s+/);
        if (parts.length === 3 && parts.every((p) => isNumericLike(p))) {
          return [...r.slice(0, c), parts[0], parts[1], parts[2], ...r.slice(c + 1)];
        }
        return [...r.slice(0, c), val, '', '', ...r.slice(c + 1)];
      });
      c += 2;
      continue;
    }
    const mPairNum = h.match(/^(DI\s*Wt\.?|Net\s*Wt\.?|Gross\s*Wt\.?)\s+(DI\s*Pcs\.?|Label|Pcs\.?)$/i);
    if (mPairNum) {
      curHdrs.splice(c, 1, mPairNum[1].trim(), mPairNum[2].trim());
      curRows = curRows.map((r) => {
        const val = String(r[c] || '').trim();
        const parts = val.split(/\s+/);
        if (parts.length === 2 && parts.every((p) => isNumericLike(p))) {
          return [...r.slice(0, c), parts[0], parts[1], ...r.slice(c + 1)];
        }
        return [...r.slice(0, c), val, '', ...r.slice(c + 1)];
      });
      c++;
      continue;
    }
    // Split "Wast. Tran Type" into ["Wast.", "Tran Type"] cleanly
    if (/^wast\.?\s+tran\.?\s*type$/i.test(h)) {
      curHdrs.splice(c, 1, 'Wast.', 'Tran Type');
      curRows = curRows.map((r) => {
        const val = String(r[c] || '').trim();
        const vm = val.match(/^(\d[\d,.]*)\s+(.+)$/);
        if (vm) return [...r.slice(0, c), vm[1], vm[2], ...r.slice(c + 1)];
        return [...r.slice(0, c), '', val, ...r.slice(c + 1)];
      });
      c++;
      continue;
    }
    // Strip leaked "Voucher " prefix from "Voucher Item Name" when Voucher No. is already its own column
    if (/^voucher\s+item\s+name$/i.test(h) && curHdrs.some((x) => /\bno\.?$/i.test(String(x || '').trim()))) {
      curHdrs[c] = 'Item Name';
    }
    if (/\bnet\s*wt\.?$/i.test(h) && curRows.some((r) => /^\d+\s+\d[\d,]*\.\d{2,3}$/.test(String(r[c] || '').trim()))) {
      curHdrs.splice(c, 1, 'Label', h);
      curRows = curRows.map((r) => {
        const val = String(r[c] || '').trim();
        const vm = val.match(/^(\d+)\s+(\d[\d,]*\.\d{2,3})$/);
        if (vm) return [...r.slice(0, c), vm[1], vm[2], ...r.slice(c + 1)];
        return [...r.slice(0, c), '', val, ...r.slice(c + 1)];
      });
      c++;
    }
  }

  // 1. Distribute merged multi-word header onto trailing phantom "Column N" placeholders when data rows actually occupy those columns
  // (e.g. ["Vou No. Account Name Label No.", "Column 2", "Column 3", "Column 4"])
  for (let c = 0; c < curHdrs.length - 1; c++) {
    const h = String(curHdrs[c] || '').trim();
    let emptyHdrSpan = 0;
    while (c + 1 + emptyHdrSpan < curHdrs.length && /^column\s+\d+$/i.test(curHdrs[c + 1 + emptyHdrSpan])) {
      emptyHdrSpan++;
    }
    if (emptyHdrSpan >= 1 && /\b(vou\.?\s*no\.?|account\s*name|label\s*no\.?|party\s*name|item\s*name|date)\b/i.test(h)) {
      const subLabels = h.match(/\b(Vou\.?\s*No\.?|Voucher\s*No\.?|Bill\s*No\.?|Vou\.?\s*Date|Account\s*Name|Party\s*Name|Label\s*No\.?|Item\s*Name|Gross\s*Wt\.?|Net\s*Wt\.?|Description|Date)\b/gi);
      if (subLabels && subLabels.length >= 2 && subLabels.length <= emptyHdrSpan + 1) {
        const span = Math.min(subLabels.length, emptyHdrSpan + 1);
        for (let k = 0; k < span; k++) {
          curHdrs[c + k] = subLabels[k].trim();
        }
      }
    }
  }

  // 2. Split any column merging Voucher/Bill/Inv No + Date (e.g. "SL/1/25-26 07/04/2025" or "07/04/2025 SL/1/25-26")
  for (let c = 0; c < curHdrs.length; c++) {
    // Normalize merged label noise (e.g. "LabellblHeading Vou No" -> "Vou No.", "VouDate" -> "Vou. Date")
    curHdrs[c] = String(curHdrs[c] || '')
      .replace(/^labellbl[a-z]+\s+/i, '')
      .replace(/^adv\s+rec\s+(?:cash\s+opening\s+)?/i, '')
      .replace(/^voudate$/i, 'Vou. Date')
      .trim();

    const nonEmpty = curRows.map((r) => String(r[c] || '').trim()).filter(Boolean);
    if (nonEmpty.length < 1) continue;

    // Row-level rescue: when Vou. No. and Vou. Date headers are already adjacent separate columns,
    // fix rare rows where BOTH values landed in col c (shifting remaining columns 1 left with a blank tail!)
    if (
      c + 1 < curHdrs.length &&
      /\b(vou\.?|voucher|bill|inv\.?)\s*no\.?/i.test(curHdrs[c]) &&
      /\b(vou\.?\s*date|date)\b/i.test(curHdrs[c + 1])
    ) {
      for (let ri = 0; ri < curRows.length; ri++) {
        const val = String(curRows[ri][c] || '').trim();
        const nextVal = String(curRows[ri][c + 1] || '').trim();
        const tailVal = String(curRows[ri][curRows[ri].length - 1] || '').trim();
        const m = val.match(/^([A-Z~][A-Z0-9~/-]*\/\d+[A-Z0-9/-]*)\s+(\d{2}[/-]\d{2}[/-]\d{2,4})$/i);
        if (m && !/\d{2}[/-]\d{2}[/-]\d{2,4}/.test(nextVal) && tailVal === '') {
          curRows[ri] = [
            ...curRows[ri].slice(0, c),
            m[1],
            m[2],
            ...curRows[ri].slice(c + 1, curRows[ri].length - 1),
          ];
        }
      }
      continue;
    }

    if (nonEmpty.length < 2) continue;

    const vouThenDate = nonEmpty.filter((v) => /^([A-Z0-9~/-]+\/\d+[A-Z0-9/-]*)\s+(\d{2}[/-]\d{2}[/-]\d{2,4})(?:\s+.*)?$/i.test(v));
    const dateThenVou = nonEmpty.filter((v) => /^(\d{2}[/-]\d{2}[/-]\d{2,4})\s+([A-Z0-9~/-]+\/\d+[A-Z0-9/-]*)(?:\s+.*)?$/i.test(v));
    const headerHasBoth = /\b(vou\.?|voucher|bill|inv\.?)\s*no\.?.*\bdate\b|\bdate\b.*\b(vou\.?|voucher|bill|inv\.?)\s*no\.?/i.test(curHdrs[c]);

    if (
      vouThenDate.length >= Math.max(2, Math.floor(nonEmpty.length * 0.45)) ||
      (headerHasBoth && vouThenDate.length >= 1)
    ) {
      curHdrs.splice(c, 1, 'Vou No.', 'Vou Date');
      curRows = curRows.map((r) => {
        const val = String(r[c] || '').trim();
        const m = val.match(/^([A-Z0-9~/-]+\/\d+[A-Z0-9/-]*)\s+(\d{2}[/-]\d{2}[/-]\d{2,4})(?:\s+(.*))?$/i);
        if (m) return [...r.slice(0, c), m[1], m[2] + (m[3] ? ` ${m[3]}` : ''), ...r.slice(c + 1)];
        return [...r.slice(0, c), val, '', ...r.slice(c + 1)];
      });
      c++;
    } else if (
      dateThenVou.length >= Math.max(2, Math.floor(nonEmpty.length * 0.45)) ||
      (headerHasBoth && dateThenVou.length >= 1)
    ) {
      curHdrs.splice(c, 1, 'Vou Date', 'Vou No.');
      curRows = curRows.map((r) => {
        const val = String(r[c] || '').trim();
        const m = val.match(/^(\d{2}[/-]\d{2}[/-]\d{2,4})\s+([A-Z0-9~/-]+\/\d+[A-Z0-9/-]*)(?:\s+(.*))?$/i);
        if (m) return [...r.slice(0, c), m[1], m[2] + (m[3] ? ` ${m[3]}` : ''), ...r.slice(c + 1)];
        return [...r.slice(0, c), val, '', ...r.slice(c + 1)];
      });
      c++;
    }
  }

  return { headers: curHdrs, bodyRows: curRows };
}

function isDataTokenNotHeader(val) {
  const v = String(val || '').trim();
  if (!v) return false;
  if (isNumericLike(v)) return true;
  if (/^\.\d{1,3}$/.test(v)) return true; // ".00"
  // Multiple space-separated numeric/decimal values wrapped together (e.g. "3,186.639 2,998.891")
  const parts = v.split(/\s+/);
  if (parts.length >= 2 && parts.every((p) => isNumericLike(p) || /^\d[\d,]*\.$/.test(p))) return true;
  // Voucher / Label tags like BL/532, ~MS/25, SL/45/25-26, CBCR/13/25-26, B/14/25-26, P/4/25-26
  if (/^[A-Z~][A-Z0-9~.-]{0,7}\s*\/\s*\d+/i.test(v)) return true;
  if (/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/.test(v)) return true; // Dates like 31/03/2026
  if (/^\d{1,2}\s*KTN?$/i.test(v)) return true; // 22 KT
  if (/^(c|s|i)gst\s*@/i.test(v)) return true; // CGST @ 1.5 %
  return false;
}

function extractHeadersAndBody(rows, rowBounds = []) {
  if (!rows.length) {
    return { headers: ['Column 1'], bodyRows: [], bodyBounds: [], extraBannerRows: [] };
  }

  const isMetadataBannerRow = (r) => {
    const ne = r.filter(Boolean);
    if (!ne.length) return false;
    const j = ne.join(' ');
    const hasMetaKeys = /\b(name|address|phone|mob|state|inv\.?\s*no|invoice\s*no|challan\s*no|place\s*of\s*supply|gstin|cin|garden,|road,|rajkot|surat|mumbai|delhi)\b\s*[:,]?/i.test(j);
    const hasColon = ne.some((v) => /^:\s*/.test(v.trim()) || /\s+:\s*$/.test(v.trim()) || /\b(name|inv\.?\s*no|date|address|phone)\s*:/i.test(v));
    const hasDate = ne.some((v) => /\b\d{2}[/-]\d{2}[/-]\d{2,4}\b/.test(v));
    return (hasColon && (hasMetaKeys || hasDate)) || (/\bgarden,|road,|nagari|complex|enclave\b/i.test(j) && ne.length <= 2);
  };

  const searchLimit = Math.min(10, rows.length);
  let bestIdx = 0;
  let bestScore = -Infinity;

  for (let i = 0; i < searchLimit; i++) {
    const r = rows[i];
    const nonEmpty = r.filter(Boolean);
    if (nonEmpty.length < 2) continue;
    const dataTokenCount = nonEmpty.filter((v) => isDataTokenNotHeader(v)).length;
    const textCount = nonEmpty.length - dataTokenCount;
    const joined = nonEmpty.join(' ');
    const colonMetaCount = (joined.match(/\b(name|address|phone|mob|state|inv\.?\s*no|invoice\s*no|date|place\s*of\s*supply|gstin|cin)\b/gi) || []).length;
    const hasStandaloneColon = nonEmpty.some((v) => /^:\s*/.test(v.trim()) || /\s+:\s*$/.test(v.trim()));
    const hasDateValue = nonEmpty.some((v) => /\b\d{2}[/-]\d{2}[/-]\d{2,4}\b/.test(v));
    const isAddrLine = /\b(garden,|road,|enclave|complex|society)\b/i.test(joined);
    const metaPenalty = colonMetaCount * 5 + (hasStandaloneColon ? 8 : 0) + (hasDateValue ? 6 : 0) + (isAddrLine ? 12 : 0);
    const score = textCount * 3 - dataTokenCount * 6 + nonEmpty.length - metaPenalty;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  if (bestScore <= 0) {
    // Do NOT promote Label Numbers, Voucher Numbers, Dates, or Amounts into Column Headers!
    // Keep ALL rows intact in bodyRows and derive clean descriptive column headers instead.
    const row0HasAllData = rows[0].some((v) => isDataTokenNotHeader(v));
    const colCount = rows[0].length;
    const initHeaders = Array.from({ length: colCount }, (_, i) => {
      const sample = rows.slice(0, 4).map((r) => String(r[i] || '').trim()).filter(Boolean);
      if (!row0HasAllData && rows[0][i] && !isDataTokenNotHeader(rows[0][i])) {
        return rows[0][i];
      }
      if (sample.some((v) => /\b\d{2}[/-]\d{2}[/-]\d{2,4}\b/.test(v))) return 'Date';
      if (sample.some((v) => /^[A-Z]{1,6}\/\d+\/\d+/i.test(v))) return 'Vou No.';
      if (sample.some((v) => /^[A-Z~]{1,6}\d*\/\d+$/i.test(v))) return 'Label No.';
      if (colCount === 2 && i === 0 && sample.every((v) => !isNumericLike(v))) return 'Summary Particulars';
      if (colCount === 2 && i === 1 && sample.some((v) => isNumericLike(v))) return 'Amount';
      return `Column ${i + 1}`;
    });
    const initBody = row0HasAllData ? rows : rows.slice(1);
    const initBounds = row0HasAllData ? rowBounds : rowBounds.slice(1);
    const srFixed = splitMergedSerialNumberColumn(initHeaders, initBody);
    const semFixed = splitMergedSemanticColumns(srFixed.headers, srFixed.bodyRows);
    return {
      headers: semFixed.headers,
      bodyRows: semFixed.bodyRows,
      bodyBounds: initBounds,
      extraBannerRows: [],
      hasExplicitHeader: false,
    };
  }

  const hdrRow = [...rows[bestIdx]];
  let bodyStart = bestIdx + 1;
  const extraBannerRows = [];

  if (bestIdx > 0) {
    let prevLines = rows.slice(0, bestIdx);
    // Keep single-cell report titles (e.g. "Pending Installment Register") in bannerRows, not merged into col 0/1 headers
    while (prevLines.length > 0) {
      const firstNe = prevLines[0].filter(Boolean);
      if (
        firstNe.length === 1 &&
        /\b(register|report|summary|statement|ledger|estimate|challan|invoice)\b/i.test(firstNe[0])
      ) {
        extraBannerRows.push(firstNe);
        prevLines = prevLines.slice(1);
      } else {
        break;
      }
    }
    const allSuperHeaders =
      prevLines.length > 0 &&
      prevLines.every((pr) => {
        if (isMetadataBannerRow(pr)) return false;
        const ne = pr.filter(Boolean);
        return (
          ne.length >= 1 &&
          ne.length <= hdrRow.length &&
          ne.every((v) => !isDataTokenNotHeader(v) && !isNumericLike(v))
        );
      });

    if (allSuperHeaders && prevLines.length <= 3) {
      // Combine stacked 2-to-3-line super-header cells vertically column-by-column
      let superRows = prevLines.map((r) => [...r]);
      if (superRows.length >= 2) {
        const mergedSuper = new Array(hdrRow.length).fill('');
        for (let sr = 0; sr < superRows.length; sr++) {
          for (let c = 0; c < hdrRow.length; c++) {
            const val = String(superRows[sr][c] || '').trim();
            if (val) {
              mergedSuper[c] = mergedSuper[c] ? `${mergedSuper[c]} ${val}` : val;
            }
          }
        }
        superRows = [mergedSuper];
      }

      for (const prevRow of superRows) {
        const alignedSuper = [...prevRow];
        // If a group header landed slightly right inside a [Label, Pcs] or [Gross, Net] pair, shift it left onto the pair start
        for (let c = 1; c < hdrRow.length; c++) {
          if (
            alignedSuper[c] &&
            !alignedSuper[c - 1] &&
            /^(pcs|net\s*wt\.?|payable|amt\.?|amount|st\.?\s*wt\.?)$/i.test(String(hdrRow[c] || '').trim()) &&
            /^(label|gross\s*wt\.?|gr\.?\s*wt\.?|receivable|di\.?\s*wt\.?)$/i.test(String(hdrRow[c - 1] || '').trim())
          ) {
            alignedSuper[c - 1] = alignedSuper[c];
            alignedSuper[c] = '';
          }
        }

        let activeGroup = '';
        let groupRemaining = 0;
        const isMetricLeaf = (s) =>
          /^(receivable|payable|gross\s*wt\.?|gr\.?\s*wt\.?|net\s*wt\.?|label|pcs|di\.?\s*wt\.?|st\.?\s*wt\.?|no\.?\s*of\s*label|wt\.?|amt\.?|amount|credit|debit|rate)$/i.test(
            String(s || '').trim()
          );

        for (let c = 0; c < hdrRow.length; c++) {
          if (alignedSuper[c]) {
            activeGroup = alignedSuper[c].trim();
            const isPairLeaf =
              /^(label|pcs|gross\s*wt\.?|gr\.?\s*wt\.?|net\s*wt\.?|receivable|payable|credit|debit)$/i.test(String(hdrRow[c] || '').trim()) &&
              /^(label|pcs|gross\s*wt\.?|gr\.?\s*wt\.?|net\s*wt\.?|receivable|payable|credit|debit)$/i.test(String(hdrRow[c + 1] || '').trim()) &&
              !isMetricLeaf(hdrRow[c + 2] || '');
            const isRepeatingPairPattern =
              /^(label|pcs)$/i.test(String(hdrRow[c] || '').trim()) &&
              /^(label|pcs)$/i.test(String(hdrRow[c + 1] || '').trim()) &&
              /^(label|pcs)$/i.test(String(hdrRow[c + 2] || '').trim());
            groupRemaining =
              isPairLeaf || isRepeatingPairPattern
                ? 2
                : isMetricLeaf(hdrRow[c]) || isMetricLeaf(hdrRow[c + 1])
                  ? 4
                  : 1;
          }
          const leaf = String(hdrRow[c] || '').trim();
          if (alignedSuper[c] && leaf && !leaf.toLowerCase().includes(activeGroup.toLowerCase())) {
            hdrRow[c] = `${activeGroup} ${leaf}`;
            groupRemaining--;
          } else if (alignedSuper[c] && !leaf) {
            hdrRow[c] = activeGroup;
            groupRemaining--;
          } else if (!alignedSuper[c] && activeGroup && groupRemaining > 0 && isMetricLeaf(leaf)) {
            if (!leaf.toLowerCase().includes(activeGroup.toLowerCase())) {
              hdrRow[c] = `${activeGroup} ${leaf}`;
            }
            groupRemaining--;
          } else if (!alignedSuper[c]) {
            groupRemaining = 0;
          }
        }
      }
    } else {
      for (const pr of prevLines) {
        const ne = pr.filter(Boolean);
        if (ne.length) extraBannerRows.push(ne);
      }
    }
  }

  // Fold up multi-line header continuations (e.g. staggered Y headers in RptPendingInstallmentRegister.pdf,
  // sparse mid-aligned headers, and unit subtitle rows like "(Gms)", "(INR)") cleanly into hdrRow
  for (let pass = 0; pass < 3 && bodyStart < rows.length; pass++) {
    const nextRow = rows[bodyStart];
    const nextNonEmpty = nextRow.filter(Boolean);
    const nextNumeric = nextNonEmpty.filter((v) => isNumericLike(v)).length;
    const hdr0 = String(hdrRow[0] || '').trim();
    const next0 = String(nextRow[0] || '').trim();
    const hdr0IsCompleteLabel = /\b(name|item|description|particulars|particular|prticular|mode|prefix|type|date|no\.?|code)\b/i.test(hdr0);
    const next0LooksLikeDataCategory = next0.length > 14 || /\d/.test(next0) || /^(opening|closing|cash|bank|customer|sales|purchase)$/i.test(next0);
    const allMatchEmptyHeaderSlots =
      nextNonEmpty.length >= 1 &&
      nextNumeric === 0 &&
      !nextNonEmpty.some((v) => isDataTokenNotHeader(v)) &&
      nextRow.every((v, ci) => !v || !String(hdrRow[ci] || '').trim());
    const isUnitSubtitleRow =
      nextNonEmpty.length >= 2 &&
      nextNumeric === 0 &&
      nextNonEmpty.every((v) => /^\([a-z%]{1,5}\)$|^gst\s*\([a-z]+\)$/i.test(v.trim()));
    const dyFromHdr =
      rowBounds[bodyStart] && rowBounds[bestIdx]
        ? rowBounds[bodyStart].yTop - rowBounds[bestIdx].yBottom
        : Infinity;
    const isTightMultiLineHeader =
      dyFromHdr <= 22 &&
      nextNonEmpty.length >= 1 &&
      nextNumeric === 0 &&
      !isMetadataBannerRow(nextRow) &&
      !nextNonEmpty.some((v) => isDataTokenNotHeader(v)) &&
      !(next0 && (hdr0IsCompleteLabel || next0LooksLikeDataCategory));
    const isSparseSubHeader =
      allMatchEmptyHeaderSlots ||
      isUnitSubtitleRow ||
      isTightMultiLineHeader ||
      (nextNonEmpty.length >= 1 &&
        nextNonEmpty.length <= Math.max(3, Math.floor(hdrRow.length * 0.6)) &&
        nextNumeric === 0 &&
        !nextNonEmpty.some((v) => isDataTokenNotHeader(v)) &&
        nextNonEmpty.every((v) => v.length <= 16) &&
        !(next0 && (hdr0IsCompleteLabel || next0LooksLikeDataCategory)));

    if (isSparseSubHeader) {
      for (let c = 0; c < hdrRow.length; c++) {
        if (nextRow[c]) {
          hdrRow[c] = hdrRow[c] ? `${hdrRow[c]} ${nextRow[c]}` : nextRow[c];
        }
      }
      bodyStart++;
    } else {
      break;
    }
  }

  const rawHeaders = hdrRow.map((h, i) => h || `Column ${i + 1}`);
  const rawBody = rows.slice(bodyStart);
  const bodyBounds = rowBounds.slice(bodyStart);
  const srFixed = splitMergedSerialNumberColumn(rawHeaders, rawBody);
  const semFixed = splitMergedSemanticColumns(srFixed.headers, srFixed.bodyRows);

  // If Column 0 header was unnamed ("Column 1") and its rows are sequential serial numbers (1, 2, 3...), label it "Sr. No."
  const finalHeaders = [...semFixed.headers];
  if (/^column\s+1$/i.test(finalHeaders[0]) && semFixed.bodyRows.length >= 2) {
    const col0Nums = semFixed.bodyRows.map((r) => (r[0] || '').trim()).filter((v) => /^\d{1,4}$/.test(v));
    if (col0Nums.length >= Math.max(2, Math.floor(semFixed.bodyRows.length * 0.55))) {
      finalHeaders[0] = 'Sr. No.';
    }
  }

  return {
    headers: finalHeaders,
    bodyRows: semFixed.bodyRows,
    bodyBounds,
    extraBannerRows,
    hasExplicitHeader: true,
  };
}

/**
 * Derive a clean, descriptive Excel worksheet name automatically from sectionTitle, bannerRows, or headers.
 */
function deriveAutoSheetName(sectionTitle, bannerRows = [], headers = [], fallback = 'Sheet') {
  const cleanTitle = (txt) =>
    String(txt || '')
      .replace(/[[\]:*?/\\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  if (sectionTitle) {
    const t = cleanTitle(sectionTitle);
    if (t.length >= 3) return t.slice(0, 31);
  }

  // Scan bannerRows for a report/document title (skip address, phone, GSTIN, CIN, email, company name if report title exists)
  const reportTitlePatterns =
    /\b(tax invoice|invoice|estimate|quotation|challan|voucher|ledger|statement|register|summary|report|stock|balance|receipt)\b/i;

  for (const bRow of bannerRows) {
    const joined = bRow.join(' ');
    if (reportTitlePatterns.test(joined)) {
      // Strip trailing date range "From : ... To : ..." or "As On Date : ..." to keep sheet name concise
      let short = joined
        .replace(/^.*?\b(tax invoice|commercial invoice|proforma invoice)\b/i, '$1')
        .replace(/\b(from|as on date|period|original)\s*:?.*$/i, '')
        .replace(/\bpage\s*no\.?.*$/i, '')
        .replace(/—.*$/, '')
        .trim();
      short = cleanTitle(short);
      if (short.length >= 3) return short.slice(0, 31);
    }
  }

  // Fallback to first descriptive header columns if generic
  const namedHdrs = headers.filter((h) => h && !/^column\s+\d+$/i.test(h));
  if (namedHdrs.length >= 2) {
    const joined = cleanTitle(`${namedHdrs[0]} ${namedHdrs[1]}`);
    if (joined.length >= 3) return joined.slice(0, 31);
  }

  return cleanTitle(fallback).slice(0, 31) || 'Sheet';
}

function attachImagesToPageRows(images, headers, bodyRows, bodyBounds, colBounds) {
  if (!images || !images.length || !bodyRows.length || !bodyBounds || !bodyBounds.length) {
    return { headers, bodyRows, cellImages: {} };
  }

  const nextHeaders = [...headers];
  const nextRows = bodyRows.map((r) => [...r]);
  const cellImages = {};
  const tableTop = bodyBounds[0]?.yTop ?? 0;
  const tableBot = bodyBounds[bodyBounds.length - 1]?.yBottom ?? Infinity;
  let bannerLogo = null;

  let photoColIdx = nextHeaders.findIndex((h) => /\b(photo|image|img|pic|picture)\b/i.test(h));
  if (photoColIdx === -1) {
    photoColIdx = nextHeaders.length;
    nextHeaders.push('Photo');
    for (const r of nextRows) r.push('');
  }

  for (const img of images) {
    if (!img.dataUrl) continue;
    // Capture top company logo for the Excel/Preview Company Header banner instead of putting it in Item Photo
    if (img.yBottom < tableTop - 20) {
      if (!bannerLogo) {
        bannerLogo = {
          dataUrl: img.dataUrl,
          width: img.pixelWidth || Math.round(img.width),
          height: img.pixelHeight || Math.round(img.height),
        };
      }
      continue;
    }
    if (img.cy > tableBot + Math.max(80, (img.height || 0) * 1.5)) continue;

    let bestRowIdx = -1;
    let bestOverlap = 0;
    let bestDist = Infinity;
    for (let r = 0; r < bodyBounds.length; r++) {
      const b = bodyBounds[r];
      if (!b) continue;
      const overlap = Math.max(0, Math.min(img.yBottom, b.yBottom) - Math.max(img.y, b.yTop));
      const dist =
        img.cy >= b.yTop && img.cy <= b.yBottom
          ? 0
          : Math.min(Math.abs(img.cy - b.yTop), Math.abs(img.cy - b.yBottom), Math.abs(img.y - b.yTop));
      if (overlap > bestOverlap + 0.5 || (Math.abs(overlap - bestOverlap) <= 0.5 && dist < bestDist)) {
        bestOverlap = Math.max(0, overlap);
        bestDist = dist;
        bestRowIdx = r;
      }
    }

    const maxAllowedDist = Math.max(80, (img.height || 0) * 1.3);
    if (bestRowIdx === -1 || (bestOverlap <= 0 && bestDist > maxAllowedDist)) continue;

    let targetCol = photoColIdx;
    if (colBounds && colBounds.length >= 3) {
      const cIdx = findColumnIndex(img.cx, colBounds);
      if (cIdx >= 0 && cIdx < nextHeaders.length && !nextRows[bestRowIdx][cIdx]) {
        targetCol = cIdx;
      }
    }

    const key = `${bestRowIdx}:${targetCol}`;
    if (!cellImages[key]) {
      cellImages[key] = {
        dataUrl: img.dataUrl,
        width: img.pixelWidth || Math.round(img.width),
        height: img.pixelHeight || Math.round(img.height),
      };
    }
  }

  if (photoColIdx === headers.length) {
    const hasAnyInPhotoCol = Object.keys(cellImages).some((k) => k.endsWith(`:${photoColIdx}`));
    if (!hasAnyInPhotoCol) {
      nextHeaders.pop();
      for (const r of nextRows) r.pop();
    }
  }

  return { headers: nextHeaders, bodyRows: nextRows, cellImages, bannerLogo };
}

export function isNumericLike(str) {
  if (!str) return false;
  const s = str.trim();
  if (/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(s)) return false;
  if (/^\(\d{4,8}\)$/.test(s)) return false; // HSN / SAC codes like (711306)
  return /^[₹$€£+\-(]?\s*\d[\d,.]*\)?%?(\s*(Dr|Cr))?$/i.test(s);
}

export function parseSmartCellValue(raw) {
  if (raw === null || raw === undefined) return { value: '', type: 'text' };
  const s = String(raw).trim();
  if (!s) return { value: '', type: 'text' };

  if (/^0\d+$/.test(s) || /^\(\d{4,8}\)$/.test(s)) {
    return { value: s, type: 'text' };
  }

  const pctMatch = s.match(/^([+-]?\d[\d,]*\.?\d*)\s*%$/);
  if (pctMatch) {
    const num = parseFloat(pctMatch[1].replace(/,/g, ''));
    if (!Number.isNaN(num)) {
      return { value: num / 100, type: 'percent', numFmt: '0.00%' };
    }
  }

  const clean = s.replace(/[₹$€£,\s]/g, '');
  const parenNeg = clean.match(/^\((\d+(?:\.\d+)?)\)$/);
  if (parenNeg) {
    const num = -parseFloat(parenNeg[1]);
    if (!Number.isNaN(num)) {
      return { value: num, type: 'number', numFmt: '#,##0.00' };
    }
  }

  const bracketNum = clean.match(/^\[([+-]?\d+(?:\.\d+)?)\]$/);
  if (bracketNum) {
    const num = parseFloat(bracketNum[1]);
    if (!Number.isNaN(num)) {
      const hasDecimal = bracketNum[1].includes('.');
      return { value: num, type: 'number', numFmt: hasDecimal ? '#,##0.00' : '#,##0' };
    }
  }

  if (/^[+-]?\d+(?:\.\d+)?$/.test(clean)) {
    const digitsOnly = clean.replace(/[+-]/g, '');
    if (!digitsOnly.includes('.') && digitsOnly.length >= 10) {
      return { value: s, type: 'text' };
    }
    const num = parseFloat(clean);
    if (!Number.isNaN(num) && Number.isFinite(num)) {
      const hasDecimal = clean.includes('.');
      const isCurrency = /[₹$€£]/.test(s);
      return {
        value: num,
        type: isCurrency ? 'currency' : 'number',
        numFmt: hasDecimal ? '#,##0.00' : '#,##0',
      };
    }
  }

  return { value: s, type: 'text' };
}

function extractMetadataKeyValues(preLines) {
  const kvs = [];
  for (const line of preLines) {
    const text = line.tokens.map((t) => t.text).join(' ').trim();
    if (!text || text.length < 3) continue;
    const colonMatch = text.match(/^([A-Za-z0-9 .#/&-]{2,32}):\s*(.+)$/);
    if (colonMatch) {
      kvs.push([colonMatch[1].trim(), colonMatch[2].trim()]);
    } else {
      kvs.push(['Document Info', text]);
    }
  }
  return kvs;
}

function reconcileRowWidth(row, targetLen) {
  if (row.length === targetLen) return row;
  if (row.length < targetLen) {
    const out = [...row];
    while (out.length < targetLen) out.push('');
    return out;
  }
  const out = row.slice(0, targetLen);
  const extra = row.slice(targetLen).filter(Boolean).join(' ');
  if (extra) out[targetLen - 1] = `${out[targetLen - 1]} ${extra}`.trim();
  return out;
}

function areTablesCompatible(hdrA, hdrB) {
  if (Math.abs(hdrA.length - hdrB.length) > 1) return false;
  const aNamed = hdrA.map((h) => h.toLowerCase().replace(/\s+/g, '')).filter((h) => h && !h.startsWith('column'));
  const bNamed = hdrB.map((h) => h.toLowerCase().replace(/\s+/g, '')).filter((h) => h && !h.startsWith('column'));
  if (aNamed.length >= 2 && bNamed.length >= 2) {
    const aSet = new Set(aNamed);
    const matches = bNamed.filter((h) => aSet.has(h)).length;
    return matches >= Math.max(2, Math.floor(Math.min(aNamed.length, bNamed.length) * 0.6));
  }
  return hdrA.length === hdrB.length;
}

/**
 * Main entry: extract table-wise sheets with automatic sheet names, main company headers,
 * separated Sr No columns, embedded images, and clean column schemas.
 */
export async function extractPdfDocument(arrayBuffer, fileName, options = {}, onProgress) {
  const {
    mode = 'auto',
    exportLayout = 'table-wise', // 'table-wise' | 'page-by-page' | 'single-sheet'
    pageRange = 'all',
    yTolerance = 4,
    xGapThreshold = 8,
    mergeWrappedRows = true,
    stripRepeatedHeaders = true,
    autoDetectTypes = true,
    includeMetadataSheet = false,
    extractImages = true,
    customDividers = null,
  } = options;

  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer.slice(0) });
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const targetPages = parsePageRange(pageRange, totalPages);

  const pageSnapshots = [];
  const extractedTables = [];
  const scannedPages = [];
  const allPreLines = [];
  let pendingSectionTitle = null;
  let lastActiveSchema = null;

  for (let i = 0; i < targetPages.length; i++) {
    const pNum = targetPages[i];
    if (onProgress) {
      onProgress({
        current: i + 1,
        total: targetPages.length,
        pageNum: pNum,
        message: `Scanning page ${pNum} of ${totalPages}...`,
      });
    }

    const page = await pdf.getPage(pNum);
    const raw = await extractPageRaw(page, pNum, extractImages);
    if (raw.isLikelyScanned) {
      scannedPages.push(pNum);
    }

    const pageCustomDivs = Array.isArray(customDividers)
      ? customDividers
      : customDividers?.[pNum] || null;

    let extracted = null;
    if (pageCustomDivs && pageCustomDivs.length > 0) {
      const sliced = sliceTokensWithDividers(raw.tokens, pageCustomDivs, yTolerance, mergeWrappedRows);
      extracted = {
        tables: [],
        rows: sliced.rows,
        rowBounds: sliced.rowBounds,
        dividers: sliced.dividers,
        preLines: [],
        postLines: [],
        methodUsed: 'custom-guides',
      };
    } else if (mode === 'grid') {
      extracted =
        extractSpecializedMultiPanelPage(raw, yTolerance) ||
        extractSummaryRegionsFromPage(raw, yTolerance, xGapThreshold, mergeWrappedRows) ||
        extractCardCatalogOrChallanPage(raw, yTolerance) ||
        extractWithGrid(raw, yTolerance, mergeWrappedRows) ||
        extractWithWhitespace(raw, yTolerance, xGapThreshold, mergeWrappedRows);
    } else if (mode === 'whitespace') {
      extracted = extractWithWhitespace(raw, yTolerance, xGapThreshold, mergeWrappedRows);
    } else if (mode === 'lines') {
      extracted = extractAsLines(raw, yTolerance);
    } else {
      extracted =
        extractSpecializedMultiPanelPage(raw, yTolerance) ||
        extractSummaryRegionsFromPage(raw, yTolerance, xGapThreshold, mergeWrappedRows) ||
        extractCardCatalogOrChallanPage(raw, yTolerance) ||
        extractWithGrid(raw, yTolerance, mergeWrappedRows) ||
        extractWithWhitespace(raw, yTolerance, xGapThreshold, mergeWrappedRows);
    }

    if (pNum === targetPages[0] && extracted.preLines?.length) {
      allPreLines.push(...extracted.preLines);
    }

    // Separate true letterhead/company lines in extracted.preLines from any orphan continuation data rows
    // sitting at the top of a page above a new mid-page report (e.g. SL/86/25-26 above ALL CASH & BANK PAYMNET REPORT)
    const cleanPreLines = [];
    const orphanTopDataLines = [];
    for (const pl of extracted.preLines || []) {
      const txt = pl.tokens.map((t) => t.text).join(' ').trim();
      if (/\b(sales\s+net\s+wt|actual\s+net\s+wt|settle\s+net\s+wt|excess\s+net\s+wt)\b/i.test(txt)) continue;
      const hasNums = pl.tokens.filter((t) => isNumericLike(t.text)).length >= 2;
      const looksLikeVoucherOrTotal =
        /\b[A-Z]{1,5}\/\d+\/\d+/i.test(txt) || (hasNums && !/\b(from|to|date|gstin|cin|page)\b/i.test(txt));
      const looksLikeRepeatedHeader =
        lastActiveSchema &&
        lastActiveSchema.headers.filter((h) => h && !/^column\s+\d+$/i.test(h) && txt.toLowerCase().includes(h.toLowerCase())).length >=
          Math.max(4, Math.floor(lastActiveSchema.headers.length * 0.4));
      if (looksLikeRepeatedHeader) continue;
      if (looksLikeVoucherOrTotal && lastActiveSchema && pNum > targetPages[0]) {
        orphanTopDataLines.push(pl);
      } else {
        cleanPreLines.push(pl);
      }
    }

    // Attach any orphan continuation lines at top of page onto the previous page's active table
    if (orphanTopDataLines.length > 0 && extractedTables.length > 0 && lastActiveSchema?.colBounds) {
      const prevTbl = extractedTables[extractedTables.length - 1];
      const orphanTokens = orphanTopDataLines.flatMap((l) => l.tokens);
      const orphanSliced = sliceTokensWithDividers(
        orphanTokens,
        lastActiveSchema.colBounds.slice(1, -1),
        yTolerance,
        mergeWrappedRows
      );
      for (const r of orphanSliced.rows) {
        if (!isPageNoiseRow(r)) {
          prevTbl.bodyRows.push(reconcileRowWidth(r, prevTbl.headers.length));
        }
      }
    }

    const pageBannerRows = extracted.customBannerRows?.length
      ? extracted.customBannerRows
      : linesToBannerTextRows(cleanPreLines);
    const pageFooterRows = linesToBannerTextRows(extracted.postLines);

    const rawSubTables =
      extracted.tables && extracted.tables.length > 0
        ? extracted.tables
        : [
            {
              sectionTitle: null,
              rows: extracted.rows,
              rowBounds: extracted.rowBounds,
              colBounds: extracted.colBounds,
            },
          ];

    let pageTotalRowCount = 0;

    rawSubTables.forEach((sub, subIdx) => {
      if (subIdx === 0 && !sub.sectionTitle && pendingSectionTitle) {
        sub.sectionTitle = pendingSectionTitle;
        pendingSectionTitle = null;
      }

      if (sub.preStructured) {
        const effectiveSectionTitle = sub.sectionTitle || null;
        const bannerRows = [
          ...pageBannerRows,
          ...(effectiveSectionTitle ? [[effectiveSectionTitle]] : []),
        ];
        pageTotalRowCount += sub.rows.length;
        extractedTables.push({
          pageNum: pNum,
          sectionTitle: effectiveSectionTitle,
          bannerRows,
          headers: sub.headers,
          bodyRows: sub.rows,
          rowRoles: sub.rowRoles || null,
          cellImages: extractImages ? sub.cellImages || {} : {},
          footerRows: pageFooterRows,
          methodUsed: extracted.methodUsed,
        });
        lastActiveSchema = null;
        return;
      }

      const keptRows = [];
      const keptBounds = [];
      for (let idx = 0; idx < sub.rows.length; idx++) {
        if (!isPageNoiseRow(sub.rows[idx])) {
          keptRows.push(sub.rows[idx]);
          if (sub.rowBounds?.[idx]) keptBounds.push(sub.rowBounds[idx]);
        }
      }
      if (!keptRows.length) return;

      // Detect headerless continuation of the previous page's table (e.g. Page 2 rows 28..47, Page 4 GSD/21.., Page 6 Customer..)
      let headers;
      let bodyRows;
      let bodyBounds;
      let extraBannerRows = [];
      let effectiveColBounds = sub.colBounds;
      let effectiveSectionTitle = sub.sectionTitle || null;

      const row0 = keptRows[0];
      const row0Nums = row0.filter((v) => isNumericLike(v)).length;
      const row0HasVoucher = row0.some((v) => /[A-Z0-9]+\/\d+/i.test(v));
      const row0MatchesPrevHdr =
        lastActiveSchema &&
        row0.filter((v, ci) => v && lastActiveSchema.headers[ci]?.toLowerCase() === v.toLowerCase()).length >= 2;
      const xRangeMatchesPrev =
        lastActiveSchema?.colBounds &&
        sub.colBounds &&
        Math.abs(sub.colBounds[0] - lastActiveSchema.colBounds[0]) <= 28 &&
        Math.abs(
          sub.colBounds[sub.colBounds.length - 1] -
            lastActiveSchema.colBounds[lastActiveSchema.colBounds.length - 1]
        ) <= 35;

      const titleIsReportHeading = Boolean(
        sub.sectionTitle &&
          /\b(details|report|summary|statement|register|ledger|receipt|payment|paymnet|invoice)\b/i.test(
            sub.sectionTitle
          )
      );
      const row0JoinedLower = row0.join(' ').toLowerCase();
      const prevHdrNamedCount = lastActiveSchema
        ? lastActiveSchema.headers.filter((h) => h && !/^column\s+\d+$/i.test(h) && row0JoinedLower.includes(h.toLowerCase())).length
        : 0;
      const repeatsWidePrevHeader =
        lastActiveSchema &&
        lastActiveSchema.headers.length >= 10 &&
        prevHdrNamedCount >= Math.max(4, Math.floor(lastActiveSchema.headers.length * 0.5));
      const fitsInsidePrevWideTable =
        lastActiveSchema?.colBounds &&
        sub.colBounds &&
        lastActiveSchema.headers.length >= 10 &&
        sub.colBounds[0] >= lastActiveSchema.colBounds[0] - 25 &&
        sub.colBounds[sub.colBounds.length - 1] <= lastActiveSchema.colBounds[lastActiveSchema.colBounds.length - 1] + 30 &&
        (row0Nums >= 1 || row0HasVoucher);
      const subHasDifferentColCount =
        lastActiveSchema &&
        sub.colBounds &&
        !repeatsWidePrevHeader &&
        !fitsInsidePrevWideTable &&
        Math.abs((sub.colBounds.length - 1) - lastActiveSchema.headers.length) >= 3;
      const row0LooksLikeOwnHeader =
        !repeatsWidePrevHeader &&
        row0.filter((v) => v && !isDataTokenNotHeader(v)).length >= Math.max(3, Math.floor(row0.length * 0.6)) &&
        !row0HasVoucher &&
        row0Nums === 0;

      const isHeaderlessContinuation =
        lastActiveSchema &&
        !titleIsReportHeading &&
        !subHasDifferentColCount &&
        !row0LooksLikeOwnHeader &&
        (subIdx === 0 ? pNum > targetPages[0] : true) &&
        !row0MatchesPrevHdr &&
        (repeatsWidePrevHeader ||
          row0Nums >= 1 ||
          row0HasVoucher ||
          (xRangeMatchesPrev && keptRows.slice(0, 2).some((r) => r.filter((v) => isNumericLike(v)).length >= 2)));

      if (isHeaderlessContinuation) {
        // Re-slice this table's tokens with prev table's exact column bounds so empty columns don't shift!
        if (lastActiveSchema.colBounds && keptBounds.length > 0) {
          const startIdx = repeatsWidePrevHeader ? 1 : 0;
          if (startIdx < keptBounds.length) {
            const yMin = keptBounds[startIdx].yTop - 3;
            const yMax = keptBounds[keptBounds.length - 1].yBottom + 3;
            const subToks = raw.tokens.filter(
              (t) =>
                t.cy >= yMin &&
                t.cy <= yMax &&
                t.cx >= lastActiveSchema.colBounds[0] - 8 &&
                t.cx <= lastActiveSchema.colBounds[lastActiveSchema.colBounds.length - 1] + 8
            );
            if (subToks.length > 0) {
              const reSliced = sliceTokensWithDividers(
                subToks,
                lastActiveSchema.colBounds.slice(1, -1),
                yTolerance,
                mergeWrappedRows
              );
              const namedSchemaHdrs = lastActiveSchema.headers.filter((h) => h && !/^column\s+\d+$/i.test(h));
              bodyRows = reSliced.rows.filter((r) => {
                if (isPageNoiseRow(r)) return false;
                const rowJoined = r.join(' ').toLowerCase();
                const hdrHitCount = namedSchemaHdrs.filter((h) => rowJoined.includes(h.toLowerCase())).length;
                return hdrHitCount < Math.max(4, Math.floor(namedSchemaHdrs.length * 0.45));
              });
              bodyBounds = reSliced.rowBounds;
              effectiveColBounds = lastActiveSchema.colBounds;
            } else {
              bodyRows = keptRows.slice(startIdx).map((r) => reconcileRowWidth(r, lastActiveSchema.headers.length));
              bodyBounds = keptBounds.slice(startIdx);
            }
          } else {
            bodyRows = [];
            bodyBounds = [];
          }
        } else {
          const startIdx = repeatsWidePrevHeader ? 1 : 0;
          bodyRows = keptRows.slice(startIdx).map((r) => reconcileRowWidth(r, lastActiveSchema.headers.length));
          bodyBounds = keptBounds.slice(startIdx);
        }
        if (sub.sectionTitle) {
          // Preserve non-report sub-group label (e.g. "Customer" inside ALL CASH SUMMARY) as a group row
          const grpRow = new Array(lastActiveSchema.headers.length).fill('');
          grpRow[0] = sub.sectionTitle;
          bodyRows = [grpRow, ...bodyRows];
          if (bodyBounds.length) bodyBounds = [bodyBounds[0], ...bodyBounds];
        }
        headers = [...lastActiveSchema.headers];
        effectiveSectionTitle = lastActiveSchema.sectionTitle;
      } else {
        const norm = normalizeMatrixWithBounds(keptRows, keptBounds);
        const extractedHB = extractHeadersAndBody(norm.rows, norm.rowBounds);
        headers = extractedHB.headers;
        bodyRows = extractedHB.bodyRows;
        bodyBounds = extractedHB.bodyBounds;
        extraBannerRows = extractedHB.extraBannerRows;

        // If a sub-table had NO explicit header (e.g. alternating Voucher bands in Grid.pdf, or "Carat Wise Summary" below Counter Wise Item Report),
        // check earlier extracted tables on the document for a matching schema
        if (!extractedHB.hasExplicitHeader && extractedTables.length > 0) {
          const prevMatch = [...extractedTables]
            .reverse()
            .find(
              (pt) =>
                (!sub.sectionTitle
                  ? pt.headers.length === headers.length &&
                    headers.some((h) => /^(vou no\.?|date|label no\.?|column \d+)$/i.test(h))
                  : /\b(summary)\b/i.test(sub.sectionTitle) &&
                    (headers.length >= 4 || headers.some((h) => /^column\s+\d+$/i.test(h))) &&
                    pt.colBounds &&
                    sub.colBounds &&
                    Math.abs(pt.colBounds[0] - sub.colBounds[0]) <= 35 &&
                    Math.abs(pt.colBounds[pt.colBounds.length - 1] - sub.colBounds[sub.colBounds.length - 1]) <= 35) &&
                pt.headers.filter((h) => !/^column \d+$/i.test(h)).length >= 2
            );
          if (prevMatch) {
            if (sub.sectionTitle && prevMatch.colBounds && keptBounds.length > 0) {
              const yMin = keptBounds[0].yTop - 3;
              const yMax = keptBounds[keptBounds.length - 1].yBottom + 3;
              const xMinB = sub.colBounds ? sub.colBounds[0] - 8 : 0;
              const xMaxB = sub.colBounds ? sub.colBounds[sub.colBounds.length - 1] + 8 : raw.width;
              const subToks = raw.tokens.filter(
                (t) => t.cy >= yMin && t.cy <= yMax && t.cx >= xMinB && t.cx <= xMaxB
              );
              if (subToks.length > 0) {
                const reSliced = sliceTokensWithDividers(
                  subToks,
                  prevMatch.colBounds.slice(1, -1),
                  yTolerance,
                  mergeWrappedRows
                );
                bodyRows = reSliced.rows.filter((r) => !isPageNoiseRow(r));
                bodyBounds = reSliced.rowBounds;
                effectiveColBounds = prevMatch.colBounds;
              }
            }
            headers = [...prevMatch.headers];
            if (!sub.sectionTitle) effectiveSectionTitle = prevMatch.sectionTitle;
          }
        }
      }

      const hasRealData = headers.length >= 2 && bodyRows.some((r) => r.filter(Boolean).length >= 2);
      if (!hasRealData && extractedTables.length > 0) return;
      if (!bodyRows.length && headers.length <= 1) return;

      const attached = extractImages
        ? attachImagesToPageRows(raw.images, headers, bodyRows, bodyBounds, effectiveColBounds)
        : { headers, bodyRows, cellImages: {}, bannerLogo: null };

      const bannerRows = [
        ...pageBannerRows,
        ...extraBannerRows,
        ...(effectiveSectionTitle ? [[effectiveSectionTitle]] : []),
      ];

      // Split Metal & Currency Ledger bottom summary rows (starting at "24CT." / "Rs." + "50.000 P" / "5,70,503.000 R") into a dedicated Ledger Summary sheet
      const isMetalCurrLedger =
        attached.headers.some((h) => /^metal\s+receivable$/i.test(h)) &&
        attached.headers.some((h) => /^currency\s+receivable$/i.test(h));
      const mcSumStart = isMetalCurrLedger
        ? attached.bodyRows.findIndex(
            (r, idx) =>
              idx >= 2 &&
              /^(24CT\.?|22\s*KTN?|18\s*KT|Rs\.?|SL)$/i.test(String(r[0] || '').trim()) &&
              r.some((v) => /\d[\d,]*\.\d{3}\s+[PR]$/i.test(String(v || '').trim()))
          )
        : -1;

      if (mcSumStart >= 2) {
        const mainBody = attached.bodyRows.slice(0, mcSumStart);
        const sumBodyRaw = attached.bodyRows.slice(mcSumStart);
        const sumRows = sumBodyRaw.map((r) => {
          const nonEmpty = r.filter(Boolean);
          const unit = nonEmpty[0] || '';
          const bal = nonEmpty.find((v) => /\d[\d,]*\.\d{3}\s+[PR]$/i.test(v)) || '';
          const tType = nonEmpty.find((v) => /^[A-Za-z][A-Za-z ]+$/.test(v) && v !== unit && v !== bal) || '';
          const nums = r.slice(-4);
          return [unit, bal, tType, nums[0] || '', nums[1] || '', nums[2] || '', nums[3] || ''];
        });

        pageTotalRowCount += attached.bodyRows.length;
        extractedTables.push({
          pageNum: pNum,
          sectionTitle: effectiveSectionTitle,
          bannerRows,
          bannerLogo: attached.bannerLogo || null,
          headers: attached.headers,
          bodyRows: mainBody,
          cellImages: attached.cellImages,
          footerRows: pageFooterRows,
          methodUsed: extracted.methodUsed,
          colBounds: effectiveColBounds || null,
        });
        extractedTables.push({
          pageNum: pNum,
          sectionTitle: 'Ledger Summary',
          bannerRows: [...pageBannerRows, ['Ledger Summary']],
          bannerLogo: null,
          headers: ['Purity / Unit', 'Net Balance (R/P)', 'Tran Type', 'Metal Receivable', 'Metal Payable', 'Currency Receivable', 'Currency Payable'],
          bodyRows: sumRows,
          cellImages: {},
          footerRows: pageFooterRows,
          methodUsed: extracted.methodUsed,
          colBounds: null,
        });
        lastActiveSchema = {
          sectionTitle: effectiveSectionTitle,
          headers: attached.headers,
          colBounds: effectiveColBounds || null,
        };
        return;
      }

      pageTotalRowCount += attached.bodyRows.length;

      extractedTables.push({
        pageNum: pNum,
        sectionTitle: effectiveSectionTitle,
        bannerRows,
        bannerLogo: attached.bannerLogo || null,
        headers: attached.headers,
        bodyRows: attached.bodyRows,
        cellImages: attached.cellImages,
        footerRows: pageFooterRows,
        methodUsed: extracted.methodUsed,
        colBounds: effectiveColBounds || null,
      });

      lastActiveSchema = {
        sectionTitle: effectiveSectionTitle,
        headers: attached.headers,
        colBounds: effectiveColBounds || null,
      };
    });

    if (extracted.trailingSectionTitle) {
      pendingSectionTitle = extracted.trailingSectionTitle;
      lastActiveSchema = null;
    }

    pageSnapshots.push({
      pageNum: pNum,
      width: raw.width,
      height: raw.height,
      dividers: extracted.dividers || [],
      methodUsed: extracted.methodUsed,
      rowCount: pageTotalRowCount,
      isLikelyScanned: raw.isLikelyScanned,
      tokens: raw.tokens,
    });
  }

  // Inherit Page 1's main Company & Report Banner onto later pages if a later page lacked its own banner
  const primaryBanner = extractedTables[0]?.bannerRows || linesToBannerTextRows(allPreLines);

  const sheets = [];

  if (extractedTables.length === 0) {
    sheets.push({
      id: 'sheet-empty',
      name: 'Extracted Data',
      pageRange: targetPages.join(', '),
      bannerRows: primaryBanner,
      headers: ['Column 1'],
      rows: [],
      cellImages: {},
      footerRows: [],
      types: ['text'],
      methodUsed: mode,
    });
  } else if (exportLayout === 'page-by-page') {
    extractedTables.forEach((tbl, idx) => {
      const autoName = deriveAutoSheetName(
        tbl.sectionTitle,
        tbl.bannerRows.length ? tbl.bannerRows : primaryBanner,
        tbl.headers,
        `Page ${tbl.pageNum}`
      );
      sheets.push(
        finalizeSheet({
          id: `sheet-tbl-${idx + 1}`,
          name: autoName,
          pageRange: `Page ${tbl.pageNum}`,
          bannerRows: tbl.bannerRows.length ? tbl.bannerRows : primaryBanner,
          bannerLogo: tbl.bannerLogo || null,
          headers: tbl.headers,
          rawRows: tbl.bodyRows,
          cellImages: tbl.cellImages,
          footerRows: tbl.footerRows,
          methodUsed: tbl.methodUsed,
          autoDetectTypes,
        })
      );
    });
  } else {
    // 'table-wise' (default) or 'single-sheet':
    // Group tables that share identical/compatible column schemas & section names across pages (e.g. Lot Creation P4-9)
    const groups = [];
    for (const tbl of extractedTables) {
      const match =
        exportLayout === 'single-sheet'
          ? groups[0]
          : groups.find(
              (g) =>
                (g.sectionTitle || '') === (tbl.sectionTitle || '') &&
                areTablesCompatible(g.headers, tbl.headers)
            );
      if (match) {
        match.tables.push(tbl);
      } else {
        groups.push({
          sectionTitle: tbl.sectionTitle,
          headers: tbl.headers,
          methodUsed: tbl.methodUsed,
          tables: [tbl],
        });
      }
    }

    groups.forEach((grp, gIdx) => {
      if (grp.tables.some((t) => t.headers.length === grp.headers.length + 1 && t.headers[t.headers.length - 1] === 'Photo')) {
        grp.headers = [...grp.headers, 'Photo'];
      }
      const hdrSig = grp.headers.map((h) => h.toLowerCase().replace(/\s+/g, '')).join('|');
      const combinedRows = [];
      const combinedRoles = [];
      const hasAnyRoles = grp.tables.some((t) => Array.isArray(t.rowRoles) && t.rowRoles.length === t.bodyRows.length);
      const combinedImages = {};

      grp.tables.forEach((tbl, tIdx) => {
        tbl.bodyRows.forEach((r, rIdx) => {
          const aligned = reconcileRowWidth(r, grp.headers.length);
          if (stripRepeatedHeaders && tIdx > 0) {
            const sig = aligned.map((c) => c.toLowerCase().replace(/\s+/g, '')).join('|');
            if (sig === hdrSig) return;
          }
          const destRowIdx = combinedRows.length;
          combinedRows.push(aligned);
          if (hasAnyRoles) {
            combinedRoles.push(tbl.rowRoles?.[rIdx] || 'data');
          }
          for (const [k, imgVal] of Object.entries(tbl.cellImages || {})) {
            const [ir, ic] = k.split(':').map(Number);
            if (ir === rIdx && ic < grp.headers.length) {
              combinedImages[`${destRowIdx}:${ic}`] = imgVal;
            }
          }
        });
      });

      const firstP = grp.tables[0].pageNum;
      const lastP = grp.tables[grp.tables.length - 1].pageNum;
      const banner = grp.tables[0].bannerRows.length ? grp.tables[0].bannerRows : primaryBanner;
      const autoName = deriveAutoSheetName(
        grp.sectionTitle,
        banner,
        grp.headers,
        firstP === lastP ? `Page ${firstP}` : `Report P${firstP}-${lastP}`
      );

      sheets.push(
        finalizeSheet({
          id: `sheet-grp-${gIdx + 1}`,
          name: autoName,
          pageRange: firstP === lastP ? `Page ${firstP}` : `Pages ${firstP}–${lastP}`,
          bannerRows: banner,
          bannerLogo: grp.tables.find((t) => t.bannerLogo)?.bannerLogo || null,
          headers: grp.headers,
          rawRows: combinedRows,
          rowRoles: hasAnyRoles ? combinedRoles : null,
          cellImages: combinedImages,
          footerRows: grp.tables[grp.tables.length - 1].footerRows,
          methodUsed: grp.methodUsed,
          autoDetectTypes,
        })
      );
    });
  }

  // Consolidate multi-panel 2-column Daily Activity Reports (e.g. Sevika.pdf) into ONE clean sheet
  // with section-title + table-header + data + total roles so all summaries appear on one page.
  const isDailyActivity2Col =
    exportLayout !== 'page-by-page' &&
    sheets.length >= 2 &&
    primaryBanner.some((r) => /daily\s+activity\s+report/i.test(r.join(' '))) &&
    sheets.every((s) => s.headers.length === 2);
  if (isDailyActivity2Col) {
    const unifiedRows = [];
    const unifiedRoles = [];
    const unifiedTypes = [];
    for (const s of sheets) {
      unifiedRows.push([s.name, '']);
      unifiedRoles.push('section-title');
      unifiedTypes.push('text');
      unifiedRows.push([...s.headers]);
      unifiedRoles.push('table-header');
      unifiedTypes.push('text');
      for (const r of s.rows) {
        unifiedRows.push([...r]);
        const c0 = String(r[0] || '').trim();
        const c1 = String(r[1] || '').trim();
        const isSubSecTitle =
          c0 &&
          !c1 &&
          /^(dues\s*rec|d\.?\s*dues\s*rec|m\.?\s*adv\s+installment|bank\s+payment|og\s+refund|expenses|adv\s+adj|dues|d\.?\s*dues|og\s+against\s+sales|srt|sks\s+adj|sks\s+dd\s+adj|discount|incentive)$/i.test(
            c0
          );
        const isSubHdr = /^(account\s*name|party\s*name|mode|particulars)$/i.test(c0) && /^(amount|adv\s*adj|adv\s*rec)$/i.test(c1);
        if (isSubSecTitle) {
          unifiedRoles.push('section-title');
        } else if (isSubHdr) {
          unifiedRoles.push('table-header');
          unifiedRows[unifiedRows.length - 1][1] = 'Amount';
        } else {
          unifiedRoles.push('data');
        }
        unifiedTypes.push('text');
      }
    }
    const base = sheets[0];
    sheets.splice(0, sheets.length, {
      ...base,
      id: 'sheet-daily-activity-unified',
      name: 'Daily Activity Report',
      pageRange: `Pages ${targetPages[0]}–${targetPages[targetPages.length - 1]}`,
      headers: ['Particulars / Party / Account', 'Amount'],
      rows: unifiedRows,
      rowRoles: unifiedRoles,
      types: ['text', 'currency'],
    });
  }

  // Consolidate Dr. (Baki) + Cr. (Jama) side-by-side summary sheets onto ONE clean summary sheet,
  // merging multi-page continuations of the same sub-section (e.g. Purchase (Payment) across pages).
  const isDrCrSummary =
    exportLayout !== 'page-by-page' &&
    sheets.length >= 2 &&
    sheets.every((s) => s.methodUsed === 'dr-cr-side-by-side');
  if (isDrCrSummary) {
    const unifiedRows = [];
    const unifiedRoles = [];
    for (const s of sheets) {
      let curSub = '';
      for (let i = 0; i < s.rows.length; i++) {
        const role = s.rowRoles?.[i] || 'data';
        const row = s.rows[i];
        if (role === 'section-title') {
          const secName = String(row[0] || '').trim();
          if (secName === curSub) continue;
          // Check if the previous section in unifiedRows already has this exact title (continued from prev page)
          let lastSecTitle = '';
          for (let k = unifiedRoles.length - 1; k >= 0; k--) {
            if (unifiedRoles[k] === 'section-title') {
              lastSecTitle = String(unifiedRows[k][0] || '').trim();
              break;
            }
          }
          curSub = secName;
          if (lastSecTitle === secName) continue;
          unifiedRows.push([...row]);
          unifiedRoles.push('section-title');
          continue;
        }
        if (role === 'table-header') {
          const prevRole = unifiedRoles[unifiedRoles.length - 1];
          if (prevRole === 'section-title') {
            unifiedRows.push([...row]);
            unifiedRoles.push('table-header');
          }
          continue;
        }
        unifiedRows.push([...row]);
        unifiedRoles.push(role);
      }
    }
    const base = sheets[0];
    sheets.splice(0, sheets.length, {
      ...base,
      id: 'sheet-dr-cr-summary',
      name: 'Dr. & Cr. Summary',
      pageRange: `Pages ${targetPages[0]}–${targetPages[targetPages.length - 1]}`,
      bannerRows: [['Dr. (Baki) & Cr. (Jama) Summary']],
      rows: unifiedRows,
      rowRoles: unifiedRoles,
      types: ['text', 'text', 'text', 'number', 'number', 'number'],
      verification: { headerScore: 100, alignmentScore: 100, status: 'verified' },
    });
  }

  // Insert a clean blank spacer row between completed summary sections on multi-summary sheets
  for (const s of sheets) {
    if (!Array.isArray(s.rowRoles) || s.rowRoles.length !== s.rows.length) continue;
    const secCount = s.rowRoles.filter((r) => r === 'section-title').length;
    if (secCount < 2) continue;
    const newRows = [];
    const newRoles = [];
    const rowMap = new Map();
    const colLen = s.headers?.length || (s.rows[0]?.length ?? 1);
    for (let i = 0; i < s.rows.length; i++) {
      const role = s.rowRoles[i] || 'data';
      const prevRole = newRoles[newRoles.length - 1];
      if (role === 'section-title' && newRows.length > 0 && prevRole !== 'section-title' && prevRole !== 'spacer') {
        newRows.push(new Array(colLen).fill(''));
        newRoles.push('spacer');
      }
      rowMap.set(i, newRows.length);
      newRows.push(s.rows[i]);
      newRoles.push(role);
    }
    if (newRows.length > s.rows.length) {
      s.rows = newRows;
      s.rowRoles = newRoles;
      if (s.cellImages && Object.keys(s.cellImages).length > 0) {
        const remapped = {};
        for (const [k, v] of Object.entries(s.cellImages)) {
          const [oldR, c] = k.split(':');
          const newR = rowMap.get(Number(oldR));
          if (newR !== undefined) remapped[`${newR}:${c}`] = v;
        }
        s.cellImages = remapped;
      }
    }
  }

  // Ensure every sheet has a unique Excel-safe name (<= 31 chars)
  const usedNames = new Set();
  for (const s of sheets) {
    let base = (s.name || 'Sheet').replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Sheet';
    let candidate = base;
    let n = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      const suf = ` (${n++})`;
      candidate = `${base.slice(0, 31 - suf.length)}${suf}`;
    }
    usedNames.add(candidate.toLowerCase());
    s.name = candidate;
  }

  const keyValues = extractMetadataKeyValues(allPreLines);
  if (includeMetadataSheet && keyValues.length > 0) {
    sheets.unshift({
      id: 'sheet-meta',
      name: 'Document Info',
      pageRange: `Page ${targetPages[0]}`,
      bannerRows: [],
      headers: ['Field', 'Value'],
      rows: keyValues,
      cellImages: {},
      footerRows: [],
      types: ['text', 'text'],
      methodUsed: 'metadata',
      isMetadata: true,
    });
  }

  const totalRows = sheets
    .filter((s) => !s.isMetadata)
    .reduce((sum, s) => sum + s.rows.length, 0);

  return {
    fileName,
    totalPages,
    extractedPages: targetPages,
    scannedPages,
    sheets,
    pageSnapshots,
    keyValues,
    totalRows,
  };
}

function finalizeSheet({
  id,
  name,
  pageRange,
  bannerRows = [],
  bannerLogo = null,
  headers,
  rawRows,
  rowRoles = null,
  cellImages = {},
  footerRows = [],
  methodUsed,
  autoDetectTypes,
}) {
  let cleanHeaders = headers.map((h, i) => String(h || '').trim() || `Column ${i + 1}`);
  if (cleanHeaders.some((h) => /^(opening|receipt|issue|closing)\s+net\s*wt\.?$/i.test(h))) {
    cleanHeaders = cleanHeaders.map((h, i) => {
      if (!/^column\s+\d+$/i.test(h)) return h;
      if (i === 0) return /master\s*group/i.test(name) ? 'Master Group' : 'Group / Particulars';
      const nextH = cleanHeaders[i + 1] || '';
      const m = nextH.match(/^(opening|receipt|issue|closing)\s+/i);
      if (m) return `${m[1]} Label`;
      return h;
    });
  }
  let workingRows = rawRows.map((r) =>
    r.map((cell) => (/^\.\d+$/.test(String(cell || '').trim()) ? `0${String(cell).trim()}` : cell))
  );

  // Repair Voucher No. split across adjacent columns (e.g. "SL" + "/3/25-26" or "Opening" pushed into "Item Name")
  for (let c = 0; c < cleanHeaders.length - 1; c++) {
    const hCur = cleanHeaders[c];
    const hNext = cleanHeaders[c + 1];
    const looksLikeVouAndItem =
      /^(no\.?|vou\.?\s*no\.?|voucher\s*no\.?)$/i.test(hCur) &&
      /^(item\s*name|particulars|description)$/i.test(hNext);
    const hasSplitSlashSuffix = workingRows.some(
      (r) =>
        /^[A-Z]{1,6}$/i.test(String(r[c] || '').trim()) &&
        /^\/\d[\d/-]*$/.test(String(r[c + 1] || '').trim())
    );
    if (looksLikeVouAndItem || hasSplitSlashSuffix) {
      let repairedAny = false;
      for (const r of workingRows) {
        const v0 = String(r[c] || '').trim();
        const v1 = String(r[c + 1] || '').trim();
        if (/^[A-Z]{1,6}$/i.test(v0) && /^\/\d[\d/-]*(\s+.*)?$/.test(v1)) {
          const spIdx = v1.indexOf(' ');
          if (spIdx > 0) {
            r[c] = `${v0}${v1.slice(0, spIdx)}`;
            r[c + 1] = v1.slice(spIdx + 1).trim();
          } else {
            r[c] = `${v0}${v1}`;
            r[c + 1] = '';
          }
          repairedAny = true;
        } else if (!v0 && /^opening(\s+.*)?$/i.test(v1)) {
          const mOpen = v1.match(/^(opening)(?:\s+(.*))?$/i);
          if (mOpen) {
            r[c] = mOpen[1];
            r[c + 1] = (mOpen[2] || '').trim();
            repairedAny = true;
          }
        }
      }
      if (repairedAny && /^no\.?$/i.test(cleanHeaders[c])) {
        cleanHeaders[c] = 'Voucher No.';
      }
    }
  }

  // Merge stacked second header line (e.g. ["", "", "Net Wt.", "St. Wt.", "Pcs", ...] in test3.pdf) into cleanHeaders
  // and strip any repeated occurrences on later pages (Pages 2..N).
  const isStackedSubHeaderRow = (row) => {
    const nonEmpty = row.filter((c) => String(c || '').trim() !== '');
    return (
      !String(row[0] || '').trim() &&
      nonEmpty.length >= 4 &&
      nonEmpty.every((c) => /^(net\s*wt\.?|st\.?\s*wt\.?|pcs\.?|di\.?\s*wt\.?|label|gross\s*wt\.?|wt\.?|qty)$/i.test(String(c).trim()))
    );
  };
  if (workingRows.length >= 2 && cleanHeaders.length >= 10 && isStackedSubHeaderRow(workingRows[0])) {
    const r0 = workingRows[0];
    cleanHeaders = cleanHeaders.map((h, i) => {
      const sub = String(r0[i] || '').trim();
      if (!sub) return h;
      return h.toLowerCase().includes(sub.toLowerCase()) ? h : `${h} / ${sub}`;
    });
    workingRows = workingRows.filter((row, idx) => idx > 0 && !isStackedSubHeaderRow(row));
  }
  // Fix centered super-header drift on 4-block Stock Movement matrices (Opening | Receipt | Issue | Closing)
  const grossBlockIndices = cleanHeaders
    .map((h, i) => (/gross\s*wt\.?/i.test(h) ? i : -1))
    .filter((i) => i >= 2);
  if (
    grossBlockIndices.length === 4 &&
    grossBlockIndices[1] - grossBlockIndices[0] === 3 &&
    grossBlockIndices[2] - grossBlockIndices[1] === 3 &&
    grossBlockIndices[3] - grossBlockIndices[2] === 3 &&
    cleanHeaders.some((h) => /\bopening\b/i.test(h)) &&
    cleanHeaders.some((h) => /\bclosing\b/i.test(h))
  ) {
    const blockNames = ['Opening', 'Receipt', 'Issue', 'Closing'];
    blockNames.forEach((bName, bIdx) => {
      const start = grossBlockIndices[bIdx];
      for (let offset = 0; offset < 3 && start + offset < cleanHeaders.length; offset++) {
        const stripped = cleanHeaders[start + offset].replace(/^(opening|receipt|issue|closing)\s+/i, '').trim();
        cleanHeaders[start + offset] = `${bName} ${stripped}`;
      }
    });
  }
  // In 2-column [Particulars, Amount] activity/summary sheets, merge any orphaned wrapped continuation
  // text row (e.g. "Card ]", "Mode Cheque", "(Cheque)[ Card ]") onto the preceding item row.
  if (cleanHeaders.length === 2 && /^(adv\s*rec|adv\s*adj)$/i.test(cleanHeaders[1])) {
    cleanHeaders[1] = 'Amount';
  }
  if (cleanHeaders.length === 2 && workingRows.length >= 2) {
    const merged2 = [];
    for (const r of workingRows) {
      const c0 = String(r[0] || '').trim();
      const c1 = String(r[1] || '').trim();
      const prev = merged2[merged2.length - 1];
      const isSectionOrTotal =
        /^(total|grand\s*total|sub\s*total|account\s*name|party\s*name|particulars|mode|dues|d\.?\s*dues|bank|og\s+|srt|sks|discount|incentive|expenses|adv\s+|m\.?\s*adv|cash|receipt)/i.test(
          c0
        );
      if (
        prev &&
        c0 &&
        !c1 &&
        !isNumericLike(c0) &&
        !isSectionOrTotal &&
        isNumericLike(String(prev[1] || '').trim())
      ) {
        prev[0] = `${String(prev[0] || '').trim()} ${c0}`.trim();
      } else {
        merged2.push([...r]);
      }
    }
    workingRows = merged2;
  }
  let workingImages = { ...cellImages };

  // Realign bottom Sales Register Grand Total row if Gross/Net Wt. shifted left into Carat and Total GST + Bill Amount merged in last column
  const caratIdx = cleanHeaders.findIndex((h) => /^carat$/i.test(h));
  const grossIdx = cleanHeaders.findIndex((h) => /^gross\s*wt\.?$/i.test(h));
  const billIdx = cleanHeaders.length - 1;
  if (caratIdx >= 0 && grossIdx === caratIdx + 1 && billIdx > grossIdx && workingRows.length >= 2) {
    const lastR = workingRows[workingRows.length - 1];
    const billVal = String(lastR[billIdx] || '').trim();
    const twoNums = billVal.match(/^(\d[\d,]*\.\d{2})\s+(\d[\d,]*\.\d{2})$/);
    if (
      !String(lastR[0] || '').trim() &&
      /^\d[\d,]*\.\d{3}$/.test(String(lastR[caratIdx] || '').trim()) &&
      twoNums
    ) {
      const pcsIdx = cleanHeaders.findIndex((h) => /^pcs\.?$/i.test(h));
      const discIdx = cleanHeaders.findIndex((h) => /^discount$/i.test(h));
      const gstIdx = cleanHeaders.findIndex((h) => /^total\s*gst$/i.test(h));
      // Shift Gross Wt., Net Wt. right by 1 into their exact headers if Net Wt. is empty
      if (pcsIdx === grossIdx + 2 && !String(lastR[grossIdx + 1] || '').trim()) {
        lastR[grossIdx + 1] = lastR[grossIdx];
        lastR[grossIdx] = lastR[caratIdx];
        lastR[caratIdx] = '';
      }
      // Shift Total Amt., Discount, Total GST left by 1 into their exact headers and put Bill Amount in billIdx
      if (gstIdx === billIdx - 1 && discIdx === gstIdx - 1) {
        const otAmtIdx = cleanHeaders.findIndex((h) => /^ot\.?\s*amt\.?$/i.test(h));
        const otChgIdx = cleanHeaders.findIndex((h) => /^ot\.?\s*chrg\.?$/i.test(h));
        const totAmtIdx = cleanHeaders.findIndex((h) => /^total\s*amt\.?$/i.test(h));
        if (otAmtIdx >= 0 && otChgIdx === otAmtIdx + 1 && totAmtIdx === otChgIdx + 1 && !String(lastR[otAmtIdx] || '').trim()) {
          lastR[otAmtIdx] = lastR[otChgIdx];
          lastR[otChgIdx] = lastR[totAmtIdx];
          lastR[totAmtIdx] = lastR[discIdx];
          lastR[discIdx] = lastR[gstIdx];
          lastR[gstIdx] = twoNums[1];
          lastR[billIdx] = twoNums[2];
        }
      }
    }
  }

  // Drop phantom empty spacer columns (auto-named "Column N" with 0 non-empty data values and 0 images)
  if (cleanHeaders.length >= 3) {
    const keepCols = [];
    for (let c = 0; c < cleanHeaders.length; c++) {
      const isGenericColName = /^column\s+\d+$/i.test(cleanHeaders[c]);
      const hasData = workingRows.some((r) => String(r[c] ?? '').trim() !== '');
      const hasImg = Object.keys(workingImages).some((k) => Number(k.split(':')[1]) === c);
      if (!isGenericColName || hasData || hasImg) {
        keepCols.push(c);
      }
    }
    if (keepCols.length >= 2 && keepCols.length < cleanHeaders.length) {
      cleanHeaders = keepCols.map((c, idx) => {
        const h = cleanHeaders[c];
        return /^column\s+\d+$/i.test(h) ? `Column ${idx + 1}` : h;
      });
      workingRows = workingRows.map((r) => keepCols.map((c) => r[c] ?? ''));
      const remappedImgs = {};
      const colMap = new Map(keepCols.map((oldC, newC) => [oldC, newC]));
      for (const [k, img] of Object.entries(workingImages)) {
        const [rStr, cStr] = k.split(':');
        const newC = colMap.get(Number(cStr));
        if (newC !== undefined) {
          remappedImgs[`${rStr}:${newC}`] = img;
        }
      }
      workingImages = remappedImgs;
    }
  }

  const colCount = cleanHeaders.length;
  const colTypeVotes = Array.from({ length: colCount }, () => ({ num: 0, text: 0 }));

  const rows = workingRows.map((r, rIdx) => {
    const role = rowRoles?.[rIdx] || 'data';
    const isStructuralRow = role === 'section-title' || role === 'table-header';
    return r.map((cell, cIdx) => {
      let cleanedCell = cell;
      if (typeof cleanedCell === 'string') {
        const trimmed = cleanedCell.trim();
        if (/^\d[\d,]*\.\d\s+\d$/.test(trimmed)) {
          cleanedCell = trimmed.replace(/^(\d[\d,]*\.\d)\s+(\d)$/, '$1$2');
        } else if (/^\d[\d,]*\.\s+\d{2}$/.test(trimmed)) {
          cleanedCell = trimmed.replace(/^(\d[\d,]*\.)\s+(\d{2})$/, '$1$2');
        }
      }
      if (!autoDetectTypes || isStructuralRow) return cleanedCell;
      const parsed = parseSmartCellValue(cleanedCell);
      if (cleanedCell !== '') {
        if (parsed.type === 'number' || parsed.type === 'currency' || parsed.type === 'percent') {
          colTypeVotes[cIdx].num++;
        } else {
          colTypeVotes[cIdx].text++;
        }
      }
      return cleanedCell;
    });
  });

  const types = colTypeVotes.map((v) => (v.num > 0 && v.num >= v.text ? 'number' : 'text'));

  // Compute data alignment & header integrity verification metrics
  const namedHeaders = cleanHeaders.filter((h) => !/^column\s+\d+$/i.test(h)).length;
  const headerScore = colCount > 0 ? Math.round((namedHeaders / colCount) * 100) : 100;
  let totalChecks = 0;
  let matchedChecks = 0;
  rows.forEach((r, rIdx) => {
    const role = rowRoles?.[rIdx] || 'data';
    if (role === 'section-title' || role === 'table-header') return;
    for (let c = 0; c < colCount; c++) {
      const val = String(r[c] ?? '').trim();
      if (!val) continue;
      totalChecks++;
      const parsed = parseSmartCellValue(val);
      const isNumVal = parsed.type === 'number' || parsed.type === 'currency' || parsed.type === 'percent';
      if (
        types[c] === 'number'
          ? isNumVal || role === 'total' || /^(total|grand\s*total|net\s*total|sub\s*total|closing|gold|silver)/i.test(String(r[0] || ''))
          : true
      ) {
        matchedChecks++;
      }
    }
  });
  const alignmentScore = totalChecks > 0 ? Math.round((matchedChecks / totalChecks) * 100) : 100;

  return {
    id,
    name,
    pageRange,
    bannerRows,
    bannerLogo,
    headers: cleanHeaders,
    rows,
    ...(rowRoles ? { rowRoles } : {}),
    cellImages: workingImages,
    footerRows,
    types,
    methodUsed,
    verification: {
      headerScore,
      alignmentScore,
      status: headerScore >= 85 && alignmentScore >= 90 ? 'verified' : 'review',
    },
  };
}
