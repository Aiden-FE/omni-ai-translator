import type { UiLocale } from './locale';
import type { DisplayMode } from '../types';

interface OverlayCopy {
  selection: {
    shortLabel: string;
    label: string;
    resultTitle: string;
    loading: string;
    recipientUnavailable: string;
    genericError: string;
    confirmRecipient: (recipient: string) => string;
  };
  fullpage: {
    confirmRecipient: (recipient: string) => string;
    switchMode: Record<DisplayMode, string>;
    restore: string;
    retry: string;
    retryCount: (count: number) => string;
    retrySegment: string;
    collapse: string;
    collapseLabel: string;
    expandLabel: string;
    empty: string;
    loading: string;
    progress: (completed: number, total: number) => string;
    complete: (completed: number, total: number) => string;
    partial: (completed: number, total: number, failed: number) => string;
  };
  menu: { root: string } & Record<DisplayMode, string>;
  background: {
    settingsPageRequired: string;
    fullpageTabRequired: string;
    unknownMessage: string;
  };
}

export const overlayCopy: Record<UiLocale, OverlayCopy> = {
  'zh-CN': {
    selection: {
      shortLabel: '译',
      label: '翻译选中文本',
      resultTitle: 'LLM 翻译结果',
      loading: '翻译中…',
      recipientUnavailable: '暂时无法确认接收方，请重新选择文字后重试。',
      genericError: '翻译失败，请重试。',
      confirmRecipient: (recipient) => `将选中文字发送给 ${recipient} 进行翻译？`,
    },
    fullpage: {
      confirmRecipient: (recipient) => `全文翻译将发送本页正文。接收方：${recipient}。继续翻译？`,
      switchMode: { replace: '切换为双语对照', bilingual: '切换为替换' },
      restore: '恢复原文',
      retry: '重试失败段落',
      retryCount: (count) => `重试失败段落（${count} 个）`,
      retrySegment: '重试此段翻译',
      collapse: '收起',
      collapseLabel: '收起工具栏',
      expandLabel: '展开工具栏',
      empty: '未发现可翻译文本',
      loading: '全文翻译中…',
      progress: (completed, total) => `全文翻译 ${completed}/${total}`,
      complete: (completed, total) => `全文翻译完成 ${completed}/${total}`,
      partial: (completed, total, failed) => `已完成 ${completed}/${total}，失败 ${failed}`,
    },
    menu: {
      root: '全文翻译',
      replace: '翻译此页（替换）',
      bilingual: '翻译此页（双语对照）',
    },
    background: {
      settingsPageRequired: '需要扩展设置页面',
      fullpageTabRequired: '缺少全文翻译页面',
      unknownMessage: '未知的扩展消息类型',
    },
  },
  en: {
    selection: {
      shortLabel: 'Tr',
      label: 'Translate selected text',
      resultTitle: 'Translation result',
      loading: 'Translating…',
      recipientUnavailable: 'Could not confirm the recipient. Select the text again to retry.',
      genericError: 'Translation failed. Try again.',
      confirmRecipient: (recipient) => `Send the selected text to ${recipient} for translation?`,
    },
    fullpage: {
      confirmRecipient: (recipient) => `Full-page translation sends this page’s text to ${recipient}. Continue?`,
      switchMode: { replace: 'Switch to bilingual', bilingual: 'Switch to replacement' },
      restore: 'Restore original',
      retry: 'Retry failed sections',
      retryCount: (count) => `Retry ${count} failed ${count === 1 ? 'section' : 'sections'}`,
      retrySegment: 'Retry this section',
      collapse: 'Collapse',
      collapseLabel: 'Collapse toolbar',
      expandLabel: 'Expand toolbar',
      empty: 'No translatable text found',
      loading: 'Translating page…',
      progress: (completed, total) => `Translating page ${completed}/${total}`,
      complete: (completed, total) => `Page translation complete ${completed}/${total}`,
      partial: (completed, total, failed) => `Processed ${completed}/${total}, ${failed} failed`,
    },
    menu: {
      root: 'Translate page',
      replace: 'Translate this page (replace)',
      bilingual: 'Translate this page (bilingual)',
    },
    background: {
      settingsPageRequired: 'Open the extension settings page to change settings',
      fullpageTabRequired: 'No page available for full-page translation',
      unknownMessage: 'Unknown extension message type',
    },
  },
};
