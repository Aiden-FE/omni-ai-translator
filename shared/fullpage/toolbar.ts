// 全文翻译悬浮工具栏 - 纯 DOM + Shadow DOM，不引 Vue（与 content script 侧零框架做法一致）
//
// 工具栏只发事件（callbacks），不直接操作翻译状态；状态编排全在 t5 orchestrator。
// 收起/展开属工具栏自身 UI 状态（非翻译状态），按钮点击直接管理 + 发通知回调。
//
// 样式隔离：宿主带 data-llm-translator（t2 分段排除、t5 观察器过滤、恢复清理均依赖）。
// shadow 边界天然隔离宿主脚本监听，按钮事件无需 stopPropagation。

import toolbarCss from '@/assets/fullpage-toolbar.css?inline';
import type { UiLocale } from '../i18n/locale';
import { overlayCopy } from '../i18n/overlays';
import type { DisplayMode } from '../types';
import type { TranslationProgress } from './types';

/** 工具栏回调 - 工具栏只发事件，不直接操作翻译状态 */
export interface ToolbarCallbacks {
  /** 切换显示模式（replace <-> bilingual），编排器处理后调 setMode 更新文案 */
  onSwitchMode: () => void;
  /** 恢复原文 */
  onRestore: () => void;
  /** 重试失败段落 */
  onRetry: () => void;
  /** 收起工具栏（toolbar 已自动 collapse 切换为迷你把手） */
  onCollapse: () => void;
  /** 从迷你把手恢复工具栏（toolbar 已自动 expand），可选 */
  onRecall?: () => void;
}

/** 工具栏 API - 由编排器持有，控制模式文案、失败计数与折叠状态 */
export interface ToolbarApi {
  /** 设置当前显示模式，翻转切换按钮文案 + title + aria-label */
  setMode(mode: DisplayMode): void;
  setLocale(locale: UiLocale): void;
  /** 设置全文翻译进度与状态文案 */
  setProgress(progress: TranslationProgress): void;
  /** 设置失败段落数：n>0 显示重试按钮并带计数徽标，n=0 隐藏 */
  setFailureCount(n: number): void;
  /**
   * 切换进度不定态脉冲(用于 chunker 流式收集阶段, total 未知)。
   * true: 进度行脱去 M/N 文案, 进入"全文翻译中…" + 走马灯动画。
   * false: 恢复 M/N 文案 + 真实进度。
   */
  setIndeterminate(on: boolean): void;
  /** 隐藏工具栏，显示迷你把手 */
  collapse(): void;
  /** 隐藏迷你把手，显示工具栏 */
  expand(): void;
  /** 移除全部宿主节点（幂等：恢复原文与页面卸载路径都可能调用） */
  destroy(): void;
}

/**
 * 创建悬浮翻译工具栏。
 *
 * 宿主 div[data-llm-translator] 挂载到 document.body，position:fixed 右下角，
 * z-index 2147483647（与 content.css trigger/panel 同级约定）。
 * attachShadow({mode:'open'}) 注入自足样式（?inline CSS），shadow 根显式重置继承属性。
 *
 * 工具栏与迷你把手互斥可见（通过 host[data-collapsed] 属性 CSS 切换）。
 *
 * @param callbacks - 事件回调，工具栏只发事件不直接操作翻译状态
 * @returns ToolbarApi
 */
