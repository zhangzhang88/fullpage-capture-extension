// Service Worker: 协调整页滚动截图并将数据传递给结果页

const captures = new Map();
const MIN_CAPTURE_INTERVAL_MS = 560; // 遵守 Chrome captureVisibleTab 每秒 2 次的速率限制

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRestrictedUrl(url = '') {
  return (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('https://chromewebstore.google.com/') ||
    url.startsWith('https://chrome.google.com/webstore')
  );
}

async function setBadge(tabId, text, color = '#2563eb') {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color });
    await chrome.action.setBadgeText({ tabId, text });
  } catch {
    // 忽略标签页已关闭的情况
  }
}

async function clearBadge(tabId, delayMs = 1500) {
  setTimeout(async () => {
    try {
      await chrome.action.setBadgeText({ tabId, text: '' });
    } catch {
      // ignore
    }
  }, delayMs);
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id || isRestrictedUrl(tab.url)) {
    if (tab?.id) {
      await setBadge(tab.id, '!', '#dc2626');
      clearBadge(tab.id, 2500);
    }
    return;
  }

  const tabId = tab.id;
  await setBadge(tabId, '...', '#2563eb');

  try {
    // 注入内容脚本
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js']
    });

    // 初始化页面状态并获取尺寸
    const metrics = await chrome.tabs.sendMessage(tabId, { type: 'INIT_CAPTURE' });
    if (!metrics || !metrics.positions || metrics.positions.length === 0) {
      throw new Error('无法获取页面尺寸');
    }

    const slices = [];
    let lastCaptureTime = 0;

    for (let i = 0; i < metrics.positions.length; i++) {
      const pos = metrics.positions[i];
      const progress = Math.round(((i + 1) / metrics.positions.length) * 100);
      await setBadge(tabId, `${progress}%`, '#2563eb');

      // 滚动到目标位置（从第二帧起隐藏 fixed/sticky 元素避免重复遮挡）
      const actualPos = await chrome.tabs.sendMessage(tabId, {
        type: 'SCROLL_TO',
        x: pos.x,
        y: pos.y,
        hideFixed: i > 0
      });

      // 等待渲染稳定并满足 captureVisibleTab 节流间隔
      const elapsed = Date.now() - lastCaptureTime;
      const waitMs = Math.max(120, MIN_CAPTURE_INTERVAL_MS - elapsed);
      await sleep(waitMs);

      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
        format: 'png'
      });
      lastCaptureTime = Date.now();

      slices.push({
        dataUrl,
        x: actualPos.x,
        y: actualPos.y
      });
    }

    // 恢复页面原始状态
    await chrome.tabs.sendMessage(tabId, { type: 'FINISH_CAPTURE' });

    const captureId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    captures.set(captureId, {
      id: captureId,
      title: tab.title || '网页截图',
      url: tab.url || '',
      capturedAt: new Date().toISOString(),
      totalWidth: metrics.totalWidth,
      totalHeight: metrics.totalHeight,
      viewportWidth: metrics.viewportWidth,
      viewportHeight: metrics.viewportHeight,
      dpr: metrics.dpr,
      slices
    });

    await setBadge(tabId, 'OK', '#16a34a');
    clearBadge(tabId, 1500);

    await chrome.tabs.create({
      url: chrome.runtime.getURL(`result.html?id=${encodeURIComponent(captureId)}`)
    });
  } catch (err) {
    console.error('整页截图失败:', err);
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'FINISH_CAPTURE' });
    } catch {
      // ignore
    }
    await setBadge(tabId, 'ERR', '#dc2626');
    clearBadge(tabId, 2500);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'GET_CAPTURE') {
    const data = captures.get(message.id);
    if (data) {
      captures.delete(message.id);
      sendResponse({ ok: true, data });
    } else {
      sendResponse({ ok: false, error: '截图数据已过期或不存在，请重新捕捉页面。' });
    }
    return false;
  }
  return false;
});
