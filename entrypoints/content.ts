// Content Script — 划词翻译
// 交互模型：划词后出现一个浮动小触发按钮，点击触发才翻译，结果在浮层展示。
// 目标语言：默认浏览器首选语言（navigator.language）。
// 流式翻译：经 browser.runtime.Port 长连接接收 chunk，浮层渐进渲染译文 + 闪烁光标。
//
// 样式隔离：译文浮层(panel)渲染进一个 about:blank iframe(同源,可直接写 contentDocument)。
// iframe 是独立文档,宿主页面 CSS 无法穿透文档边界,彻底避免宿主对 p/code/h1 等语义标签
// 的颜色规则覆盖浮层——此前 color:inherit(PR #45)/Shadow DOM(PR #46)方案仍受宿主样式影响,
// 译文与暗底同色不可见。触发按钮(trigger)结构简单且自带显式色,保留在宿主 DOM;仅显示浮层做 iframe 隔离。

import '@/assets/content.css';
// content.css 以字符串注入浮层 iframe 文档(见 showPanel),不依赖宿主文档全局 CSS 穿透进 iframe。
import contentStyle from '@/assets/content.css?inline';
import { getTargetLang } from '@/shared/target-lang';
import type { UiLocale } from '@/shared/i18n/locale';
import { overlayCopy } from '@/shared/i18n/overlays';
import { getUiLocale, watchUiLocale } from '@/shared/i18n/preference';
import { localizeRecipient } from '@/shared/recipient-label';
import type { TranslateResult } from '@/shared/types';
import { errorFeedback } from '@/shared/translator/error';
import { renderMarkdown } from '@/shared/render/markdown';
import { createStreamPortSession, type StreamPortLike } from '@/shared/transport/stream-port-client';

