// Background Service Worker（MV3）
// 负责：接收翻译请求、经适配层统一入口调用翻译、管理配置。
// 注意：SW 会被回收，状态不依赖内存，配置走 storage。
// 本文件不含源类型 if-else 分支，所有源类型路由由适配层（shared/translator）处理。

import { overlayCopy } from '@/shared/i18n/overlays';
import { getUiLocale, watchUiLocale } from '@/shared/i18n/preference';
import { applyConfigMutation, describeRecipient, getRecipientDescription, getProviders, getSettings } from '@/shared/storage';
import {
  captureTranslationTarget,
  capabilitiesForTarget,
  translateWithAdapter,
  translateWithAdapterStream,
  translateBatchWithAdapterStream,
  testWithAdapter,
  getActiveSources,
  getTranslationCapabilities,
  setActiveSource,
} from '@/shared/translator';
import { createFullpageSessions } from '@/shared/fullpage/background-sessions';
import { resolveInitialTargetLang } from '@/shared/language-catalog';
import { isValidBatchTranslateChunks } from '@/shared/fullpage/batch-packer';
import { createPortSession, type PortLike } from '@/shared/transport/port-session';
import type {
  BackgroundCommand,
  BatchStreamPortMessage,
  BatchTranslateResult,
  DisplayMode,
  Message,
  StreamPortMessage,
} from '@/shared/types';

type BatchStreamRequestMessage = Extract<BatchStreamPortMessage, { type: 'request' }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isBatchStreamRequestMessage(value: unknown): value is BatchStreamRequestMessage {
  if (!isRecord(value)
    || value.type !== 'request'
    || typeof value.requestId !== 'string'
    || typeof value.targetLang !== 'string'
    || !isValidBatchTranslateChunks(value.chunks)) {
    return false;
  }
  return true;
}

type SelectionStreamRequestMessage = Extract<StreamPortMessage, { type: 'request' }>;

function isSelectionStreamRequestMessage(value: unknown): value is SelectionStreamRequestMessage {
  return isRecord(value) && value.type === 'request';
}

/** 把 WXT 注入的 browser Port 收窄为 PortSession 所需的最小接口（兼容类型差异）。 */
function asPortLike(port: unknown): PortLike {
  return port as PortLike;
}

