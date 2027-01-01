// Bağımsız, sıfır bağımlılıklı PDF 1.4 oluşturucu (Manifest V3 uyumlu)
// Uzun ekran görüntülerini A4 sayfalı veya tek uzun sayfa PDF olarak dışa aktarır.
// - Akıllı A4 kesimi: sayfa sınırını bir yazı satırının ortasından geçirmez, en yakın boş satıra kaydırır.
// - İsteğe bağlı alt bilgi damgası: adres + tarih (+ sayfa numarası).
// - Çok parçalı kaynak: 32.767 px'i aşan sayfalar birden çok görüntü parçası olarak gelir.

const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;
const MAX_PDF_PAGE_PT = 14400; // PDF 1.4 maksimum sayfa boyutu (200 inç)

function asciiToBytes(str) {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function pad10(num) {
  return String(num).padStart(10, '0');
}

function fmtPt(num) {
  return Number(num.toFixed(2));
}

// Limit clickable PDF actions to the same schemes accepted by capture.
function isPdfLinkUrl(url) {
  if (typeof url !== 'string' || /[\u0000-\u0020\u007f]/.test(url)) return false;
  try {
    const u = new URL(url);
    return ['http:', 'https:', 'mailto:'].includes(u.protocol)
      && !u.username && !u.password;
  } catch (_) {
    return false;
  }
}

// The optional stamp/frame address must not reintroduce query tokens or fragment data.
function pdfDisplayUrl(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.origin + u.pathname;
  } catch (_) {
    return '';
  }
}

function escapePdfUri(url) {
  const encoded = String(url).trim()
    .replace(/[^\x21-\x7e]+/gu, (chunk) => encodeURIComponent(chunk))
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
  return `(${encoded})`;
}

function canvasToJpegBytes(canvas, quality = 0.92) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(typeof localError === 'function' ? localError('errJpegConvert') : new Error('JPEG conversion failed.'));
          return;
        }
        const buffer = await blob.arrayBuffer();
        resolve(new Uint8Array(buffer));
      },
      'image/jpeg',
      quality
    );
  });
}

/**
 * Sayfa listesinden PDF baytlarını üretir.
 * Her sayfa: { pageW, pageH, images: [{ jpegBytes, pxWidth, pxHeight, drawX, drawY, drawW, drawH }] }
 * (Eski biçim — sayfa nesnesinin kendisinde jpegBytes/pxWidth/... — de kabul edilir.)
 */
