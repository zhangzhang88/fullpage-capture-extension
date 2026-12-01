// 零依赖纯前端 PDF 生成器：支持「单页完整自适应」与「A4 分页」两种模式

function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function createPages(sourceCanvas, mode) {
  const A4_WIDTH = 595.28;
  const A4_HEIGHT = 841.89;
  const srcWidth = sourceCanvas.width;
  const srcHeight = sourceCanvas.height;

  if (mode === 'single') {
    // 单页完整模式：按长图原始宽高比自适应高度，无白边、不切断内容
    const MAX_PDF_DIM = 14400; // PDF 1.4 规范单页最大尺寸限制 (pt)
    let pageWidth = A4_WIDTH;
    let pageHeight = (srcHeight / srcWidth) * pageWidth;

    if (pageHeight > MAX_PDF_DIM) {
      const ratio = MAX_PDF_DIM / pageHeight;
      pageWidth *= ratio;
      pageHeight = MAX_PDF_DIM;
    }

    const dataUrl = sourceCanvas.toDataURL('image/jpeg', 0.92);
    const jpegBytes = base64ToUint8Array(dataUrl.split(',')[1]);

    return [
      {
        pageWidth,
        pageHeight,
        imgWidth: srcWidth,
        imgHeight: srcHeight,
        drawX: 0,
        drawY: 0,
        drawWidth: pageWidth,
        drawHeight: pageHeight,
        jpegBytes
      }
    ];
  }

  // A4 分页模式：适合打印
  const MARGIN = 20;
  const CONTENT_WIDTH = A4_WIDTH - MARGIN * 2;
  const CONTENT_HEIGHT = A4_HEIGHT - MARGIN * 2;
  const sliceSrcHeight = Math.max(1, Math.floor((srcWidth * CONTENT_HEIGHT) / CONTENT_WIDTH));
  const pages = [];

  for (let sy = 0; sy < srcHeight; sy += sliceSrcHeight) {
    const h = Math.min(sliceSrcHeight, srcHeight - sy);
    const pageCanvas = document.createElement('canvas');
    pageCanvas.width = srcWidth;
    pageCanvas.height = h;
    const ctx = pageCanvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, srcWidth, h);
    ctx.drawImage(sourceCanvas, 0, sy, srcWidth, h, 0, 0, srcWidth, h);

    const dataUrl = pageCanvas.toDataURL('image/jpeg', 0.92);
    const jpegBytes = base64ToUint8Array(dataUrl.split(',')[1]);

    const drawWidth = CONTENT_WIDTH;
    const drawHeight = (h / srcWidth) * CONTENT_WIDTH;

    pages.push({
      pageWidth: A4_WIDTH,
      pageHeight: A4_HEIGHT,
      imgWidth: srcWidth,
      imgHeight: h,
      drawX: MARGIN,
      drawY: A4_HEIGHT - MARGIN - drawHeight,
      drawWidth,
      drawHeight,
      jpegBytes
    });
  }

  return pages;
}

export function buildPdfFromCanvas(sourceCanvas, { mode = 'single' } = {}) {
  const pages = createPages(sourceCanvas, mode);

  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [0];
  let currentOffset = 0;

  function pushBytes(uint8) {
    chunks.push(uint8);
    currentOffset += uint8.length;
  }

  function pushText(str) {
    pushBytes(encoder.encode(str));
  }

  function startObj(objNum) {
    offsets[objNum] = currentOffset;
    pushText(`${objNum} 0 obj\n`);
  }

  function endObj() {
    pushText('\nendobj\n');
  }

  pushText('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  startObj(1);
  pushText('<< /Type /Catalog /Pages 2 0 R >>');
  endObj();

  const pageObjIds = [];
  let nextObjId = 3;
  for (let i = 0; i < pages.length; i++) {
    pageObjIds.push({
      pageId: nextObjId++,
      contentId: nextObjId++,
      imageId: nextObjId++
    });
  }

  startObj(2);
  const kidsStr = pageObjIds.map((p) => `${p.pageId} 0 R`).join(' ');
  pushText(`<< /Type /Pages /Kids [ ${kidsStr} ] /Count ${pages.length} >>`);
  endObj();

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const ids = pageObjIds[i];
    const imgName = `/Im${i + 1}`;

    startObj(ids.pageId);
    pushText(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.pageWidth.toFixed(2)} ${page.pageHeight.toFixed(2)}] ` +
      `/Resources << /XObject << ${imgName} ${ids.imageId} 0 R >> >> ` +
      `/Contents ${ids.contentId} 0 R >>`
    );
    endObj();

    const streamStr =
      `q\n${page.drawWidth.toFixed(2)} 0 0 ${page.drawHeight.toFixed(2)} ` +
      `${page.drawX.toFixed(2)} ${page.drawY.toFixed(2)} cm\n${imgName} Do\nQ\n`;
    const streamBytes = encoder.encode(streamStr);

    startObj(ids.contentId);
    pushText(`<< /Length ${streamBytes.length} >>\nstream\n`);
    pushBytes(streamBytes);
    pushText('endstream');
    endObj();

    startObj(ids.imageId);
    pushText(
      `<< /Type /XObject /Subtype /Image /Width ${page.imgWidth} /Height ${page.imgHeight} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpegBytes.length} >>\nstream\n`
    );
    pushBytes(page.jpegBytes);
    pushText('\nendstream');
    endObj();
  }

  const xrefOffset = currentOffset;
  const totalObjs = nextObjId;
  pushText(`xref\n0 ${totalObjs}\n`);
  pushText('0000000000 65535 f \n');
  for (let i = 1; i < totalObjs; i++) {
    const off = String(offsets[i]).padStart(10, '0');
    pushText(`${off} 00000 n \n`);
  }

  pushText(
    `trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  return new Blob(chunks, { type: 'application/pdf' });
}