export function createToolbar(callbacks: ToolbarCallbacks, initialLocale: UiLocale = 'zh-CN'): ToolbarApi {
  let locale = initialLocale;
  let mode: DisplayMode = 'replace';
  let lastProgress: TranslationProgress | undefined;
  let failureCount = 0;
  // ---- 宿主元素 ----
  const host = document.createElement('div');
  host.setAttribute('data-llm-translator', '');

  const shadow = host.attachShadow({ mode: 'open' });

  // 注入自足样式（shadow 根显式重置 font-family/color 等继承属性）
  const style = document.createElement('style');
  style.textContent = toolbarCss;
  shadow.appendChild(style);

  // ---- 工具栏容器 ----
  const toolbar = document.createElement('div');
  toolbar.className = 'llm-translator-toolbar';

  // ---- 翻译进度（固定高度，避免文案变化导致操作按钮跳动） ----
  const progress = document.createElement('div');
  progress.className = 'llm-translator-toolbar-progress';
  progress.setAttribute('role', 'status');
  progress.setAttribute('aria-live', 'polite');
  progress.setAttribute('aria-atomic', 'true');
  const progressSpinner = document.createElement('span');
  progressSpinner.className = 'llm-translator-toolbar-progress-spinner';
  progressSpinner.setAttribute('aria-hidden', 'true');
  progressSpinner.hidden = true;
  const progressText = document.createElement('span');
  progress.appendChild(progressSpinner);
  progress.appendChild(progressText);

  // ---- 切换模式按钮 ----
  const switchBtn = document.createElement('button');
  switchBtn.type = 'button';
  switchBtn.className = 'llm-translator-toolbar-btn llm-translator-toolbar-switch';
  switchBtn.addEventListener('click', () => callbacks.onSwitchMode());

  // ---- 恢复原文按钮 ----
  const restoreBtn = document.createElement('button');
  restoreBtn.type = 'button';
  restoreBtn.className = 'llm-translator-toolbar-btn';
  restoreBtn.addEventListener('click', () => callbacks.onRestore());

  // ---- 重试失败段落按钮（默认隐藏）----
  const retryBtn = document.createElement('button');
  retryBtn.type = 'button';
  retryBtn.className = 'llm-translator-toolbar-btn llm-translator-toolbar-retry';
  retryBtn.hidden = true;
  // 文案 span + 计数徽标 span（space-between 布局）
  const retryLabel = document.createElement('span');
  const retryBadge = document.createElement('span');
  retryBadge.className = 'llm-translator-retry-badge';
  retryBadge.textContent = '0';
  retryBtn.appendChild(retryLabel);
  retryBtn.appendChild(retryBadge);
  retryBtn.addEventListener('click', () => callbacks.onRetry());

  // ---- 收起按钮 ----
  const collapseBtn = document.createElement('button');
  collapseBtn.type = 'button';
  collapseBtn.className = 'llm-translator-toolbar-btn';
  // 收起属 UI 状态，toolbar 直接管理 + 发通知回调
  collapseBtn.addEventListener('click', () => {
    collapse();
    callbacks.onCollapse();
  });

  toolbar.appendChild(progress);
  toolbar.appendChild(switchBtn);
  toolbar.appendChild(restoreBtn);
  toolbar.appendChild(retryBtn);
  toolbar.appendChild(collapseBtn);
  shadow.appendChild(toolbar);

  // ---- 迷你把手（36px 圆形「译」按钮）----
  const miniHandle = document.createElement('button');
  miniHandle.type = 'button';
  miniHandle.className = 'llm-translator-mini-handle';
  // 展开属 UI 状态，toolbar 直接管理 + 发通知回调
  miniHandle.addEventListener('click', () => {
    expand();
    callbacks.onRecall?.();
  });
  shadow.appendChild(miniHandle);

  // ---- 挂载到文档 ----
  document.body.appendChild(host);

  let destroyed = false;

  // ---- ToolbarApi 实现 ----

  function setButtonCopy(button: HTMLButtonElement, text: string, label = text): void {
    button.textContent = text;
    button.title = label;
    button.setAttribute('aria-label', label);
  }

  function setMode(next: DisplayMode): void {
    mode = next;
    setButtonCopy(switchBtn, overlayCopy[locale].fullpage.switchMode[mode]);
  }

  function renderProgressCopy(): void {
    const copy = overlayCopy[locale].fullpage;
    if (host.hasAttribute('data-indeterminate')) {
      progressText.textContent = copy.loading;
      return;
    }
    if (!lastProgress) return;
    const { completed, total, failed, active } = lastProgress;
    if (total === 0) {
      progressText.textContent = copy.empty;
    } else if (active) {
      progressText.textContent = copy.progress(completed, total);
    } else if (failed > 0) {
      progressText.textContent = copy.partial(completed, total, failed);
    } else {
      progressText.textContent = copy.complete(completed, total);
    }
  }

  function setProgress(next: TranslationProgress): void {
    lastProgress = next;
    progress.classList.toggle('is-active', next.active);
    progressSpinner.hidden = !next.active;
    renderProgressCopy();
  }

  function setFailureCount(count: number): void {
    failureCount = count;
    const copy = overlayCopy[locale].fullpage;
    retryBtn.hidden = count <= 0;
    retryBadge.textContent = String(count);
    retryBtn.setAttribute('aria-label', count > 0 ? copy.retryCount(count) : copy.retry);
  }

  function setIndeterminate(on: boolean): void {
    host.toggleAttribute('data-indeterminate', on);
    if (on) renderProgressCopy();
    // Let the next progress update render the newly known total.
  }

  function setLocale(next: UiLocale): void {
    locale = next;
    host.lang = locale;
    const { fullpage, selection } = overlayCopy[locale];
    setMode(mode);
    setButtonCopy(restoreBtn, fullpage.restore);
    setButtonCopy(collapseBtn, fullpage.collapse, fullpage.collapseLabel);
    setButtonCopy(miniHandle, selection.shortLabel, fullpage.expandLabel);
    retryLabel.textContent = fullpage.retry;
    retryBtn.title = fullpage.retry;
    setFailureCount(failureCount);
    renderProgressCopy();
  }

  function collapse(): void {
    host.setAttribute('data-collapsed', '');
  }

  function expand(): void {
    host.removeAttribute('data-collapsed');
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    host.remove();
  }

  setLocale(initialLocale);
  return {
    setMode,
    setLocale,
    setProgress,
    setFailureCount,
    setIndeterminate,
    collapse,
    expand,
    destroy,
  };
}