function buildPdfBytes(pages) {
  const annotationIsValid = (lk) => lk && isPdfLinkUrl(lk.url)
    && [lk.x1, lk.y1, lk.x2, lk.y2].every(Number.isFinite)
    && lk.x2 > lk.x1 && lk.y2 > lk.y1;
  const normalized = pages.map((p) => (p.images ? {
    ...p,
    links: Array.isArray(p.links) ? p.links.filter(annotationIsValid) : []
  } : {
    pageW: p.pageW,
    pageH: p.pageH,
    images: [{
      jpegBytes: p.jpegBytes,
      pxWidth: p.pxWidth,
      pxHeight: p.pxHeight,
      drawX: p.drawX,
      drawY: p.drawY,
      drawW: p.drawW,
      drawH: p.drawH
    }]
  }));

  const chunks = [];
  let offset = 0;

  const pushBytes = (u8) => {
    chunks.push(u8);
    offset += u8.length;
  };

  const pushStr = (str) => {
    pushBytes(asciiToBytes(str));
  };

  // PDF 1.4 başlık + ikili dosya belirteci
  pushBytes(new Uint8Array([
    0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a,
    0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a
  ]));

  // Nesne numaraları: 1 Catalog, 2 Pages; sonra her sayfa için [görüntüler..., linkler..., içerik, sayfa]
  let nextId = 3;
  const layout = normalized.map((p) => {
    const imgIds = p.images.map(() => nextId++);
    const annotIds = (p.links || []).map(() => nextId++);
    const contentId = nextId++;
    const pageId = nextId++;
    return { imgIds, annotIds, contentId, pageId };
  });
  const totalObjects = nextId - 1;
  const offsets = new Array(totalObjects + 1).fill(0);

  // 1: Catalog
  offsets[1] = offset;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages
  offsets[2] = offset;
  pushStr(
    `2 0 obj\n<< /Type /Pages /Kids [${layout.map((l) => `${l.pageId} 0 R`).join(' ')}] /Count ${normalized.length} >>\nendobj\n`
  );

  for (let i = 0; i < normalized.length; i++) {
    const p = normalized[i];
    const { imgIds, annotIds, contentId, pageId } = layout[i];

    // Image XObject'ler (DCTDecode / JPEG)
    for (let k = 0; k < p.images.length; k++) {
      const img = p.images[k];
      offsets[imgIds[k]] = offset;
      pushStr(
        `${imgIds[k]} 0 obj\n` +
        `<< /Type /XObject /Subtype /Image /Width ${img.pxWidth} /Height ${img.pxHeight} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpegBytes.length} >>\n` +
        'stream\n'
      );
      pushBytes(img.jpegBytes);
      pushStr('\nendstream\nendobj\n');
    }

    // Link Annotation'lar (/Subtype /Link)
    const links = p.links || [];
    for (let k = 0; k < links.length; k++) {
      const lk = links[k];
      offsets[annotIds[k]] = offset;
      pushStr(
        `${annotIds[k]} 0 obj\n` +
        `<< /Type /Annot /Subtype /Link /Border [0 0 0] ` +
        `/Rect [${fmtPt(lk.x1)} ${fmtPt(lk.y1)} ${fmtPt(lk.x2)} ${fmtPt(lk.y2)}] ` +
        `/A << /Type /Action /S /URI /URI ${escapePdfUri(lk.url)} >> >>\n` +
        'endobj\n'
      );
    }

    // Content Stream (PDF koordinatı sol-alttan başlar)
    let contentStr = '';
    for (let k = 0; k < p.images.length; k++) {
      const img = p.images[k];
      contentStr += `q\n${fmtPt(img.drawW)} 0 0 ${fmtPt(img.drawH)} ${fmtPt(img.drawX)} ${fmtPt(img.drawY)} cm\n/Im${k} Do\nQ\n`;
    }
    const contentBytes = asciiToBytes(contentStr);
    offsets[contentId] = offset;
    pushStr(`${contentId} 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
    pushBytes(contentBytes);
    pushStr('endstream\nendobj\n');

    // Page Object
    const xobjects = p.images.map((_, k) => `/Im${k} ${imgIds[k]} 0 R`).join(' ');
    const annotsStr = annotIds.length > 0
      ? ` /Annots [${annotIds.map((id) => `${id} 0 R`).join(' ')}]`
      : '';
    offsets[pageId] = offset;
    pushStr(
      `${pageId} 0 obj\n` +
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmtPt(p.pageW)} ${fmtPt(p.pageH)}] ` +
      `/Resources << /XObject << ${xobjects} >> >> /Contents ${contentId} 0 R${annotsStr} >>\n` +
      'endobj\n'
    );
  }

  // xref tablosu
  const xrefOffset = offset;
  pushStr(`xref\n0 ${totalObjects + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let id = 1; id <= totalObjects; id++) {
    pushStr(`${pad10(offsets[id])} 00000 n \n`);
  }

  // trailer
  pushStr(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`
  );

  // Tüm parçaları tek Uint8Array'de birleştir
  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

// ---- Akıllı sayfa kesimi ----

const BLANK_ROW_CONTRAST = 12;     // Bu değerin altındaki satır "boş" sayılır (maks-min parlaklık)
const UNIFORM_ROW_CONTRAST = 25;   // Boş satır yoksa, en az bu kadar düzgün satırı kabul et

/**
 * Kesim penceresindeki satırların kontrast değerlerinden (maks-min parlaklık) kesim konumunu seçer.
 * Pencerenin sonu (ranges.length) ideal kesim noktasıdır. Dönüş: pencere başına göre kesim ofseti.
 * En alttaki boş satır dizisini bulur ve ortasından keser; hiç boş satır yoksa ideal noktada keser.
 */
function chooseCutOffset(ranges, blankThreshold = BLANK_ROW_CONTRAST, uniformThreshold = UNIFORM_ROW_CONTRAST) {
  const n = ranges.length;
  if (n === 0) return 0;

  let end = -1;
  for (let i = n - 1; i >= 0; i--) {
    if (ranges[i] <= blankThreshold) {
      end = i;
      break;
    }
  }

  if (end === -1) {
    // Boş satır yok: yeterince düzgün (örn. renkli şerit) en iyi satırı dene
    let best = -1;
    let bestVal = Infinity;
    for (let i = n - 1; i >= 0; i--) {
      if (ranges[i] < bestVal) {
        bestVal = ranges[i];
        best = i;
      }
    }
    return bestVal <= uniformThreshold ? best : n;
  }

  // İdeal noktanın hemen üstündeki satır zaten boşsa tam orada kes
  if (end === n - 1) return n;

  let start = end;
  while (start > 0 && ranges[start - 1] <= blankThreshold) start--;
  return Math.max(1, Math.floor((start + end + 1) / 2));
}

/**
 * Parçalı (çok görüntülü) dikey kaynak. Parçalar üst üste dizilmiş kabul edilir.
 * Her parça: { blob, width, height }
 */
class TallImage {
  constructor(parts) {
    this.parts = [];
    let y = 0;
    for (const p of parts) {
      this.parts.push({ blob: p.blob, width: p.width, height: p.height, y0: y });
      y += p.height;
    }
    this.width = parts[0].width;
    this.height = y;
    this._cachedIndex = -1;
    this._cachedBitmap = null;
  }

  async _bitmap(i) {
    if (this._cachedIndex !== i) {
      if (this._cachedBitmap) this._cachedBitmap.close();
      this._cachedBitmap = await createImageBitmap(this.parts[i].blob);
      this._cachedIndex = i;
    }
    return this._cachedBitmap;
  }

  /**
   * Kaynağın [y0, y1) satırlarını ctx'e çizer. Hedef: (dx, dy) noktasından, dw genişliğinde.
   * vScale verilmezse oran korunur (dw / width); verilirse dikey ölçek odur (1 = satırlar korunur).
   */
  async draw(ctx, y0, y1, dx, dy, dw, vScale) {
    const hs = vScale === undefined ? dw / this.width : vScale;
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i];
      const ys = Math.max(y0, p.y0);
      const ye = Math.min(y1, p.y0 + p.height);
      if (ye <= ys) continue;
      const bmp = await this._bitmap(i);
      ctx.drawImage(bmp, 0, ys - p.y0, p.width, ye - ys, dx, dy + (ys - y0) * hs, dw, (ye - ys) * hs);
    }
  }

  // [y0, y1) satırlarının kontrastını (maks-min parlaklık) döndürür; yatayda küçültülmüş okuma yapar
  async rowContrast(y0, y1) {
    const h = y1 - y0;
    const w = Math.min(600, this.width);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    await this.draw(ctx, y0, y1, 0, 0, w, 1);
    const { data } = ctx.getImageData(0, 0, w, h);
    const out = new Array(h);
    for (let r = 0; r < h; r++) {
      let min = 255;
      let max = 0;
      let p = r * w * 4;
      for (let x = 0; x < w; x++, p += 4) {
        const g = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
        if (g < min) min = g;
        if (g > max) max = g;
      }
      out[r] = max - min;
    }
    return out;
  }

  close() {
    if (this._cachedBitmap) this._cachedBitmap.close();
    this._cachedBitmap = null;
    this._cachedIndex = -1;
  }
}

