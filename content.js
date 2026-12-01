// Content Script: 测量页面尺寸、隐藏滚动条与重复的固定定位元素、执行精确滚动

(() => {
  if (window.__fullPageCaptureInstalled) return;
  window.__fullPageCaptureInstalled = true;

  let savedState = null;

  function hideScrollbars() {
    const style = document.createElement('style');
    style.id = '__fullpage_capture_style__';
    style.textContent = `
      html, body, * {
        scrollbar-width: none !important;
      }
      ::-webkit-scrollbar {
        display: none !important;
        width: 0 !important;
        height: 0 !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
    return style;
  }

  function findFixedElements() {
    const list = [];
    const all = document.querySelectorAll('*');
    for (const el of all) {
      const style = window.getComputedStyle(el);
      if (style.position === 'fixed' || style.position === 'sticky') {
        list.push({
          el,
          prevVisibility: el.style.visibility,
          prevTransition: el.style.transition
        });
      }
    }
    return list;
  }

  function setFixedVisibility(fixedList, hidden) {
    for (const item of fixedList) {
      if (hidden) {
        item.el.style.transition = 'none';
        item.el.style.visibility = 'hidden';
      } else {
        item.el.style.visibility = item.prevVisibility;
        item.el.style.transition = item.prevTransition;
      }
    }
  }

  function computePositions(totalWidth, totalHeight, viewportWidth, viewportHeight) {
    const positions = [];
    const maxY = Math.max(0, totalHeight - viewportHeight);
    const maxX = Math.max(0, totalWidth - viewportWidth);

    const ySteps = [0];
    let curY = 0;
    while (curY < maxY) {
      curY = Math.min(curY + viewportHeight, maxY);
      if (curY !== ySteps[ySteps.length - 1]) {
        ySteps.push(curY);
      }
    }

    const xSteps = [0];
    let curX = 0;
    while (curX < maxX) {
      curX = Math.min(curX + viewportWidth, maxX);
      if (curX !== xSteps[xSteps.length - 1]) {
        xSteps.push(curX);
      }
    }

    for (const y of ySteps) {
      for (const x of xSteps) {
        positions.push({ x, y });
      }
    }
    return positions;
  }

  function initCapture() {
    const docEl = document.documentElement;
    const body = document.body;

    const origScrollX = window.scrollX;
    const origScrollY = window.scrollY;
    const origScrollBehavior = docEl.style.scrollBehavior;

    docEl.style.scrollBehavior = 'auto';
    const styleEl = hideScrollbars();
    const fixedElements = findFixedElements();

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const totalWidth = Math.max(
      docEl.scrollWidth,
      body ? body.scrollWidth : 0,
      viewportWidth
    );
    const totalHeight = Math.max(
      docEl.scrollHeight,
      body ? body.scrollHeight : 0,
      viewportHeight
    );

    savedState = {
      origScrollX,
      origScrollY,
      origScrollBehavior,
      styleEl,
      fixedElements,
      fixedHidden: false
    };

    return {
      totalWidth,
      totalHeight,
      viewportWidth,
      viewportHeight,
      dpr: window.devicePixelRatio || 1,
      positions: computePositions(totalWidth, totalHeight, viewportWidth, viewportHeight)
    };
  }

  function finishCapture() {
    if (!savedState) return;
    setFixedVisibility(savedState.fixedElements, false);
    if (savedState.styleEl && savedState.styleEl.parentNode) {
      savedState.styleEl.parentNode.removeChild(savedState.styleEl);
    }
    document.documentElement.style.scrollBehavior = savedState.origScrollBehavior;
    window.scrollTo(savedState.origScrollX, savedState.origScrollY);
    savedState = null;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'INIT_CAPTURE') {
      sendResponse(initCapture());
      return false;
    }

    if (message?.type === 'SCROLL_TO') {
      if (savedState && message.hideFixed && !savedState.fixedHidden) {
        setFixedVisibility(savedState.fixedElements, true);
        savedState.fixedHidden = true;
      }
      window.scrollTo(message.x, message.y);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          sendResponse({
            x: window.scrollX,
            y: window.scrollY
          });
        });
      });
      return true;
    }

    if (message?.type === 'FINISH_CAPTURE') {
      finishCapture();
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
})();
