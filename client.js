/**
 * Project Observer — browser half.
 *
 * A plain Module Loader client package for dsh-project-observer. It
 * contributes one right-sidebar page tab type (guide entry + keyed body/title),
 * a workspace-creation opt-in modal in `shell.overlay`, and the one-time
 * auto-open of the observer tab for enabled workspaces.
 *
 * Wire contract: see CONTRACT.md. The Host serves authenticated routes on the
 * shared `/api` channel; the browser calls them with same-origin relative URLs
 * (`api/project-observer.*`). The only module request is the host React
 * runtime, and every visible string is routed through the `projectObserver`
 * locale namespace.
 * Colors come exclusively from the allowed theme tokens.
 *
 * Sections in this file:
 *   1. loader wrapper, constants, small helpers
 *   2. locale dictionaries (zh + en)
 *   3. stylesheet (rendered as a React <style> element by each component)
 *   4. glyphs
 *   5. tiny observable store, HTTP helpers, error formatting
 *   6. safe lightweight Markdown renderer
 *   7. presentational sections and the ObserverPanel
 *   8. workspace opt-in modal (shell.overlay)
 *   9. auto-open controller and plugin apply()
 */
window.__ModuleLoader__.load({
  id: 'dsh-project-observer',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const Fragment = React.Fragment;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;

    // ---------------------------------------------------------------------
    // 1. Constants and small helpers
    // ---------------------------------------------------------------------

    const NS = 'projectObserver';
    const PACKAGE_ID = 'dsh-project-observer';
    const TAB_KIND = 'project-observer';
    const TAB_ID = PACKAGE_ID;
    const GUIDE_ENTRY_ID = 'project-observer';
    const GUIDE_ORDER = 35;
    const OVERLAY_ID = 'project-observer.opt-in';
    const POLL_MS = 2500;
    const DEFAULT_THRESHOLD = 0.8;
    const MAX_RECENT_CHANGES = 12;
    const MAX_OPEN_ATTEMPTS = 12;
    const MAX_FETCH_ATTEMPTS = 2;
    const DEFAULT_STATE_FILE = 'state/project-observer/state.json';

    const ROUTE_STATE = 'api/project-observer.state';
    const ROUTE_ENABLE = 'api/project-observer.enable';
    const ROUTE_REFRESH = 'api/project-observer.refresh';
    const ROUTE_INJECT = 'api/project-observer.inject';

    const STATUS_VALUES = ['disabled', 'idle', 'queued', 'scanning', 'analyzing', 'error'];
    const STATUS_KEYS = {
      disabled: 'statusDisabled',
      idle: 'statusIdle',
      queued: 'statusQueued',
      scanning: 'statusScanning',
      analyzing: 'statusAnalyzing',
      error: 'statusError',
      unknown: 'statusUnknown',
    };
    const MILESTONE_VALUES = ['done', 'active', 'pending'];
    const MILESTONE_KEYS = {
      done: 'milestoneDone',
      active: 'milestoneActive',
      pending: 'milestonePending',
      unknown: 'milestoneUnknown',
    };
    const CONFIDENCE_VALUES = ['high', 'medium', 'low'];
    const CONFIDENCE_KEYS = {
      high: 'confidenceHigh',
      medium: 'confidenceMedium',
      low: 'confidenceLow',
      unknown: 'confidenceUnknown',
    };
    const CHANGE_VALUES = ['added', 'modified', 'deleted'];
    const CHANGE_KEYS = {
      added: 'changeAdded',
      modified: 'changeModified',
      deleted: 'changeDeleted',
      other: 'changeOther',
    };
    const HANDOFF_REASON_KEYS = {
      pressure: 'handoffReasonPressure',
      'new-session': 'handoffReasonNewSession',
      manual: 'handoffReasonManual',
      unknown: 'handoffReasonUnknown',
    };
    const ERROR_CODE_KEYS = {
      'bad-request': 'errorCodeBadRequest',
      'session-not-found': 'errorCodeSessionNotFound',
      'workspace-not-found': 'errorCodeWorkspaceNotFound',
      'observer-not-enabled': 'errorCodeObserverNotEnabled',
      'no-observation-yet': 'errorCodeNoObservationYet',
      'session-not-live': 'errorCodeSessionNotLive',
      'refresh-rejected': 'errorCodeRefreshRejected',
      'inject-failed': 'errorCodeInjectFailed',
      'internal-error': 'errorCodeInternalError',
      network: 'errorCodeNetwork',
      'invalid-response': 'errorCodeInvalidResponse',
      aborted: 'errorCodeAborted',
      timeout: 'errorCodeTimeout',
      'ui-workspace-unavailable': 'errorCodeUiWorkspaceUnavailable',
    };

    function isRecord(value) {
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    }

    function finiteNumber(value) {
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    }

    function nonEmptyString(value) {
      if (typeof value !== 'string') return '';
      return value.trim();
    }

    function clamp(value, min, max) {
      return Math.min(max, Math.max(min, value));
    }

    function normalizeStatus(status) {
      return typeof status === 'string' && STATUS_VALUES.indexOf(status) !== -1 ? status : 'unknown';
    }

    function normalizeMilestoneStatus(status) {
      return typeof status === 'string' && MILESTONE_VALUES.indexOf(status) !== -1 ? status : 'unknown';
    }

    function normalizeConfidence(value) {
      return typeof value === 'string' && CONFIDENCE_VALUES.indexOf(value) !== -1 ? value : 'unknown';
    }

    function normalizeChangeAction(action) {
      return typeof action === 'string' && CHANGE_VALUES.indexOf(action) !== -1 ? action : 'other';
    }

    function normalizeHandoffReason(reason) {
      return typeof reason === 'string' && Object.hasOwn(HANDOFF_REASON_KEYS, reason) && reason !== 'unknown'
        ? reason
        : 'unknown';
    }

    function statusLabel(t, status) {
      return t(STATUS_KEYS[normalizeStatus(status)] || STATUS_KEYS.unknown);
    }

    function milestoneStatusLabel(t, status) {
      return t(MILESTONE_KEYS[normalizeMilestoneStatus(status)] || MILESTONE_KEYS.unknown);
    }

    function confidenceLabel(t, value) {
      return t(CONFIDENCE_KEYS[normalizeConfidence(value)] || CONFIDENCE_KEYS.unknown);
    }

    function normalizePathList(value) {
      const paths = [];
      if (!Array.isArray(value)) return paths;
      for (const raw of value) {
        if (typeof raw !== 'string') continue;
        const item = raw.trim();
        if (item !== '' && paths.indexOf(item) === -1) paths.push(item);
      }
      return paths;
    }

    function changeActionLabel(t, action) {
      return t(CHANGE_KEYS[normalizeChangeAction(action)] || CHANGE_KEYS.other);
    }

    function handoffReasonLabel(t, reason) {
      return t(HANDOFF_REASON_KEYS[normalizeHandoffReason(reason)] || HANDOFF_REASON_KEYS.unknown);
    }

    function formatPercent(ratio) {
      if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return '';
      return `${Math.round(ratio * 100)}%`;
    }

    function formatNumber(value, localeId) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return '';
      try {
        return new Intl.NumberFormat(localeId || undefined).format(value);
      } catch (error) {
        return String(Math.round(value));
      }
    }

    function formatDateTime(ms, localeId) {
      const value = finiteNumber(ms);
      if (value === null || value <= 0) return '';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '';
      const options = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' };
      try {
        return new Intl.DateTimeFormat(localeId || undefined, options).format(date);
      } catch (error) {
        try {
          return new Intl.DateTimeFormat(undefined, options).format(date);
        } catch (fallbackError) {
          return date.toLocaleString();
        }
      }
    }

    function formatMoment(ms, localeId) {
      const value = finiteNumber(ms);
      if (value === null || value <= 0) return '';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '';
      const now = new Date();
      const sameDay = date.getFullYear() === now.getFullYear()
        && date.getMonth() === now.getMonth()
        && date.getDate() === now.getDate();
      const options = sameDay
        ? { hour: '2-digit', minute: '2-digit' }
        : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' };
      try {
        return new Intl.DateTimeFormat(localeId || undefined, options).format(date);
      } catch (error) {
        try {
          return new Intl.DateTimeFormat(undefined, options).format(date);
        } catch (fallbackError) {
          return date.toLocaleString();
        }
      }
    }

    function formatBytes(size) {
      const value = finiteNumber(size);
      if (value === null || value < 0) return '';
      if (value < 1024) return `${Math.round(value)} B`;
      const units = ['KB', 'MB', 'GB', 'TB'];
      let amount = value / 1024;
      let unit = 0;
      while (amount >= 1024 && unit < units.length - 1) {
        amount /= 1024;
        unit += 1;
      }
      const rounded = amount >= 10 ? String(Math.round(amount)) : amount.toFixed(1).replace(/\.0$/, '');
      return `${rounded} ${units[unit]}`;
    }

    /** The label a workspace shows: automatic default titles follow the active locale. */
    function workspaceTitle(workspace, t) {
      const raw = workspace && typeof workspace.title === 'string' ? workspace.title.trim() : '';
      if (raw === 'default-workspace') return t('workspaceDefaultName');
      if (raw === '') return t('panelWorkspaceFallback');
      return raw;
    }

    function resolveThreshold(value) {
      const raw = finiteNumber(value);
      if (raw === null || raw <= 0 || raw > 1) return DEFAULT_THRESHOLD;
      return raw;
    }

    /** Pick current pressure first, then the latest recorded pressure; ratio may be derived. */
    function pickPressure(observer) {
      if (!isRecord(observer)) return null;
      const candidates = [];
      if (isRecord(observer.currentPressure)) candidates.push({ source: observer.currentPressure, fromCurrent: true });
      if (isRecord(observer.pressure)) candidates.push({ source: observer.pressure, fromCurrent: false });
      for (const candidate of candidates) {
        const source = candidate.source;
        const pressureTokens = finiteNumber(source.pressureTokens);
        const contextWindow = finiteNumber(source.contextWindow);
        let ratio = finiteNumber(source.ratio);
        if (ratio === null && pressureTokens !== null && contextWindow !== null && contextWindow > 0) {
          ratio = pressureTokens / contextWindow;
        }
        if (ratio === null) continue;
        return {
          ratioRaw: ratio,
          ratio: Math.max(0, ratio),
          pressureTokens,
          contextWindow,
          fromCurrent: candidate.fromCurrent,
        };
      }
      return null;
    }

    function isBaselineEmpty(observer) {
      if (!isRecord(observer)) return false;
      if (observer.baselineReady === true) return false;
      if (finiteNumber(observer.lastObservedAt) !== null) return false;
      const count = finiteNumber(observer.observationCount);
      return count === null || count <= 0;
    }

    function stateUrl(params) {
      const query = new URLSearchParams();
      if (typeof params.sessionId === 'string' && params.sessionId !== '') query.set('sessionId', params.sessionId);
      if (typeof params.workspaceId === 'string' && params.workspaceId !== '') query.set('workspaceId', params.workspaceId);
      const text = query.toString();
      return text === '' ? ROUTE_STATE : `${ROUTE_STATE}?${text}`;
    }

    // ---------------------------------------------------------------------
    // 2. Locale dictionaries
    // ---------------------------------------------------------------------

    const ZH = {
      tabTitle: '项目观测者（预览版）',
      guideTitle: '项目观测者（预览版）',
      guideDescription: '观测项目产物，交接给新对话',
      workspaceDefaultName: '默认工作区',
      panelTitle: '项目观测者（预览版）',
      panelAria: '项目观测者（预览版）面板',
      panelScrollAria: '观测内容',
      panelLoading: '正在读取观测状态…',
      panelWorkspaceFallback: '未命名工作区',
      panelUnavailableTitle: '项目观测者（预览版）尚未就绪',
      panelUnavailableBody: '暂时没有从服务端获得项目观测者（预览版）的观测状态，请稍后重试。',
      panelNoWorkspaceTitle: '当前对话未关联工作区',
      panelNoWorkspaceBody: '项目观测者（预览版）只观测已注册工作区中的项目产物。请从工作区下的对话中打开此面板。',
      panelEmptyBaselineTitle: '尚未完成首次观测',
      panelEmptyBaselineBody: '项目观测者（预览版）已开启。首次扫描项目产物完成后，这里会显示观测理解、推测进度和下一步建议。',
      panelEmptyBaselineAction: '也可以点击底部“立即观测”立即开始扫描。',
      panelLastObserved: '最后观测：{time}',
      panelLastChecked: '上次扫描：{time}',
      panelNoChangesSince: '上次扫描未发现文件变化（未调用模型）。',
      panelNeverObserved: '尚未观测',
      panelScanTruncated: '项目较大，扫描已截断，本次观测只覆盖了部分文件。',
      statusDisabled: '未开启',
      statusIdle: '持续观测中',
      statusQueued: '排队中',
      statusScanning: '扫描中',
      statusAnalyzing: '分析中',
      statusError: '出错',
      statusUnknown: '未知',
      sectionProgress: '推测进度',
      sectionPhase: '当前阶段',
      sectionPressure: '上下文压力',
      sectionUnderstanding: '观测理解',
      sectionMilestones: '里程碑',
      sectionNextSteps: '建议下一步',
      sectionKeyFiles: '关键文件',
      sectionRisks: '风险与待确认',
      sectionRecentChanges: '最近变更',
      sectionHandoff: '交接摘要',
      sectionDetails: '观测信息',
      progressUnknown: '暂无法估算进度。',
      progressUnknownShort: '未知',
      progressPhaseFallback: '尚未识别阶段',
      progressValueText: '阶段：{phase}；推测进度：{percent}%',
      pressureUnknown: '暂无上下文压力数据。',
      pressureUnknownShort: '暂无数据',
      pressureValue: '{percent}% · 已用 {used} / {window} tokens',
      pressurePercentOnly: '{percent}%',
      pressureThreshold: '交接阈值：{percent}%',
      pressureRecordedNote: '来自最近一次观测记录。',
      pressureHighTitle: '上下文压力偏高',
      pressureHandoffTitle: '建议新开对话',
      pressureHighBody: '当前上下文已使用 {percent}%（交接阈值 {threshold}%）。建议新开对话继续推进，由新对话接手交接摘要。',
      pressureHighBodyManual: '当前上下文已使用 {percent}%（交接阈值 {threshold}%）。自动交接已关闭，请新开对话后手动点击“注入当前对话”。',
      pressureHandoffRecommended: '观测者建议现在交接。',
      pressureManualHint: '请手动新开对话，并点击“注入当前对话”带入交接摘要。',
      understandingEmpty: '观测者尚未生成观测理解。',
      understandingDisclaimer: '以下内容由观测者依据工作区产物推断，可能不完整或已过时；请以实际文件与测试结果为准。',
      milestonesEmpty: '尚未识别里程碑。',
      nextStepsEmpty: '暂无下一步建议。',
      keyFilesEmpty: '尚未识别关键文件。',
      keyFilesAria: '关键文件列表',
      evidenceLabel: '依据文件',
      relatedFilesLabel: '相关文件',
      risksEmpty: '暂未发现明显风险。',
      changesEmpty: '最近没有检测到文件变更。',
      changesMore: '另有 {count} 项变更未列出。',
      milestoneDone: '已完成',
      milestoneActive: '进行中',
      milestonePending: '待开始',
      milestoneUnknown: '未标记',
      changeAdded: '新增',
      changeModified: '修改',
      changeDeleted: '删除',
      changeOther: '变更',
      handoffEmpty: '观测者还没有生成交接摘要。',
      handoffNoSession: '当前没有可注入交接摘要的活跃对话。',
      handoffInjectionPending: '已排队：交接摘要将在下一次模型步骤或发送消息时生效。',
      handoffInjected: '交接摘要已注入当前对话（{time}）。',
      handoffInjectedPlain: '交接摘要已注入当前对话。',
      handoffNotInjected: '交接摘要尚未注入当前对话。',
      handoffNewConversationReady: '这是一个新对话；发送首条消息时会带入交接摘要。',
      handoffNewConversationIdle: '尚未检测到需要交接的上下文压力；达到交接阈值后，新开对话会自动带入交接摘要，也可现在手动注入。',
      handoffNewConversationNotEligible: '此对话类型（如 fork 或子对话）不会自动带入交接摘要，可手动注入。',
      handoffReadyBanner: '新对话已就绪：发送首条消息时会自动带入交接摘要。',
      handoffAutoHandoffOn: '自动交接已开启：上下文压力达到交接阈值后，新对话会带入交接摘要。',
      handoffAutoHandoffOff: '自动交接已关闭，可在需要时手动注入交接摘要。',
      handoffNotLive: '当前对话不在线，暂时无法注入交接摘要。',
      handoffLastTitle: '最近一次交接摘要',
      handoffLastReason: '原因：{reason}',
      handoffLastTime: '时间：{time}',
      handoffReasonPressure: '上下文压力',
      handoffReasonNewSession: '新对话',
      handoffReasonManual: '手动注入',
      handoffReasonUnknown: '其他',
      handoffChipPending: '待生效',
      handoffChipInjected: '已注入',
      handoffChipNotInjected: '未注入',
      metaModel: '分析模型',
      metaModelValue: '{provider} / {model}',
      metaModelUnknown: '尚未确定',
      metaConfidence: '置信度',
      confidenceHigh: '高',
      confidenceMedium: '中',
      confidenceLow: '低',
      confidenceUnknown: '未知',
      metaObservations: '观测次数',
      metaObservationsValue: '{count} 次',
      metaUnknown: '未知',
      metaFiles: '文件产物',
      metaFilesValue: '{files} 个文件（{text} 个文本文件）',
      metaFilesSimple: '{files} 个文件',
      metaFilesUnknown: '尚未扫描',
      metaLanguage: '观测叙述语言',
      languageZh: '中文',
      languageEn: 'English',
      privacyTitle: '隐私说明',
      privacyBody: '隐私：观测记忆仅保存在本机 {file}；独立分析时，文件清单与文本节选会发送给所选模型路由；不会读取对话内容或用户请求。',
      privacyBodyGeneric: '隐私：观测记忆仅保存在本机 {file}；独立分析时，文件清单与文本节选会发送给所选模型路由。',
      disabledTitle: '项目观测者（预览版）尚未开启',
      disabledBody: '开启后，项目观测者（预览版）会在独立上下文中扫描工作区的项目产物，维护观测理解、推测进度、里程碑、风险与建议下一步；当上下文压力达到交接阈值后，新对话会带入交接摘要。它不会读取对话内容。',
      actionsEnable: '开启观测者',
      actionsEnabling: '正在开启…',
      actionsRefresh: '立即观测',
      actionsRefreshing: '正在扫描…',
      actionsInject: '注入当前对话',
      actionsInjecting: '正在排队…',
      actionsInjectPending: '待生效…',
      actionsInjectUnavailable: '当前对话不在线，或项目观测者（预览版）尚未生成交接摘要。',
      actionsInjectHint: '把交接摘要排队注入当前对话；若当前没有待处理步骤，会在下次发送消息时生效。',
      actionsNewConversation: '新开对话继续推进',
      actionsRetry: '重试',
      actionsDismiss: '关闭提示',
      toggleLabel: '为“{name}”开启项目观测者（预览版）',
      toggleTurnOn: '开启观测者',
      toggleTurnOff: '关闭观测者',
      errorLoadTitle: '无法读取项目观测者（预览版）状态',
      errorAction: '操作失败：{message}',
      errorBackground: '刷新项目观测者（预览版）状态失败：{message}',
      errorUnknown: '发生未知错误。',
      errorUnknownWithMessage: '{message}',
      errorHttp: '服务返回错误（HTTP {status}）。',
      errorCodeBadRequest: '请求参数无效。',
      errorCodeSessionNotFound: '找不到当前对话，可能已被删除或关闭。',
      errorCodeWorkspaceNotFound: '找不到当前工作区，可能是尚未注册或已被删除。',
      errorCodeObserverNotEnabled: '项目观测者（预览版）尚未开启，请先开启项目观测者（预览版）。',
      errorCodeNoObservationYet: '观测者还没有可用的观测结果，请稍后再试。',
      errorCodeSessionNotLive: '当前对话不在线，无法注入交接摘要。',
      errorCodeRefreshRejected: '观测请求未被接受，请稍后重试。',
      errorCodeInjectFailed: '注入交接摘要失败，请稍后重试。',
      errorCodeNetwork: '无法连接到项目观测者（预览版）服务。',
      errorCodeInvalidResponse: '观测者返回了无法解析的响应。',
      errorCodeAborted: '请求已取消。',
      errorCodeUiWorkspaceUnavailable: '当前环境无法自动新开对话，请手动新建对话。',
      errorCodeInternalError: '项目观测者（预览版）服务内部错误。',
      errorCodeTimeout: '请求超时，请重试。',
      modalTitle: '为“{name}”开启项目观测者（预览版）？',
      modalDescription: '项目观测者（预览版）在独立上下文中读取此工作区的项目产物，生成观测理解、推测进度与交接摘要；不会读取对话内容。',
      modalPointArtifacts: '仅读取项目产物文件；不读取对话内容、用户请求或工具输出。',
      modalPointContext: '观测与模型分析在独立上下文中完成，不占用当前对话历史。',
      modalPointHandoff: '仅当上下文压力达到交接阈值后，新对话首条消息才会带入交接摘要；也可随时手动注入当前对话。',
      modalPointModel: '仅在建立基线、检测到文件变化或手动刷新时发起独立模型请求；文件清单与节选会发送给所选模型路由。',
      modalPointLocal: '观测者记忆仅保存在本机；只有需要交接时，才会把交接快照作为上下文注入记录写入当前对话历史。',
      modalPathLabel: '工作区路径：{path}',
      modalLaterHint: '暂不开启后，仍可在右侧边栏的“项目观测者（预览版）”中开启。',
      modalEnable: '开启观测者',
      modalEnabling: '正在开启…',
      modalSkip: '暂不开启',
      modalClose: '关闭',
      observerErrorTitle: '最近一次观测失败',
      observerErrorFallback: '观测者报告了错误，但未提供详细信息。',
    };

    const EN = {
      tabTitle: 'Project Observer',
      guideTitle: 'Project Observer',
      guideDescription: 'Observe artifacts and hand off to new chats',
      workspaceDefaultName: 'Default workspace',
      panelTitle: 'Project Observer',
      panelAria: 'Project Observer panel',
      panelScrollAria: 'Observer content',
      panelLoading: 'Loading observer state…',
      panelWorkspaceFallback: 'Untitled workspace',
      panelUnavailableTitle: "Project Observer isn't ready yet",
      panelUnavailableBody: "Project Observer state isn't available from the server yet. Try again in a moment.",
      panelNoWorkspaceTitle: "This conversation isn't in a workspace",
      panelNoWorkspaceBody: 'Project Observer watches project artifacts in registered workspaces. Open this panel from a conversation in a workspace.',
      panelEmptyBaselineTitle: 'No observation yet',
      panelEmptyBaselineBody: 'Project Observer is on. Once its first scan of project artifacts finishes, its observed understanding, estimated progress, and recommended next steps appear here.',
      panelEmptyBaselineAction: 'You can also use “Observe now” below to start a scan right away.',
      panelLastObserved: 'Last observed: {time}',
      panelLastChecked: 'Last scanned: {time}',
      panelNoChangesSince: 'The last scan found no file changes (no model call).',
      panelNeverObserved: 'Not observed yet',
      panelScanTruncated: 'Scan was truncated for this large project; only some files were covered.',
      statusDisabled: 'Off',
      statusIdle: 'Watching',
      statusQueued: 'Queued',
      statusScanning: 'Scanning',
      statusAnalyzing: 'Analyzing',
      statusError: 'Error',
      statusUnknown: 'Unknown',
      sectionProgress: 'Estimated progress',
      sectionPhase: 'Current phase',
      sectionPressure: 'Context pressure',
      sectionUnderstanding: 'Observed understanding',
      sectionMilestones: 'Milestones',
      sectionNextSteps: 'Recommended next steps',
      sectionKeyFiles: 'Key files',
      sectionRisks: 'Risks and open items',
      sectionRecentChanges: 'Recent changes',
      sectionHandoff: 'Handoff summary',
      sectionDetails: 'Observer details',
      progressUnknown: "Progress can't be estimated yet.",
      progressUnknownShort: 'Unknown',
      progressPhaseFallback: 'Phase not identified yet',
      progressValueText: 'Phase: {phase}; estimated progress: {percent}%',
      pressureUnknown: 'No context pressure data yet.',
      pressureUnknownShort: 'No data',
      pressureValue: '{percent}% · {used} / {window} tokens used',
      pressurePercentOnly: '{percent}%',
      pressureThreshold: 'Handoff threshold: {percent}%',
      pressureRecordedNote: 'From the latest recorded observation.',
      pressureHighTitle: 'Context pressure is high',
      pressureHandoffTitle: 'Consider a new conversation',
      pressureHighBody: 'The context is at {percent}% (handoff threshold {threshold}%). Start a new conversation to continue with the handoff summary.',
      pressureHighBodyManual: 'The context is at {percent}% (handoff threshold {threshold}%). Auto handoff is off; start a new conversation and use “Inject into conversation”.',
      pressureHandoffRecommended: 'The observer recommends handing off now.',
      pressureManualHint: 'Start a new conversation manually and use “Inject into conversation” to carry the handoff summary.',
      understandingEmpty: "The observer hasn't written an observed understanding yet.",
      understandingDisclaimer: 'Inferred by the observer from workspace artifacts; it may be incomplete or stale. Verify against the actual files and tests.',
      milestonesEmpty: 'No milestones identified yet.',
      nextStepsEmpty: 'No recommended next steps yet.',
      keyFilesEmpty: 'No key files identified yet.',
      keyFilesAria: 'Key files',
      evidenceLabel: 'Evidence',
      relatedFilesLabel: 'Related files',
      risksEmpty: 'No notable risks or open items found.',
      changesEmpty: 'No recent file changes detected.',
      changesMore: '{count} more not shown.',
      milestoneDone: 'Done',
      milestoneActive: 'In progress',
      milestonePending: 'Pending',
      milestoneUnknown: 'Unmarked',
      changeAdded: 'Added',
      changeModified: 'Modified',
      changeDeleted: 'Deleted',
      changeOther: 'Changed',
      handoffEmpty: "The observer hasn't written a handoff summary yet.",
      handoffNoSession: 'No live conversation is available to receive the handoff summary.',
      handoffInjectionPending: 'Queued: the handoff summary takes effect at the next model step or when you send your next message.',
      handoffInjected: 'Handoff summary injected into this conversation ({time}).',
      handoffInjectedPlain: 'Handoff summary injected into this conversation.',
      handoffNotInjected: "The handoff summary hasn't been injected into this conversation yet.",
      handoffNewConversationReady: 'This is a new conversation; the handoff summary is carried in with the first message.',
      handoffNewConversationIdle: 'No handoff-triggering context pressure has been detected yet; after the threshold is reached, a new conversation carries the handoff summary, or inject it manually now.',
      handoffNewConversationNotEligible: 'This conversation type (for example a fork or side conversation) does not receive the handoff summary automatically; you can inject it manually.',
      handoffReadyBanner: 'New conversation ready: the handoff summary will be carried in with your first message.',
      handoffAutoHandoffOn: 'Auto handoff is on: after context pressure reaches the handoff threshold, a new conversation carries the handoff summary.',
      handoffAutoHandoffOff: 'Auto handoff is off; inject the handoff summary manually when needed.',
      handoffNotLive: "This conversation isn't live, so the handoff summary can't be injected right now.",
      handoffLastTitle: 'Last handoff summary',
      handoffLastReason: 'Reason: {reason}',
      handoffLastTime: 'Time: {time}',
      handoffReasonPressure: 'Context pressure',
      handoffReasonNewSession: 'New conversation',
      handoffReasonManual: 'Manual injection',
      handoffReasonUnknown: 'Other',
      handoffChipPending: 'Pending',
      handoffChipInjected: 'Injected',
      handoffChipNotInjected: 'Not injected',
      metaModel: 'Analysis model',
      metaModelValue: '{provider} / {model}',
      metaModelUnknown: 'Not selected yet',
      metaConfidence: 'Confidence',
      confidenceHigh: 'High',
      confidenceMedium: 'Medium',
      confidenceLow: 'Low',
      confidenceUnknown: 'Unknown',
      metaObservations: 'Observations',
      metaObservationsValue: '{count}',
      metaUnknown: 'Unknown',
      metaFiles: 'Artifact files',
      metaFilesValue: '{files} total ({text} text)',
      metaFilesSimple: '{files} total',
      metaFilesUnknown: 'Not scanned yet',
      metaLanguage: 'Observer narrative language',
      languageZh: 'Chinese',
      languageEn: 'English',
      privacyTitle: 'Privacy',
      privacyBody: 'Privacy: observer memory is stored only on this machine at {file}. File listings and text excerpts are sent to the selected model route for the separate analysis. Your conversations and requests are never read.',
      privacyBodyGeneric: 'Privacy: observer memory is stored only on this machine at {file}. File listings and text excerpts are sent to the selected model route for the separate analysis.',
      disabledTitle: 'Project Observer is off',
      disabledBody: "When enabled, Project Observer scans this workspace's project artifacts in a separate context and maintains an observed understanding, estimated progress, milestones, risks, and recommended next steps. After context pressure reaches the handoff threshold, a new conversation carries the handoff summary. It never reads your conversations.",
      actionsEnable: 'Enable observer',
      actionsEnabling: 'Enabling…',
      actionsRefresh: 'Observe now',
      actionsRefreshing: 'Scanning…',
      actionsInject: 'Inject into conversation',
      actionsInjecting: 'Queueing…',
      actionsInjectPending: 'Pending…',
      actionsInjectUnavailable: 'This conversation is not live, or Project Observer has no handoff summary yet.',
      actionsInjectHint: 'Queues the handoff summary for this conversation; if no step is pending, it takes effect with your next message.',
      actionsNewConversation: 'Continue in a new conversation',
      actionsRetry: 'Retry',
      actionsDismiss: 'Dismiss',
      toggleLabel: 'Enable Project Observer for {name}',
      toggleTurnOn: 'Enable observer',
      toggleTurnOff: 'Disable observer',
      errorLoadTitle: "Couldn't load Project Observer state",
      errorAction: 'Action failed: {message}',
      errorBackground: "Couldn't refresh Project Observer state: {message}",
      errorUnknown: 'An unexpected error occurred.',
      errorUnknownWithMessage: '{message}',
      errorHttp: 'The service returned an error (HTTP {status}).',
      errorCodeBadRequest: 'The request was invalid.',
      errorCodeSessionNotFound: "This conversation couldn't be found; it may have been deleted or closed.",
      errorCodeWorkspaceNotFound: "This workspace couldn't be found; it may not be registered or may have been deleted.",
      errorCodeObserverNotEnabled: 'Project Observer is not enabled yet. Enable it first.',
      errorCodeNoObservationYet: "The observer doesn't have an observation yet. Try again shortly.",
      errorCodeSessionNotLive: "This conversation isn't live, so the handoff summary can't be injected.",
      errorCodeRefreshRejected: 'The observation request was rejected. Try again shortly.',
      errorCodeInjectFailed: "Couldn't inject the handoff summary. Try again shortly.",
      errorCodeNetwork: "Couldn't reach the Project Observer service.",
      errorCodeInvalidResponse: 'The observer returned an unreadable response.',
      errorCodeAborted: 'The request was cancelled.',
      errorCodeUiWorkspaceUnavailable: "This environment can't start a new conversation automatically; create one manually.",
      errorCodeInternalError: 'Project Observer service hit an internal error.',
      errorCodeTimeout: 'The request timed out. Try again.',
      modalTitle: 'Enable Project Observer for “{name}”?',
      modalDescription: "Project Observer reads this workspace's project artifacts in a separate context to produce an observed understanding, estimated progress, and a handoff summary. It never reads your conversations.",
      modalPointArtifacts: 'Reads project artifact files only; never your conversations, requests, or tool output.',
      modalPointContext: "Observation and model analysis run in a separate context and do not use this conversation's history.",
      modalPointHandoff: 'Only after context pressure reaches the handoff threshold does a new conversation carry the handoff summary with its first message; you can also inject it manually at any time.',
      modalPointModel: 'Runs an auxiliary model request only for the baseline, detected artifact changes, or manual refresh; file listings and excerpts go to the selected model route.',
      modalPointLocal: 'Observer memory stays on this machine locally; only the handoff snapshot is written into conversation history as an injected context record when a handoff is delivered.',
      modalPathLabel: 'Workspace path: {path}',
      modalLaterHint: 'If you skip now, you can still enable Project Observer from the right sidebar.',
      modalEnable: 'Enable observer',
      modalEnabling: 'Enabling…',
      modalSkip: 'Not now',
      modalClose: 'Close',
      observerErrorTitle: 'The last observation failed',
      observerErrorFallback: 'The observer reported an error without details.',
    };

    // ---------------------------------------------------------------------
    // 3. Stylesheet — allowed theme tokens only, .po- class prefix
    // ---------------------------------------------------------------------

    const STYLES = `
.po-panel {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  font-size: var(--dsh-content-font-size-secondary, 13px);
  line-height: 1.5;
}
.po-panel *, .po-modal-root * { box-sizing: border-box; }
.po-header {
  display: flex;
  flex: 0 0 auto;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}
.po-header-main { display: flex; flex: 1 1 auto; flex-direction: column; gap: 3px; min-width: 0; }
.po-title-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
.po-heading { margin: 0; font-size: 14px; line-height: 20px; font-weight: 600; overflow-wrap: anywhere; }
.po-heading-icon { flex: none; color: var(--dsw-alias-label-secondary); }
.po-path {
  max-width: 100%;
  overflow: hidden;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.po-header-controls { display: flex; flex: none; align-items: center; gap: 6px; }
.po-switch {
  position: relative;
  flex: none;
  width: 36px;
  height: 20px;
  padding: 2px;
  border: none;
  border-radius: 999px;
  background: var(--dsw-alias-state-idle-primary);
  cursor: pointer;
  transition: background-color 120ms ease;
}
.po-switch[aria-checked='true'] { background: var(--dsw-alias-brand-primary); }
.po-switch:disabled { cursor: default; opacity: 0.5; }
.po-switch:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.po-switch-thumb {
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--dsw-alias-bg-base);
  transition: transform 120ms ease;
}
.po-switch[aria-checked='true'] .po-switch-thumb { transform: translateX(16px); }
.po-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 20px;
  padding: 1px 7px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
}
.po-status-dot { width: 6px; height: 6px; border-radius: 50%; flex: none; background: var(--dsw-alias-state-idle-primary); }
.po-status[data-status='idle'] .po-status-dot { background: var(--dsw-alias-state-success-primary); }
.po-status[data-status='queued'] .po-status-dot,
.po-status[data-status='scanning'] .po-status-dot,
.po-status[data-status='analyzing'] .po-status-dot { background: var(--dsw-alias-state-warn-primary); animation: po-pulse 1.4s ease-in-out infinite; }
.po-status[data-status='error'] .po-status-dot { background: var(--dsw-alias-state-error-primary); }
.po-scroll {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  padding: 10px 14px 14px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.po-scroll-centered { justify-content: safe center; }
.po-scroll:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.po-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
}
.po-overview-grid { display: flex; flex-wrap: wrap; gap: 12px; }
.po-stat { display: flex; flex: 1 1 150px; flex-direction: column; gap: 6px; min-width: 0; }
.po-stat-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.po-stat-label { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; font-weight: 500; }
.po-stat-value { color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 18px; font-weight: 600; white-space: nowrap; }
.po-bar {
  position: relative;
  width: 100%;
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-label-secondary) 18%, transparent);
}
.po-bar-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--dsw-alias-brand-primary);
  transition: width 200ms ease;
}
.po-bar-fill[data-level='warn'] { background: var(--dsw-alias-state-warn-primary); }
.po-phase-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
.po-chip {
  display: inline-flex;
  align-items: center;
  min-height: 20px;
  padding: 1px 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-label-secondary) 12%, transparent);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
}
.po-chip[data-tone='success'] { color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 62%, var(--dsw-alias-label-primary)); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent); }
.po-chip[data-tone='warn'] { color: var(--dsw-alias-label-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 20%, transparent); }
.po-phase-chip { white-space: normal; overflow-wrap: anywhere; }
.po-confidence-chip { font-weight: 500; }
.po-overview-meta { display: flex; flex-wrap: wrap; gap: 4px 12px; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
.po-warn-line { display: flex; align-items: flex-start; gap: 5px; margin: 0; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
.po-warn-line svg { flex: none; margin-top: 1px; color: var(--dsw-alias-state-warn-primary); }
.po-hint { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
.po-section { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.po-section-title { margin: 2px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; font-weight: 600; }
.po-empty-note { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; }
.po-md {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  color: var(--dsw-alias-label-primary);
  font-size: inherit;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.po-md p { margin: 0; white-space: pre-wrap; }
.po-md h4, .po-md h5, .po-md h6 { margin: 4px 0 0; color: var(--dsw-alias-label-primary); font-weight: 600; }
.po-md h4 { font-size: 14px; line-height: 20px; }
.po-md h5 { font-size: 13px; line-height: 19px; }
.po-md h6 { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.po-md ul, .po-md ol { display: flex; flex-direction: column; gap: 4px; margin: 0; padding-left: 18px; }
.po-md li { white-space: pre-wrap; }
.po-md strong { font-weight: 600; }
.po-md-pre {
  margin: 0;
  padding: 8px 10px;
  overflow-x: auto;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: var(--dsh-code-font-size, 12px);
  line-height: 1.5;
  white-space: pre;
}
.po-inline-code {
  padding: 1px 4px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.92em;
}
.po-milestones, .po-changes, .po-risks, .po-next-steps, .po-key-files { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 5px; }
.po-milestone {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
}
.po-milestone-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.po-milestone-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: var(--dsw-alias-state-idle-primary); }
.po-milestone[data-status='done'] .po-milestone-dot { background: var(--dsw-alias-state-success-primary); }
.po-milestone[data-status='active'] .po-milestone-dot { background: var(--dsw-alias-brand-primary); }
.po-milestone-title { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.po-milestone-status { flex: none; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
.po-next-step {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
}
.po-next-step-index {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  margin-top: 1px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--dsw-alias-label-secondary) 14%, transparent);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
}
.po-next-step-body { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
.po-next-step-title { color: var(--dsw-alias-label-primary); font-weight: 500; overflow-wrap: anywhere; }
.po-next-step-reason { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.po-item-paths { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 6px; min-width: 0; }
.po-item-label { flex: none; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
.po-path-chips { display: inline-flex; flex-wrap: wrap; gap: 4px; min-width: 0; }
.po-path-chip {
  display: inline-block;
  max-width: 100%;
  padding: 1px 5px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 16px;
  overflow-wrap: anywhere;
}
.po-key-file {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
}
.po-key-file-path { align-self: flex-start; max-width: 100%; }
.po-key-file-why { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.po-risk { display: flex; align-items: flex-start; gap: 6px; min-width: 0; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.po-risk svg { flex: none; margin-top: 2px; color: var(--dsw-alias-state-warn-primary); }
.po-change-summary { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.po-change {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 5px 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
  font-size: 12px;
  line-height: 18px;
}
.po-change-action {
  flex: none;
  padding: 0 5px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary);
  background: color-mix(in srgb, var(--dsw-alias-label-secondary) 12%, transparent);
}
.po-change-action[data-action='added'] { color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 58%, var(--dsw-alias-label-primary)); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent); }
.po-change-action[data-action='modified'] { color: var(--dsw-alias-label-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 20%, transparent); }
.po-change-action[data-action='deleted'] { color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 62%, var(--dsw-alias-label-primary)); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent); }
.po-change-path { flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--dsw-alias-label-primary); }
.po-change-meta { flex: none; color: var(--dsw-alias-label-secondary); font-size: 11px; white-space: nowrap; }
.po-handoff-text { margin: 0; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.55; overflow-wrap: anywhere; white-space: pre-wrap; }
.po-handoff-state { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.po-last-handoff { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; padding-top: 2px; color: var(--dsw-alias-label-secondary); font-size: 11px; }
.po-detail-list { display: flex; flex-direction: column; gap: 4px; margin: 0; }
.po-detail-row { display: flex; gap: 8px; min-width: 0; font-size: 12px; line-height: 18px; }
.po-detail-label { flex: 0 0 auto; min-width: 74px; color: var(--dsw-alias-label-secondary); }
.po-detail-value { flex: 1 1 auto; min-width: 0; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.po-privacy-note {
  margin: 2px 0 0;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.po-alert {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
  font-size: 12px;
  line-height: 1.5;
}
.po-alert-error {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, var(--dsw-alias-border-l2));
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, var(--dsw-alias-bg-layer-1));
}
.po-alert-warn {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-border-l2));
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, var(--dsw-alias-bg-layer-1));
}
.po-alert-ok {
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 38%, var(--dsw-alias-border-l2));
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 9%, var(--dsw-alias-bg-layer-1));
}
.po-alert-icon { flex: none; margin-top: 2px; color: var(--dsw-alias-state-error-primary); }
.po-alert-warn .po-alert-icon { color: var(--dsw-alias-state-warn-primary); }
.po-alert-ok .po-alert-icon { color: var(--dsw-alias-state-success-primary); }
.po-alert-body { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
.po-alert-title { color: var(--dsw-alias-label-primary); font-size: 12px; font-weight: 600; }
.po-alert-text { color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.po-alert-hint { color: var(--dsw-alias-label-secondary); }
.po-state-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 18px 16px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
}
.po-state-icon { color: var(--dsw-alias-label-secondary); }
.po-state-title { margin: 0; font-size: 14px; line-height: 20px; font-weight: 600; }
.po-state-text { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1.55; overflow-wrap: anywhere; }
.po-state-hint { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
.po-loading { display: flex; align-items: center; gap: 8px; color: var(--dsw-alias-label-secondary); font-size: 13px; }
.po-spinner {
  flex: none;
  width: 14px;
  height: 14px;
  border: 2px solid color-mix(in srgb, var(--dsw-alias-label-secondary) 30%, transparent);
  border-top-color: var(--dsw-alias-brand-primary);
  border-radius: 50%;
  animation: po-spin 0.8s linear infinite;
}
.po-footer {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 8px;
  padding: 10px 14px 12px;
  border-top: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-base);
}
.po-footer-row { display: flex; flex-wrap: wrap; gap: 8px; }
.po-footer-row .po-btn { flex: 1 1 120px; }
.po-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 32px;
  padding: 5px 12px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, opacity 120ms ease;
}
.po-btn svg { flex: none; }
.po-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.po-btn:disabled { cursor: default; opacity: 0.5; }
.po-btn-primary {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-bg-base);
  font-weight: 500;
}
@media (hover: hover) {
  .po-btn-primary:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 86%, var(--dsw-alias-bg-base));
    background: color-mix(in srgb, var(--dsw-alias-brand-primary) 86%, var(--dsw-alias-bg-base));
  }
}
.po-btn-secondary {
  border-color: var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
}
@media (hover: hover) {
  .po-btn-secondary:hover:not(:disabled) {
    background: color-mix(in srgb, var(--dsw-alias-label-primary) 6%, var(--dsw-alias-bg-layer-1));
  }
}
.po-btn-block { width: 100%; }
.po-icon-btn {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
@media (hover: hover) {
  .po-icon-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent);
    color: var(--dsw-alias-label-primary);
  }
}
.po-icon-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.po-icon-btn:disabled { opacity: 0.5; cursor: default; }
.po-link-btn {
  flex: none;
  padding: 2px 4px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
.po-link-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.po-link-btn:disabled { color: var(--dsw-alias-label-secondary); cursor: default; opacity: 0.6; text-decoration: none; }
.po-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
.po-title-icon { flex: none; }
.po-title-status {
  display: inline-block;
  flex: none;
  align-self: center;
  width: 6px;
  height: 6px;
  margin-left: 5px;
  border-radius: 50%;
  background: var(--dsw-alias-state-idle-primary);
}
.po-title-status[data-status='idle'] { background: var(--dsw-alias-state-success-primary); }
.po-title-status[data-status='queued'],
.po-title-status[data-status='scanning'],
.po-title-status[data-status='analyzing'] { background: var(--dsw-alias-state-warn-primary); }
.po-title-status[data-status='error'] { background: var(--dsw-alias-state-error-primary); }
.po-modal-root {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: max(24px, var(--dsh-frame-overlay-top, 24px)) 24px;
  pointer-events: auto;
}
.po-modal-mask {
  position: absolute;
  inset: 0;
  background: var(--dsw-alias-bg-mask-1, color-mix(in srgb, var(--dsw-alias-label-primary) 35%, transparent));
  backdrop-filter: var(--dsw-mask-blur, none);
}
.po-modal {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(380px, 100%);
  max-height: min(640px, calc(100vh - 48px));
  padding: 20px 22px 18px;
  overflow-y: auto;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-panel, 16px);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  box-shadow: var(--dsw-elevation-prominent, 0 20px 56px color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent));
}
.po-modal:focus { outline: none; }
.po-modal-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.po-modal-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 500; overflow-wrap: anywhere; }
.po-modal-desc { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1.55; overflow-wrap: anywhere; }
.po-modal-path { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.po-modal-points { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.po-modal-point { display: flex; align-items: flex-start; gap: 8px; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
.po-modal-point-dot { flex: none; width: 6px; height: 6px; margin-top: 7px; border-radius: 50%; background: var(--dsw-alias-brand-primary); }
.po-modal-later { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; }
.po-modal-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 4px; }
.po-modal-close { margin: -4px -6px 0 0; }
@keyframes po-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
@keyframes po-spin { to { transform: rotate(360deg); } }
@media (max-width: 480px) {
  .po-modal-root { padding: 16px; }
  .po-modal { padding: 18px 16px 16px; }
  .po-scroll { padding: 10px 10px 12px; }
  .po-header, .po-footer { padding-left: 10px; padding-right: 10px; }
}
@media (prefers-reduced-motion: reduce) {
  .po-bar-fill, .po-btn, .po-switch, .po-switch-thumb { transition: none; }
  .po-spinner, .po-status-dot, .po-title-status { animation: none; }
}
`;

    // ---------------------------------------------------------------------
    // 4. Glyphs (inline SVG on currentColor; decorative)
    // ---------------------------------------------------------------------

    function EyeGlyph({ size = 16, className }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
        className,
      },
      h('path', {
        d: 'M1.5 8C2.9 5.3 5.2 3.8 8 3.8s5.1 1.5 6.5 4.2C13.1 10.7 10.8 12.2 8 12.2S2.9 10.7 1.5 8Z',
        stroke: 'currentColor',
        strokeWidth: 1.2,
        strokeLinejoin: 'round',
      }),
      h('circle', { cx: 8, cy: 8, r: 2, fill: 'currentColor' }));
    }

    function WarnGlyph({ size = 14, className }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
        className,
      },
      h('path', {
        d: 'M8 2.2 14.2 13H1.8L8 2.2Z',
        stroke: 'currentColor',
        strokeWidth: 1.2,
        strokeLinejoin: 'round',
      }),
      h('path', { d: 'M8 6v3.4', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
      h('circle', { cx: 8, cy: 11.2, r: 0.7, fill: 'currentColor' }));
    }

    function CloseGlyph({ size = 14, className }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
        className,
      },
      h('path', { d: 'm4 4 8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }));
    }

    function RefreshGlyph({ size = 14, className }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
        className,
      },
      h('path', {
        d: 'M13 8a5 5 0 1 1-1.5-3.6M13 3v3.2h-3.2',
        stroke: 'currentColor',
        strokeWidth: 1.3,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }));
    }

    function InjectGlyph({ size = 14, className }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
        className,
      },
      h('path', { d: 'M8 2.2v7.6M5 7.2 8 10.2l3-3', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      h('path', { d: 'M3 12.8h10', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }));
    }

    function PlusGlyph({ size = 14, className }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
        className,
      },
      h('path', { d: 'M8 3v10M3 8h10', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }));
    }

    // ---------------------------------------------------------------------
    // 5. Tiny observable store, API helpers, error formatting
    // ---------------------------------------------------------------------

    function createStatusStore() {
      let snapshot = Object.freeze({});
      const listeners = new Set();
      return {
        getSnapshot() {
          return snapshot;
        },
        subscribe(listener) {
          if (typeof listener !== 'function') return () => {};
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
        set(sessionId, status) {
          if (typeof sessionId !== 'string' || sessionId === '') return;
          const current = Object.hasOwn(snapshot, sessionId) ? snapshot[sessionId] : undefined;
          if (current === status) return;
          const next = { ...snapshot };
          if (status === undefined || status === null) delete next[sessionId];
          else next[sessionId] = status;
          snapshot = Object.freeze(next);
          for (const listener of [...listeners]) {
            try {
              listener();
            } catch (error) {
              console.error('project-observer: status subscriber failed', error);
            }
          }
        },
      };
    }

    class PoRequestError extends Error {
      constructor(code, message, status) {
        super(message || code);
        this.name = 'PoRequestError';
        this.code = typeof code === 'string' && code !== '' ? code : 'unknown';
        this.status = typeof status === 'number' ? status : null;
      }
    }

    function isAbortError(error) {
      return Boolean(error && typeof error === 'object'
        && (error.name === 'AbortError' || error.code === 'aborted'));
    }

    function toPoError(error) {
      if (error instanceof PoRequestError) return error;
      if (error && typeof error === 'object' && typeof error.code === 'string') {
        return new PoRequestError(error.code, typeof error.message === 'string' ? error.message : '', finiteNumber(error.status));
      }
      if (error instanceof Error) return new PoRequestError('unknown', error.message, null);
      return new PoRequestError('unknown', typeof error === 'string' ? error : '', null);
    }

    function formatErrorCopy(t, error) {
      const failure = toPoError(error);
      const mapped = ERROR_CODE_KEYS[failure.code];
      if (mapped !== undefined) return t(mapped);
      if (failure.code.startsWith('http-')) {
        return t('errorHttp', { status: failure.status !== null ? String(failure.status) : failure.code.slice(5) });
      }
      const message = failure.message && failure.message !== failure.code ? failure.message.trim() : '';
      return message !== '' ? t('errorUnknownWithMessage', { message }) : t('errorUnknown');
    }

    function isTransientErrorCode(code) {
      return code === 'network'
        || code === 'invalid-response'
        || code === 'internal-error'
        || (typeof code === 'string' && code.startsWith('http-5'));
    }

    async function requestJson(url, options) {
      const opts = options || {};
      const method = opts.method === 'POST' ? 'POST' : 'GET';
      const headers = { Accept: 'application/json' };
      let body;
      if (opts.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(opts.body);
      }
      const init = {
        method,
        credentials: 'same-origin',
        headers,
        ...(body !== undefined ? { body } : {}),
        ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
        ...(method === 'GET' ? { cache: 'no-store' } : {}),
      };
      let response;
      try {
        response = await fetch(url, init);
      } catch (error) {
        if (isAbortError(error)) throw new PoRequestError('aborted', 'Request aborted', null);
        throw new PoRequestError('network', error && typeof error.message === 'string' ? error.message : '', null);
      }
      let payload = null;
      try {
        payload = await response.json();
      } catch (error) {
        payload = null;
      }
      if (!response.ok || !isRecord(payload) || payload.ok !== true) {
        const failure = isRecord(payload) && isRecord(payload.error) ? payload.error : null;
        const code = failure && typeof failure.code === 'string' && failure.code !== ''
          ? failure.code
          : (!response.ok ? `http-${response.status}` : 'invalid-response');
        const message = failure && typeof failure.message === 'string' ? failure.message : '';
        throw new PoRequestError(code, message, response.status);
      }
      return payload;
    }

    function normalizeStateView(payload, requireFields) {
      if (!isRecord(payload) || payload.ok !== true) {
        throw new PoRequestError('invalid-response', 'Invalid state response', null);
      }
      const hasWorkspace = Object.hasOwn(payload, 'workspace');
      const hasObserver = Object.hasOwn(payload, 'observer');
      if (!hasWorkspace && !hasObserver) {
        if (requireFields === true) throw new PoRequestError('invalid-response', 'Missing state fields', null);
        return null;
      }
      return {
        ...payload,
        workspace: isRecord(payload.workspace) ? payload.workspace : null,
        observer: isRecord(payload.observer) ? payload.observer : null,
      };
    }

    async function fetchObserverState(params, signal) {
      const payload = await requestJson(stateUrl(params), signal === undefined ? {} : { signal });
      return normalizeStateView(payload, true);
    }

    async function postStateRoute(url, body, signal) {
      const payload = await requestJson(url, {
        method: 'POST',
        body,
        ...(signal === undefined ? {} : { signal }),
      });
      return normalizeStateView(payload, false);
    }

    function enableObserverRequest(params) {
      const body = { enabled: params.enabled === true };
      if (typeof params.workspaceId === 'string' && params.workspaceId !== '') body.workspaceId = params.workspaceId;
      if (typeof params.sessionId === 'string' && params.sessionId !== '') body.sessionId = params.sessionId;
      return postStateRoute(ROUTE_ENABLE, body, params.signal);
    }

    function refreshObserverRequest(params) {
      const body = {};
      if (typeof params.sessionId === 'string' && params.sessionId !== '') body.sessionId = params.sessionId;
      else if (typeof params.workspaceId === 'string' && params.workspaceId !== '') body.workspaceId = params.workspaceId;
      return postStateRoute(ROUTE_REFRESH, body, params.signal);
    }

    function injectHandoffRequest(params) {
      if (typeof params.sessionId !== 'string' || params.sessionId === '') {
        return Promise.reject(new PoRequestError('bad-request', 'sessionId is required', null));
      }
      return postStateRoute(ROUTE_INJECT, { sessionId: params.sessionId }, params.signal);
    }

    function uiWorkspaceService(ctx) {
      if (typeof ctx.get !== 'function') return undefined;
      const service = ctx.get('uiWorkspace');
      return service && typeof service.startSession === 'function' ? service : undefined;
    }

    function readMountedSessionId(ctx) {
      const sidebar = ctx && ctx.sidebarRight;
      if (!sidebar || !sidebar.mounted || typeof sidebar.mounted.getSnapshot !== 'function') return undefined;
      const value = sidebar.mounted.getSnapshot();
      return typeof value === 'string' && value !== '' ? value : undefined;
    }

    // ---------------------------------------------------------------------
    // 6. Safe lightweight Markdown renderer (React elements only)
    // ---------------------------------------------------------------------

    function parseMarkdownBlocks(raw) {
      const source = typeof raw === 'string' ? raw.replace(/\r\n?/g, '\n') : '';
      const lines = source.split('\n');
      const blocks = [];
      const headingPattern = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
      const fencePattern = /^```/;
      const bulletPattern = /^(\s*)[-*+]\s+(.*)$/;
      const orderedPattern = /^(\s*)(\d+)[.)]\s+(.*)$/;
      const startsBlock = (line) => {
        const trimmed = line.trim();
        return trimmed === ''
          || fencePattern.test(trimmed)
          || headingPattern.test(trimmed)
          || bulletPattern.test(line)
          || orderedPattern.test(line);
      };
      let index = 0;
      while (index < lines.length) {
        const line = lines[index];
        const trimmed = line.trim();
        if (trimmed === '') {
          index += 1;
          continue;
        }
        if (fencePattern.test(trimmed)) {
          const codeLines = [];
          index += 1;
          while (index < lines.length && !fencePattern.test(lines[index].trim())) {
            codeLines.push(lines[index]);
            index += 1;
          }
          if (index < lines.length) index += 1;
          blocks.push({ type: 'code', text: codeLines.join('\n') });
          continue;
        }
        const heading = headingPattern.exec(trimmed);
        if (heading !== null) {
          blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() });
          index += 1;
          continue;
        }
        if (bulletPattern.test(line)) {
          const items = [];
          while (index < lines.length) {
            const currentBullet = bulletPattern.exec(lines[index]);
            if (currentBullet === null) break;
            const item = { text: currentBullet[2] };
            index += 1;
            while (index < lines.length) {
              const nextLine = lines[index];
              if (startsBlock(nextLine)) break;
              item.text += `\n${nextLine.trim()}`;
              index += 1;
            }
            items.push(item);
          }
          blocks.push({ type: 'ul', items });
          continue;
        }
        const ordered = orderedPattern.exec(line);
        if (ordered !== null) {
          const items = [];
          let start = 1;
          let first = true;
          while (index < lines.length) {
            const currentOrdered = orderedPattern.exec(lines[index]);
            if (currentOrdered === null) break;
            if (first) {
              const parsed = Number.parseInt(currentOrdered[2], 10);
              start = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
              first = false;
            }
            const item = { text: currentOrdered[3] };
            index += 1;
            while (index < lines.length) {
              const nextLine = lines[index];
              if (startsBlock(nextLine)) break;
              item.text += `\n${nextLine.trim()}`;
              index += 1;
            }
            items.push(item);
          }
          blocks.push({ type: 'ol', start, items });
          continue;
        }
        const paragraph = [];
        while (index < lines.length) {
          const currentLine = lines[index];
          if (startsBlock(currentLine)) break;
          paragraph.push(currentLine);
          index += 1;
        }
        if (paragraph.length === 0) {
          index += 1;
          continue;
        }
        blocks.push({ type: 'p', text: paragraph.join('\n') });
      }
      return blocks;
    }

    // Code spans and strong emphasis. Every recursion creates its own regex
    // instance so nested scanning never disturbs an outer match loop.
    function renderInline(source, prefix) {
      const text = typeof source === 'string' ? source : '';
      const pattern = /`([^`\n]+)`|\*\*((?:[^*\n]|\*(?!\*))+)\*\*/g;
      const nodes = [];
      let last = 0;
      let count = 0;
      let match = pattern.exec(text);
      while (match !== null) {
        if (match.index > last) nodes.push(text.slice(last, match.index));
        if (match[1] !== undefined) {
          nodes.push(h('code', { className: 'po-inline-code', key: `${prefix}-code-${count}` }, match[1]));
        } else if (match[2] !== undefined) {
          nodes.push(h('strong', { key: `${prefix}-strong-${count}` }, renderInline(match[2], `${prefix}-strong-${count}`)));
        }
        count += 1;
        last = match.index + match[0].length;
        match = pattern.exec(text);
      }
      if (last < text.length) nodes.push(text.slice(last));
      return nodes;
    }

    function renderMarkdownBlock(block, index) {
      if (block.type === 'p') {
        return h('p', { key: `p-${index}` }, renderInline(block.text, `p-${index}`));
      }
      if (block.type === 'heading') {
        const level = clamp(block.level + 3, 4, 6);
        return h(`h${level}`, { key: `h-${index}` }, renderInline(block.text, `h-${index}`));
      }
      if (block.type === 'code') {
        return h('pre', { key: `pre-${index}`, className: 'po-md-pre' }, h('code', null, block.text));
      }
      if (block.type === 'ul') {
        return h('ul', { key: `ul-${index}` }, block.items.map((item, itemIndex) => h(
          'li',
          { key: `li-${index}-${itemIndex}` },
          renderInline(item.text, `li-${index}-${itemIndex}`),
        )));
      }
      if (block.type === 'ol') {
        const props = { key: `ol-${index}` };
        if (block.start !== 1) props.start = block.start;
        return h('ol', props, block.items.map((item, itemIndex) => h(
          'li',
          { key: `oli-${index}-${itemIndex}` },
          renderInline(item.text, `oli-${index}-${itemIndex}`),
        )));
      }
      return null;
    }

    function MarkdownLite({ text }) {
      const blocks = useMemo(() => parseMarkdownBlocks(text), [text]);
      if (blocks.length === 0) return null;
      return h('div', { className: 'po-md' }, blocks.map(renderMarkdownBlock));
    }

    // ---------------------------------------------------------------------
    // 7. Shared sections and the ObserverPanel
    // ---------------------------------------------------------------------

    function styleElement() {
      return h('style', { key: 'po-style', 'data-po-style': '' }, STYLES);
    }

    function StatusPill({ t, status }) {
      const normalized = normalizeStatus(status);
      return h('span', { className: 'po-status', 'data-status': normalized, role: 'status' },
        h('span', { className: 'po-status-dot', 'aria-hidden': 'true' }),
        h('span', { className: 'po-status-label' }, statusLabel(t, normalized)));
    }

    function Section({ title, children, ariaLabel }) {
      const props = { className: 'po-section' };
      if (typeof ariaLabel === 'string' && ariaLabel !== '') props['aria-label'] = ariaLabel;
      return h('section', props,
        h('h3', { className: 'po-section-title' }, title),
        children);
    }

    function StateCard({ icon, title, text, hint, children }) {
      return h('div', { className: 'po-state-card' },
        icon === undefined ? null : icon,
        h('h3', { className: 'po-state-title' }, title),
        text === undefined ? null : h('p', { className: 'po-state-text' }, text),
        hint === undefined ? null : h('p', { className: 'po-state-hint' }, hint),
        children);
    }

    function ErrorBanner({ t, message, onRetry, onDismiss }) {
      return h('div', { className: 'po-alert po-alert-error', role: 'alert' },
        h(WarnGlyph, { size: 14, className: 'po-alert-icon' }),
        h('div', { className: 'po-alert-body' },
          h('span', { className: 'po-alert-text' }, message)),
        onRetry === undefined ? null : h('button', {
          type: 'button',
          className: 'po-link-btn',
          onClick: onRetry,
        }, t('actionsRetry')),
        onDismiss === undefined ? null : h('button', {
          type: 'button',
          className: 'po-icon-btn',
          'aria-label': t('actionsDismiss'),
          onClick: onDismiss,
        }, h(CloseGlyph, { size: 12 })));
    }

    function ProgressBar({ t, value, phaseText }) {
      const percent = clamp(Math.round(value), 0, 100);
      const valueText = phaseText === ''
        ? t('progressValueText', { phase: t('progressPhaseFallback'), percent })
        : t('progressValueText', { phase: phaseText, percent });
      return h('div', {
        className: 'po-bar',
        role: 'progressbar',
        'aria-label': t('sectionProgress'),
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': percent,
        'aria-valuetext': valueText,
      }, h('span', { className: 'po-bar-fill', style: { width: `${percent}%` }, 'aria-hidden': 'true' }));
    }

    function PressureBar({ t, ratio, high, detail }) {
      const percent = clamp(Math.round(ratio * 100), 0, 100);
      return h('div', {
        className: 'po-bar',
        role: 'progressbar',
        'aria-label': t('sectionPressure'),
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': percent,
        'aria-valuetext': detail || formatPercent(ratio),
      }, h('span', {
        className: 'po-bar-fill',
        'data-level': high ? 'warn' : 'ok',
        style: { width: `${percent}%` },
        'aria-hidden': 'true',
      }));
    }

    function OverviewCard({ t, observer, localeId, pressureInfo, threshold, highPressure, busy, onRefresh }) {
      const progressRaw = finiteNumber(observer.progress);
      const progressValue = progressRaw === null ? null : clamp(Math.round(progressRaw), 0, 100);
      const phase = nonEmptyString(observer.phase);
      const phaseText = phase !== '' ? phase : t('progressPhaseFallback');
      const confidence = normalizeConfidence(observer.confidence);
      const confidenceText = confidenceLabel(t, confidence);
      const confidenceTone = confidence === 'high' ? 'success' : confidence === 'low' ? 'warn' : 'neutral';
      const observedAt = formatDateTime(observer.lastObservedAt, localeId);
      const lastObserved = observedAt !== '' ? observedAt : t('panelNeverObserved');
      const checkedAt = formatDateTime(observer.lastCheckedAt, localeId);
      const lastChecked = checkedAt !== '' ? t('panelLastChecked', { time: checkedAt }) : '';
      const noChanges = observer.status === 'idle'
        && observer.baselineReady === true
        && finiteNumber(observer.lastCheckedAt) !== null
        && (finiteNumber(observer.lastObservedAt) === null || observer.lastCheckedAt > observer.lastObservedAt + 500);
      const errorText = typeof observer.error === 'string' && observer.error.trim() !== ''
        ? observer.error.trim()
        : t('observerErrorFallback');
      const showError = observer.status === 'error';
      const thresholdPercent = formatPercent(threshold);

      let pressureDetail = t('pressureUnknown');
      if (pressureInfo !== null) {
        const used = pressureInfo.pressureTokens;
        const windowSize = pressureInfo.contextWindow;
        if (used !== null && windowSize !== null) {
          pressureDetail = t('pressureValue', {
            percent: formatPercent(pressureInfo.ratio),
            used: formatNumber(used, localeId),
            window: formatNumber(windowSize, localeId),
          });
        } else {
          pressureDetail = t('pressurePercentOnly', { percent: formatPercent(pressureInfo.ratio) });
        }
      }

      return h('div', { className: 'po-card po-overview' },
        showError ? h('div', { className: 'po-alert po-alert-error', role: 'alert' },
          h(WarnGlyph, { size: 14, className: 'po-alert-icon' }),
          h('div', { className: 'po-alert-body' },
            h('strong', { className: 'po-alert-title' }, t('observerErrorTitle')),
            h('span', { className: 'po-alert-text' }, errorText)),
          h('button', {
            type: 'button',
            className: 'po-link-btn',
            disabled: busy,
            onClick: onRefresh,
          }, t('actionsRetry'))) : null,
        noChanges ? h('p', { className: 'po-hint', role: 'status' }, t('panelNoChangesSince')) : null,
        h('div', { className: 'po-overview-grid' },
          h('div', { className: 'po-stat po-progress' },
            h('div', { className: 'po-stat-head' },
              h('span', { className: 'po-stat-label' }, t('sectionProgress')),
              h('span', { className: 'po-stat-value' }, progressValue !== null ? formatPercent(progressValue / 100) : t('progressUnknownShort'))),
            progressValue !== null
              ? h(ProgressBar, { t, value: progressValue, phaseText: phase })
              : h('p', { className: 'po-hint' }, t('progressUnknown')),
            h('div', { className: 'po-phase-row' },
              h('span', { className: 'po-stat-label' }, t('sectionPhase')),
              h('span', { className: 'po-chip po-phase-chip' }, phaseText)),
            h('div', { className: 'po-phase-row' },
              h('span', { className: 'po-stat-label' }, t('metaConfidence')),
              h('span', {
                className: 'po-chip po-confidence-chip',
                'data-confidence': confidence,
                'data-tone': confidenceTone,
              }, confidenceText))),
          h('div', { className: 'po-stat po-pressure' },
            h('div', { className: 'po-stat-head' },
              h('span', { className: 'po-stat-label' }, t('sectionPressure')),
              h('span', { className: 'po-stat-value' }, pressureInfo !== null ? formatPercent(pressureInfo.ratio) : t('pressureUnknownShort'))),
            pressureInfo !== null
              ? h(PressureBar, { t, ratio: pressureInfo.ratio, high: highPressure, detail: pressureDetail })
              : h('p', { className: 'po-hint' }, t('pressureUnknown')),
            pressureInfo !== null
              ? h('div', { className: 'po-overview-meta' },
                h('span', null, pressureDetail),
                h('span', null, t('pressureThreshold', { percent: thresholdPercent })),
                pressureInfo.fromCurrent ? null : h('span', null, t('pressureRecordedNote')))
              : null)),
        h('div', { className: 'po-overview-meta' },
          h('span', null, t('panelLastObserved', { time: lastObserved })),
          lastChecked !== '' ? h('span', null, lastChecked) : null),
        observer.scanTruncated === true
          ? h('p', { className: 'po-warn-line' },
            h(WarnGlyph, { size: 12 }),
            h('span', null, t('panelScanTruncated')))
          : null);
    }

    function PressureBanner({ t, observer, pressureInfo, threshold, canStartNew, autoHandoff }) {
      // A recorded pressure from an earlier conversation is history, not a
      // reason to recommend yet another new conversation in this one.
      const ratioHigh = pressureInfo !== null && pressureInfo.fromCurrent === true && pressureInfo.ratioRaw >= threshold;
      const high = observer.handoffRecommended === true || ratioHigh;
      if (!high) return null;
      const manual = autoHandoff === false;
      let message = ratioHigh
        ? t(manual ? 'pressureHighBodyManual' : 'pressureHighBody', {
          percent: formatPercent(pressureInfo.ratio),
          threshold: formatPercent(threshold),
        })
        : '';
      if (observer.handoffRecommended === true) {
        const recommended = t('pressureHandoffRecommended');
        message = message === '' ? recommended : `${message} ${recommended}`;
      }
      const title = ratioHigh ? t('pressureHighTitle') : t('pressureHandoffTitle');
      return h('div', { className: 'po-alert po-alert-warn', role: 'status' },
        h(WarnGlyph, { size: 14, className: 'po-alert-icon' }),
        h('div', { className: 'po-alert-body' },
          h('strong', { className: 'po-alert-title' }, title),
          message === '' ? null : h('span', { className: 'po-alert-text' }, message),
          canStartNew && !manual ? null : h('span', { className: 'po-alert-hint' }, t('pressureManualHint'))));
    }

    function UnderstandingSection({ t, text }) {
      const content = nonEmptyString(text);
      return h(Section, { title: t('sectionUnderstanding') },
        content === ''
          ? h('p', { className: 'po-empty-note' }, t('understandingEmpty'))
          : h(MarkdownLite, { text: content }),
        content !== '' ? h('p', { className: 'po-hint' }, t('understandingDisclaimer')) : null);
    }

    function MilestonesSection({ t, milestones }) {
      const items = [];
      if (Array.isArray(milestones)) {
        for (const raw of milestones) {
          if (isRecord(raw)) {
            const title = nonEmptyString(raw.title);
            if (title === '') continue;
            items.push({
              title,
              status: normalizeMilestoneStatus(raw.status),
              evidence: normalizePathList(raw.evidence),
            });
          } else if (typeof raw === 'string' && raw.trim() !== '') {
            items.push({ title: raw.trim(), status: 'unknown', evidence: [] });
          }
        }
      }
      return h(Section, { title: t('sectionMilestones') },
        items.length === 0
          ? h('p', { className: 'po-empty-note' }, t('milestonesEmpty'))
          : h('ul', { className: 'po-milestones' }, items.map((item, index) => h('li', {
            key: `m-${index}`,
            className: 'po-milestone',
            'data-status': item.status,
          },
          h('div', { className: 'po-milestone-row' },
            h('span', { className: 'po-milestone-dot', 'aria-hidden': 'true' }),
            h('span', { className: 'po-milestone-title' }, item.title),
            h('span', { className: 'po-milestone-status' }, milestoneStatusLabel(t, item.status))),
          h(ItemPaths, { t, label: t('evidenceLabel'), paths: item.evidence })))));
    }

    function NextStepsSection({ t, nextSteps }) {
      const items = [];
      if (Array.isArray(nextSteps)) {
        for (const raw of nextSteps) {
          if (!isRecord(raw)) continue;
          const title = nonEmptyString(raw.title);
          if (title === '') continue;
          items.push({
            title,
            reason: nonEmptyString(raw.reason),
            files: normalizePathList(raw.files),
          });
        }
      }
      return h(Section, { title: t('sectionNextSteps') },
        items.length === 0
          ? h('p', { className: 'po-empty-note' }, t('nextStepsEmpty'))
          : h('ol', { className: 'po-next-steps' }, items.map((item, index) => h('li', {
            key: `n-${index}`,
            className: 'po-next-step',
          },
          h('span', { className: 'po-next-step-index', 'aria-hidden': 'true' }, String(index + 1)),
          h('div', { className: 'po-next-step-body' },
            h('div', { className: 'po-next-step-title' }, item.title),
            item.reason === '' ? null : h('p', { className: 'po-next-step-reason' }, item.reason),
            h(ItemPaths, { t, label: t('relatedFilesLabel'), paths: item.files }))))));
    }

    function ItemPaths({ t, label, paths }) {
      if (!Array.isArray(paths) || paths.length === 0) return null;
      return h('div', { className: 'po-item-paths' },
        h('span', { className: 'po-item-label' }, label),
        h('span', { className: 'po-path-chips' }, paths.map((path, index) => h('code', {
          key: `path-${index}`,
          className: 'po-path-chip',
          title: path,
        }, path))));
    }

    function KeyFilesSection({ t, keyFiles }) {
      const items = [];
      if (Array.isArray(keyFiles)) {
        for (const raw of keyFiles) {
          if (!isRecord(raw)) continue;
          const path = nonEmptyString(raw.path);
          if (path === '') continue;
          if (items.some((existing) => existing.path === path)) continue;
          items.push({ path, why: nonEmptyString(raw.why) });
        }
      }
      return h(Section, { title: t('sectionKeyFiles'), ariaLabel: t('keyFilesAria') },
        items.length === 0
          ? h('p', { className: 'po-empty-note' }, t('keyFilesEmpty'))
          : h('ul', { className: 'po-key-files' }, items.map((item, index) => h('li', {
            key: `k-${index}`,
            className: 'po-key-file',
          },
          h('code', { className: 'po-path-chip po-key-file-path', title: item.path }, item.path),
          item.why === '' ? null : h('p', { className: 'po-key-file-why' }, item.why)))));
    }

    function RisksSection({ t, risks }) {
      const items = [];
      if (Array.isArray(risks)) {
        for (const raw of risks) {
          if (typeof raw !== 'string') continue;
          const text = raw.trim();
          if (text !== '') items.push(text);
        }
      }
      return h(Section, { title: t('sectionRisks') },
        items.length === 0
          ? h('p', { className: 'po-empty-note' }, t('risksEmpty'))
          : h('ul', { className: 'po-risks' }, items.map((risk, index) => h('li', {
            key: `r-${index}`,
            className: 'po-risk',
          },
          h(WarnGlyph, { size: 12 }),
          h('span', null, risk)))));
    }

    function RecentChangesSection({ t, observer, localeId }) {
      const summary = nonEmptyString(observer.changeSummary);
      const items = [];
      if (Array.isArray(observer.recentChanges)) {
        for (const raw of observer.recentChanges) {
          if (!isRecord(raw)) continue;
          const path = nonEmptyString(raw.path);
          if (path === '') continue;
          items.push({
            path,
            action: normalizeChangeAction(raw.action),
            at: finiteNumber(raw.at),
            size: finiteNumber(raw.size),
          });
        }
      }
      items.sort((left, right) => (right.at ?? 0) - (left.at ?? 0) || left.path.localeCompare(right.path));
      const shown = items.slice(0, MAX_RECENT_CHANGES);
      const more = items.length - shown.length;
      return h(Section, { title: t('sectionRecentChanges') },
        summary !== '' ? h('p', { className: 'po-change-summary' }, summary) : null,
        shown.length === 0
          ? (summary === '' ? h('p', { className: 'po-empty-note' }, t('changesEmpty')) : null)
          : h('ul', { className: 'po-changes' }, shown.map((change, index) => {
            const meta = [formatMoment(change.at, localeId), formatBytes(change.size)].filter(part => part !== '').join(' · ');
            return h('li', { key: `c-${index}`, className: 'po-change' },
              h('span', { className: 'po-change-action', 'data-action': change.action }, changeActionLabel(t, change.action)),
              h('span', { className: 'po-change-path', title: change.path }, change.path),
              meta === '' ? null : h('span', { className: 'po-change-meta' }, meta));
          })),
        more > 0 ? h('p', { className: 'po-hint' }, t('changesMore', { count: more })) : null);
    }

    function HandoffSection({ t, observer, localeId, sessionInfo }) {
      const handoffText = nonEmptyString(observer.handoff);
      const config = isRecord(observer.config) ? observer.config : null;
      const autoHandoff = config && typeof config.autoHandoff === 'boolean' ? config.autoHandoff : null;
      const pending = Boolean(sessionInfo && sessionInfo.injectionPending === true);
      const injected = Boolean(sessionInfo && sessionInfo.handoffInjected === true);
      const live = !sessionInfo || sessionInfo.isLive !== false;
      const injectedAt = sessionInfo ? formatDateTime(sessionInfo.handoffInjectedAt, localeId) : '';
      const isNew = Boolean(sessionInfo && sessionInfo.isNewConversation === true);
      const autoReady = Boolean(sessionInfo && sessionInfo.autoHandoffReady === true);
      const eligible = !sessionInfo || sessionInfo.handoffEligible !== false;

      let chipText = t('handoffChipNotInjected');
      let chipTone = 'neutral';
      if (pending) {
        chipText = t('handoffChipPending');
        chipTone = 'warn';
      } else if (injected) {
        chipText = t('handoffChipInjected');
        chipTone = 'success';
      }

      let stateText = t('handoffNotInjected');
      if (pending) stateText = t('handoffInjectionPending');
      else if (injected) stateText = injectedAt !== '' ? t('handoffInjected', { time: injectedAt }) : t('handoffInjectedPlain');

      const lastHandoff = isRecord(observer.lastHandoff) ? observer.lastHandoff : null;
      const lastHandoffAt = lastHandoff ? formatDateTime(lastHandoff.at, localeId) : '';

      return h(Section, { title: t('sectionHandoff') },
        handoffText === ''
          ? h('p', { className: 'po-empty-note' }, t('handoffEmpty'))
          : h('p', { className: 'po-handoff-text' }, handoffText),
        sessionInfo === null
          ? h('p', { className: 'po-hint' }, t('handoffNoSession'))
          : h('div', { className: 'po-handoff-state' },
            h('span', { className: 'po-chip', 'data-tone': chipTone }, chipText),
            h('span', { className: 'po-hint' }, stateText)),
        sessionInfo !== null && !live
          ? h('p', { className: 'po-warn-line' }, h(WarnGlyph, { size: 12 }), h('span', null, t('handoffNotLive')))
          : null,
        sessionInfo !== null && isNew && !eligible
          ? h('p', { className: 'po-hint' }, t('handoffNewConversationNotEligible'))
          : null,
        sessionInfo !== null && isNew && eligible && autoReady && !injected && !pending
          ? h('p', { className: 'po-hint' }, t('handoffNewConversationReady'))
          : null,
        sessionInfo !== null && isNew && eligible && !autoReady && !injected && !pending && autoHandoff === true
          ? h('p', { className: 'po-hint' }, t('handoffNewConversationIdle'))
          : null,
        autoHandoff === null
          ? null
          : h('p', { className: 'po-hint' }, t(autoHandoff ? 'handoffAutoHandoffOn' : 'handoffAutoHandoffOff')),
        lastHandoff === null
          ? null
          : h('div', { className: 'po-last-handoff' },
            h('span', null, t('handoffLastTitle')),
            lastHandoff.reason === undefined ? null : h('span', null, t('handoffLastReason', { reason: handoffReasonLabel(t, lastHandoff.reason) })),
            lastHandoffAt === '' ? null : h('span', null, t('handoffLastTime', { time: lastHandoffAt }))));
    }

    function DetailsSection({ t, observer, localeId }) {
      const model = isRecord(observer.model) ? observer.model : null;
      const config = isRecord(observer.config) ? observer.config : null;
      const provider = model ? nonEmptyString(model.provider) : '';
      const modelName = model ? nonEmptyString(model.model) : '';
      let modelText = t('metaModelUnknown');
      if (provider !== '' && modelName !== '') modelText = t('metaModelValue', { provider, model: modelName });
      else if (modelName !== '') modelText = modelName;
      else if (provider !== '') modelText = provider;

      const observations = finiteNumber(observer.observationCount);
      const observationsText = observations === null
        ? t('metaUnknown')
        : t('metaObservationsValue', { count: formatNumber(observations, localeId) });

      const files = finiteNumber(observer.fileCount);
      const textFiles = finiteNumber(observer.textFileCount);
      let filesText = t('metaFilesUnknown');
      if (files !== null) {
        filesText = textFiles !== null
          ? t('metaFilesValue', { files: formatNumber(files, localeId), text: formatNumber(textFiles, localeId) })
          : t('metaFilesSimple', { files: formatNumber(files, localeId) });
      }
      const confidence = normalizeConfidence(observer.confidence);
      const confidenceText = confidenceLabel(t, confidence);
      const language = config === null
        ? ''
        : config.language === 'zh'
          ? t('languageZh')
          : config.language === 'en' ? t('languageEn') : '';

      return h(Section, { title: t('sectionDetails') },
        h('dl', { className: 'po-detail-list' },
          h('div', { className: 'po-detail-row' },
            h('dt', { className: 'po-detail-label' }, t('metaModel')),
            h('dd', { className: 'po-detail-value' }, modelText)),
          h('div', { className: 'po-detail-row' },
            h('dt', { className: 'po-detail-label' }, t('metaObservations')),
            h('dd', { className: 'po-detail-value' }, observationsText)),
          h('div', { className: 'po-detail-row' },
            h('dt', { className: 'po-detail-label' }, t('metaFiles')),
            h('dd', { className: 'po-detail-value' }, filesText)),
          h('div', { className: 'po-detail-row' },
            h('dt', { className: 'po-detail-label' }, t('metaConfidence')),
            h('dd', { className: 'po-detail-value', 'data-confidence': confidence }, confidenceText)),
          h('div', { className: 'po-detail-row' },
            h('dt', { className: 'po-detail-label' }, t('metaLanguage')),
            h('dd', { className: 'po-detail-value' }, language !== '' ? language : t('metaUnknown')))));
    }

    function PrivacyNote({ t, observer }) {
      const privacy = isRecord(observer.privacy) ? observer.privacy : null;
      const stateFile = privacy && nonEmptyString(privacy.stateFile) !== ''
        ? privacy.stateFile.trim()
        : DEFAULT_STATE_FILE;
      const stateFileDisplay = stateFile.startsWith('$') || stateFile.startsWith('/')
        ? stateFile
        : `$DSH_HOME/${stateFile}`;
      const readsRequests = privacy && privacy.readsUserRequests === true;
      return h('section', { className: 'po-section', 'aria-label': t('privacyTitle') },
        h('h3', { className: 'po-section-title' }, t('privacyTitle')),
        h('p', { className: 'po-privacy-note', 'data-po-privacy': '' },
          t(readsRequests ? 'privacyBodyGeneric' : 'privacyBody', { file: stateFileDisplay })));
    }

    function ObserverPanel(props) {
      const {
        t,
        sessionId,
        reportStatus,
        getLocaleId,
        startNewConversation,
        canStartNewConversation,
      } = props;

      const [snapshot, setSnapshot] = useState(null);
      const [loading, setLoading] = useState(true);
      const [loadError, setLoadError] = useState(null);
      const [action, setAction] = useState(null);
      const [actionError, setActionError] = useState(null);

      const aliveRef = useRef(true);
      const busyRef = useRef(false);
      const versionRef = useRef(0);
      const reloadRef = useRef(() => {});

      useEffect(() => {
        aliveRef.current = true;
        return () => { aliveRef.current = false; };
      }, []);

      const applyState = useCallback((next) => {
        versionRef.current += 1;
        setSnapshot(next);
        setLoadError(null);
        setActionError(null);
        const status = next && isRecord(next.observer) && typeof next.observer.status === 'string'
          ? next.observer.status
          : undefined;
        if (typeof reportStatus === 'function') reportStatus(status);
      }, [reportStatus]);

      const runAction = useCallback(async (kind, work) => {
        if (busyRef.current) return;
        busyRef.current = true;
        setAction(kind);
        setActionError(null);
        try {
          const next = await work();
          if (!aliveRef.current) return;
          if (next !== null && next !== undefined) applyState(next);
          else reloadRef.current(false);
        } catch (error) {
          if (!aliveRef.current) return;
          const failure = toPoError(error);
          if (failure.code !== 'aborted') setActionError(failure);
        } finally {
          busyRef.current = false;
          if (aliveRef.current) setAction(null);
        }
      }, [applyState]);

      // Polling, wake refreshes, and in-flight abort. All state changes for one
      // mounted session belong to this effect; stale responses are dropped by
      // the version counter whenever an action has applied a newer snapshot.
      useEffect(() => {
        if (typeof sessionId !== 'string' || sessionId === '') {
          setLoading(false);
          setSnapshot(null);
          setLoadError(new PoRequestError('bad-request', 'sessionId is required', null));
          return undefined;
        }
        let disposed = false;
        let inFlight = null;
        let intervalId = null;
        const lifetime = new AbortController();
        versionRef.current += 1;
        busyRef.current = false;
        setSnapshot(null);
        setLoading(true);
        setLoadError(null);
        setActionError(null);
        setAction(null);

        const refreshState = async () => {
          if (disposed || lifetime.signal.aborted) return;
          if (inFlight !== null) return inFlight;
          const baseVersion = versionRef.current;
          const controller = new AbortController();
          const onLifetimeAbort = () => { controller.abort(); };
          lifetime.signal.addEventListener('abort', onLifetimeAbort, { once: true });
          const task = (async () => {
            try {
              const next = await fetchObserverState({ sessionId }, controller.signal);
              if (disposed || controller.signal.aborted) return;
              if (versionRef.current !== baseVersion) return;
              if (!aliveRef.current) return;
              setSnapshot(next);
              setLoadError(null);
              if (typeof reportStatus === 'function') {
                reportStatus(isRecord(next.observer) && typeof next.observer.status === 'string'
                  ? next.observer.status
                  : undefined);
              }
            } catch (error) {
              if (disposed || controller.signal.aborted) return;
              const failure = toPoError(error);
              if (failure.code === 'aborted') return;
              if (!aliveRef.current) return;
              setLoadError(failure);
            } finally {
              if (inFlight === task) inFlight = null;
              lifetime.signal.removeEventListener('abort', onLifetimeAbort);
              if (!disposed && aliveRef.current) setLoading(false);
            }
          })();
          inFlight = task;
          return task;
        };

        reloadRef.current = (showLoading) => {
          if (disposed) return;
          if (showLoading && aliveRef.current) setLoading(true);
          void refreshState();
        };

        void refreshState();
        intervalId = setInterval(() => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          void refreshState();
        }, POLL_MS);

        const onFocus = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          void refreshState();
        };
        const onVisibility = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') void refreshState();
        };
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('focus', onFocus);
        }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onVisibility);
        }

        return () => {
          disposed = true;
          lifetime.abort();
          if (intervalId !== null) clearInterval(intervalId);
          reloadRef.current = () => {};
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('focus', onFocus);
          }
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onVisibility);
          }
        };
      }, [sessionId, reportStatus]);

      const localeId = typeof getLocaleId === 'function' ? getLocaleId() : undefined;
      const workspace = snapshot !== null && isRecord(snapshot.workspace) ? snapshot.workspace : null;
      const observer = snapshot !== null && isRecord(snapshot.observer) ? snapshot.observer : null;
      const enabled = Boolean(observer && observer.enabled === true && observer.status !== 'disabled');
      const statusKey = enabled && observer ? normalizeStatus(observer.status) : 'disabled';
      const headingTitle = workspace !== null ? workspaceTitle(workspace, t) : t('panelTitle');
      const workspacePath = workspace !== null ? nonEmptyString(workspace.path) : '';
      const busy = action !== null;

      const onToggle = (nextEnabled) => {
        if (busyRef.current || workspace === null) return;
        const workspaceId = nonEmptyString(workspace.workspaceId);
        if (workspaceId === '') return;
        void runAction(nextEnabled ? 'enable' : 'disable', () => enableObserverRequest({
          workspaceId,
          sessionId,
          enabled: nextEnabled,
        }));
      };

      const onRefresh = () => {
        if (busyRef.current || typeof sessionId !== 'string' || sessionId === '') return;
        void runAction('refresh', () => refreshObserverRequest({ sessionId }));
      };

      const onInject = () => {
        if (busyRef.current || typeof sessionId !== 'string' || sessionId === '') return;
        void runAction('inject', () => injectHandoffRequest({ sessionId }));
      };

      const onNewConversation = () => {
        if (workspace === null) return;
        const workspaceId = nonEmptyString(workspace.workspaceId);
        if (workspaceId === '') return;
        try {
          if (typeof startNewConversation !== 'function') {
            throw new PoRequestError('ui-workspace-unavailable', 'uiWorkspace is unavailable', null);
          }
          startNewConversation(workspaceId);
        } catch (error) {
          if (aliveRef.current) setActionError(toPoError(error));
        }
      };

      const pressureInfo = observer !== null ? pickPressure(observer) : null;
      const threshold = resolveThreshold(observer && observer.config ? observer.config.pressureThreshold : undefined);
      const highPressure = Boolean(observer && (observer.handoffRecommended === true
        || (pressureInfo !== null && pressureInfo.fromCurrent === true && pressureInfo.ratioRaw >= threshold)));
      const baselineEmpty = isBaselineEmpty(observer);
      const sessionInfo = observer !== null && isRecord(observer.session) ? observer.session : null;
      const sessionIsNew = Boolean(sessionInfo && sessionInfo.isNewConversation === true);
      const injectionPending = Boolean(sessionInfo && sessionInfo.injectionPending === true);
      const hasBriefing = Boolean(observer
        && observer.baselineReady === true
        && (nonEmptyString(observer.understanding) !== '' || nonEmptyString(observer.handoff) !== ''));
      const canInject = Boolean(sessionInfo && sessionInfo.isLive !== false && hasBriefing);
      const autoHandoff = observer !== null && isRecord(observer.config) && typeof observer.config.autoHandoff === 'boolean'
        ? observer.config.autoHandoff
        : null;
      const autoReady = Boolean(sessionInfo && sessionInfo.autoHandoffReady === true);
      let canStartNew = false;
      if (enabled) {
        try {
          canStartNew = typeof canStartNewConversation === 'function' && canStartNewConversation() === true;
        } catch (error) {
          canStartNew = false;
        }
      }
      // In a new conversation the observer is already ready to hand off on
      // the first message; never recommend starting yet another conversation.
      const showNewConversation = enabled && highPressure && canStartNew && !sessionIsNew && hasBriefing;
      const showReadyBanner = enabled && sessionIsNew && autoReady;

      let rootState = 'loading';
      if (snapshot !== null) {
        if (workspace === null) rootState = 'no-workspace';
        else if (observer === null) rootState = 'unavailable';
        else rootState = enabled ? 'enabled' : 'disabled';
      } else if (!loading && loadError !== null) {
        rootState = 'error';
      }

      const header = h('header', { className: 'po-header' },
        h('div', { className: 'po-header-main' },
          h('div', { className: 'po-title-row' },
            h(EyeGlyph, { size: 18, className: 'po-heading-icon' }),
            h('h2', { className: 'po-heading' }, headingTitle),
            observer !== null ? h(StatusPill, { t, status: statusKey }) : null),
          workspacePath !== '' ? h('div', { className: 'po-path', title: workspacePath }, workspacePath) : null),
        workspace !== null && observer !== null
          ? h('div', { className: 'po-header-controls' },
            h('button', {
              type: 'button',
              role: 'switch',
              'aria-checked': enabled,
              'aria-label': t('toggleLabel', { name: headingTitle }),
              title: enabled ? t('toggleTurnOff') : t('toggleTurnOn'),
              className: 'po-switch',
              disabled: busy,
              onClick: () => { onToggle(!enabled); },
            }, h('span', { className: 'po-switch-thumb', 'aria-hidden': 'true' })))
          : null);

      let scrollChildren = [];
      let footer = null;

      if (snapshot === null) {
        if (loading) {
          scrollChildren = [h('div', { key: 'loading', className: 'po-loading', role: 'status' },
            h('span', { className: 'po-spinner', 'aria-hidden': 'true' }),
            h('span', null, t('panelLoading')))];
        } else {
          scrollChildren = [h(StateCard, {
            key: 'load-error',
            icon: h(WarnGlyph, { size: 24, className: 'po-state-icon' }),
            title: t('errorLoadTitle'),
            text: formatErrorCopy(t, loadError),
          }, h('button', {
            type: 'button',
            className: 'po-btn po-btn-primary',
            onClick: () => { reloadRef.current(true); },
          }, t('actionsRetry')))];
        }
      } else {
        const banners = [];
        if (loadError !== null) {
          banners.push(h(ErrorBanner, {
            key: 'background-error',
            t,
            message: t('errorBackground', { message: formatErrorCopy(t, loadError) }),
            onRetry: () => { reloadRef.current(true); },
            onDismiss: () => { setLoadError(null); },
          }));
        }
        if (actionError !== null) {
          banners.push(h(ErrorBanner, {
            key: 'action-error',
            t,
            message: t('errorAction', { message: formatErrorCopy(t, actionError) }),
            onDismiss: () => { setActionError(null); },
          }));
        }

        if (workspace === null) {
          scrollChildren = [...banners, h(StateCard, {
            key: 'no-workspace',
            icon: h(EyeGlyph, { size: 28, className: 'po-state-icon' }),
            title: t('panelNoWorkspaceTitle'),
            text: t('panelNoWorkspaceBody'),
          })];
        } else if (observer === null) {
          scrollChildren = [...banners, h(StateCard, {
            key: 'unavailable',
            icon: h(EyeGlyph, { size: 28, className: 'po-state-icon' }),
            title: t('panelUnavailableTitle'),
            text: t('panelUnavailableBody'),
          }, h('button', {
            type: 'button',
            className: 'po-btn po-btn-primary',
            onClick: () => { reloadRef.current(true); },
          }, t('actionsRetry')))];
        } else if (!enabled) {
          scrollChildren = [
            ...banners,
            h(StateCard, {
              key: 'disabled',
              icon: h(EyeGlyph, { size: 28, className: 'po-state-icon' }),
              title: t('disabledTitle'),
              text: t('disabledBody'),
            }, h('button', {
              type: 'button',
              className: 'po-btn po-btn-primary',
              disabled: busy,
              onClick: () => { onToggle(true); },
            }, action === 'enable' ? t('actionsEnabling') : t('actionsEnable'))),
            h(PrivacyNote, { key: 'disabled-privacy', t, observer }),
          ];
        } else {
          const sections = [];
          if (showReadyBanner) {
            sections.push(h('div', { key: 'handoff-ready', className: 'po-alert po-alert-ok', role: 'status' },
              h(EyeGlyph, { size: 14, className: 'po-alert-icon' }),
              h('div', { className: 'po-alert-body' },
                h('span', { className: 'po-alert-text' }, t('handoffReadyBanner')))));
          }
          sections.push(h(OverviewCard, {
            key: 'overview',
            t,
            observer,
            localeId,
            pressureInfo,
            threshold,
            highPressure,
            busy,
            onRefresh,
          }));
          if (highPressure && !sessionIsNew) {
            sections.push(h(PressureBanner, {
              key: 'pressure-banner',
              t,
              observer,
              pressureInfo,
              threshold,
              canStartNew: canStartNew && hasBriefing,
              autoHandoff,
            }));
          }
          if (baselineEmpty) {
            sections.push(h('div', { key: 'empty-baseline', className: 'po-card po-empty-baseline' },
              h('h3', { className: 'po-section-title' }, t('panelEmptyBaselineTitle')),
              h('p', { className: 'po-state-text' }, t('panelEmptyBaselineBody')),
              h('p', { className: 'po-state-hint' }, t('panelEmptyBaselineAction'))));
          } else {
            sections.push(h(NextStepsSection, { key: 'next-steps', t, nextSteps: observer.nextSteps }));
            sections.push(h(KeyFilesSection, { key: 'key-files', t, keyFiles: observer.keyFiles }));
            sections.push(h(UnderstandingSection, { key: 'understanding', t, text: observer.understanding }));
            sections.push(h(MilestonesSection, { key: 'milestones', t, milestones: observer.milestones }));
            sections.push(h(RisksSection, { key: 'risks', t, risks: observer.risks }));
            sections.push(h(RecentChangesSection, { key: 'recent-changes', t, observer, localeId }));
            sections.push(h(HandoffSection, { key: 'handoff', t, observer, localeId, sessionInfo }));
          }
          sections.push(h(DetailsSection, { key: 'details', t, observer, localeId }));
          sections.push(h(PrivacyNote, { key: 'privacy', t, observer }));
          scrollChildren = [...banners, ...sections];
          footer = h('footer', { className: 'po-footer' },
            showNewConversation
              ? h('button', {
                type: 'button',
                className: 'po-btn po-btn-primary po-btn-block',
                onClick: onNewConversation,
              }, h(PlusGlyph, { size: 14 }), t('actionsNewConversation'))
              : null,
            h('div', { className: 'po-footer-row' },
              h('button', {
                type: 'button',
                className: 'po-btn po-btn-secondary',
                disabled: busy,
                onClick: onRefresh,
              }, h(RefreshGlyph, { size: 14 }), action === 'refresh' ? t('actionsRefreshing') : t('actionsRefresh')),
              h('button', {
                type: 'button',
                className: 'po-btn po-btn-secondary',
                disabled: busy || injectionPending || !canInject,
                title: !canInject
                  ? t('actionsInjectUnavailable')
                  : (injectionPending ? t('handoffInjectionPending') : t('actionsInjectHint')),
                onClick: onInject,
              }, h(InjectGlyph, { size: 14 }),
              action === 'inject'
                ? t('actionsInjecting')
                : (injectionPending ? t('actionsInjectPending') : t('actionsInject')))));
        }
      }

      const rootProps = {
        className: 'po-panel',
        'data-po-panel': '',
        'data-po-state': rootState,
        'data-po-status': observer !== null && typeof observer.status === 'string' ? normalizeStatus(observer.status) : undefined,
        'aria-label': t('panelAria'),
        'aria-busy': busy ? 'true' : undefined,
      };
      const centered = rootState === 'loading' || rootState === 'error' || rootState === 'no-workspace'
        || rootState === 'unavailable' || rootState === 'disabled';
      return h('section', rootProps,
        styleElement(),
        header,
        h('div', {
          className: `po-scroll${centered ? ' po-scroll-centered' : ''}`,
          tabIndex: 0,
          role: 'region',
          'aria-label': t('panelScrollAria'),
        }, scrollChildren),
        footer);
    }

    // ---------------------------------------------------------------------
    // 8. Workspace-creation opt-in modal (shell.overlay)
    // ---------------------------------------------------------------------

    let optInIdCounter = 0;

    function isForegroundDialog(element) {
      if (typeof document === 'undefined') return true;
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (dialogs.length === 0) return true;
      return dialogs[dialogs.length - 1] === element;
    }

    function focusableElements(root) {
      const selector = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';
      return Array.from(root.querySelectorAll(selector)).filter((element) => {
        if (typeof element.closest !== 'function') return true;
        return element.closest('[inert], [hidden]') === null;
      });
    }

    function OptInDialog({ workspace, t, enableWorkspace, onResolved }) {
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState(null);
      const [titleId] = useState(() => {
        optInIdCounter += 1;
        return `po-optin-title-${optInIdCounter}`;
      });
      const dialogRef = useRef(null);
      const skipRef = useRef(null);
      const aliveRef = useRef(true);
      const confirmAbortRef = useRef(null);
      const busyRef = useRef(false);
      busyRef.current = busy;

      const name = workspaceTitle(workspace, t);
      const path = nonEmptyString(workspace.path);

      const skip = () => {
        if (busyRef.current || !aliveRef.current) return;
        onResolved();
      };
      const confirm = async () => {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(true);
        setError(null);
        const controller = new AbortController();
        confirmAbortRef.current = controller;
        const timer = setTimeout(() => { controller.abort(); }, 15000);
        try {
          await enableWorkspace(workspace.workspaceId, controller.signal);
          if (!aliveRef.current) return;
          busyRef.current = false;
          setBusy(false);
          onResolved();
        } catch (failure) {
          if (!aliveRef.current) return;
          busyRef.current = false;
          setBusy(false);
          setError(controller.signal.aborted ? new PoRequestError('timeout', '', null) : toPoError(failure));
        } finally {
          clearTimeout(timer);
          if (confirmAbortRef.current === controller) confirmAbortRef.current = null;
        }
      };
      const handlersRef = useRef({ skip, confirm });
      handlersRef.current = { skip, confirm };

      useEffect(() => {
        aliveRef.current = true;
        const previouslyFocused = typeof document !== 'undefined' ? document.activeElement : null;
        const dialog = dialogRef.current;
        // Initial focus rests on the safe "not now" action; the dialog itself is
        // the fallback so keyboard users never land on the enabling action.
        const initial = skipRef.current || dialog;
        if (initial && typeof initial.focus === 'function') {
          try {
            initial.focus({ preventScroll: true });
          } catch (focusError) {
            initial.focus();
          }
        }
        const onKeyDown = (event) => {
          if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
          const element = dialogRef.current;
          if (!element || !isForegroundDialog(element)) return;
          if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'w') {
            event.preventDefault();
            if (!event.repeat) handlersRef.current.skip();
            return;
          }
          if (event.key === 'Escape' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
            event.preventDefault();
            if (!event.repeat) handlersRef.current.skip();
            return;
          }
          if (event.key !== 'Tab') return;
          const items = focusableElements(element);
          const active = document.activeElement;
          if (items.length === 0) {
            event.preventDefault();
            try { element.focus({ preventScroll: true }); } catch (focusError) { element.focus(); }
            return;
          }
          const first = items[0];
          const last = items[items.length - 1];
          if (!element.contains(active)) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
            return;
          }
          if (event.shiftKey && (active === first || active === element)) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus();
          }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => {
          aliveRef.current = false;
          if (confirmAbortRef.current !== null) {
            confirmAbortRef.current.abort();
            confirmAbortRef.current = null;
          }
          document.removeEventListener('keydown', onKeyDown);
          if (previouslyFocused && typeof previouslyFocused.focus === 'function' && previouslyFocused.isConnected) {
            try { previouslyFocused.focus({ preventScroll: true }); } catch (focusError) { previouslyFocused.focus(); }
          }
        };
      }, []);

      const onBackdrop = () => {
        handlersRef.current.skip();
      };

      return h('div', {
        className: 'po-modal-root',
        'data-po-modal': '',
        'data-po-workspace-id': workspace.workspaceId,
        role: 'presentation',
      },
      styleElement(),
      h('div', { className: 'po-modal-mask', 'aria-hidden': 'true', onClick: onBackdrop }),
      h('div', {
        ref: dialogRef,
        className: 'po-modal',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': titleId,
        'aria-describedby': `${titleId}-desc`,
        tabIndex: -1,
      },
      h('div', { className: 'po-modal-header' },
        h('h2', { id: titleId, className: 'po-modal-title' }, t('modalTitle', { name })),
        h('button', {
          type: 'button',
          className: 'po-icon-btn po-modal-close',
          'aria-label': t('modalClose'),
          disabled: busy,
          onClick: onBackdrop,
        }, h(CloseGlyph, { size: 14 }))),
      h('p', { id: `${titleId}-desc`, className: 'po-modal-desc' }, t('modalDescription')),
      path !== '' ? h('p', { className: 'po-modal-path', title: path }, t('modalPathLabel', { path })) : null,
      h('ul', { className: 'po-modal-points' },
        h('li', { className: 'po-modal-point' },
          h('span', { className: 'po-modal-point-dot', 'aria-hidden': 'true' }),
          h('span', null, t('modalPointArtifacts'))),
        h('li', { className: 'po-modal-point' },
          h('span', { className: 'po-modal-point-dot', 'aria-hidden': 'true' }),
          h('span', null, t('modalPointContext'))),
        h('li', { className: 'po-modal-point' },
          h('span', { className: 'po-modal-point-dot', 'aria-hidden': 'true' }),
          h('span', null, t('modalPointHandoff'))),
        h('li', { className: 'po-modal-point' },
          h('span', { className: 'po-modal-point-dot', 'aria-hidden': 'true' }),
          h('span', null, t('modalPointModel'))),
        h('li', { className: 'po-modal-point' },
          h('span', { className: 'po-modal-point-dot', 'aria-hidden': 'true' }),
          h('span', null, t('modalPointLocal')))),
      h('p', { className: 'po-modal-later' }, t('modalLaterHint')),
      error !== null
        ? h('div', { className: 'po-alert po-alert-error', role: 'alert' },
          h(WarnGlyph, { size: 14, className: 'po-alert-icon' }),
          h('div', { className: 'po-alert-body' },
            h('span', { className: 'po-alert-text' }, formatErrorCopy(t, error))))
        : null,
      h('div', { className: 'po-modal-actions' },
        h('button', {
          ref: skipRef,
          type: 'button',
          className: 'po-btn po-btn-secondary',
          disabled: busy,
          onClick: onBackdrop,
        }, t('modalSkip')),
        h('button', {
          type: 'button',
          className: 'po-btn po-btn-primary',
          disabled: busy,
          onClick: () => { void confirm(); },
        }, busy ? t('modalEnabling') : t('modalEnable')))));
    }

    function OptInQueue({ useWorkspaces, t, enableWorkspace }) {
      const snapshot = useWorkspaces((state) => state);
      const [queue, setQueue] = useState([]);
      const baselineRef = useRef(null);
      const knownRef = useRef(new Set());
      const items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : [];
      const phase = snapshot && typeof snapshot.phase === 'string' ? snapshot.phase : 'pending';

      useEffect(() => {
        if (phase !== 'ready') return;
        const ids = [];
        for (const item of items) {
          if (item && typeof item.workspaceId === 'string' && item.workspaceId !== '') ids.push(item.workspaceId);
        }
        if (baselineRef.current === null) {
          baselineRef.current = new Set(ids);
          for (const id of ids) knownRef.current.add(id);
          return;
        }
        const added = [];
        for (const id of ids) {
          if (!knownRef.current.has(id)) {
            knownRef.current.add(id);
            added.push(id);
          }
        }
        setQueue((previous) => {
          const present = new Set(ids);
          const next = previous.filter((id) => present.has(id));
          for (const id of added) {
            if (next.indexOf(id) === -1) next.push(id);
          }
          if (next.length === previous.length && next.every((id, index) => id === previous[index])) return previous;
          return next;
        });
      }, [phase, items]);

      const current = queue.find((id) => items.some((item) => item && item.workspaceId === id));
      const workspace = current === undefined
        ? null
        : items.find((item) => item && item.workspaceId === current);
      const resolve = useCallback((workspaceId) => {
        setQueue((previous) => previous.filter((id) => id !== workspaceId));
      }, []);

      if (!workspace) return null;
      return h(OptInDialog, {
        key: workspace.workspaceId,
        workspace,
        t,
        enableWorkspace,
        onResolved: () => { resolve(workspace.workspaceId); },
      });
    }

    function ObserverOptInOverlay(props) {
      if (typeof props.useWorkspaces !== 'function') return null;
      return h(ObserverOptInPortal, props);
    }

    function ObserverOptInPortal(props) {
      // The shell overlay sits in a z-index-20 stacking context; a host modal
      // escapes it through the body portal so fullscreen/floating right panels
      // and the narrow drawer cannot cover the opt-in dialog.
      const useDocumentPortal = props.useDocumentPortal;
      const Portal = typeof useDocumentPortal === 'function' ? useDocumentPortal() : null;
      const dialog = h(OptInQueue, props);
      if (dialog === null || typeof Portal !== 'function') return dialog;
      return h(Portal, null, dialog);
    }

    // ---------------------------------------------------------------------
    // 9. Auto-open controller and plugin apply()
    // ---------------------------------------------------------------------

    function isNarrowViewport() {
      return typeof window !== 'undefined'
        && typeof window.innerWidth === 'number'
        && window.innerWidth < 768;
    }

    function createAutoOpenController(ctx, statusStore) {
      const sidebar = ctx.sidebarRight;
      const mounted = sidebar && sidebar.mounted && typeof sidebar.mounted.getSnapshot === 'function'
        ? sidebar.mounted
        : { getSnapshot: () => undefined, subscribe: () => () => {} };
      const openTabs = sidebar && sidebar.openTabs && typeof sidebar.openTabs.getSnapshot === 'function'
        ? sidebar.openTabs
        : { getSnapshot: () => [], subscribe: () => () => {} };

      const opened = new Set();
      const closedByUser = new Set();
      const pending = new Map();
      const observedOpen = new Set();
      const retryTimers = new Set();
      let activeCheck = null;
      let closeHandlerDispose = null;
      let closeHandlerRegistered = false;
      let unsubMounted = null;
      let unsubOpenTabs = null;
      let started = false;
      let disposed = false;

      function readOpenTabs() {
        try {
          const value = openTabs.getSnapshot();
          return Array.isArray(value) ? value : [];
        } catch (error) {
          return [];
        }
      }

      function hasOpenTab(sessionId) {
        return readOpenTabs().some((tab) => tab && tab.kind === TAB_KIND && tab.sessionId === sessionId);
      }

      function hasOtherContentTab(sessionId) {
        return readOpenTabs().some((tab) =>
          tab && tab.sessionId === sessionId && tab.kind !== TAB_KIND && tab.kind !== 'guide');
      }

      function syncOpenTabs() {
        const openNow = new Set();
        for (const tab of readOpenTabs()) {
          if (tab && tab.kind === TAB_KIND && typeof tab.sessionId === 'string' && tab.sessionId !== '') {
            openNow.add(tab.sessionId);
          }
        }
        if (!closeHandlerRegistered) {
          for (const sessionId of observedOpen) {
            if (!openNow.has(sessionId)) closedByUser.add(sessionId);
          }
        }
        observedOpen.clear();
        for (const sessionId of openNow) {
          observedOpen.add(sessionId);
          opened.add(sessionId);
        }
        return openNow;
      }

      function clearPending(sessionId) {
        const entry = pending.get(sessionId);
        if (!entry) return;
        if (entry.timer !== null) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        pending.delete(sessionId);
      }

      function attemptPending(sessionId) {
        const entry = pending.get(sessionId);
        if (!entry) return;
        if (entry.timer !== null) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        if (disposed || closedByUser.has(sessionId) || opened.has(sessionId)) {
          pending.delete(sessionId);
          return;
        }
        if (hasOpenTab(sessionId)) {
          opened.add(sessionId);
          pending.delete(sessionId);
          return;
        }
        if (mounted.getSnapshot() !== sessionId) {
          pending.delete(sessionId);
          return;
        }
        try {
          if (typeof sidebar.openTab !== 'function') throw new Error('sidebarRight.openTab is unavailable');
          let openOptions;
          try {
            const active = typeof sidebar.active === 'function' ? sidebar.active() : undefined;
            if (active && active.kind === 'guide' && typeof active.id === 'string' && active.id !== '') {
              openOptions = { replaceTab: active.id };
            }
          } catch (error) {
            openOptions = undefined;
          }
          sidebar.openTab(TAB_KIND, openOptions);
          opened.add(sessionId);
          pending.delete(sessionId);
        } catch (error) {
          entry.attempts += 1;
          if (entry.attempts > MAX_OPEN_ATTEMPTS) {
            pending.delete(sessionId);
            console.warn('project-observer: could not auto-open the observer tab', error);
            return;
          }
          const delay = Math.min(900, 100 * entry.attempts);
          entry.timer = setTimeout(() => {
            entry.timer = null;
            attemptPending(sessionId);
          }, delay);
        }
      }

      function enqueueOpen(sessionId) {
        if (disposed || opened.has(sessionId) || closedByUser.has(sessionId)) return;
        if (hasOpenTab(sessionId)) {
          opened.add(sessionId);
          return;
        }
        if (mounted.getSnapshot() !== sessionId) return;
        let entry = pending.get(sessionId);
        if (!entry) {
          entry = { attempts: 0, timer: null };
          pending.set(sessionId, entry);
        }
        attemptPending(sessionId);
      }

      function startCheck(sessionId, options, attempt) {
        if (disposed || opened.has(sessionId) || closedByUser.has(sessionId)) return;
        if (hasOpenTab(sessionId)) {
          opened.add(sessionId);
          return;
        }
        if (activeCheck !== null) {
          if (activeCheck.sessionId === sessionId && !options.requiredWorkspaceId) return;
          activeCheck.controller.abort();
          activeCheck = null;
        }
        const controller = new AbortController();
        const current = { sessionId, controller };
        activeCheck = current;
        const requiredWorkspaceId = options.requiredWorkspaceId;
        const settle = () => {
          if (activeCheck === current) activeCheck = null;
        };
        fetchObserverState({ sessionId }, controller.signal).then((state) => {
          settle();
          if (disposed || controller.signal.aborted) return;
          const observer = isRecord(state.observer) ? state.observer : null;
          const workspace = isRecord(state.workspace) ? state.workspace : null;
          if (observer !== null && typeof observer.status === 'string') statusStore.set(sessionId, observer.status);
          if (opened.has(sessionId) || closedByUser.has(sessionId)) return;
          const enabled = Boolean(observer
            && observer.enabled === true
            && observer.status !== 'disabled'
            && workspace !== null
            && workspace.enabled !== false);
          if (!enabled) return;
          if (requiredWorkspaceId !== undefined && (workspace === null || workspace.workspaceId !== requiredWorkspaceId)) return;
          if (observer.config && observer.config.autoOpen === false) return;
          const forced = Boolean(options.requiredWorkspaceId || options.forceNarrow);
          if (!forced && hasOtherContentTab(sessionId)) return;
          enqueueOpen(sessionId);
        }, (error) => {
          settle();
          if (disposed || controller.signal.aborted) return;
          const failure = toPoError(error);
          if (failure.code === 'aborted') return;
          const nextAttempt = (attempt || 0) + 1;
          if (nextAttempt <= MAX_FETCH_ATTEMPTS && isTransientErrorCode(failure.code)) {
            const delay = nextAttempt === 1 ? 700 : 1800;
            const timer = setTimeout(() => {
              retryTimers.delete(timer);
              startCheck(sessionId, options, nextAttempt);
            }, delay);
            retryTimers.add(timer);
          }
        });
      }

      function request(sessionId, options) {
        if (disposed || typeof sessionId !== 'string' || sessionId === '') return;
        const opts = options || {};
        // Opening the right panel on a narrow viewport takes over the screen
        // with a fullscreen panel, so only an explicit post-opt-in open may.
        if (!opts.forceNarrow && isNarrowViewport()) return;
        if (opened.has(sessionId) || closedByUser.has(sessionId)) return;
        if (hasOpenTab(sessionId)) {
          opened.add(sessionId);
          return;
        }
        startCheck(sessionId, opts, 0);
      }

      function handleMounted() {
        if (disposed) return;
        const sessionId = mounted.getSnapshot();
        for (const pendingId of [...pending.keys()]) {
          if (pendingId !== sessionId) clearPending(pendingId);
        }
        if (activeCheck !== null && activeCheck.sessionId !== sessionId) {
          activeCheck.controller.abort();
          activeCheck = null;
        }
        if (typeof sessionId !== 'string' || sessionId === '') return;
        request(sessionId);
      }

      function handleOpenTabs() {
        if (disposed) return;
        syncOpenTabs();
        for (const sessionId of [...pending.keys()]) attemptPending(sessionId);
      }

      function handleClose(sessionId) {
        if (typeof sessionId !== 'string' || sessionId === '') return;
        closedByUser.add(sessionId);
        clearPending(sessionId);
      }

      function start() {
        if (started) return () => {};
        started = true;
        disposed = false;
        syncOpenTabs();
        unsubMounted = typeof mounted.subscribe === 'function' ? mounted.subscribe(handleMounted) : null;
        unsubOpenTabs = typeof openTabs.subscribe === 'function' ? openTabs.subscribe(handleOpenTabs) : null;
        if (sidebar && typeof sidebar.registerCloseHandler === 'function') {
          try {
            closeHandlerDispose = sidebar.registerCloseHandler(TAB_KIND, handleClose);
            closeHandlerRegistered = true;
          } catch (error) {
            closeHandlerRegistered = false;
            closeHandlerDispose = null;
            console.warn('project-observer: tab close handler unavailable', error);
          }
        }
        handleMounted();
        return () => {
          disposed = true;
          started = false;
          if (typeof unsubMounted === 'function') unsubMounted();
          if (typeof unsubOpenTabs === 'function') unsubOpenTabs();
          unsubMounted = null;
          unsubOpenTabs = null;
          if (typeof closeHandlerDispose === 'function') closeHandlerDispose();
          closeHandlerDispose = null;
          closeHandlerRegistered = false;
          if (activeCheck !== null) {
            activeCheck.controller.abort();
            activeCheck = null;
          }
          for (const timer of retryTimers) clearTimeout(timer);
          retryTimers.clear();
          for (const entry of pending.values()) {
            if (entry.timer !== null) clearTimeout(entry.timer);
          }
          pending.clear();
        };
      }

      return { start, request };
    }

    const inject = ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs'];

    function apply(ctx) {
      const t = ctx.locale.bind(NS);

      ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'project-observer: dictionaries');

      const statusStore = createStatusStore();
      const autoOpen = createAutoOpenController(ctx, statusStore);

      // Stage one: the page tab type, its guide entry, and its localized labels.
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: TAB_ID,
        kind: TAB_KIND,
        priority: 'extension',
        title: () => t('tabTitle'),
        guide: [{
          id: GUIDE_ENTRY_ID,
          order: GUIDE_ORDER,
          title: () => t('guideTitle'),
          description: () => t('guideDescription'),
          icon: EyeGlyph,
        }],
      }), 'project-observer: tab type');

      // Stage two: the keyed body and title for the tab type.
      const panelInjected = (sessionId) => ({
        getLocaleId: () => {
          try {
            const snapshot = ctx.locale.getSnapshot();
            return snapshot && typeof snapshot.active === 'string' ? snapshot.active : undefined;
          } catch (error) {
            return undefined;
          }
        },
        reportStatus: (status) => { statusStore.set(sessionId, status === undefined ? undefined : normalizeStatus(status)); },
        canStartNewConversation: () => uiWorkspaceService(ctx) !== undefined,
        startNewConversation: (workspaceId) => {
          const service = uiWorkspaceService(ctx);
          if (service === undefined) {
            throw new PoRequestError('ui-workspace-unavailable', 'uiWorkspace.startSession is unavailable', null);
          }
          service.startSession(workspaceId);
        },
      });

      ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: TAB_ID,
        locale: NS,
        inject: panelInjected,
      }, ObserverPanel));

      ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: TAB_ID,
        locale: NS,
        inject: () => ({ hooks: { observerStatus: statusStore } }),
      }, ObserverTitle));

      // Workspace-creation opt-in modal. `enableWorkspace` posts the durable
      // enable, then asks auto-open to consider the current mounted session; the
      // auto-open check reads the session's own state, so a session belonging to
      // another workspace never opens the observer tab.
      const overlayInjected = () => ({
        enableWorkspace: async (workspaceId, signal) => {
          if (typeof workspaceId !== 'string' || workspaceId === '') {
            throw new PoRequestError('bad-request', 'workspaceId is required', null);
          }
          await enableObserverRequest({ workspaceId, enabled: true, signal });
          const mountedSessionId = readMountedSessionId(ctx);
          if (mountedSessionId !== undefined) {
            autoOpen.request(mountedSessionId, { requiredWorkspaceId: workspaceId, forceNarrow: true });
          }
        },
      });

      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: OVERLAY_ID,
        order: 40,
        locale: NS,
        inject: overlayInjected,
      }, ObserverOptInOverlay));

      // Side-effectful controller: mounted-session auto-open, tab close tracking,
      // and in-flight aborts. Owned by one effect so unload cancels timers,
      // fetches and subscriptions.
      ctx.effect(() => autoOpen.start(), 'project-observer: auto-open controller');
    }

    // Title component lives near apply so the registrar reads naturally, while
    // its glyph/status rules stay in the shared stylesheet above.
    function ObserverTitle({ t, sessionId, useObserverStatus }) {
      const status = useObserverStatus((map) => (map && typeof map === 'object' ? map[sessionId] : undefined));
      const normalized = status === undefined ? undefined : normalizeStatus(status);
      const hiddenLabel = normalized === undefined ? '' : ` · ${statusLabel(t, normalized)}`;
      return h(Fragment, null,
        styleElement(),
        h(EyeGlyph, { size: 16, className: 'po-title-icon' }),
        h('span', { className: 'po-title-text' }, t('tabTitle')),
        normalized === undefined
          ? null
          : h('span', {
            className: 'po-title-status',
            'data-status': normalized,
            'data-po-title-status': '',
            'aria-hidden': 'true',
          }),
        hiddenLabel === ''
          ? null
          : h('span', { className: 'po-sr-only' }, hiddenLabel));
    }

    return { inject, apply };
  },
});