// Alt bilgi damgası görüntüsü: solda adres, sağda tarih/sayfa. Canvas metni olduğu için Türkçe karakterler sorunsuz.
async function makeStampJpeg(leftText, rightText, pxW, pxH) {
  const canvas = document.createElement('canvas');
  canvas.width = pxW;
  canvas.height = pxH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 0, pxW, pxH);
  const fontPx = Math.max(8, Math.round(pxH * 0.58));
  ctx.font = `${fontPx}px -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#475569';

  const pad = Math.round(pxH * 0.5);
  const rightW = ctx.measureText(rightText).width;
  ctx.textAlign = 'right';
  ctx.fillText(rightText, pxW - pad, pxH / 2);

  let left = leftText;
  const maxLeft = pxW - rightW - pad * 3;
  if (ctx.measureText(left).width > maxLeft) {
    while (left.length > 1 && ctx.measureText(`${left}…`).width > maxLeft) {
      left = left.slice(0, -1);
    }
    left += '…';
  }
  ctx.textAlign = 'left';
  ctx.fillText(left, pad, pxH / 2);

  return canvasToJpegBytes(canvas, 0.9);
}

function formatStampDate(ts) {
  try {
    return new Date(ts).toLocaleString(typeof languageLocale === 'function' ? languageLocale() : 'en-US', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
  } catch (_) {
    return '';
  }
}

/**
 * Görüntü parçalarından PDF Blob'u oluşturur.
 * @param {{blob: Blob, width: number, height: number}[]} parts - Üst üste dizili parçalar
 * @param {{ mode?: 'a4' | 'single', quality?: number, marginPt?: number, smartCut?: boolean,
 *           stamp?: { url?: string, date?: number } | null }} options
 * @returns {Promise<Blob>}
 */
async function createPdfFromImageParts(parts, options = {}) {
  const { mode = 'a4', quality = 0.92, marginPt = 20, smartCut = true, stamp = null, links = [] } = options;
  const src = new TallImage(parts);
  const imgW = src.width;
  const imgH = src.height;

  try {
    const pages = [];
    const stampText = stamp ? pdfDisplayUrl(stamp.url) : '';
    const stampDate = stamp ? formatStampDate(stamp.date || Date.now()) : '';
    const STAMP_PX_W = 1600;

    if (mode === 'single') {
      // Tek uzun sayfa PDF (A4 genişliğinde; 14.400 pt sınırını aşarsa orantılı ölçeklenir)
      const stampPt = stamp ? 14 : 0;
      let pageW = A4_WIDTH_PT;
      let imageH = pageW * (imgH / imgW);
      if (imageH + stampPt > MAX_PDF_PAGE_PT) {
        const ratio = (MAX_PDF_PAGE_PT - stampPt) / imageH;
        imageH = MAX_PDF_PAGE_PT - stampPt;
        pageW = Math.max(72, pageW * ratio);
      }
      const ptPerPx = pageW / imgW;
      const pageH = imageH + stampPt;

      const images = [];
      for (const p of src.parts) {
        const canvas = document.createElement('canvas');
        canvas.width = p.width;
        canvas.height = p.height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, p.width, p.height);
        await src.draw(ctx, p.y0, p.y0 + p.height, 0, 0, p.width, 1);
        const jpegBytes = await canvasToJpegBytes(canvas, quality);
        const drawH = p.height * ptPerPx;
        images.push({
          jpegBytes,
          pxWidth: p.width,
          pxHeight: p.height,
          drawX: 0,
          drawY: pageH - (p.y0 * ptPerPx) - drawH,
          drawW: pageW,
          drawH
        });
      }

      if (stamp) {
        const stampPxH = Math.max(12, Math.round(STAMP_PX_W * stampPt / pageW));
        const jpegBytes = await makeStampJpeg(stampText, stampDate, STAMP_PX_W, stampPxH);
        images.push({
          jpegBytes,
          pxWidth: STAMP_PX_W,
          pxHeight: stampPxH,
          drawX: 0,
          drawY: 0,
          drawW: pageW,
          drawH: stampPt
        });
      }

      const pageLinks = [];
      for (const lk of links) {
        if (!lk || !isPdfLinkUrl(lk.url) || ![lk.x, lk.y, lk.w, lk.h].every(Number.isFinite) || lk.w <= 0 || lk.h <= 0) continue;
        const x1 = lk.x * ptPerPx;
        const x2 = (lk.x + lk.w) * ptPerPx;
        const y2 = pageH - lk.y * ptPerPx;
        const y1 = pageH - (lk.y + lk.h) * ptPerPx;
        if (x2 <= 0 || x1 >= pageW || y2 <= stampPt || y1 >= pageH) continue;
        pageLinks.push({
          x1: Math.max(0, x1),
          y1: Math.max(stampPt, y1),
          x2: Math.min(pageW, x2),
          y2: Math.min(pageH, y2),
          url: lk.url
        });
      }

      pages.push({ pageW, pageH, images, links: pageLinks });
    } else {
      // A4 sayfalı PDF (genişliği A4 kenar boşluklarına sığdırır, yüksekliği sayfalara böler)
      const usableW = A4_WIDTH_PT - marginPt * 2;
      const usableH = A4_HEIGHT_PT - marginPt * 2 - (stamp ? 10 : 0);
      const ptPerPx = usableW / imgW;
      const slicePxH = Math.max(1, Math.floor(usableH / ptPerPx));

      // 1. geçiş: sayfa sınırlarını belirle (gerekirse en yakın boş satıra kaydırarak)
      const bounds = [0];
      let y = 0;
      while (y < imgH) {
        const ideal = y + slicePxH;
        if (ideal >= imgH) {
          bounds.push(imgH);
          break;
        }
        let cut = ideal;
        if (smartCut) {
          try {
            const winH = Math.min(Math.round(slicePxH * 0.2), 400);
            const winStart = Math.max(y + Math.floor(slicePxH * 0.5), ideal - winH);
            if (ideal - winStart >= 8) {
              const ranges = await src.rowContrast(winStart, ideal);
              cut = winStart + chooseCutOffset(ranges);
            }
          } catch (_) {
            cut = ideal;
          }
          if (cut <= y) cut = ideal;
        }
        bounds.push(cut);
        y = cut;
      }

      // 2. geçiş: sayfaları çiz
      const pageCount = bounds.length - 1;
      const stampPt = 14;
      const stampPxH = Math.max(12, Math.round(STAMP_PX_W * stampPt / usableW));
      const sliceCanvas = document.createElement('canvas');
      sliceCanvas.width = imgW;
      const ctx = sliceCanvas.getContext('2d');

      for (let k = 0; k < pageCount; k++) {
        const y0 = bounds[k];
        const curH = bounds[k + 1] - y0;
        sliceCanvas.height = curH;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, imgW, curH);
        await src.draw(ctx, y0, y0 + curH, 0, 0, imgW, 1);

        const jpegBytes = await canvasToJpegBytes(sliceCanvas, quality);
        const drawH = curH * ptPerPx;
        const images = [{
          jpegBytes,
          pxWidth: imgW,
          pxHeight: curH,
          drawX: marginPt,
          drawY: A4_HEIGHT_PT - marginPt - drawH, // Üste hizalı
          drawW: usableW,
          drawH
        }];

        if (stamp) {
          const pageText = typeof t === 'function' ? t('pdfPageLabel', [String(k + 1), String(pageCount)]) : `Page ${k + 1}/${pageCount}`;
          const right = `${stampDate}   •   ${pageText}`;
          const stampBytes = await makeStampJpeg(stampText, right, STAMP_PX_W, stampPxH);
          images.push({
            jpegBytes: stampBytes,
            pxWidth: STAMP_PX_W,
            pxHeight: stampPxH,
            drawX: marginPt,
            drawY: 6,
            drawW: usableW,
            drawH: stampPt
          });
        }

        const yEnd = bounds[k + 1];
        const pageLinks = [];
        for (const lk of links) {
          if (!lk || !isPdfLinkUrl(lk.url) || ![lk.x, lk.y, lk.w, lk.h].every(Number.isFinite) || lk.w <= 0 || lk.h <= 0) continue;
          const ly1 = Math.max(lk.y, y0);
          const ly2 = Math.min(lk.y + lk.h, yEnd);
          if (ly2 - ly1 < 2) continue;
          const x1 = Math.max(marginPt, marginPt + lk.x * ptPerPx);
          const x2 = Math.min(marginPt + usableW, marginPt + (lk.x + lk.w) * ptPerPx);
          if (x2 - x1 < 2) continue;
          const y2 = A4_HEIGHT_PT - marginPt - (ly1 - y0) * ptPerPx;
          const y1 = A4_HEIGHT_PT - marginPt - (ly2 - y0) * ptPerPx;
          pageLinks.push({ x1, y1, x2, y2, url: lk.url });
        }

        pages.push({ pageW: A4_WIDTH_PT, pageH: A4_HEIGHT_PT, images, links: pageLinks });
      }
    }

    const pdfBytes = buildPdfBytes(pages);
    return new Blob([pdfBytes], { type: 'application/pdf' });
  } finally {
    src.close();
  }
}

/**
 * Tek bir görüntü Blob'undan PDF Blob'u oluşturur (eski API, geriye uyumluluk için).
 */
async function createPdfFromImageBlob(sourceBlob, options = {}) {
  const bitmap = await createImageBitmap(sourceBlob);
  const parts = [{ blob: sourceBlob, width: bitmap.width, height: bitmap.height }];
  bitmap.close();
  return createPdfFromImageParts(parts, options);
}

// Node.js test ortamı için opsiyonel dışa aktarım
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { buildPdfBytes, chooseCutOffset, createPdfFromImageBlob, createPdfFromImageParts };
}