export default defineContentScript({
  matches: ['<all_urls>'],
  main(ctx) {
    let trigger: HTMLButtonElement | null = null;
    // 浮层 iframe(宿主 DOM 中的容器元素)与其内部文档根(panelRoot,挂 .llm-translator-panel)
    let panelFrame: HTMLIFrameElement | null = null;
    let panelRoot: HTMLDivElement | null = null;
    let selectedText = '';

    let activeStream: ReturnType<typeof createStreamPortSession> | null = null;
    let returnFocus: HTMLElement | null = null;
    let returnRange: Range | null = null;
    let confirmedRecipient = '';
    let selectionGeneration = 0;
    let uiLocale: UiLocale = 'zh-CN';
    let localeRevision = 0;
    let refreshPanelCopy: (() => void) | null = null;

    function refreshTriggerCopy(): void {
      if (!trigger) return;
      const copy = overlayCopy[uiLocale].selection;
      trigger.lang = uiLocale;
      trigger.textContent = copy.shortLabel;
      trigger.title = copy.label;
      trigger.setAttribute('aria-label', copy.label);
    }

    async function refreshLocale(): Promise<void> {
      const revision = ++localeRevision;
      const locale = await getUiLocale();
      if (revision !== localeRevision || ctx.isInvalid) return;
      uiLocale = locale;
      refreshTriggerCopy();
      if (panelFrame) panelFrame.title = overlayCopy[uiLocale].selection.resultTitle;
      if (panelRoot) panelRoot.ownerDocument.documentElement.lang = uiLocale;
      refreshPanelCopy?.();
      syncPanelSize();
    }
    const updateLocale = () => { void refreshLocale().catch(() => undefined); };
    ctx.onInvalidated(watchUiLocale(updateLocale));
    updateLocale();

    function clearAll(restoreFocus = false) {
      selectionGeneration++;
      activeStream?.stop();
      activeStream = null;
      if (restoreFocus) {
        returnFocus?.focus({ preventScroll: true });
        if (returnRange?.commonAncestorContainer.isConnected) {
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(returnRange);
        }
      }
      returnFocus = null;
      returnRange = null;
      trigger?.remove();
      panelFrame?.remove();
      panelFrame = null;
      panelRoot = null;
      refreshPanelCopy = null;
      trigger = null;
      selectedText = '';
    }

    /** 同步浮层 iframe 元素宽高到内部 panelRoot 尺寸(内容驱动,最大宽 360px+内边距) */
    function syncPanelSize() {
      if (!panelFrame || !panelRoot) return;
      panelFrame.style.width = `${panelRoot.offsetWidth}px`;
      panelFrame.style.height = `${panelRoot.offsetHeight}px`;
    }

    function showPanel(key: 'loading' | 'recipientUnavailable', x: number, y: number) {
      // iframe 作为浮层容器挂在宿主 body;position:absolute 锚定文档原点,内部 panelRoot 沿用 pageX/pageY 定位
      panelFrame = document.createElement('iframe');
      panelFrame.className = 'llm-translator-panel-frame';
      panelFrame.title = overlayCopy[uiLocale].selection.resultTitle;
      panelFrame.style.left = `${x}px`;
      panelFrame.style.top = `${y}px`;
      document.body.appendChild(panelFrame);

      // about:blank 同源,可立即写 contentDocument;注入文档重置 + content.css 字符串
      // overflow:hidden:iframe 尺寸由 syncSize 贴合内容,本就不该内部滚动;消除 sub-pixel 溢出引发的
      // 上下/左右滚动条(垂直滚动条占宽度+panel max-content 不收缩→水平滚动条的连锁)。pre 等局部滚动用细窄半透明滚动条。
      const doc = panelFrame.contentDocument;
      if (!doc) return;
      doc.open();
      doc.write(
        '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' +
          'html,body{margin:0;padding:0;background:transparent;overflow:hidden;}' +
          '::-webkit-scrollbar{width:6px;height:6px;}' +
          '::-webkit-scrollbar-thumb{background:hsl(var(--translator-panel-foreground)/0.25);border-radius:3px;}' +
          '::-webkit-scrollbar-track{background:transparent;}' +
          '::-webkit-scrollbar-thumb:hover{background:hsl(var(--translator-panel-foreground)/0.4);}' +
          contentStyle +
          '</style></head><body></body></html>',
      );
      doc.close();
      doc.documentElement.lang = uiLocale;
      doc.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') { event.preventDefault(); clearAll(true); }
      });

      // panelRoot 挂 .llm-translator-panel;width:max-content 让宽度由内容决定(见 content.css),不依赖 iframe 宽度,打破塌陷循环
      panelRoot = doc.createElement('div');
      panelRoot.className = 'llm-translator-panel';
      panelRoot.setAttribute('role', 'status');
      panelRoot.setAttribute('aria-live', 'polite');
      panelRoot.tabIndex = -1;
      const root = panelRoot;
      refreshPanelCopy = () => { root.textContent = overlayCopy[uiLocale].selection[key]; };
      refreshPanelCopy();
      doc.body.appendChild(panelRoot);
      panelRoot.focus({ preventScroll: true });

      // 初始同步 iframe 宽高到 panelRoot 尺寸;后续内容变更由 doTranslate 内 syncSize 显式同步(确定性,不依赖 RO 跨 realm 时序)
      syncPanelSize();
    }

    /** 在浮层内渲染错误反馈（主行 + 引导次要行）。元素须在 iframe 文档内创建,沿用 panelRoot 所属文档。 */
    function renderError(targetPanel: HTMLDivElement, result: TranslateResult) {
      const doc = targetPanel.ownerDocument;
      const mainDiv = doc.createElement('div');
      mainDiv.className = 'llm-translator-error-main';
      const hintDiv = doc.createElement('div');
      hintDiv.className = 'llm-translator-error-hint';
      targetPanel.append(mainDiv, hintDiv);
      refreshPanelCopy = () => {
        const feedback = result.errorType ? errorFeedback(result.errorType, uiLocale) : undefined;
        const message = (uiLocale === 'zh-CN' ? result.error : undefined) || overlayCopy[uiLocale].selection.genericError;
        mainDiv.textContent = `❌ ${feedback?.main ?? message}`;
        hintDiv.textContent = feedback?.guidance ?? '';
        hintDiv.hidden = !feedback?.guidance;
      };
      refreshPanelCopy();
    }

    async function doTranslate(x: number, y: number) {
      const generation = selectionGeneration;
      const text = selectedText;
      if (!trigger || trigger.disabled) return;
      trigger.disabled = true;
      let recipient: unknown;
      let targetLang: string;
      try {
        [recipient, targetLang] = await Promise.all([
          browser.runtime.sendMessage({ type: 'get-recipient' }), getTargetLang(),
        ]);
        if (typeof recipient !== 'string' || !recipient) throw new Error(overlayCopy[uiLocale].selection.recipientUnavailable);
      } catch {
        if (generation === selectionGeneration) {
          clearAll(true);
          showPanel('recipientUnavailable', x, y);
        }
        return;
      }
      if (generation !== selectionGeneration) return;
      if (recipient !== confirmedRecipient) {
        const displayedRecipient = localizeRecipient(recipient, uiLocale);
        if (!window.confirm(overlayCopy[uiLocale].selection.confirmRecipient(displayedRecipient))) { clearAll(true); return; }
        confirmedRecipient = recipient;
      }
      trigger?.remove();
      trigger = null;
      showPanel('loading', x, y);
      // 捕获当前浮层引用,防止后续 clearAll/new doTranslate 改变 module-level 引用后旧 port 回调误操作
      const currentRoot = panelRoot;
      const currentDoc = panelFrame?.contentDocument ?? null;
      const currentFrame = panelFrame;
      // 显式同步当前浮层 iframe 宽高到 panelRoot 尺寸(内容驱动,确定性;每次内容变更后调用,避免高度溢出)
      const syncSize = () => {
        if (currentFrame && currentRoot) {
          currentFrame.style.width = `${currentRoot.offsetWidth}px`;
          currentFrame.style.height = `${currentRoot.offsetHeight}px`;
        }
      };


      let translatedText = '';
      let pendingDelta = '';
      let rafId: number | null = null;
      let firstChunkReceived = false;

      // 流式文本容器与光标元素（首次 chunk 到达时创建）
      let textContainer: HTMLSpanElement | null = null;
      let cursor: HTMLSpanElement | null = null;

      /** 首次 chunk 到达时初始化流式渲染结构：清空「翻译中…」，创建文本容器 + 光标 */
      function initStreamingUI() {
        if (!currentRoot || !currentDoc || firstChunkReceived) return;
        firstChunkReceived = true;
        refreshPanelCopy = null;
        currentRoot.textContent = '';

        textContainer = currentDoc.createElement('span');
        textContainer.className = 'llm-translator-stream-text';

        cursor = currentDoc.createElement('span');
        cursor.className = 'llm-translator-cursor';
        cursor.textContent = '▋';
        cursor.setAttribute('aria-hidden', 'true');

        currentRoot.appendChild(textContainer);
        currentRoot.appendChild(cursor);
        syncSize();
      }

      /** requestAnimationFrame 合批：将 pendingDelta 刷入 DOM */
      function flushPending() {
        if (pendingDelta && textContainer) {
          translatedText += pendingDelta;
          textContainer.textContent = translatedText;
          pendingDelta = '';
          syncSize();
        }
        rafId = null;
      }

      function scheduleFlush() {
        if (rafId === null) {
          rafId = requestAnimationFrame(flushPending);
        }
      }

      /** 移除光标，定稿 */
      function removeCursor() {
        cursor?.remove();
        cursor = null;
      }

      function cancelRaf() {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      }

      /** 异常断开 / 上游错误共用的收尾：刷出已收内容 + 渲染错误提示 */
      function renderFailure(result: TranslateResult) {
        cancelRaf();
        flushPending();
        removeCursor();
        if (!currentRoot) return;
        if (!firstChunkReceived) {
          currentRoot.textContent = '';
        }
        renderError(currentRoot, result);
        syncSize();
      }

      // port 生命周期（chunk/done/error 分发、终态后回调失效、异常断开归因）
      // 由 StreamPortSession 承担；此处只注入浮层渲染行为。
      activeStream = createStreamPortSession(
        browser.runtime.connect({ name: 'translate-stream' }) as unknown as StreamPortLike,
        { type: 'request', text, targetLang, recipient },
        {
          onChunk(deltaText) {
            initStreamingUI();
            pendingDelta += deltaText;
            scheduleFlush();
          },
          onDone(result) {
            refreshPanelCopy = null;
            cancelRaf();
            // 最终刷出
            if (pendingDelta) {
              translatedText += pendingDelta;
              pendingDelta = '';
            }
            removeCursor();
            // 以 done.result 为准（含完整译文）
            if (currentRoot && currentDoc) {
              if (firstChunkReceived && textContainer && result.translatedText) {
                // done 阶段:markdown 渲染(解析 → sanitize → innerHTML)
                // 移除流式 span,创建 md 渲染容器注入 sanitize 后的 HTML
                textContainer.remove();
                const mdContainer = currentDoc.createElement('div');
                mdContainer.className = 'llm-translator-md-render';
                mdContainer.innerHTML = renderMarkdown(result.translatedText);
                currentRoot.appendChild(mdContainer);
              } else if (!firstChunkReceived) {
                // 无 chunk 直接 done（理论上不会发生，但防御处理）
                currentRoot.textContent = '';
                const mdContainer = currentDoc.createElement('div');
                mdContainer.className = 'llm-translator-md-render';
                mdContainer.innerHTML = renderMarkdown(result.translatedText ?? '');
                currentRoot.appendChild(mdContainer);
              }
              syncSize();
            }
          },
          onError(result) {
            renderFailure(result);
          },
          onAbnormalDisconnect() {
            // SW 回收等异常路径 → 归入 network 错误
            renderFailure({
              translatedText: '',
              errorType: 'network',
            });
          },
        },
      );
    }

    // 划词后显示触发按钮
    function showTrigger(x: number, y: number) {
      const selection = window.getSelection();
      const text = selection?.toString().trim() ?? '';
      clearAll();
      if (!text || text.length > 5000) return;
      selectedText = text;

      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      returnRange = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
      trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.setAttribute('data-llm-translator', '');
      trigger.className = 'llm-translator-trigger';
      refreshTriggerCopy();
      trigger.style.left = `${x + 8}px`;
      trigger.style.top = `${y + 8}px`;
      // 阻止 mousedown/mouseup 冒泡,防止 document 监听器误触发重建或清除
      trigger.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      trigger.addEventListener('mouseup', (ev) => {
        ev.stopPropagation();
      });
      trigger.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const x = parseFloat(trigger!.style.left);
        const y = parseFloat(trigger!.style.top);
        void doTranslate(x, y);
      });
      document.body.appendChild(trigger);
    }

    document.addEventListener('mouseup', (event) => {
      if (trigger?.contains(event.target as Node) || event.target === panelFrame) return;
      showTrigger(event.pageX, event.pageY);
    });
    document.addEventListener('keyup', (event) => {
      if (event.key !== 'Shift' || !window.getSelection()?.toString().trim()) return;
      const selection = window.getSelection();
      if (!selection?.rangeCount) return;
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      showTrigger(rect.right + window.scrollX, rect.bottom + window.scrollY);
      trigger?.focus({ preventScroll: true });
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && (trigger || panelFrame)) {
        event.preventDefault();
        clearAll(true);
      }
    });

    // 点击空白处清除(浮层在 iframe 内,iframe 捕获其区域内事件,宿主 mousedown 仅在点宿主空白时触发)
    document.addEventListener('mousedown', (e) => {
      const target = e.target as Node;
      const onTrigger = trigger && trigger.contains(target);
      const onPanel = panelFrame && panelFrame.contains(target);
      if (!onTrigger && !onPanel) {
        clearAll();
      }
    });
  },
});
