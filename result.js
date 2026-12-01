import { buildPdfFromCanvas } from './pdf-builder.js';

const MAX_CANVAS_DIM = 16384; // 浏览器 Canvas 安全最大边长上限

const pageMetaEl = document.getElementById('pageMeta');
const loadingBoxEl = document.getElementById('loadingBox');
const errorBoxEl = document.getElementById('errorBox');
const canvasContainerEl = document.getElementById('canvasContainer');
const canvas = document.getElementById('previewCanvas');
const saveImageBtn = document.getElementById('saveImageBtn');
const savePdfBtn = document.getElementById('savePdfBtn');
const pdfModeSelect = document.getElementById('pdfModeSelect');
const copyBtn = document.getElementById('copyBtn');
const statusToastEl = document.getElementById('statusToast');

let captureMeta = null;

function showToast(message, isError = false) {
  statusToastEl.textContent = message;
  statusToastEl.classList.toggle('error', isError);
}

function sanitizeFilename(name) {
  return (name || 'screenshot')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'screenshot';
}

function formatTimestamp(isoString) {
  const d = isoString ? new Date(isoString) : new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片片段加载失败'));
    img.src = src;
  });
}

async function stitchSlices(data) {
  const { totalWidth, totalHeight, dpr, slices } = data;

  let targetWidth = Math.round(totalWidth * dpr);
  let targetHeight = Math.round(totalHeight * dpr);
  let scale = 1;

  // 若超长页面超出浏览器 Canvas 尺寸限制，则等比缩放以保证完整输出
  if (targetWidth > MAX_CANVAS_DIM || targetHeight > MAX_CANVAS_DIM) {
    scale = Math.min(MAX_CANVAS_DIM / targetWidth, MAX_CANVAS_DIM / targetHeight);
    targetWidth = Math.floor(targetWidth * scale);
    targetHeight = Math.floor(targetHeight * scale);
  }

  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);

  for (const slice of slices) {
    const img = await loadImage(slice.dataUrl);
    const dx = Math.round(slice.x * dpr * scale);
    const dy = Math.round(slice.y * dpr * scale);
    const dw = Math.round(img.width * scale);
    const dh = Math.round(img.height * scale);
    ctx.drawImage(img, dx, dy, dw, dh);
  }
}

function downloadBlob(blob, filename) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    chrome.downloads.download(
      {
        url,
        filename,
        saveAs: true
      },
      (downloadId) => {
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve(downloadId);
        }
      }
    );
  });
}

function canvasToPngBlob() {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('生成 PNG 失败'));
    }, 'image/png');
  });
}

saveImageBtn.addEventListener('click', async () => {
  try {
    saveImageBtn.disabled = true;
    showToast('正在准备图片...');
    const blob = await canvasToPngBlob();
    const baseName = sanitizeFilename(captureMeta?.title);
    const ts = formatTimestamp(captureMeta?.capturedAt);
    await downloadBlob(blob, `${baseName}_${ts}.png`);
    showToast('图片保存窗口已打开');
  } catch (err) {
    showToast(`保存图片失败: ${err.message}`, true);
  } finally {
    saveImageBtn.disabled = false;
  }
});

savePdfBtn.addEventListener('click', async () => {
  try {
    savePdfBtn.disabled = true;
    showToast('正在生成 PDF...');
    const mode = pdfModeSelect?.value || 'single';
    const pdfBlob = buildPdfFromCanvas(canvas, { mode });
    const baseName = sanitizeFilename(captureMeta?.title);
    const ts = formatTimestamp(captureMeta?.capturedAt);
    await downloadBlob(pdfBlob, `${baseName}_${ts}.pdf`);
    showToast('PDF 保存窗口已打开');
  } catch (err) {
    showToast(`生成 PDF 失败: ${err.message}`, true);
  } finally {
    savePdfBtn.disabled = false;
  }
});

copyBtn.addEventListener('click', async () => {
  try {
    copyBtn.disabled = true;
    showToast('正在写入剪贴板...');
    const blob = await canvasToPngBlob();
    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': blob })
    ]);
    copyBtn.classList.add('success');
    copyBtn.textContent = '已复制 ✓';
    showToast('已复制到剪贴板');
    setTimeout(() => {
      copyBtn.classList.remove('success');
      copyBtn.textContent = '复制到剪贴板';
    }, 2000);
  } catch (err) {
    showToast(`复制失败: ${err.message}`, true);
  } finally {
    copyBtn.disabled = false;
  }
});

async function init() {
  const params = new URLSearchParams(window.location.search);
  const captureId = params.get('id');

  if (!captureId) {
    loadingBoxEl.classList.add('hidden');
    errorBoxEl.textContent = '缺少截图标识，请点击浏览器工具栏插件图标重新捕捉页面。';
    errorBoxEl.classList.remove('hidden');
    return;
  }

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'GET_CAPTURE',
      id: captureId
    });

    if (!response?.ok || !response.data) {
      throw new Error(response?.error || '未找到截图数据');
    }

    captureMeta = response.data;
    document.title = `保存截图 - ${captureMeta.title}`;
    pageMetaEl.textContent = `${captureMeta.title} (${captureMeta.totalWidth} × ${captureMeta.totalHeight} px)`;

    await stitchSlices(captureMeta);

    loadingBoxEl.classList.add('hidden');
    canvasContainerEl.classList.remove('hidden');
    saveImageBtn.disabled = false;
    savePdfBtn.disabled = false;
    copyBtn.disabled = false;
  } catch (err) {
    loadingBoxEl.classList.add('hidden');
    errorBoxEl.textContent = err.message || '加载截图失败';
    errorBoxEl.classList.remove('hidden');
    pageMetaEl.textContent = '加载失败';
  }
}

init();