export default defineBackground(() => {
  const sessions = createFullpageSessions(browser.storage.session);
  browser.tabs.onRemoved.addListener((tabId) => { void sessions.forget(tabId); });
  // 右键菜单「全文翻译」点击事件（v0.4.0 入口）。
  // MV3 约束：onClicked 监听必须顶层同步注册——SW 被菜单点击事件唤醒时，
  // 只有顶层同步注册能保证监听器在事件分发前已绑定；放进异步回调会丢事件。
  browser.contextMenus.onClicked.addListener((info, tab) => {
    // 菜单 id → 显示模式契约：fullpage-replace / fullpage-bilingual（后续任务以此为准）
    const modeMap: Record<string, DisplayMode> = {
      'fullpage-replace': 'replace',
      'fullpage-bilingual': 'bilingual',
    };
    // info.menuItemId 类型为 string | number，先收窄为 string 再查映射
    const mode = typeof info.menuItemId === 'string' ? modeMap[info.menuItemId] : undefined;
    if (!mode) return;
    // 空值守卫：devtools 等上下文下 tab / tab.id 可能缺失
    const tabId = tab?.id;
    if (tabId === undefined) return;
    const command: BackgroundCommand = { type: 'fullpage-translate', mode };
    void browser.tabs.sendMessage(tabId, command).catch(() => { /* protected tab */ });
  });

  // Register the install and click listeners synchronously for MV3 worker startup.
  // Serializing title updates keeps the last language preference authoritative.
  let menuUpdate = Promise.resolve();
  function refreshMenu(recreate = false): void {
    menuUpdate = menuUpdate.then(async () => {
      const { menu } = overlayCopy[await getUiLocale().catch(() => 'zh-CN' as const)];
      const items = [
        { id: 'fullpage', title: menu.root },
        { id: 'fullpage-replace', parentId: 'fullpage', title: menu.replace },
        { id: 'fullpage-bilingual', parentId: 'fullpage', title: menu.bilingual },
      ];
      if (recreate) {
        await browser.contextMenus.removeAll();
        for (const item of items) browser.contextMenus.create({ ...item, contexts: ['page'] });
      } else {
        for (const { id, title } of items) {
          try {
            await browser.contextMenus.update(id, { title });
          } catch {
            // Installation creates the menu if the worker starts before it exists.
          }
        }
      }
    }).catch(() => undefined);
  }
  browser.runtime.onInstalled.addListener(() => refreshMenu(true));
  watchUiLocale(() => refreshMenu());
  refreshMenu();

  browser.runtime.onMessage.addListener(async (message: Message, sender) => {
    try {
      switch (message.type) {
        case 'mutate-config': {
          const url = sender.url?.split(/[?#]/, 1)[0];
          if (url !== browser.runtime.getURL('/popup.html') && url !== browser.runtime.getURL('/options.html')) {
            const { background } = overlayCopy[await getUiLocale()];
            throw new Error(background.settingsPageRequired);
          }
          await applyConfigMutation(message.payload);
          return { ok: true };
        }
        case 'get-recipient': return await getRecipientDescription();
        case 'start-fullpage-session': {
          const tabId = sender.tab?.id;
          if (tabId === undefined) {
            const { background } = overlayCopy[await getUiLocale()];
            throw new Error(background.fullpageTabRequired);
          }
          const target = await captureTranslationTarget();
          return await sessions.open(tabId, target, {
            ...capabilitiesForTarget(target),
            targetLang: resolveInitialTargetLang(target.settings.defaultTargetLang, navigator.language).code,
            recipient: describeRecipient(target.settings, target.config, true),
          });
        }
        case 'translate': {
          if (message.sessionId !== undefined) {
            const { target, handle } = await sessions.require(sender.tab?.id, message.sessionId);
            return await translateWithAdapter({ ...message.payload, targetLang: handle.targetLang }, undefined, target);
          }
          return await translateWithAdapter(message.payload);
        }
        case 'test-provider': {
          return await testWithAdapter(message.payload);
        }
        case 'get-settings': {
          return await getSettings();
        }
        case 'get-providers': {
          return await getProviders();
        }
        case 'get-translation-capabilities': {
          return await getTranslationCapabilities();
        }
        case 'get-active-sources': {
          return await getActiveSources();
        }
        case 'set-active-source': {
          await setActiveSource(message.payload.id);
          return { ok: true };
        }
        default:
          return { error: overlayCopy[await getUiLocale()].background.unknownMessage };
      }
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // 流式翻译 port 长连接：content-script 经 browser.runtime.connect({name:'translate-stream'}) 建连
  browser.runtime.onConnect.addListener((port) => {
    if (port.name === 'fullpage-translate-batch-stream') {
      const session = createPortSession(asPortLike(port));
      let requestAccepted = false;
      port.onMessage.addListener((msg: unknown) => {
        if (session.isDisconnected() || requestAccepted || !isBatchStreamRequestMessage(msg)) {
          return;
        }
        requestAccepted = true;
        const { requestId, chunks } = msg;

        sessions.require(port.sender?.tab?.id, msg.sessionId).then(({ target, handle }) => translateBatchWithAdapterStream(
          { targetLang: handle.targetLang, chunks },
          (chunk) => {
            const message: BatchStreamPortMessage = { type: 'chunk', requestId, chunk };
            if (!session.send(message)) {
              throw new Error('Batch translation port disconnected');
            }
          },
          target,
          session.signal,
        ))
          .then(
            (result) => {
              const message: BatchStreamPortMessage = result.error
                ? { type: 'error', requestId, result }
                : { type: 'done', requestId, missingChunkIds: result.missingChunkIds };
              session.terminal(message);
            },
            (err) => {
              const result: BatchTranslateResult = {
                missingChunkIds: chunks.map((chunk) => chunk.chunkId),
                error: err instanceof Error ? err.message : String(err),
                errorType: 'network',
              };
              session.terminal({ type: 'error', requestId, result });
            },
          );
      });
      return;
    }

    if (port.name !== 'translate-stream') return;

    // 客户端可在流式期间断开（popup「停止」/ 关闭 popup）：
    // 此后不再向已断开的 port 写消息，避免 uncaught postMessage 错误。
    const session = createPortSession(asPortLike(port));
    let requestAccepted = false;

    port.onMessage.addListener((msg: unknown) => {
      if (session.isDisconnected() || requestAccepted || !isSelectionStreamRequestMessage(msg)) {
        return;
      }
      requestAccepted = true;
      const request = msg as SelectionStreamRequestMessage;

      translateWithAdapterStream(
        { text: request.text, targetLang: request.targetLang, sourceLang: request.sourceLang },
        (chunk) => {
          if (!session.send({ type: 'chunk', deltaText: chunk.deltaText })) {
            throw new Error('translate-stream port disconnected');
          }
        },
        session.signal,
        // popup「重试」传 skipLookup：绕过可能过期的缓存条目，翻译后覆盖（ADR-0002）
        request.accel,
        request.recipient,
      )
        .then(
          (result) => {
            const message: StreamPortMessage = result.error
              ? { type: 'error', result }
              : { type: 'done', result };
            session.terminal(message);
          },
          (err) => {
            if (session.isDisconnected()) return;
            session.terminal({
              type: 'error',
              result: {
                translatedText: '',
                error: err instanceof Error ? err.message : String(err),
                errorType: 'network',
              },
            });
          },
        );
    });
  });
});
