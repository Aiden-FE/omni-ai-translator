// 全文翻译领域类型 — 分段收集与翻译池

/** 分段状态 */
export type SegmentStatus = 'pending' | 'translating' | 'done' | 'failed';

/** 语义段内一个可独立回填的文本节点。 */
export interface SegmentTextPart {
  /** 段内文本节点序号 */
  id: number;
  /** 原页面文本节点引用 */
  node: Text;
  /** 收集时的原始文本（保留空白） */
  sourceText: string;
  /** 该部分的译文 */
  translatedText?: string;
}

/** 分段记录 — 一段可翻译文本及其状态 */
export interface SegmentRecord {
  /** 本次收集的唯一传输标识 */
  id: string;
  /** 所属元素 */
  el: HTMLElement;
  /** 直接子文本节点引用（渲染时把译文写入首个节点、其余置空，保留行内子元素结构） */
  textNodes: Text[];
  /** 原始文本（所有直接子文本节点的拼接，trim 后） */
  originalText: string;
  /** 译文（翻译成功后写入） */
  translatedText?: string;
  /** 语义段内的所有文本部分；传统平铺段不设置此字段 */
  parts?: SegmentTextPart[];
  /** 与 parts 一一对应的译文，用于保留行内标记结构 */
  translatedParts?: string[];
  /** 当前状态 */
  status: SegmentStatus;
  /** 错误类型（仅 status=failed 时存在） */
  errorType?: string;
  /** 渲染前各文本节点的原始 data 快照（供逐字节恢复原文，含原始空白；首次渲染时由渲染器写入） */
  originalTextNodesData?: string[];
  /** 用于 t3 渲染器挂载双语译文块的 host 元素 */
  blockHost?: HTMLElement;
  /** 加载状态标记宿主元素（markLoading 挂载，完成/失败/恢复时移除） */
  loadingMarkHost?: HTMLElement;
  /** 失败标记徽标宿主元素（markFailed 挂载，clearFailedMark/restoreAll 移除） */
  failedMarkHost?: HTMLElement;
}

/** 全文翻译进度，用于工具栏呈现 */
export interface TranslationProgress {
  /** 已完成处理的分段数 */
  completed: number;
  /** 本轮待翻译分段总数 */
  total: number;
  /** 翻译失败的分段数 */
  failed: number;
  /** 是否仍在翻译中 */
  active: boolean;
}

/** 分段收集选项 */
export interface SegmenterOptions {
  /** 是否跳过可见性检查（jsdom 环境下 getClientRects 恒空） */
  skipVisibilityCheck?: boolean;
}

/** 翻译池执行选项 */
export interface TranslatePoolOptions {
  /** 目标语言 */
  targetLang: string;
  sessionId?: string;
  /** 最大并发数，默认 3 */
  concurrency?: number;
  /** 会话级缓存 Map，key = `${targetLang}\u0000${originalText}` */
  cache: Map<string, string>;
  requestGate?: BatchRequestGate;
  /** 每个分段 settle 时的回调 */
  onSettled: (seg: SegmentRecord) => void;
  /** 中止信号，isActive 返回 false 时停止派发新段 */
  signal?: AbortSignal;
  /** 活跃回调：返回 true 表示翻译仍在进行中 */
  isActive?: () => boolean;
}

/** 可安全回填语义段所有文本节点的结构化译文。 */
export interface SemanticTranslation {
  /** 按语义段原始 part 顺序拼接的完整译文 */
  translatedText: string;
  /** 与 SegmentRecord.parts 一一对应的译文 */
  translatedParts: string[];
}

/** 多个 batch pool 调用之间共享的请求并发门。 */
export interface BatchRequestGate {
  /** 等待一个请求槽位；返回的 release 必须在 Port 终止后调用一次。 */
  acquire(): (() => void) | Promise<() => void>;
}

/** LLM 批量流式翻译池执行选项。 */
export interface BatchPoolOptions {
  /** 目标语言 */
  targetLang: string;
  sessionId?: string;
  /** 固定最多三个并行 batch Port */
  concurrency?: 3;
  /** 结构化语义译文缓存 */
  cache: Map<string, SemanticTranslation>;
  /** 跨 initial / viewport / dynamic / retry pool 共享的并发门 */
  requestGate?: BatchRequestGate;
  /** 每个分段状态变化时的回调 */
  onSettled: (segment: SegmentRecord) => void;
  /** 返回 false 时停止派发新的 batch，已在途请求继续收尾 */
  isActive?: () => boolean;
}

/** 翻译池执行结果 */
export interface TranslatePoolResult {
  /** 成功翻译的分段 */
  succeeded: SegmentRecord[];
  /** 失败的分段 */
  failed: SegmentRecord[];
}
