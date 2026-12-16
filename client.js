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
 * The panel is outcome-first: an overview card, "what the observer sees",
 * "already made", "what you'll see next" and "things to watch" in the main view,
 * with "scope & settings" and the technical "model suggestions" layer as bottom
 * collapsibles. Revision is inline: choosing "fix this" on any spot opens a
 * small composer right there where the user says what is wrong in their own
 * words; only that spot is sent to the extra model call.
 *
 * Sections in this file:
 *   1. loader wrapper, constants, small helpers
 *   2. locale dictionaries (zh + en)
 *   3. stylesheet (rendered as a React <style> element by each component)
 *   4. glyphs
 *   5. tiny observable store, HTTP helpers, error formatting
 *   6. safe lightweight Markdown renderer
 *   6b. inline-fix and observed-conversation scope helpers
 *   7. presentational sections, inline fix composer, and the ObserverPanel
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
    const ROUTE_SNAPSHOT = 'api/project-observer.snapshot';
    const ROUTE_REVISE = 'api/project-observer.revise';
    const ROUTE_SCOPE = 'api/project-observer.scope';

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
      done: 'madeDone',
      active: 'madeActive',
      pending: 'madePending',
      unknown: 'madeUnknown',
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
    const SCOPE_ORIGIN_KEYS = {
      side: 'scopeOriginSide',
      subagent: 'scopeOriginSubagent',
      rewind: 'scopeOriginRewind',
    };
    // Canonical editable-field order (matches the Host contract): `modelAdvice`
    // is appended after `changeSummary`. The panel presents these fields as
    // outcome sections plus the bottom "模型建议" layer, never as a raw field list.
    const EDITABLE_SNAPSHOT_FIELDS = [
      'understanding',
      'phase',
      'progress',
      'confidence',
      'milestones',
      'nextSteps',
      'keyFiles',
      'risks',
      'handoff',
      'changeSummary',
      'modelAdvice',
    ];
    const SNAPSHOT_LIST_FIELDS = ['milestones', 'nextSteps', 'keyFiles', 'risks', 'modelAdvice'];
    // Targets the panel exposes for inline correction. The inferred metrics
    // (progress/phase/confidence) and context pressure are read-only: the Host
    // re-estimates the metrics after a correction, so the panel never targets
    // them. `EDITABLE_SNAPSHOT_FIELDS` above stays the API-compatible full list.
    const REVISION_UI_TARGET_FIELDS = ['understanding', 'milestones', 'nextSteps', 'risks', 'modelAdvice', 'keyFiles', 'handoff', 'changeSummary'];
    // Revision targets that live inside the bottom "模型建议" collapsible.
    const ADVICE_SNAPSHOT_FIELDS = ['modelAdvice', 'keyFiles', 'handoff', 'changeSummary'];
    const REVISION_INSTRUCTION_MAX = 600;
    // Field -> visible location label. Overview stats use the plain stat wording;
    // every other field uses its section title. Composer titles, success notices
    // and accessible names use these labels so users never see the wire key.
    const SNAPSHOT_FIELD_LABEL_KEYS = {
      understanding: 'sectionOverallJudgment',
      phase: 'statPhase',
      progress: 'statProgress',
      confidence: 'statConfidence',
      milestones: 'sectionMade',
      nextSteps: 'sectionNextSteps',
      keyFiles: 'sectionKeyFiles',
      risks: 'sectionRisks',
      handoff: 'sectionHandoff',
      changeSummary: 'sectionRecentChanges',
      modelAdvice: 'sectionModelAdvice',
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
      'invalid-paths': 'errorCodeInvalidPaths',
      'invalid-snapshot': 'errorCodeInvalidSnapshot',
      'invalid-target': 'errorCodeInvalidTarget',
      'revision-failed': 'errorCodeRevisionFailed',
      'internal-error': 'errorCodeInternalError',
      network: 'errorCodeNetwork',
      'invalid-response': 'errorCodeInvalidResponse',
      aborted: 'errorCodeAborted',
      timeout: 'errorCodeTimeout',
      'ui-workspace-unavailable': 'errorCodeUiWorkspaceUnavailable',
    };
    const ERROR_DETAIL_KEYS = {
      'invalid-paths': true,
      'invalid-snapshot': true,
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
      panelEmptyBaselineBody: '项目观测者（预览版）已开启。首次扫描项目产物完成后，这里会显示总体判断、已经做出来的和接下来会看到什么。',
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
      statProgress: '大概做到哪了',
      statPhase: '现在在哪个阶段',
      statConfidence: '观测者有多确定',
      sectionPressure: '上下文压力',
      metricsHint: '进度、阶段和把握是观测者自己推断的；改「总体判断」或成果后会自动重新推算，不用手动改。',
      sectionOverallJudgment: '总体判断',
      sectionMade: '已经做出来的',
      sectionNextSteps: '接下来会看到什么',
      sectionRisks: '还需要留意',
      sectionModelAdvice: '模型建议',
      sectionKeyFiles: '关键文件',
      sectionHandoff: '交接摘要',
      sectionRecentChanges: '最近变化',
      sectionDetails: '观测信息',
      sectionScope: '观测对话范围',
      sectionSettings: '观测信息与隐私',
      modelAdviceHint: '这里是给模型和下一位接手的人看的技术细节，普通用户可以跳过。',
      modelAdviceEmpty: '还没有模型建议。',
      madeEmpty: '还没有记录已经做出来的内容。',
      nextUpEmpty: '还没有写下接下来会看到什么。',
      watchEmpty: '暂未发现需要留意的地方。',
      progressUnknown: '暂时还估不出进度。',
      progressUnknownShort: '未知',
      progressPhaseFallback: '还没识别出阶段',
      progressValueText: '阶段：{phase}；大概做到：{percent}%',
      pressureUnknown: '暂无上下文压力数据。',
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
      understandingEmpty: '观测者还没写下总体判断。',
      understandingDisclaimer: '以下是观测者根据项目文件作出的直观推测，可能不完整或已过时；请以实际成果为准。',
      keyFilesEmpty: '还没有列出关键文件。',
      keyFilesAria: '关键文件列表',
      relatedFilesLabel: '相关文件',
      changesEmpty: '最近没有检测到文件变更。',
      changesMore: '另有 {count} 项变更未列出。',
      madeDone: '已完成',
      madeActive: '进行中',
      madePending: '待开始',
      madeUnknown: '未标记',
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
      handoffScopeExcluded: '此对话已排除在观测范围之外，不会自动交接；仍可手动注入交接摘要。',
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
      privacyBody: '隐私：观测记忆仅保存在本机 {file}；独立分析时，文件清单与文本节选会发送给所选模型路由；观测者的上次笔记（含你的修改）也会随提示词发送给所选模型路由。每当你点“改这里”提交修改时，你写的话与所选位置当前内容（涉及文件时还会带上当前文件清单）会发送给所选模型路由；交接摘要使用你改过的内容，请勿在修改中填写敏感信息；不会读取对话内容或用户请求。',
      privacyBodyGeneric: '隐私：观测记忆仅保存在本机 {file}；独立分析时，文件清单与文本节选会发送给所选模型路由；观测者的上次笔记（含你的修改）也会随提示词发送给所选模型路由。每当你点“改这里”提交修改时，你写的话与所选位置当前内容（涉及文件时还会带上当前文件清单）会发送给所选模型路由；请勿在修改中填写敏感信息。',
      disabledTitle: '项目观测者（预览版）尚未开启',
      disabledBody: '开启后，项目观测者（预览版）会在独立上下文中扫描工作区的项目产物，记录总体判断、已经做出来的、接下来会看到什么和还需要留意；当上下文压力达到交接阈值后，新对话会带入交接摘要。它不会读取对话内容。',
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
      revisionHint: '哪里不对？点「改这里」，再点一下觉得不对的内容，然后用你自己的话告诉观测者怎么改。',
      revisionEditItem: '改这里',
      revisionPickSpot: '选这里',
      revisionPickModeHint: '点一下要改的内容（板块或某一条），然后用你自己的话告诉观测者怎么改。',
      revisionEditSectionAria: '改这里：{field}',
      revisionEditItemAria: '改这里：{field} · 第 {index} 项',
      revisionItemSuffix: '第 {index} 项',
      revisionComposerTitle: '改这里：{location}',
      revisionInstructionLabel: '哪里不对？用你自己的话告诉观测者',
      revisionInstructionPlaceholder: '例如：进度大概一半，不是 90%；这条应该写成“做出一个能播放的 30 秒短片”',
      revisionInstructionHint: '只改这一处；不会重读文件或记忆。你的话和这里的内容（涉及文件时还会带上当前文件清单）会发送给所选模型路由，请不要写敏感信息。',
      revisionOverrideHint: '改一条会固定整段内容，直到你再次修改或还原观测者版本。',
      revisionApply: '就按这个改',
      revisionApplying: '正在按你的话改…',
      revisionCancel: '取消',
      revisionEmptyInstruction: '先写一句你想怎么改。',
      revisionInstructionTooLong: '最多写 {max} 个字符。',
      revisionTargetMissing: '这个位置已经变了，取消后重新选一下要改的地方。',
      revisionSuccess: '已按你的话改好：{location}',
      revisionReset: '还原观测者版本',
      revisionResetConfirm: '确认还原？再点一下',
      revisionResetting: '正在还原…',
      revisionResetHint: '还原会清除所有按你的话改过的内容，回到观测者的最新结果。',
      revisionResetConfirmHint: '再点一下确认还原；所有改动都会回到观测者版本。',
      snapshotEditedBadge: '已按你的话改过',
      snapshotEditedAria: '按你的话改过的位置',
      snapshotEditedCount: '有 {count} 处已按你的话改过',
      snapshotEditedAt: '最后修改：{time}',
      snapshotEditedHint: '面板、后续自动观测与交接摘要会使用你改过的内容；后续自动观测只会更新你没改过的部分。改动保存在本机，并会发送给所选模型路由，请不要填写敏感信息。失效的引用路径会在后续观测中被丢弃。',
      snapshotResetNotice: '已还原观测者版本',
      toggleLabel: '为“{name}”开启项目观测者（预览版）',
      toggleTurnOn: '开启观测者',
      toggleTurnOff: '关闭观测者',
      toggleEditingLocked: '先完成或取消这次修改',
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
      errorCodeInvalidTarget: '这个位置已经变了，请重新选一下要改的地方。',
      errorCodeRevisionFailed: '模型没能完成这次修改，换个说法再试。',
      errorCodeInvalidPaths: '只能引用当前工作区里存在的文件。',
      errorCodeInvalidSnapshot: '内容不符合要求，请换个说法再试。',
      errorDetail: '详情：{detail}',
      modalTitle: '为“{name}”开启项目观测者（预览版）？',
      modalDescription: '项目观测者（预览版）在独立上下文中读取此工作区的项目产物，展示总体判断、已经做出来的、接下来会看到什么与交接摘要；不会读取对话内容。',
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
      scopeSummary: '已纳入 {included} / {total} 个对话',
      scopeSummaryWithIneligible: '已纳入 {included} / {total} 个对话（{ineligible} 个类型不自动观测）',
      scopeIncludeAll: '全部纳入',
      scopeOnlyCurrent: '仅当前对话',
      scopeOnlyCurrentHint: '仅排除当前列表中的其他对话；之后新建的对话仍默认纳入。',
      scopeListAria: '项目对话列表',
      scopeEmpty: '暂无可选择的对话。',
      scopeHint: '被排除的对话不会触发扫描、压力更新与自动交接；手动注入仍然可用，共享快照仍会由定时扫描与手动刷新更新。侧边对话、子代理与回退对话无论开关如何都不会自动触发观测或自动交接；新建对话默认纳入。对话范围只影响调度，不读取任何对话内容。',
      scopeCurrentBadge: '当前对话',
      scopeOriginSide: '侧边对话',
      scopeOriginSubagent: '子代理',
      scopeOriginRewind: '回退',
      scopeOriginIneligible: '不自动观测',
      scopeOriginIneligibleHint: '侧边/子代理/回退对话不会自动触发观测或自动交接；开关仅用于记录排除名单。',
      scopeToggleLabel: '将“{name}”纳入观测范围',
      scopeCurrentSwitchLabel: '{label}（当前对话）',
      scopeIneligibleToggleLabel: '“{name}”（{origin}）不自动观测；开关仅记录排除名单',
      scopeShortId: '对话 {id}',
      scopeExcludedTitle: '当前对话已排除',
      scopeExcludedNotice: '此对话已排除在观测范围之外：本对话不会触发扫描、压力更新与自动交接；仍可手动注入，共享快照仍会更新。',
      scopeExcludedInline: '当前对话已排除：不会触发扫描、压力更新与自动交接；仍可手动注入。',
      scopeReincludeCurrent: '重新纳入此对话',
      confidenceHigh: '高',
      confidenceMedium: '中',
      confidenceLow: '低',
      confidenceUnknown: '未知',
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
      panelEmptyBaselineBody: "Project Observer is on. Once its first scan of project artifacts finishes, you'll see an overall judgment, what is already made, and what you'll see next here.",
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
      statProgress: 'How far along',
      statPhase: 'Current stage',
      statConfidence: 'How sure the observer is',
      sectionPressure: 'Context pressure',
      metricsHint: 'Progress, stage, and how sure the observer is are inferred by the observer; correcting the overall judgment or outcomes re-estimates them automatically.',
      sectionOverallJudgment: 'Overall judgment',
      sectionMade: 'Already made',
      sectionNextSteps: "What you'll see next",
      sectionRisks: 'Things to watch',
      sectionModelAdvice: 'Model suggestions',
      sectionKeyFiles: 'Key files',
      sectionHandoff: 'Handoff summary',
      sectionRecentChanges: 'Recent changes',
      sectionDetails: 'Observer details',
      sectionScope: 'Observed conversations',
      sectionSettings: 'Details & privacy',
      modelAdviceHint: 'Technical details for the model or the next person; if you are just checking progress, you can skip this.',
      modelAdviceEmpty: 'No model suggestions yet.',
      madeEmpty: 'No completed outcomes are recorded yet.',
      nextUpEmpty: "Nothing is described yet for what you'll see next.",
      watchEmpty: 'Nothing to watch out for yet.',
      progressUnknown: "Progress can't be estimated yet.",
      progressUnknownShort: 'Unknown',
      progressPhaseFallback: 'Stage not identified yet',
      progressValueText: 'Stage: {phase}; about {percent}% done',
      pressureUnknown: 'No context pressure data yet.',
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
      understandingEmpty: "The observer hasn't written an overall judgment yet.",
      understandingDisclaimer: 'An intuitive inference made by the observer from workspace artifacts; it may be incomplete or stale. Verify against actual outcomes.',
      keyFilesEmpty: 'No key files are listed yet.',
      keyFilesAria: 'Key files',
      relatedFilesLabel: 'Related files',
      changesEmpty: 'No recent file changes detected.',
      changesMore: '{count} more not shown.',
      madeDone: 'Done',
      madeActive: 'In progress',
      madePending: 'Pending',
      madeUnknown: 'Unmarked',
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
      handoffScopeExcluded: 'This conversation is excluded from the observed scope, so automatic handoff is off; you can still inject the handoff summary manually.',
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
      privacyBody: "Privacy: observer memory is stored only on this machine at {file}. File listings and text excerpts are sent to the selected model route for the separate analysis. The observer's previous notes, including your changes, are also sent to the selected model route in later prompts. When you choose “Fix this”, your words and the selected spot's current content (plus the current file list when relevant) are sent to the selected model route; handoff summaries use your changes, so do not include sensitive information in a fix. Your conversations and requests are never read.",
      privacyBodyGeneric: "Privacy: observer memory is stored only on this machine at {file}. File listings and text excerpts are sent to the selected model route for the separate analysis. The observer's previous notes, including your changes, are also sent to the selected model route in later prompts. When you choose “Fix this”, your words and the selected spot's current content (plus the current file list when relevant) are sent to the selected model route; do not include sensitive information in a fix.",
      disabledTitle: 'Project Observer is off',
      disabledBody: "When enabled, Project Observer scans this workspace's project artifacts in a separate context and records an overall judgment, what is already made, what you'll see next, and things to watch. After context pressure reaches the handoff threshold, a new conversation carries the handoff summary. It never reads your conversations.",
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
      revisionHint: 'Something off? Choose “Fix this”, click the content that looks wrong, then tell the observer in your own words.',
      revisionEditItem: 'Fix this',
      revisionPickSpot: 'Pick this',
      revisionPickModeHint: 'Click the section or item you want to fix, then tell the observer in your own words.',
      revisionEditSectionAria: 'Fix this: {field}',
      revisionEditItemAria: 'Fix this: {field} · Item {index}',
      revisionItemSuffix: 'Item {index}',
      revisionComposerTitle: 'Fix this: {location}',
      revisionInstructionLabel: "What's off? Tell the observer in your own words",
      revisionInstructionPlaceholder: 'For example: progress is about half, not 90%; this should read “a playable 30-second clip”',
      revisionInstructionHint: "Only this spot changes; files and memory are not re-read. Your words and this spot's content (plus the current file list when relevant) go to the selected model route, so don't include sensitive info.",
      revisionOverrideHint: "Fixing one item fixes the whole list until you change it again or reset to the observer version.",
      revisionApply: 'Apply',
      revisionApplying: 'Applying your change…',
      revisionCancel: 'Cancel',
      revisionEmptyInstruction: 'Write a short note about what should change.',
      revisionInstructionTooLong: 'Keep it to {max} characters or fewer.',
      revisionTargetMissing: 'That spot has changed; cancel and pick the spot again.',
      revisionSuccess: 'Updated as you asked: {location}',
      revisionReset: 'Reset to observer version',
      revisionResetConfirm: 'Confirm reset? Click again',
      revisionResetting: 'Resetting…',
      revisionResetHint: 'Resetting clears everything you changed and returns to the latest observer result.',
      revisionResetConfirmHint: 'Click again to confirm; all your changes go back to the observer version.',
      snapshotEditedBadge: 'Changed as you asked',
      snapshotEditedAria: 'Spots changed as you asked',
      snapshotEditedCount: '{count} spot(s) changed as you asked',
      snapshotEditedAt: 'Last changed: {time}',
      snapshotEditedHint: 'The panel, later automatic observations, and the handoff summary use your changes; later automatic observations only update parts you did not change. Changes are stored locally and are sent to the selected model route, so do not include sensitive information. Cited paths that disappear are dropped on later observations.',
      snapshotResetNotice: 'Reset to the observer version',
      toggleLabel: 'Enable Project Observer for {name}',
      toggleTurnOn: 'Enable observer',
      toggleTurnOff: 'Disable observer',
      toggleEditingLocked: 'Apply or cancel your change first',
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
      errorCodeInvalidTarget: 'That spot has changed; pick the spot again.',
      errorCodeRevisionFailed: "The model couldn't finish this change; try rephrasing it.",
      errorCodeInvalidPaths: 'Only files that exist in the current workspace can be referenced.',
      errorCodeInvalidSnapshot: "The content isn't valid; try rephrasing it.",
      errorDetail: 'Detail: {detail}',
      modalTitle: 'Enable Project Observer for “{name}”?',
      modalDescription: "Project Observer reads this workspace's project artifacts in a separate context to show an overall judgment, what is already made, what you'll see next, and a handoff summary. It never reads your conversations.",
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
      scopeSummary: '{included} of {total} conversations included',
      scopeSummaryWithIneligible: '{included} of {total} conversations included ({ineligible} of a type not auto-observed)',
      scopeIncludeAll: 'Include all',
      scopeOnlyCurrent: 'Only this conversation',
      scopeOnlyCurrentHint: 'Excludes only the other conversations listed now; conversations created later stay included.',
      scopeListAria: 'Project conversations',
      scopeEmpty: 'No conversations to choose from yet.',
      scopeHint: 'Excluded conversations do not trigger scans, pressure updates, or automatic handoff; manual injection stays available, and periodic scans and manual refresh still update the shared snapshot. Side, subagent, and rewind conversations never auto-trigger observation or automatic handoff regardless of the switch; new conversations are included by default. Scope only affects scheduling and never reads conversation content.',
      scopeCurrentBadge: 'Current',
      scopeOriginSide: 'Side conversation',
      scopeOriginSubagent: 'Subagent',
      scopeOriginRewind: 'Rewind',
      scopeOriginIneligible: 'Not auto-observed',
      scopeOriginIneligibleHint: 'Side, subagent, and rewind conversations never auto-trigger observation or automatic handoff; the switch only records the exclusion list.',
      scopeToggleLabel: 'Include “{name}” in the observed scope',
      scopeCurrentSwitchLabel: '{label} (current conversation)',
      scopeIneligibleToggleLabel: '“{name}” ({origin}) is not auto-observed; the switch only records the exclusion list',
      scopeShortId: 'Conversation {id}',
      scopeExcludedTitle: 'This conversation is excluded',
      scopeExcludedNotice: 'This conversation is excluded from the observed scope: it will not trigger scans, pressure updates, or automatic handoff; manual injection is still available and the shared snapshot keeps updating.',
      scopeExcludedInline: 'This conversation is excluded: no scans, pressure updates, or automatic handoff; manual injection is still available.',
      scopeReincludeCurrent: 'Include this conversation again',
      confidenceHigh: 'High',
      confidenceMedium: 'Medium',
      confidenceLow: 'Low',
      confidenceUnknown: 'Unknown',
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
  gap: 12px;
  min-height: 0;
  padding: 12px 14px 16px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scroll-padding-bottom: 160px;
}
.po-scroll-centered { justify-content: safe center; }
.po-scroll:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.po-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
}
.po-stats { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.po-stat { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.po-stat-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
.po-stat-label {
  display: inline-flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 5px;
  min-width: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
  overflow-wrap: anywhere;
}
.po-stat-value { flex: none; color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 20px; font-weight: 600; white-space: nowrap; }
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
.po-chip[data-tone='brand'] {
  color: var(--dsw-alias-label-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent);
}
.po-chip[data-tone='muted'] {
  border: 1px dashed var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
}
.po-phase-chip { white-space: normal; overflow-wrap: anywhere; }
.po-confidence-chip { font-weight: 500; }
.po-overview-meta { display: flex; flex-wrap: wrap; gap: 4px 12px; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
.po-metrics-hint { font-size: 11px; line-height: 1.5; }
.po-warn-line { display: flex; align-items: flex-start; gap: 5px; margin: 0; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
.po-warn-line svg { flex: none; margin-top: 1px; color: var(--dsw-alias-state-warn-primary); }
.po-hint { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; overflow-wrap: anywhere; }
.po-empty-note { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; }
.po-revise-hint {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin: -2px 0 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 16px;
}
.po-revise-hint svg { flex: none; margin-top: 2px; color: var(--dsw-alias-label-secondary); }
.po-section { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.po-section-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
.po-section-title {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px 6px;
  min-width: 0;
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.po-section-title-text { min-width: 0; overflow-wrap: anywhere; }
.po-section-icon { flex: none; color: var(--dsw-alias-label-secondary); }
.po-section[data-tier='sub'] .po-section-title { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; font-weight: 600; }
.po-section[data-tier='sub'] { gap: 5px; }
.po-edited-mark { display: inline-flex; flex: none; align-items: center; }
.po-edited-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-brand-primary);
}
.po-revise-btn {
  display: none;
  flex: none;
  align-items: center;
  gap: 3px;
  min-height: 24px;
  padding: 1px 6px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 11px;
  line-height: 16px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}
[data-po-selecting='true'] .po-revise-btn { display: inline-flex; }
.po-revise-btn[data-pick='true'] {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 28%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, transparent);
  color: var(--dsw-alias-label-primary);
}
.po-pick-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  min-width: 0;
  padding: 7px 10px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 32%, var(--dsw-alias-border-l2));
  border-radius: 10px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, var(--dsw-alias-bg-layer-1));
}
.po-pick-bar-icon { flex: none; color: var(--dsw-alias-label-secondary); }
.po-pick-bar-text { flex: 1 1 160px; min-width: 0; color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
.po-pick-bar .po-link-btn { flex: none; }
.po-revise-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent);
  color: var(--dsw-alias-label-primary);
}
.po-revise-btn[data-active='true'] {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 42%, var(--dsw-alias-border-l2));
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
  color: var(--dsw-alias-label-primary);
}
.po-revise-btn[data-emphasis='true'] {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, transparent);
  color: var(--dsw-alias-label-primary);
}
.po-revise-btn[data-subtle='true'] { opacity: 0.82; }
.po-revise-btn[data-subtle='true']:hover:not(:disabled),
.po-revise-btn[data-subtle='true']:focus-visible { opacity: 1; }
.po-revise-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.po-revise-btn:disabled { opacity: 0.5; cursor: default; }
.po-revise-icon { flex: none; }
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
.po-made-list, .po-next-list, .po-watch-list, .po-advice-list, .po-key-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.po-made-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 2px 0;
}
.po-made-row { display: flex; align-items: flex-start; gap: 8px; min-width: 0; }
.po-made-dot { width: 7px; height: 7px; flex: none; margin-top: 6px; border-radius: 50%; background: var(--dsw-alias-state-idle-primary); }
.po-made-item[data-status='done'] .po-made-dot { background: var(--dsw-alias-state-success-primary); }
.po-made-item[data-status='active'] .po-made-dot { background: var(--dsw-alias-brand-primary); }
.po-made-title { flex: 1 1 auto; min-width: 0; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.po-made-status { flex: none; }
.po-next-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 26%, var(--dsw-alias-border-l1));
  border-radius: 10px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, var(--dsw-alias-bg-layer-1));
}
.po-next-row { display: flex; align-items: flex-start; gap: 8px; min-width: 0; }
.po-next-num {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin-top: 1px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent);
  color: var(--dsw-alias-label-primary);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
}
.po-next-body { display: flex; flex: 1 1 auto; flex-direction: column; gap: 3px; min-width: 0; }
.po-next-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 6px; min-width: 0; }
.po-next-title { flex: 1 1 auto; min-width: 0; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; font-weight: 600; overflow-wrap: anywhere; }
.po-next-reason { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.po-watch-item { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 2px 0; }
.po-watch-row { display: flex; align-items: flex-start; gap: 6px; min-width: 0; font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.po-watch-row > svg { flex: none; margin-top: 3px; color: var(--dsw-alias-state-warn-primary); }
.po-watch-text { flex: 1 1 auto; min-width: 0; }
.po-advice-item, .po-key-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
}
.po-advice-head, .po-key-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 6px; min-width: 0; }
.po-advice-title { flex: 1 1 auto; min-width: 0; color: var(--dsw-alias-label-primary); font-weight: 600; overflow-wrap: anywhere; }
.po-advice-detail { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; white-space: pre-wrap; }
.po-key-file-path { align-self: flex-start; max-width: 100%; }
.po-key-file-why { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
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
.po-change-summary { margin: 0; color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.po-changes { display: flex; flex-direction: column; gap: 5px; margin: 0; padding: 0; list-style: none; }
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
.po-alert:focus { outline: none; }
.po-state-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 18px 16px;
  border: 1px solid var(--dsw-alias-border-l1);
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
.po-btn-sm { min-height: 28px; padding: 3px 10px; font-size: 12px; line-height: 18px; }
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
.po-link-btn[aria-disabled='true'] { color: var(--dsw-alias-label-secondary); cursor: default; opacity: 0.6; text-decoration: none; }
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
.po-composer {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  margin-top: 2px;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 34%, var(--dsw-alias-border-l2));
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
}
.po-composer:focus { outline: none; }
.po-composer-head { display: flex; align-items: flex-start; gap: 5px; min-width: 0; }
.po-composer-icon { flex: none; margin-top: 3px; color: var(--dsw-alias-label-secondary); }
.po-composer-title { flex: 1 1 auto; min-width: 0; margin: 0; color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; font-weight: 600; overflow-wrap: anywhere; }
.po-composer-label-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; min-width: 0; }
.po-composer-label { color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; font-weight: 500; overflow-wrap: anywhere; }
.po-composer-count { flex: none; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
.po-composer-input { min-height: 68px; }
.po-composer-hint { font-size: 11px; line-height: 1.5; }
.po-composer-alerts { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.po-composer-alerts:focus { outline: none; }
.po-composer-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.po-composer-actions .po-btn { flex: 0 1 auto; }
.po-disclosure {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
}
.po-disclosure-head {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  min-height: 38px;
  padding: 8px 10px;
  border: none;
  border-radius: 12px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.po-disclosure-head:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent); }
.po-disclosure-head:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.po-disclosure-head:disabled { cursor: default; opacity: 0.65; }
.po-disclosure-icon { display: inline-flex; flex: none; color: var(--dsw-alias-label-secondary); }
.po-disclosure-title { flex: 0 1 auto; min-width: 0; overflow-wrap: anywhere; }
.po-disclosure-meta { flex: 1 1 auto; min-width: 0; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; font-weight: 400; text-align: right; overflow-wrap: anywhere; }
.po-disclosure-chevron { display: inline-flex; flex: none; margin-left: auto; color: var(--dsw-alias-label-secondary); transition: transform 140ms ease; }
.po-disclosure-meta + .po-disclosure-chevron { margin-left: 0; }
.po-disclosure[data-open='true'] .po-disclosure-chevron { transform: rotate(90deg); }
.po-disclosure-body { display: flex; flex-direction: column; gap: 12px; min-width: 0; padding: 2px 10px 12px; }
.po-edited-note {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 7px 9px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 26%, var(--dsw-alias-border-l1));
  border-radius: 10px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 4%, var(--dsw-alias-bg-layer-1));
}
.po-edited-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; }
.po-edited-meta { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
.po-edited-reset { flex: 0 1 auto; margin-left: auto; }
.po-edited-reset[data-confirm='true'] {
  border-color: var(--dsw-alias-state-error-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, var(--dsw-alias-bg-layer-1));
}
.po-edited-alert:focus { outline: none; }
.po-scope-summary { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.po-scope-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.po-scope-action { flex: 0 1 auto; min-height: 28px; padding: 3px 10px; font-size: 12px; line-height: 18px; }
.po-scope-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  list-style: none;
}
.po-scope-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
}
.po-scope-row[data-current='true'] { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, var(--dsw-alias-border-l2)); }
.po-scope-row[data-ineligible='true'] { border-style: dashed; }
.po-scope-main { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
.po-scope-name { color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 16px; font-weight: 500; overflow-wrap: anywhere; }
.po-scope-row[data-included='false'] .po-scope-name { color: var(--dsw-alias-label-secondary); }
.po-scope-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; }
.po-scope-switch { align-self: center; }
.po-scope-notice { flex-wrap: wrap; }
.po-scope-notice .po-alert-body { flex: 1 1 160px; }
.po-scope-notice .po-link-btn { align-self: center; white-space: nowrap; }
.po-scope-notice-wrap { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.po-scope-notice-error { align-items: flex-start; }
.po-scope-notice-error .po-alert-text { overflow-wrap: anywhere; }
.po-scope-inline-notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-border-l2));
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 16px;
}
.po-scope-inline-notice svg { flex: none; color: var(--dsw-alias-state-warn-primary); }
.po-scope-inline-text { flex: 1 1 160px; min-width: 0; overflow-wrap: anywhere; }
.po-status-note {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 6px 8px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-success-primary) 38%, var(--dsw-alias-border-l2));
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 9%, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 1.5;
}
.po-status-note-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-state-success-primary);
}
.po-input, .po-textarea {
  width: 100%;
  min-width: 0;
  padding: 5px 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
}
.po-textarea { min-height: 64px; resize: vertical; white-space: pre-wrap; overflow-wrap: anywhere; }
.po-input::placeholder, .po-textarea::placeholder { color: var(--dsw-alias-label-secondary); opacity: 0.75; }
.po-input:focus, .po-textarea:focus { border-color: var(--dsw-alias-brand-primary); }
.po-input:focus-visible, .po-textarea:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.po-input:disabled, .po-textarea:disabled { opacity: 0.55; cursor: default; }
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
  .po-scope-row { padding: 6px; }
  .po-scope-inline-notice { padding: 6px; }
  .po-disclosure-body { padding: 2px 8px 10px; }
  .po-composer { padding: 8px; }
}
@media (prefers-reduced-motion: reduce) {
  .po-bar-fill, .po-btn, .po-switch, .po-switch-thumb, .po-revise-btn, .po-disclosure-chevron { transition: none; }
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

    function EditGlyph({ size = 14, className }) {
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
        d: 'M3.2 12.8h2.2l6.4-6.4-2.2-2.2-6.4 6.4v2.2zM11.1 2.9l1.9 1.9',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }));
    }

    function CheckGlyph({ size = 14, className }) {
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
        d: 'm3.2 8.4 3 3L12.8 4.8',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }));
    }

    function NextGlyph({ size = 14, className }) {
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
        d: 'M3 8h9.4M9 4.6 12.4 8 9 11.4',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }));
    }

    function AdviceGlyph({ size = 14, className }) {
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
        d: 'M8 2.4a3.8 3.8 0 0 0-2.3 6.8c.4.3.6.7.7 1.2h3.2c.1-.5.3-.9.7-1.2A3.8 3.8 0 0 0 8 2.4Z',
        stroke: 'currentColor',
        strokeWidth: 1.2,
        strokeLinejoin: 'round',
      }),
      h('path', { d: 'M6.4 12.1h3.2M7.1 13.9h1.8', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }));
    }

    function SlidersGlyph({ size = 14, className }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
        className,
      },
      h('path', { d: 'M2.2 4.2h11.6M2.2 8h11.6M2.2 11.8h11.6', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
      h('circle', { cx: 5.4, cy: 4.2, r: 1.5, fill: 'currentColor' }),
      h('circle', { cx: 10.4, cy: 8, r: 1.5, fill: 'currentColor' }),
      h('circle', { cx: 6.6, cy: 11.8, r: 1.5, fill: 'currentColor' }));
    }

    function ChevronGlyph({ size = 12, className }) {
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
        d: 'm6 3.6 4.4 4.4L6 12.4',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }));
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
      if (mapped !== undefined) {
        const prefix = t(mapped);
        if (ERROR_DETAIL_KEYS[failure.code] === true) {
          const detail = failure.message && failure.message !== failure.code ? failure.message.trim() : '';
          if (detail !== '') return `${prefix} ${t('errorDetail', { detail })}`;
        }
        return prefix;
      }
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

    function snapshotTargetBody(params) {
      const source = params || {};
      const body = {};
      if (typeof source.sessionId === 'string' && source.sessionId !== '') body.sessionId = source.sessionId;
      if (typeof source.workspaceId === 'string' && source.workspaceId !== '') body.workspaceId = source.workspaceId;
      return body;
    }

    /**
     * Fix one selected spot with plain words from the user. The Host sends only
     * the selected spot's current value, the instruction and (for path-bearing
     * targets) a bounded path index to the model; it never re-reads workspace
     * files or observer memory.
     */
    function reviseSnapshotRequest(params) {
      const source = params || {};
      const body = snapshotTargetBody(source);
      if (body.sessionId === undefined && body.workspaceId === undefined) {
        return Promise.reject(new PoRequestError('bad-request', 'sessionId or workspaceId is required', null));
      }
      const target = isRecord(source.target) ? source.target : null;
      if (target === null || typeof target.field !== 'string' || EDITABLE_SNAPSHOT_FIELDS.indexOf(target.field) === -1) {
        return Promise.reject(new PoRequestError('bad-request', 'target.field must be an editable snapshot field', null));
      }
      const cleanTarget = { field: target.field };
      if (target.index !== undefined && target.index !== null) {
        if (!Number.isInteger(target.index) || target.index < 0) {
          return Promise.reject(new PoRequestError('bad-request', 'target.index must be a non-negative integer', null));
        }
        cleanTarget.index = target.index;
      }
      const instruction = typeof source.instruction === 'string' ? source.instruction.trim() : '';
      if (instruction === '') {
        return Promise.reject(new PoRequestError('bad-request', 'instruction is required', null));
      }
      if (instruction.length > REVISION_INSTRUCTION_MAX) {
        return Promise.reject(new PoRequestError('bad-request', 'instruction is too long', null));
      }
      return postStateRoute(ROUTE_REVISE, { ...body, target: cleanTarget, instruction }, source.signal);
    }

    function resetSnapshotRequest(params) {
      const source = params || {};
      const body = snapshotTargetBody(source);
      if (body.sessionId === undefined && body.workspaceId === undefined) {
        return Promise.reject(new PoRequestError('bad-request', 'sessionId or workspaceId is required', null));
      }
      return postStateRoute(ROUTE_SNAPSHOT, { ...body, reset: true }, source.signal);
    }

    function updateScopeRequest(params) {
      const source = params || {};
      const body = snapshotTargetBody(source);
      if (body.sessionId === undefined && body.workspaceId === undefined) {
        return Promise.reject(new PoRequestError('bad-request', 'sessionId or workspaceId is required', null));
      }
      const excluded = [];
      if (Array.isArray(source.excludedSessionIds)) {
        for (const raw of source.excludedSessionIds) {
          if (typeof raw !== 'string') continue;
          const id = raw.trim();
          if (id !== '' && excluded.indexOf(id) === -1) excluded.push(id);
        }
      }
      return postStateRoute(ROUTE_SCOPE, { ...body, excludedSessionIds: excluded }, source.signal);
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
    // 6b. Inline-revision and observed-conversation scope helpers
    // ---------------------------------------------------------------------

    function formatShortSessionId(sessionId) {
      if (typeof sessionId !== 'string') return '';
      if (sessionId.length <= 14) return sessionId;
      return `${sessionId.slice(0, 6)}…${sessionId.slice(-4)}`;
    }

    function scopeConversationName(t, sessionId, title) {
      const resolved = nonEmptyString(title);
      if (resolved !== '') return resolved;
      return t('scopeShortId', { id: formatShortSessionId(sessionId) });
    }

    /** Visible location label for an editable field (never the wire key). */
    function snapshotFieldLabel(t, key) {
      if (typeof key !== 'string' || !Object.hasOwn(SNAPSHOT_FIELD_LABEL_KEYS, key)) return '';
      return t(SNAPSHOT_FIELD_LABEL_KEYS[key]);
    }

    function revisionListItems(observer, field) {
      if (!isRecord(observer) || SNAPSHOT_LIST_FIELDS.indexOf(field) === -1) return [];
      return Array.isArray(observer[field]) ? observer[field] : [];
    }

    function revisionTargetIsValid(observer, field, index) {
      if (typeof field !== 'string' || REVISION_UI_TARGET_FIELDS.indexOf(field) === -1) return false;
      if (index === null || index === undefined) return true;
      if (SNAPSHOT_LIST_FIELDS.indexOf(field) === -1) return false;
      return Number.isInteger(index) && index >= 0 && index < revisionListItems(observer, field).length;
    }

    function revisionTargetOf(field, index) {
      const target = { field };
      if (Number.isInteger(index) && index >= 0) target.index = index;
      return target;
    }

    /**
     * Readable location used in the composer title, the success notice and
     * accessible names, e.g. `接下来会看到什么 · 第 2 项` / `What you'll see next · Item 2`.
     */
    function formatRevisionLocation(t, field, index) {
      const label = snapshotFieldLabel(t, field);
      if (Number.isInteger(index) && index >= 0) {
        return `${label} · ${t('revisionItemSuffix', { index: index + 1 })}`;
      }
      return label;
    }

    function formatRevisionError(t, error) {
      if (!isRecord(error) || typeof error.key !== 'string' || error.key === '') return '';
      const params = {};
      if (typeof error.max === 'number') params.max = error.max;
      return t(error.key, params);
    }

    /**
     * Normalize `observer.scope` defensively: the section is hidden when the
     * Host does not send it, and only presentation fields are kept here.
     */
    function normalizeScopeView(observer) {
      const scope = isRecord(observer) && isRecord(observer.scope) ? observer.scope : null;
      const conversations = [];
      const excluded = [];
      if (scope !== null) {
        if (Array.isArray(scope.conversations)) {
          for (const raw of scope.conversations) {
            if (!isRecord(raw)) continue;
            const sessionId = nonEmptyString(raw.sessionId);
            if (sessionId === '' || conversations.some((item) => item.sessionId === sessionId)) continue;
            conversations.push({
              sessionId,
              origin: typeof raw.origin === 'string' ? raw.origin : null,
            });
          }
        }
        if (Array.isArray(scope.excludedSessionIds)) {
          for (const raw of scope.excludedSessionIds) {
            if (typeof raw !== 'string') continue;
            const id = raw.trim();
            if (id !== '' && excluded.indexOf(id) === -1) excluded.push(id);
          }
        }
      }
      return { scope, conversations, excluded };
    }

    /**
     * Normalize `observer.modelAdvice` defensively: missing/older StateViews
     * yield `[]`. Entries without a title are skipped while the Host array index
     * is preserved for item revision targets.
     */
    function normalizeModelAdvice(value) {
      const items = [];
      if (!Array.isArray(value)) return items;
      for (let rawIndex = 0; rawIndex < value.length; rawIndex += 1) {
        const raw = value[rawIndex];
        if (!isRecord(raw)) continue;
        const title = nonEmptyString(raw.title);
        if (title === '') continue;
        items.push({
          title,
          detail: nonEmptyString(raw.detail),
          files: normalizePathList(raw.files),
          sourceIndex: rawIndex,
        });
      }
      return items;
    }

    /**
     * Which UI surface owns an action failure: the inline composer, the
     * manual-edit indicator's reset error, the scope section's inline alert, the
     * top excluded notice, or the shared top-of-panel banner.
     */
    function actionErrorContextFor(kind) {
      if (kind === 'revise') return 'revision';
      if (kind === 'reset-snapshot') return 'snapshot-reset';
      if (kind === 'scope') return 'scope';
      if (kind === 'scope-notice') return 'scope-notice';
      return 'other';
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

    /** Subtle "changed by you" dot shown next to an overridden stat/section title. */
    function EditedMark({ t, show }) {
      if (show !== true) return null;
      return h('span', { className: 'po-edited-mark', title: t('snapshotEditedBadge') },
        h('span', { className: 'po-edited-dot', 'aria-hidden': 'true' }),
        h('span', { className: 'po-sr-only' }, t('snapshotEditedBadge')));
    }

    function Section({ t, title, icon, edited, action, tier, ariaLabel, children }) {
      const props = { className: 'po-section' };
      if (tier === 'sub') props['data-tier'] = 'sub';
      if (typeof ariaLabel === 'string' && ariaLabel !== '') props['aria-label'] = ariaLabel;
      return h('section', props,
        h('div', { className: 'po-section-head' },
          h('h3', { className: 'po-section-title' },
            icon === undefined || icon === null ? null : icon,
            h('span', { className: 'po-section-title-text' }, title),
            h(EditedMark, { t, show: edited === true })),
          action === undefined || action === null ? null : action),
        children);
    }

    /**
     * Small "改这里 / Fix this" pencil action. Section-level targets omit the
     * index; item-level targets carry the effective Host array index. The
     * accessible name names the location; aria-expanded/controls mark the spot
     * whose composer is currently open.
     */
    function revisionAction(t, revision, field, index, options) {
      if (revision === null || revision === undefined || typeof revision.onOpen !== 'function') return null;
      // Inferred metrics and pressure are read-only in the panel.
      if (REVISION_UI_TARGET_FIELDS.indexOf(field) === -1) return null;
      const wantIndex = Number.isInteger(index) && index >= 0 ? index : null;
      const activeIndex = revision.active !== null && revision.active !== undefined
        ? (revision.active.index === undefined ? null : revision.active.index)
        : null;
      const active = revision.active !== null && revision.active !== undefined
        && revision.active.field === field
        && activeIndex === wantIndex;
      const label = snapshotFieldLabel(t, field);
      const aria = wantIndex !== null
        ? t('revisionEditItemAria', { field: label, index: wantIndex + 1 })
        : t('revisionEditSectionAria', { field: label });
      const props = {
        type: 'button',
        className: 'po-revise-btn',
        'aria-label': aria,
        'aria-expanded': active ? 'true' : 'false',
        title: aria,
        'data-pick': 'true',
        disabled: revision.busy === true,
        onClick: (event) => { revision.onOpen(field, wantIndex, event); },
      };
      if (active) {
        props['data-active'] = 'true';
        props['aria-controls'] = revision.composerId;
      }
      if (options && options.emphasis === true) {
        props['data-emphasis'] = 'true';
      } else if (wantIndex === null && (field === 'keyFiles' || field === 'handoff' || field === 'changeSummary')) {
        // Technical bottom items keep a low-clutter section-level action only.
        props['data-subtle'] = 'true';
      }
      return h('button', props,
        h(EditGlyph, { size: 12, className: 'po-revise-icon' }),
        h('span', { className: 'po-revise-label' }, t('revisionPickSpot')));
    }

    /** Render the inline composer only at the spot the user selected. */
    function revisionComposer(t, revision, field, index) {
      if (revision === null || revision === undefined) return null;
      if (revision.active === null || revision.active === undefined) return null;
      if (revision.active.field !== field) return null;
      const wantIndex = Number.isInteger(index) && index >= 0 ? index : null;
      const activeIndex = revision.active.index === undefined ? null : revision.active.index;
      if (activeIndex !== wantIndex) return null;
      return h(InlineComposer, {
        t,
        ...revision.composerProps,
        field,
        index: wantIndex,
        overrideHint: wantIndex !== null && SNAPSHOT_LIST_FIELDS.indexOf(field) !== -1,
      });
    }

    /**
     * Keep an item-targeted composer visible even if a background refresh
     * removed that item: the draft stays, and Apply re-checks the spot locally.
     */
    function revisionComposerFallback(t, revision, field, renderedIndices) {
      if (revision === null || revision === undefined) return null;
      if (revision.active === null || revision.active === undefined) return null;
      if (revision.active.field !== field) return null;
      const activeIndex = revision.active.index === undefined ? null : revision.active.index;
      if (activeIndex === null) return null;
      if (Array.isArray(renderedIndices) && renderedIndices.indexOf(activeIndex) !== -1) return null;
      return h(InlineComposer, {
        t,
        ...revision.composerProps,
        field,
        index: activeIndex,
        overrideHint: SNAPSHOT_LIST_FIELDS.indexOf(field) !== -1,
      });
    }

    /**
     * Natural-language inline composer opened right at the wrong spot. There is
     * no location/scope selector and no current-content preview: the user simply
     * says what is wrong in their own words and the observer fixes that spot.
     */
    function InlineComposer({
      t,
      panelId,
      composerId,
      field,
      index,
      instruction,
      busy,
      revising,
      errorText,
      formErrorText,
      overrideHint,
      onInstructionChange,
      onSubmit,
      onCancel,
      onDismissError,
      instructionRef,
    }) {
      const inputId = `${panelId}-fix-${field}${index === null || index === undefined ? '' : `-${index}`}`;
      const hintId = `${inputId}-hint`;
      const overrideId = `${inputId}-override`;
      const alertRef = useRef(null);
      const hasLocalError = typeof formErrorText === 'string' && formErrorText !== '';
      const hasServerError = typeof errorText === 'string' && errorText !== '';
      const hasAlert = hasLocalError || hasServerError;
      const instructionValue = typeof instruction === 'string' ? instruction : '';
      const canApply = !busy && instructionValue.trim() !== '';
      const location = formatRevisionLocation(t, field, index);
      const describedBy = overrideHint === true ? `${hintId} ${overrideId}` : hintId;

      // Local validation returns focus to the textarea; a server failure moves
      // focus to the inline alert so it is announced and visible.
      useEffect(() => {
        if (busy || !hasAlert) return;
        if (hasLocalError) {
          const node = instructionRef && instructionRef.current;
          if (node && typeof node.focus === 'function') {
            try { node.focus(); return; } catch (error) { /* fall through to the alert */ }
          }
        }
        const node = alertRef.current;
        if (node && typeof node.focus === 'function') {
          try { node.focus(); } catch (error) { /* focus is best-effort */ }
        }
      }, [busy, formErrorText, errorText, hasAlert, hasLocalError, instructionRef]);

      const onKeyDown = (event) => {
        if (!event || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
          event.preventDefault();
          if (typeof event.stopPropagation === 'function') event.stopPropagation();
          if (typeof onCancel === 'function') onCancel();
        }
      };

      return h('form', {
        className: 'po-composer',
        id: composerId,
        noValidate: true,
        'aria-labelledby': `${inputId}-title`,
        tabIndex: -1,
        onSubmit,
        onKeyDown,
      },
      h('div', { className: 'po-composer-head' },
        h(EditGlyph, { size: 13, className: 'po-composer-icon' }),
        h('h4', { className: 'po-composer-title', id: `${inputId}-title` }, t('revisionComposerTitle', { location }))),
      h('div', { className: 'po-composer-label-row' },
        h('label', { className: 'po-composer-label', htmlFor: inputId }, t('revisionInstructionLabel')),
        h('span', { className: 'po-composer-count', 'aria-hidden': 'true' }, `${instructionValue.length}/${REVISION_INSTRUCTION_MAX}`)),
      h('textarea', {
        id: inputId,
        ref: instructionRef,
        className: 'po-textarea po-composer-input',
        rows: 3,
        maxLength: REVISION_INSTRUCTION_MAX,
        placeholder: t('revisionInstructionPlaceholder'),
        'aria-describedby': describedBy,
        value: instructionValue,
        disabled: busy,
        onChange: (event) => {
          if (typeof onInstructionChange === 'function') onInstructionChange(event.target.value);
        },
      }),
      overrideHint === true
        ? h('p', { className: 'po-hint po-composer-hint', id: overrideId }, t('revisionOverrideHint'))
        : null,
      h('p', { className: 'po-hint po-composer-hint', id: hintId }, t('revisionInstructionHint')),
      hasAlert
        ? h('div', { className: 'po-composer-alerts', ref: alertRef, tabIndex: -1 },
          hasLocalError
            ? h('div', { key: 'local-error', className: 'po-alert po-alert-error', role: 'alert' },
              h(WarnGlyph, { size: 14, className: 'po-alert-icon' }),
              h('div', { className: 'po-alert-body' }, h('span', { className: 'po-alert-text' }, formErrorText)))
            : null,
          hasServerError
            ? h('div', { key: 'server-error', className: 'po-alert po-alert-error', role: 'alert' },
              h(WarnGlyph, { size: 14, className: 'po-alert-icon' }),
              h('div', { className: 'po-alert-body' }, h('span', { className: 'po-alert-text' }, errorText)),
              typeof onDismissError === 'function'
                ? h('button', {
                  type: 'button',
                  className: 'po-icon-btn',
                  'aria-label': t('actionsDismiss'),
                  onClick: onDismissError,
                }, h(CloseGlyph, { size: 12 }))
                : null)
            : null)
        : null,
      h('div', { className: 'po-composer-actions' },
        h('button', {
          type: 'submit',
          className: 'po-btn po-btn-primary po-btn-sm',
          disabled: !canApply,
        }, revising ? t('revisionApplying') : t('revisionApply')),
        h('button', {
          type: 'button',
          className: 'po-btn po-btn-secondary po-btn-sm',
          disabled: busy,
          onClick: onCancel,
        }, t('revisionCancel'))));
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
      const valueText = t('progressValueText', {
        phase: phaseText === '' ? t('progressPhaseFallback') : phaseText,
        percent,
      });
      return h('div', {
        className: 'po-bar',
        role: 'progressbar',
        'aria-label': t('statProgress'),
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

    function OverviewCard({ t, observer, localeId, pressureInfo, threshold, highPressure, pressureUiEnabled, busy, onRefresh, editedFields }) {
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
      const edited = Array.isArray(editedFields) ? editedFields : [];
      const statEdited = (field) => edited.indexOf(field) !== -1;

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

      // Read-only inferred metrics: no 改这里 action here. The Host re-estimates
      // progress/phase/confidence after the user corrects the judgment/outcomes.
      const statHead = (field, labelKey, valueNode) => h('div', { className: 'po-stat-head' },
        h('span', { className: 'po-stat-label' },
          h('span', null, t(labelKey)),
          h(EditedMark, { t, show: statEdited(field) })),
        valueNode);

      const pressureRow = pressureInfo !== null && pressureUiEnabled === true
        ? h('div', { className: 'po-stat po-pressure' },
          h('div', { className: 'po-stat-head' },
            h('span', { className: 'po-stat-label' }, t('sectionPressure')),
            h('span', { className: 'po-stat-value' }, formatPercent(pressureInfo.ratio))),
          h(PressureBar, { t, ratio: pressureInfo.ratio, high: highPressure, detail: pressureDetail }),
          h('div', { className: 'po-overview-meta' },
            h('span', null, pressureDetail),
            h('span', null, t('pressureThreshold', { percent: thresholdPercent })),
            pressureInfo.fromCurrent ? null : h('span', null, t('pressureRecordedNote'))))
        : null;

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
        h('div', { className: 'po-stats' },
          h('div', { className: 'po-stat' },
            statHead('progress', 'statProgress', h('span', { className: 'po-stat-value' },
              progressValue !== null ? formatPercent(progressValue / 100) : t('progressUnknownShort'))),
            progressValue !== null
              ? h(ProgressBar, { t, value: progressValue, phaseText: phase })
              : h('p', { className: 'po-hint' }, t('progressUnknown'))),
          h('div', { className: 'po-stat' },
            statHead('phase', 'statPhase', h('span', { className: 'po-chip po-phase-chip' }, phaseText))),
          h('div', { className: 'po-stat' },
            statHead('confidence', 'statConfidence', h('span', {
              className: 'po-chip po-confidence-chip',
              'data-confidence': confidence,
              'data-tone': confidenceTone,
            }, confidenceText)))),
        h('p', { className: 'po-hint po-metrics-hint' }, t('metricsHint')),
        pressureRow,
        h('div', { className: 'po-overview-meta' },
          h('span', null, t('panelLastObserved', { time: lastObserved })),
          lastChecked !== '' ? h('span', null, lastChecked) : null),
        noChanges ? h('p', { className: 'po-hint', role: 'status' }, t('panelNoChangesSince')) : null,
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

    function UnderstandingSection({ t, text, revision, edited }) {
      const content = nonEmptyString(text);
      return h(Section, {
        t,
        title: t('sectionOverallJudgment'),
        icon: h(EyeGlyph, { size: 14, className: 'po-section-icon' }),
        edited: edited === true,
        // Correcting the overall judgment is the primary correction path.
        action: revisionAction(t, revision, 'understanding', null, { emphasis: true }),
      },
      content === ''
        ? h('p', { className: 'po-empty-note' }, t('understandingEmpty'))
        : h(MarkdownLite, { text: content }),
      revisionComposer(t, revision, 'understanding', null),
      content !== '' ? h('p', { className: 'po-hint' }, t('understandingDisclaimer')) : null);
    }

    function MadeSection({ t, milestones, revision, edited }) {
      const items = [];
      if (Array.isArray(milestones)) {
        for (let rawIndex = 0; rawIndex < milestones.length; rawIndex += 1) {
          const raw = milestones[rawIndex];
          if (isRecord(raw)) {
            const title = nonEmptyString(raw.title);
            if (title === '') continue;
            items.push({
              title,
              status: normalizeMilestoneStatus(raw.status),
              sourceIndex: rawIndex,
            });
          } else if (typeof raw === 'string' && raw.trim() !== '') {
            items.push({ title: raw.trim(), status: 'unknown', sourceIndex: rawIndex });
          }
        }
      }
      const toneFor = (status) => (status === 'done' ? 'success' : status === 'active' ? 'brand' : 'neutral');
      return h(Section, {
        t,
        title: t('sectionMade'),
        icon: h(CheckGlyph, { size: 14, className: 'po-section-icon' }),
        edited: edited === true,
        action: revisionAction(t, revision, 'milestones', null),
      },
      items.length === 0
        ? h('p', { className: 'po-empty-note' }, t('madeEmpty'))
        : h('ul', { className: 'po-made-list' }, items.map((item) => h('li', {
          key: `m-${item.sourceIndex}`,
          className: 'po-made-item',
          'data-status': item.status,
        },
        h('div', { className: 'po-made-row' },
          h('span', { className: 'po-made-dot', 'aria-hidden': 'true' }),
          h('span', { className: 'po-made-title' }, item.title),
          h('span', { className: 'po-chip po-made-status', 'data-tone': toneFor(item.status) }, milestoneStatusLabel(t, item.status)),
          revisionAction(t, revision, 'milestones', item.sourceIndex)),
        revisionComposer(t, revision, 'milestones', item.sourceIndex)))),
      revisionComposer(t, revision, 'milestones', null),
      revisionComposerFallback(t, revision, 'milestones', items.map((item) => item.sourceIndex)));
    }

    function NextStepsSection({ t, nextSteps, revision, edited }) {
      const items = [];
      if (Array.isArray(nextSteps)) {
        for (let rawIndex = 0; rawIndex < nextSteps.length; rawIndex += 1) {
          const raw = nextSteps[rawIndex];
          if (!isRecord(raw)) continue;
          const title = nonEmptyString(raw.title);
          if (title === '') continue;
          items.push({
            title,
            reason: nonEmptyString(raw.reason),
            sourceIndex: rawIndex,
          });
        }
      }
      return h(Section, {
        t,
        title: t('sectionNextSteps'),
        icon: h(NextGlyph, { size: 14, className: 'po-section-icon' }),
        edited: edited === true,
        action: revisionAction(t, revision, 'nextSteps', null),
      },
      items.length === 0
        ? h('p', { className: 'po-empty-note' }, t('nextUpEmpty'))
        : h('ol', { className: 'po-next-list' }, items.map((item) => h('li', {
          key: `n-${item.sourceIndex}`,
          className: 'po-next-item',
        },
        h('div', { className: 'po-next-row' },
          h('span', { className: 'po-next-num', 'aria-hidden': 'true' }, String(item.sourceIndex + 1)),
          h('div', { className: 'po-next-body' },
            h('div', { className: 'po-next-head' },
              h('span', { className: 'po-next-title' }, item.title),
              revisionAction(t, revision, 'nextSteps', item.sourceIndex)),
            item.reason === '' ? null : h('p', { className: 'po-next-reason' }, item.reason))),
        revisionComposer(t, revision, 'nextSteps', item.sourceIndex)))),
      revisionComposer(t, revision, 'nextSteps', null),
      revisionComposerFallback(t, revision, 'nextSteps', items.map((item) => item.sourceIndex)));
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

    function ModelAdviceSection({ t, advice, revision, edited }) {
      const items = normalizeModelAdvice(advice);
      return h(Section, {
        t,
        title: t('sectionModelAdvice'),
        tier: 'sub',
        edited: edited === true,
        action: revisionAction(t, revision, 'modelAdvice', null),
      },
      items.length === 0
        ? h('p', { className: 'po-empty-note' }, t('modelAdviceEmpty'))
        : h('ul', { className: 'po-advice-list' }, items.map((item) => h('li', {
          key: `a-${item.sourceIndex}`,
          className: 'po-advice-item',
        },
        h('div', { className: 'po-advice-head' },
          h('span', { className: 'po-advice-title' }, item.title),
          revisionAction(t, revision, 'modelAdvice', item.sourceIndex)),
        item.detail === '' ? null : h('p', { className: 'po-advice-detail' }, item.detail),
        h(ItemPaths, { t, label: t('relatedFilesLabel'), paths: item.files }),
        revisionComposer(t, revision, 'modelAdvice', item.sourceIndex)))),
      revisionComposer(t, revision, 'modelAdvice', null),
      revisionComposerFallback(t, revision, 'modelAdvice', items.map((item) => item.sourceIndex)));
    }

    function KeyFilesSection({ t, keyFiles, revision, edited }) {
      const items = [];
      if (Array.isArray(keyFiles)) {
        for (let rawIndex = 0; rawIndex < keyFiles.length; rawIndex += 1) {
          const raw = keyFiles[rawIndex];
          if (!isRecord(raw)) continue;
          const path = nonEmptyString(raw.path);
          if (path === '') continue;
          if (items.some((existing) => existing.path === path)) continue;
          items.push({ path, why: nonEmptyString(raw.why), sourceIndex: rawIndex });
        }
      }
      return h(Section, {
        t,
        title: t('sectionKeyFiles'),
        tier: 'sub',
        ariaLabel: t('keyFilesAria'),
        edited: edited === true,
        action: revisionAction(t, revision, 'keyFiles', null),
      },
      items.length === 0
        ? h('p', { className: 'po-empty-note' }, t('keyFilesEmpty'))
        : h('ul', { className: 'po-key-list' }, items.map((item) => h('li', {
          key: `k-${item.sourceIndex}`,
          className: 'po-key-item',
        },
        h('div', { className: 'po-key-head' },
          h('code', { className: 'po-path-chip po-key-file-path', title: item.path }, item.path)),
        item.why === '' ? null : h('p', { className: 'po-key-file-why' }, item.why)))),
      revisionComposer(t, revision, 'keyFiles', null));
    }

    function RisksSection({ t, risks, revision, edited }) {
      const items = [];
      if (Array.isArray(risks)) {
        for (let rawIndex = 0; rawIndex < risks.length; rawIndex += 1) {
          const raw = risks[rawIndex];
          if (typeof raw !== 'string') continue;
          const text = raw.trim();
          if (text !== '') items.push({ text, sourceIndex: rawIndex });
        }
      }
      return h(Section, {
        t,
        title: t('sectionRisks'),
        icon: h(WarnGlyph, { size: 14, className: 'po-section-icon' }),
        edited: edited === true,
        action: revisionAction(t, revision, 'risks', null),
      },
      items.length === 0
        ? h('p', { className: 'po-empty-note' }, t('watchEmpty'))
        : h('ul', { className: 'po-watch-list' }, items.map((risk) => h('li', {
          key: `r-${risk.sourceIndex}`,
          className: 'po-watch-item',
        },
        h('div', { className: 'po-watch-row' },
          h(WarnGlyph, { size: 12 }),
          h('span', { className: 'po-watch-text' }, risk.text),
          revisionAction(t, revision, 'risks', risk.sourceIndex)),
        revisionComposer(t, revision, 'risks', risk.sourceIndex)))),
      revisionComposer(t, revision, 'risks', null),
      revisionComposerFallback(t, revision, 'risks', items.map((item) => item.sourceIndex)));
    }

    function RecentChangesSection({ t, observer, localeId, revision, edited }) {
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
      return h(Section, {
        t,
        title: t('sectionRecentChanges'),
        tier: 'sub',
        edited: edited === true,
        action: revisionAction(t, revision, 'changeSummary', null),
      },
      summary !== '' ? h('p', { className: 'po-change-summary' }, summary) : null,
      revisionComposer(t, revision, 'changeSummary', null),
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

    function HandoffSection({ t, observer, localeId, sessionInfo, scopeExcluded, revision, edited }) {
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
      const excludedFromScope = scopeExcluded === true;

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

      return h(Section, {
        t,
        title: t('sectionHandoff'),
        tier: 'sub',
        edited: edited === true,
        action: revisionAction(t, revision, 'handoff', null),
      },
      handoffText === ''
        ? h('p', { className: 'po-empty-note' }, t('handoffEmpty'))
        : h('p', { className: 'po-handoff-text' }, handoffText),
      revisionComposer(t, revision, 'handoff', null),
      sessionInfo === null
        ? h('p', { className: 'po-hint' }, t('handoffNoSession'))
        : h('div', { className: 'po-handoff-state' },
          h('span', { className: 'po-chip', 'data-tone': chipTone }, chipText),
          h('span', { className: 'po-hint' }, stateText)),
      sessionInfo !== null && !live
        ? h('p', { className: 'po-warn-line' }, h(WarnGlyph, { size: 12 }), h('span', null, t('handoffNotLive')))
        : null,
      sessionInfo !== null && excludedFromScope
        ? h('p', { className: 'po-warn-line' }, h(WarnGlyph, { size: 12 }), h('span', null, t('handoffScopeExcluded')))
        : null,
      sessionInfo !== null && isNew && !eligible && !excludedFromScope
        ? h('p', { className: 'po-hint' }, t('handoffNewConversationNotEligible'))
        : null,
      sessionInfo !== null && isNew && eligible && autoReady && !injected && !pending && !excludedFromScope
        ? h('p', { className: 'po-hint' }, t('handoffNewConversationReady'))
        : null,
      sessionInfo !== null && isNew && eligible && !autoReady && !injected && !pending && autoHandoff === true && !excludedFromScope
        ? h('p', { className: 'po-hint' }, t('handoffNewConversationIdle'))
        : null,
      autoHandoff === null || excludedFromScope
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
      const language = config === null
        ? ''
        : config.language === 'zh'
          ? t('languageZh')
          : config.language === 'en' ? t('languageEn') : '';

      return h(Section, { t, title: t('sectionDetails'), tier: 'sub' },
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
      return h('section', { className: 'po-section po-privacy-section', 'data-tier': 'sub', 'aria-label': t('privacyTitle') },
        h('div', { className: 'po-section-head' },
          h('h3', { className: 'po-section-title' }, h('span', { className: 'po-section-title-text' }, t('privacyTitle')))),
        h('p', { className: 'po-privacy-note', 'data-po-privacy': '' },
          t(readsRequests ? 'privacyBodyGeneric' : 'privacyBody', { file: stateFileDisplay })));
    }

    /**
     * Compact manual-edit indicator: count, last-edited time and the two-step
     * reset. Reset errors render inline here; if the indicator unmounts (poll
     * drops the overrides) the shared top banner takes over.
     */
    function SnapshotEditedNote({ t, panelId, snapshotEdit, localeId, busy, revisionActive, resetArmed, resetting, errorText, onReset, onDismissError }) {
      const fields = [];
      if (snapshotEdit !== null && Array.isArray(snapshotEdit.fields)) {
        for (const key of snapshotEdit.fields) {
          if (typeof key !== 'string' || fields.indexOf(key) !== -1) continue;
          if (snapshotFieldLabel(t, key) !== '') fields.push(key);
        }
      }
      const count = fields.length > 0 ? fields.length : (snapshotEdit !== null && snapshotEdit.edited === true ? 1 : 0);
      const editedAt = snapshotEdit !== null ? formatDateTime(snapshotEdit.editedAt, localeId) : '';
      const alertRef = useRef(null);
      const hasError = typeof errorText === 'string' && errorText !== '';
      const resetHintId = `${panelId}-reset-hint`;

      useEffect(() => {
        if (!hasError || busy) return;
        const node = alertRef.current;
        if (node && typeof node.focus === 'function') {
          try { node.focus(); } catch (error) { /* focus is best-effort */ }
        }
      }, [hasError, errorText, busy]);

      const resetTitle = revisionActive
        ? t('toggleEditingLocked')
        : (resetArmed ? t('revisionResetConfirmHint') : t('revisionResetHint'));

      return h('section', { className: 'po-edited-note', 'aria-label': t('snapshotEditedAria') },
        h('div', { className: 'po-edited-row' },
          h('span', { className: 'po-chip po-edited-chip', 'data-tone': 'brand', title: t('snapshotEditedHint') }, t('snapshotEditedBadge')),
          count > 0 ? h('span', { className: 'po-edited-meta' }, t('snapshotEditedCount', { count })) : null,
          editedAt !== '' ? h('span', { className: 'po-edited-meta' }, t('snapshotEditedAt', { time: editedAt })) : null,
          h('button', {
            type: 'button',
            className: 'po-btn po-btn-secondary po-btn-sm po-edited-reset',
            'data-confirm': resetArmed ? 'true' : undefined,
            title: resetTitle,
            'aria-describedby': resetArmed ? resetHintId : undefined,
            disabled: busy || revisionActive,
            onClick: onReset,
          }, resetting ? t('revisionResetting') : (resetArmed ? t('revisionResetConfirm') : t('revisionReset')))),
        resetArmed
          ? h('p', { className: 'po-hint', id: resetHintId, role: 'status' }, t('revisionResetConfirmHint'))
          : null,
        hasError
          ? h('div', { className: 'po-alert po-alert-error po-edited-alert', role: 'alert', ref: alertRef, tabIndex: -1 },
            h(WarnGlyph, { size: 14, className: 'po-alert-icon' }),
            h('div', { className: 'po-alert-body' }, h('span', { className: 'po-alert-text' }, errorText)),
            typeof onDismissError === 'function'
              ? h('button', {
                type: 'button',
                className: 'po-icon-btn',
                'aria-label': t('actionsDismiss'),
                onClick: onDismissError,
              }, h(CloseGlyph, { size: 12 }))
              : null)
          : null);
    }

    /**
     * Controlled bottom disclosure (settings, model suggestions). The header is
     * a keyboard-reachable button with aria-expanded/aria-controls; content is
     * only rendered while open so hidden controls cannot take focus or show
     * stale errors.
     */
    function Disclosure({ t, panelId, id, icon, title, meta, headTitle, open, locked, lockedHint, onToggle, children }) {
      const bodyId = `${panelId}-${id}-body`;
      const headId = `${panelId}-${id}-head`;
      return h('section', {
        className: 'po-disclosure',
        'data-open': open === true ? 'true' : 'false',
        'data-po-disclosure': id,
        'aria-labelledby': headId,
      },
      h('button', {
        type: 'button',
        id: headId,
        className: 'po-disclosure-head',
        'aria-expanded': open === true ? 'true' : 'false',
        'aria-controls': bodyId,
        disabled: locked === true,
        title: locked === true ? lockedHint : headTitle,
        onClick: onToggle,
      },
      h('span', { className: 'po-disclosure-icon' }, icon),
      h('span', { className: 'po-disclosure-title' }, title),
      meta !== undefined && meta !== '' ? h('span', { className: 'po-disclosure-meta' }, meta) : null,
      h('span', { className: 'po-disclosure-chevron', 'aria-hidden': 'true' }, h(ChevronGlyph, { size: 12 }))),
      open === true
        ? h('div', { className: 'po-disclosure-body', id: bodyId, role: 'region', 'aria-labelledby': headId }, children)
        : null);
    }

    /**
     * Observed-conversation scope list. Plain component: it receives a
     * `titleFor` lookup and never calls hooks itself.
     */
    function ScopeSection({
      t,
      conversations,
      excludedIds,
      sessionId,
      busy,
      errorText,
      currentExcluded,
      currentSwitchRef,
      scopeHintId,
      onToggle,
      onIncludeAll,
      onOnlyCurrent,
      onReincludeCurrent,
      onDismissError,
      titleFor,
    }) {
      const items = Array.isArray(conversations) ? conversations : [];
      const excluded = Array.isArray(excludedIds) ? excludedIds : [];
      const currentId = typeof sessionId === 'string' ? sessionId : '';
      const includedCount = items.filter((item) => excluded.indexOf(item.sessionId) === -1).length;
      const ineligibleCount = items.filter((item) => (
        typeof item.origin === 'string' && Object.hasOwn(SCOPE_ORIGIN_KEYS, item.origin)
      )).length;
      const hasIneligible = ineligibleCount > 0;
      const hintId = typeof scopeHintId === 'string' && scopeHintId !== '' ? scopeHintId : undefined;
      const allIncluded = excluded.length === 0;
      const currentInList = currentId !== '' && items.some((item) => item.sessionId === currentId);
      const onlyCurrentExcluded = currentInList
        ? items.map((item) => item.sessionId).filter((id) => id !== currentId)
        : [];
      const onlyCurrentActive = currentInList
        && onlyCurrentExcluded.length === excluded.length
        && onlyCurrentExcluded.every((id) => excluded.indexOf(id) !== -1);
      const hasError = typeof errorText === 'string' && errorText !== '';

      return h(Section, { t, title: t('sectionScope'), tier: 'sub' },
        h('p', { className: 'po-scope-summary', role: 'status' },
          hasIneligible
            ? t('scopeSummaryWithIneligible', { included: includedCount, total: items.length, ineligible: ineligibleCount })
            : t('scopeSummary', { included: includedCount, total: items.length })),
        hasError
          ? h('div', { className: 'po-alert po-alert-error', role: 'alert' },
            h(WarnGlyph, { size: 14, className: 'po-alert-icon' }),
            h('div', { className: 'po-alert-body' }, h('span', { className: 'po-alert-text' }, errorText)),
            typeof onDismissError === 'function'
              ? h('button', {
                type: 'button',
                className: 'po-icon-btn',
                'aria-label': t('actionsDismiss'),
                onClick: onDismissError,
              }, h(CloseGlyph, { size: 12 }))
              : null)
          : null,
        currentExcluded === true
          ? h('div', { className: 'po-scope-inline-notice' },
            h(WarnGlyph, { size: 12 }),
            h('span', { className: 'po-scope-inline-text' }, t('scopeExcludedInline')),
            typeof onReincludeCurrent === 'function'
              ? h('button', {
                type: 'button',
                className: 'po-link-btn',
                'aria-disabled': busy ? 'true' : undefined,
                onClick: () => { if (busy) return; onReincludeCurrent(); },
              }, t('scopeReincludeCurrent'))
              : null)
          : null,
        h('div', { className: 'po-scope-actions' },
          h('button', {
            type: 'button',
            className: 'po-btn po-btn-secondary po-scope-action',
            disabled: busy || allIncluded,
            onClick: onIncludeAll,
          }, t('scopeIncludeAll')),
          currentInList
            ? h('button', {
              type: 'button',
              className: 'po-btn po-btn-secondary po-scope-action',
              title: t('scopeOnlyCurrentHint'),
              disabled: busy || onlyCurrentActive,
              onClick: onOnlyCurrent,
            }, t('scopeOnlyCurrent'))
            : null),
        items.length === 0
          ? h('p', { className: 'po-empty-note' }, t('scopeEmpty'))
          : h('ul', { className: 'po-scope-list', 'aria-label': t('scopeListAria') }, items.map((item) => {
            const id = item.sessionId;
            const included = excluded.indexOf(id) === -1;
            const isCurrent = id === currentId;
            const title = typeof titleFor === 'function' ? titleFor(id) : '';
            const name = scopeConversationName(t, id, title);
            const originKey = typeof item.origin === 'string' && Object.hasOwn(SCOPE_ORIGIN_KEYS, item.origin)
              ? SCOPE_ORIGIN_KEYS[item.origin]
              : null;
            const ineligible = originKey !== null;
            const baseLabel = ineligible
              ? t('scopeIneligibleToggleLabel', { name, origin: t(originKey) })
              : t('scopeToggleLabel', { name });
            const toggleLabel = isCurrent ? t('scopeCurrentSwitchLabel', { label: baseLabel }) : baseLabel;
            return h('li', {
              key: `scope-${id}`,
              className: 'po-scope-row',
              'data-current': isCurrent ? 'true' : undefined,
              'data-included': included ? 'true' : 'false',
              'data-ineligible': ineligible ? 'true' : undefined,
            },
            h('div', { className: 'po-scope-main' },
              h('span', { className: 'po-scope-name', title: nonEmptyString(title) !== '' ? title : id }, name),
              isCurrent || ineligible
                ? h('div', { className: 'po-scope-meta' },
                  isCurrent
                    ? h('span', { className: 'po-chip po-scope-current', 'data-tone': 'brand' }, t('scopeCurrentBadge'))
                    : null,
                  ineligible
                    ? h('span', { className: 'po-chip po-scope-origin' }, t(originKey))
                    : null,
                  ineligible
                    ? h('span', { className: 'po-chip po-scope-ineligible', 'data-tone': 'muted' }, t('scopeOriginIneligible'))
                    : null)
                : null),
            h('button', {
              type: 'button',
              role: 'switch',
              'aria-checked': included,
              'aria-label': toggleLabel,
              ...(hintId === undefined ? {} : { 'aria-describedby': hintId }),
              title: ineligible ? t('scopeOriginIneligibleHint') : undefined,
              ref: isCurrent ? currentSwitchRef : undefined,
              className: 'po-switch po-scope-switch',
              disabled: busy,
              onClick: () => { onToggle(id, !included); },
            }, h('span', { className: 'po-switch-thumb', 'aria-hidden': 'true' })));
          })),
        h('p', { className: 'po-hint', ...(hintId === undefined ? {} : { id: hintId }) }, t('scopeHint')));
    }

    /**
     * Wrapper that reads browser-only session titles through the slot's
     * standard `useSessions` hook. Kept separate from ScopeSection so the
     * hook is only called when the Host provides it.
     */
    function ScopeSectionWithTitles(props) {
      const sessionState = props.useSessions((state) => state);
      const byId = sessionState && isRecord(sessionState.byId) ? sessionState.byId : null;
      const titleFor = (id) => {
        if (byId === null || !Object.hasOwn(byId, id)) return '';
        const summary = byId[id];
        if (!isRecord(summary)) return '';
        const displayTitle = nonEmptyString(summary.displayTitle);
        if (displayTitle !== '') return displayTitle;
        return nonEmptyString(summary.title);
      };
      const rest = { ...props };
      delete rest.useSessions;
      return h(ScopeSection, { ...rest, titleFor });
    }

    let panelIdCounter = 0;

    function ObserverPanel(props) {
      const {
        t,
        sessionId,
        reportStatus,
        getLocaleId,
        startNewConversation,
        canStartNewConversation,
        useSessions,
      } = props;

      const [snapshot, setSnapshot] = useState(null);
      const [loading, setLoading] = useState(true);
      const [loadError, setLoadError] = useState(null);
      const [action, setAction] = useState(null);
      const [actionError, setActionError] = useState(null);
      const [actionErrorContext, setActionErrorContext] = useState(null);
      const [statusNotice, setStatusNotice] = useState(null);
      const [revisionTarget, setRevisionTarget] = useState(null);
      const [revisionSelecting, setRevisionSelecting] = useState(false);
      const [revisionInstruction, setRevisionInstruction] = useState('');
      const [revisionFormError, setRevisionFormError] = useState(null);
      const [resetArmed, setResetArmed] = useState(false);
      const [settingsOpen, setSettingsOpen] = useState(false);
      const [adviceOpen, setAdviceOpen] = useState(false);

      const aliveRef = useRef(true);
      const busyRef = useRef(false);
      const actionSeqRef = useRef(0);
      const versionRef = useRef(0);
      const reloadRef = useRef(() => {});
      const panelIdRef = useRef(null);
      const instructionRef = useRef(null);
      const fixButtonRef = useRef(null);
      const revisionReturnRef = useRef(null);
      const refocusOnCloseRef = useRef(false);
      const scrollRef = useRef(null);
      const currentScopeSwitchRef = useRef(null);
      const reportStatusRef = useRef(reportStatus);
      reportStatusRef.current = reportStatus;
      const sessionRef = useRef(sessionId);
      sessionRef.current = sessionId;
      if (panelIdRef.current === null) {
        panelIdCounter += 1;
        panelIdRef.current = `po-panel-${panelIdCounter}`;
      }
      const panelId = panelIdRef.current;

      useEffect(() => {
        aliveRef.current = true;
        return () => { aliveRef.current = false; };
      }, []);

      const applyState = useCallback((next) => {
        versionRef.current += 1;
        setSnapshot(next);
        setLoadError(null);
        setActionError(null);
        setActionErrorContext(null);
        const status = next && isRecord(next.observer) && typeof next.observer.status === 'string'
          ? next.observer.status
          : undefined;
        if (typeof reportStatus === 'function') reportStatus(status);
      }, [reportStatus]);

      const runAction = useCallback(async (kind, work) => {
        if (busyRef.current) return false;
        busyRef.current = true;
        const seq = actionSeqRef.current + 1;
        actionSeqRef.current = seq;
        const originSession = sessionRef.current;
        setAction(kind);
        setActionError(null);
        setActionErrorContext(null);
        setStatusNotice(null);
        setResetArmed(false);
        let succeeded = false;
        try {
          const next = await work();
          // A session switch (or a newer action) makes this response stale:
          // never apply another session's StateView, error, or success notice
          // to the panel now showing a different conversation.
          if (!aliveRef.current || sessionRef.current !== originSession || actionSeqRef.current !== seq) return false;
          if (next !== null && next !== undefined) applyState(next);
          else reloadRef.current(false);
          succeeded = true;
        } catch (error) {
          if (!aliveRef.current || sessionRef.current !== originSession || actionSeqRef.current !== seq) return false;
          const failure = toPoError(error);
          if (failure.code !== 'aborted') {
            setActionError(failure);
            setActionErrorContext(actionErrorContextFor(kind));
          }
        } finally {
          if (actionSeqRef.current === seq) {
            busyRef.current = false;
            if (aliveRef.current && sessionRef.current === originSession) setAction(null);
          }
        }
        return succeeded;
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
        actionSeqRef.current += 1;
        busyRef.current = false;
        setSnapshot(null);
        setLoading(true);
        setLoadError(null);
        setActionError(null);
        setActionErrorContext(null);
        setStatusNotice(null);
        setAction(null);
        // A session change closes any open composer, clears the draft, and
        // resets the bottom disclosures.
        setRevisionTarget(null);
        setRevisionSelecting(false);
        setRevisionInstruction('');
        setRevisionFormError(null);
        setResetArmed(false);
        setSettingsOpen(false);
        setAdviceOpen(false);
        revisionReturnRef.current = null;
        refocusOnCloseRef.current = false;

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
              // Keep the latest callback without making its identity restart
              // polling (which would wipe an open composer or its draft).
              const report = reportStatusRef.current;
              if (typeof report === 'function') {
                report(isRecord(next.observer) && typeof next.observer.status === 'string'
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
      }, [sessionId]);

      const localeId = typeof getLocaleId === 'function' ? getLocaleId() : undefined;
      const workspace = snapshot !== null && isRecord(snapshot.workspace) ? snapshot.workspace : null;
      const observer = snapshot !== null && isRecord(snapshot.observer) ? snapshot.observer : null;
      const enabled = Boolean(observer && observer.enabled === true && observer.status !== 'disabled');
      const statusKey = enabled && observer ? normalizeStatus(observer.status) : 'disabled';
      const headingTitle = workspace !== null ? workspaceTitle(workspace, t) : t('panelTitle');
      const workspacePath = workspace !== null ? nonEmptyString(workspace.path) : '';
      const busy = action !== null;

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
      const snapshotEdit = observer !== null && isRecord(observer.snapshotEdit) ? observer.snapshotEdit : null;
      const editedFields = snapshotEdit !== null && Array.isArray(snapshotEdit.fields) ? snapshotEdit.fields : [];
      const hasSnapshotOverrides = snapshotEdit !== null && snapshotEdit.edited === true;
      const scopeInfo = normalizeScopeView(observer);
      const scope = scopeInfo.scope;
      const scopeConversations = scopeInfo.conversations;
      const scopeExcludedIds = scopeInfo.excluded;
      let currentSessionExcluded = false;
      if (sessionInfo !== null && typeof sessionInfo.scopeIncluded === 'boolean') {
        currentSessionExcluded = sessionInfo.scopeIncluded === false;
      } else if (typeof sessionId === 'string' && sessionId !== '') {
        currentSessionExcluded = scopeExcludedIds.indexOf(sessionId) !== -1;
      }
      // Excluded conversations keep the shared snapshot, inline fixes and
      // manual injection, but no pressure/high-pressure or new-conversation prompts.
      const pressureUiEnabled = !currentSessionExcluded;
      const canRevise = enabled && observer !== null && observer.baselineReady === true;
      // In a new conversation the observer is already ready to hand off on
      // the first message; never recommend starting yet another conversation.
      const showNewConversation = enabled && highPressure && canStartNew && !sessionIsNew && hasBriefing && pressureUiEnabled;
      const showReadyBanner = enabled && sessionIsNew && autoReady && pressureUiEnabled;

      const revisionField = revisionTarget === null ? null : revisionTarget.field;
      const revisionIndex = revisionTarget === null || revisionTarget.index === undefined ? null : revisionTarget.index;
      const revisionActive = canRevise && revisionTarget !== null;
      // Single "改这里 / Fix this" mode: the footer button reveals one pick action
      // per editable spot (CSS-gated by `data-po-selecting`), then a pick opens the
      // inline composer at that spot. No scattered edit buttons in normal view.
      const selectingActive = canRevise && revisionSelecting && !revisionActive;
      const fixModeActive = revisionActive || selectingActive;
      const revisionInAdvice = revisionActive && ADVICE_SNAPSHOT_FIELDS.indexOf(revisionField) !== -1;
      const revisionError = actionError !== null && actionErrorContext === 'revision' && revisionActive
        ? actionError
        : null;
      const revisionErrorText = revisionError === null ? '' : t('errorAction', { message: formatErrorCopy(t, revisionError) });
      const revisionFormErrorText = revisionFormError === null ? '' : formatRevisionError(t, revisionFormError);

      const resetIndicatorMounted = enabled && workspace !== null && observer !== null && hasSnapshotOverrides;
      const settingsAvailable = enabled && workspace !== null && observer !== null;
      const scopeSectionMounted = settingsAvailable && scope !== null;
      const excludedNoticeMounted = enabled && currentSessionExcluded && workspace !== null && observer !== null;
      const actionErrorInline = actionError !== null && (
        (actionErrorContext === 'revision' && revisionActive)
        || (actionErrorContext === 'snapshot-reset' && resetIndicatorMounted)
        || (actionErrorContext === 'scope' && scopeSectionMounted)
        || (actionErrorContext === 'scope-notice' && excludedNoticeMounted)
      );
      const resetError = actionError !== null && actionErrorContext === 'snapshot-reset' && resetIndicatorMounted ? actionError : null;
      const resetErrorText = resetError === null ? '' : t('errorAction', { message: formatErrorCopy(t, resetError) });
      const scopeError = actionError !== null && actionErrorContext === 'scope' && scopeSectionMounted ? actionError : null;
      const scopeErrorText = scopeError === null ? '' : t('errorAction', { message: formatErrorCopy(t, scopeError) });
      const noticeError = actionError !== null && actionErrorContext === 'scope-notice' && excludedNoticeMounted ? actionError : null;
      const noticeErrorText = noticeError === null ? '' : t('errorAction', { message: formatErrorCopy(t, noticeError) });

      const scopeIncludedCount = scopeConversations.filter((item) => scopeExcludedIds.indexOf(item.sessionId) === -1).length;
      const scopeIneligibleCount = scopeConversations.filter((item) => (
        typeof item.origin === 'string' && Object.hasOwn(SCOPE_ORIGIN_KEYS, item.origin)
      )).length;
      let scopeMeta = '';
      if (scope !== null) {
        scopeMeta = scopeIneligibleCount > 0
          ? t('scopeSummaryWithIneligible', {
            included: scopeIncludedCount,
            total: scopeConversations.length,
            ineligible: scopeIneligibleCount,
          })
          : t('scopeSummary', { included: scopeIncludedCount, total: scopeConversations.length });
      }

      // -- Focus helpers -----------------------------------------------------
      const focusInstruction = () => {
        const node = instructionRef.current;
        if (node && typeof node.focus === 'function') {
          try {
            node.focus();
            return true;
          } catch (error) { /* focus is best-effort */ }
        }
        return false;
      };

      const restoreFocusTo = (element) => {
        if (typeof document === 'undefined') return false;
        if (!element || typeof element.focus !== 'function') return false;
        if (typeof element.isConnected === 'boolean' && !element.isConnected) return false;
        if (element.disabled === true) return false;
        const active = document.activeElement;
        if (active && active !== document.body && active !== document.documentElement && active !== element) return false;
        try {
          element.focus();
          return true;
        } catch (error) {
          return false;
        }
      };

      const focusScrollRegion = () => {
        const node = scrollRef.current;
        if (!node || typeof node.focus !== 'function') return false;
        try {
          node.focus({ preventScroll: true });
          return true;
        } catch (error) { /* fall through */ }
        try {
          node.focus();
          return true;
        } catch (error) {
          return false;
        }
      };

      const focusCurrentScopeSwitch = () => {
        const node = currentScopeSwitchRef.current;
        if (node && typeof node.focus === 'function') {
          try {
            node.focus();
            return true;
          } catch (error) { /* focus is best-effort */ }
        }
        return false;
      };

      // Scope controls are disabled while a request is in flight, so browsers
      // drop focus. Restore it to the trigger (or the current row's switch when
      // the trigger unmounted/became disabled) once the action settles.
      const settleScopeFocus = (trigger, options, ok) => {
        if (typeof document === 'undefined') return;
        if (ok && options && options.refocusCurrent === true) {
          if (focusCurrentScopeSwitch()) return;
          if (revisionActive && focusInstruction()) return;
          // The settings list may be collapsed, so the current-row switch is
          // not mounted and the notice that held the trigger unmounted too:
          // land on the focusable scroll region instead of dropping focus.
          focusScrollRegion();
          return;
        }
        if (restoreFocusTo(trigger)) return;
        if (ok) focusCurrentScopeSwitch();
      };

      // -- Handlers ----------------------------------------------------------
      const onToggle = (nextEnabled) => {
        if (busyRef.current || fixModeActive || workspace === null) return;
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
          if (aliveRef.current) {
            setActionError(toPoError(error));
            setActionErrorContext('other');
          }
        }
      };

      const closeRevision = (options) => {
        const opts = options || {};
        if (opts.restoreFocus !== false) refocusOnCloseRef.current = true;
        setRevisionTarget(null);
        setRevisionSelecting(false);
        setRevisionInstruction('');
        setRevisionFormError(null);
        setResetArmed(false);
        if (opts.clearError !== false) {
          setActionError(null);
          setActionErrorContext(null);
        }
      };

      const openRevision = (field, index, event) => {
        if (busyRef.current || !canRevise || observer === null) return;
        if (typeof field !== 'string' || REVISION_UI_TARGET_FIELDS.indexOf(field) === -1) return;
        const nextField = field;
        let nextIndex = Number.isInteger(index) && index >= 0 ? index : null;
        if (SNAPSHOT_LIST_FIELDS.indexOf(nextField) === -1) nextIndex = null;
        else if (nextIndex !== null && !revisionTargetIsValid(observer, nextField, nextIndex)) return;
        // When a spot was chosen from the one-button pick mode, the pick button
        // unmounts while the composer is open: return focus to the footer trigger.
        const fromPickMode = revisionSelecting;
        setRevisionSelecting(false);
        const trigger = fromPickMode
          ? fixButtonRef.current
          : (event && event.currentTarget ? event.currentTarget : null);
        if (trigger !== null) revisionReturnRef.current = trigger;
        const same = revisionTarget !== null && revisionTarget.field === nextField && revisionTarget.index === nextIndex;
        if (!same) {
          setRevisionInstruction('');
          setRevisionFormError(null);
        }
        setResetArmed(false);
        setRevisionTarget({ field: nextField, index: nextIndex });
        setActionError(null);
        setActionErrorContext(null);
        setStatusNotice(null);
        if (ADVICE_SNAPSHOT_FIELDS.indexOf(nextField) !== -1) setAdviceOpen(true);
        if (same && revisionActive) {
          // Already open on this spot: keep the draft and just refocus it.
          focusInstruction();
        }
      };

      const onRevisionInstructionChange = (value) => {
        setRevisionInstruction(typeof value === 'string' ? value : '');
        if (revisionFormError !== null) setRevisionFormError(null);
        if (revisionError !== null) {
          setActionError(null);
          setActionErrorContext(null);
        }
      };

      const cancelRevision = () => {
        if (busyRef.current) return;
        setStatusNotice(null);
        closeRevision({ restoreFocus: true, clearError: true });
      };

      const focusFirstPick = () => {
        if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
        const node = document.querySelector('[data-po-panel][data-po-selecting="true"] .po-revise-btn');
        if (node && typeof node.focus === 'function') {
          try { node.focus({ preventScroll: true }); } catch (error) {
            try { node.focus(); } catch (focusError) { /* focus is best-effort */ }
          }
        }
      };

      const restoreFixButtonFocus = () => {
        setTimeout(() => {
          if (aliveRef.current) restoreFocusTo(fixButtonRef.current);
        }, 0);
      };

      const enterFixMode = () => {
        setStatusNotice(null);
        setRevisionFormError(null);
        setActionError(null);
        setActionErrorContext(null);
        setRevisionSelecting(true);
        setTimeout(() => { if (aliveRef.current) focusFirstPick(); }, 0);
      };

      const cancelFixMode = () => {
        if (busyRef.current) return;
        setRevisionSelecting(false);
        restoreFixButtonFocus();
      };

      const toggleFixMode = () => {
        if (busyRef.current || !canRevise || baselineEmpty) return;
        if (revisionActive) {
          closeRevision({ restoreFocus: false, clearError: true });
          enterFixMode();
          return;
        }
        if (revisionSelecting) {
          cancelFixMode();
          return;
        }
        enterFixMode();
      };

      const submitRevision = (event) => {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        if (busyRef.current || !revisionActive || revisionTarget === null || observer === null) return;
        const field = revisionTarget.field;
        const index = revisionTarget.index === undefined ? null : revisionTarget.index;
        if (index !== null && !revisionTargetIsValid(observer, field, index)) {
          setRevisionFormError({ key: 'revisionTargetMissing' });
          setActionError(null);
          setActionErrorContext(null);
          return;
        }
        const target = revisionTargetOf(field, index);
        const instruction = revisionInstruction.trim();
        if (instruction === '') {
          setRevisionFormError({ key: 'revisionEmptyInstruction' });
          setActionError(null);
          setActionErrorContext(null);
          return;
        }
        if (instruction.length > REVISION_INSTRUCTION_MAX) {
          setRevisionFormError({ key: 'revisionInstructionTooLong', max: REVISION_INSTRUCTION_MAX });
          setActionError(null);
          setActionErrorContext(null);
          return;
        }
        setRevisionFormError(null);
        setResetArmed(false);
        const workspaceId = workspace !== null ? nonEmptyString(workspace.workspaceId) : '';
        const location = formatRevisionLocation(t, field, index);
        void (async () => {
          const ok = await runAction('revise', () => reviseSnapshotRequest({
            sessionId,
            workspaceId,
            target,
            instruction,
          }));
          if (!ok || !aliveRef.current) return;
          setStatusNotice({ key: 'revisionSuccess', params: { location } });
          closeRevision({ restoreFocus: true, clearError: false });
        })();
      };

      const resetSnapshot = () => {
        if (busyRef.current || !hasSnapshotOverrides || fixModeActive) return;
        if (!resetArmed) {
          setRevisionFormError(null);
          setActionError(null);
          setActionErrorContext(null);
          setResetArmed(true);
          return;
        }
        setResetArmed(false);
        const workspaceId = workspace !== null ? nonEmptyString(workspace.workspaceId) : '';
        const trigger = typeof document !== 'undefined' ? document.activeElement : null;
        void (async () => {
          const ok = await runAction('reset-snapshot', () => resetSnapshotRequest({ sessionId, workspaceId }));
          if (!aliveRef.current) return;
          setResetArmed(false);
          if (ok) {
            setStatusNotice({ key: 'snapshotResetNotice' });
            if (typeof document !== 'undefined') {
              // The indicator unmounts on success; move focus somewhere stable.
              setTimeout(() => {
                if (!aliveRef.current) return;
                if (restoreFocusTo(trigger)) return;
                const active = document.activeElement;
                if (!active || active === document.body || active === document.documentElement) focusScrollRegion();
              }, 0);
            }
          }
        })();
      };

      const applyScopeExcluded = (nextIds, options) => {
        if (busyRef.current || workspace === null) return;
        const workspaceId = nonEmptyString(workspace.workspaceId);
        const session = typeof sessionId === 'string' ? sessionId : '';
        if (workspaceId === '' && session === '') return;
        const next = [];
        if (Array.isArray(nextIds)) {
          for (const raw of nextIds) {
            if (typeof raw !== 'string') continue;
            const id = raw.trim();
            if (id !== '' && next.indexOf(id) === -1) next.push(id);
          }
        }
        const kind = options && options.kind === 'scope-notice' ? 'scope-notice' : 'scope';
        const trigger = typeof document !== 'undefined' ? document.activeElement : null;
        const task = runAction(kind, () => updateScopeRequest({
          sessionId: session,
          workspaceId,
          excludedSessionIds: next,
        }));
        if (typeof document !== 'undefined') {
          void task.then((ok) => {
            // Defer past React's commit so re-enabled controls can take focus.
            setTimeout(() => {
              if (!aliveRef.current) return;
              settleScopeFocus(trigger, options, ok);
            }, 0);
          });
        }
      };

      const toggleScope = (id, nextIncluded) => {
        if (busyRef.current || typeof id !== 'string' || id === '') return;
        if (nextIncluded) {
          applyScopeExcluded(scopeExcludedIds.filter((existing) => existing !== id));
          return;
        }
        if (scopeExcludedIds.indexOf(id) !== -1) return;
        applyScopeExcluded([...scopeExcludedIds, id]);
      };

      const includeAllScope = () => {
        if (busyRef.current) return;
        applyScopeExcluded([]);
      };

      const onlyCurrentScope = () => {
        if (busyRef.current || typeof sessionId !== 'string' || sessionId === '') return;
        applyScopeExcluded(scopeConversations.map((item) => item.sessionId).filter((id) => id !== sessionId));
      };

      const reincludeCurrentScope = () => {
        if (busyRef.current || typeof sessionId !== 'string' || sessionId === '') return;
        applyScopeExcluded(scopeExcludedIds.filter((id) => id !== sessionId), { refocusCurrent: true });
      };

      const reincludeFromNotice = () => {
        if (busyRef.current || typeof sessionId !== 'string' || sessionId === '') return;
        applyScopeExcluded(scopeExcludedIds.filter((id) => id !== sessionId), { refocusCurrent: true, kind: 'scope-notice' });
      };

      const dismissActionError = () => {
        const wasRevisionError = actionErrorContext === 'revision' && revisionActive;
        setActionError(null);
        setActionErrorContext(null);
        if (wasRevisionError) {
          // The dismiss button unmounts; put focus back in the composer.
          setTimeout(() => {
            if (aliveRef.current && revisionActive) focusInstruction();
          }, 0);
        }
      };

      const onToggleSettings = () => {
        setSettingsOpen((value) => !value);
      };

      const onToggleAdvice = () => {
        if (revisionInAdvice) return;
        setAdviceOpen((value) => !value);
      };

      // -- Effects tied to the inline composer ------------------------------
      // Opening (or switching) a spot focuses its textarea; closing returns
      // focus to the trigger that opened it, falling back to the scroll region
      // when the trigger no longer exists.
      useEffect(() => {
        if (revisionActive) {
          refocusOnCloseRef.current = false;
          focusInstruction();
          return;
        }
        if (!refocusOnCloseRef.current) return;
        refocusOnCloseRef.current = false;
        if (restoreFocusTo(revisionReturnRef.current)) return;
        focusScrollRegion();
      }, [revisionActive, revisionField, revisionIndex]);

      // A background update can remove revision availability (observer disabled
      // or baseline lost). Close the composer without clearing a pending error,
      // so the shared top banner can still surface it.
      useEffect(() => {
        if (revisionTarget === null || revisionActive) return;
        refocusOnCloseRef.current = false;
        setRevisionTarget(null);
        setRevisionInstruction('');
        setRevisionFormError(null);
        setResetArmed(false);
      }, [revisionTarget, revisionActive]);

      // Pick mode only exists while the observer is revisable; drop it if the
      // observer is disabled, the baseline disappears, or a composer opens.
      useEffect(() => {
        if (!canRevise && revisionSelecting) setRevisionSelecting(false);
        if (revisionActive && revisionSelecting) setRevisionSelecting(false);
      }, [canRevise, revisionSelecting, revisionActive]);

      // Escape leaves the one-button pick mode (the composer has its own Escape).
      useEffect(() => {
        if (!selectingActive) return undefined;
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined;
        const onKeyDown = (event) => {
          if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
          if (event.key === 'Escape' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
            event.preventDefault();
            setRevisionSelecting(false);
            setTimeout(() => { if (aliveRef.current) restoreFocusTo(fixButtonRef.current); }, 0);
          }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
      }, [selectingActive]);

      // Success notices are polite live-region text; fade them after a moment.
      useEffect(() => {
        if (statusNotice === null) return undefined;
        const timer = setTimeout(() => {
          if (aliveRef.current) setStatusNotice(null);
        }, 5000);
        return () => { clearTimeout(timer); };
      }, [statusNotice]);

      // -- Render data -------------------------------------------------------
      const revisionApi = {
        onOpen: canRevise ? openRevision : undefined,
        active: revisionActive ? revisionTarget : null,
        selecting: selectingActive,
        busy,
        composerId: `${panelId}-composer`,
        composerProps: {
          panelId,
          composerId: `${panelId}-composer`,
          instruction: revisionInstruction,
          busy,
          revising: action === 'revise',
          errorText: revisionErrorText,
          formErrorText: revisionFormErrorText,
          onInstructionChange: onRevisionInstructionChange,
          onSubmit: submitRevision,
          onCancel: cancelRevision,
          onDismissError: dismissActionError,
          instructionRef,
        },
      };
      const editedSet = new Set(editedFields);

      const scopeHintId = `${panelId}-scope-hint`;
      const scopeSectionProps = {
        t,
        conversations: scopeConversations,
        excludedIds: scopeExcludedIds,
        sessionId: typeof sessionId === 'string' ? sessionId : '',
        busy,
        errorText: scopeErrorText,
        currentExcluded: currentSessionExcluded,
        currentSwitchRef: currentScopeSwitchRef,
        scopeHintId,
        onToggle: toggleScope,
        onIncludeAll: includeAllScope,
        onOnlyCurrent: onlyCurrentScope,
        onReincludeCurrent: reincludeCurrentScope,
        onDismissError: dismissActionError,
      };

      const excludedNotice = currentSessionExcluded
        ? h('div', { key: 'scope-excluded-notice', className: 'po-scope-notice-wrap' },
          h('div', { className: 'po-alert po-alert-warn po-scope-notice', role: 'status' },
            h(WarnGlyph, { size: 14, className: 'po-alert-icon' }),
            h('div', { className: 'po-alert-body' },
              h('strong', { className: 'po-alert-title' }, t('scopeExcludedTitle')),
              h('span', { className: 'po-alert-text' }, t('scopeExcludedNotice'))),
            h('button', {
              type: 'button',
              className: 'po-link-btn',
              'aria-disabled': busy ? 'true' : undefined,
              onClick: reincludeFromNotice,
            }, t('scopeReincludeCurrent'))),
          noticeErrorText !== ''
            ? h('div', { className: 'po-alert po-alert-error po-scope-notice-error', role: 'alert' },
              h(WarnGlyph, { size: 14, className: 'po-alert-icon' }),
              h('div', { className: 'po-alert-body' }, h('span', { className: 'po-alert-text' }, noticeErrorText)),
              h('button', {
                type: 'button',
                className: 'po-icon-btn',
                'aria-label': t('actionsDismiss'),
                onClick: dismissActionError,
              }, h(CloseGlyph, { size: 12 })))
            : null)
        : null;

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
              'aria-label': fixModeActive
                ? `${t('toggleLabel', { name: headingTitle })} — ${t('toggleEditingLocked')}`
                : t('toggleLabel', { name: headingTitle }),
              title: fixModeActive
                ? t('toggleEditingLocked')
                : (enabled ? t('toggleTurnOff') : t('toggleTurnOn')),
              className: 'po-switch',
              disabled: busy || fixModeActive,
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
        if (actionError !== null && !actionErrorInline) {
          banners.push(h(ErrorBanner, {
            key: 'action-error',
            t,
            message: t('errorAction', { message: formatErrorCopy(t, actionError) }),
            onDismiss: dismissActionError,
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
          if (excludedNotice !== null) sections.push(excludedNotice);
          if (selectingActive) {
            sections.push(h('div', { key: 'pick-bar', className: 'po-pick-bar', role: 'status' },
              h(EditGlyph, { size: 14, className: 'po-pick-bar-icon' }),
              h('span', { className: 'po-pick-bar-text' }, t('revisionPickModeHint')),
              h('button', {
                type: 'button',
                className: 'po-link-btn',
                onClick: cancelFixMode,
              }, t('revisionCancel'))));
          }
          if (statusNotice !== null) {
            sections.push(h('p', { key: 'status-notice', className: 'po-status-note', role: 'status' },
              h('span', { className: 'po-status-note-dot', 'aria-hidden': 'true' }),
              h('span', null, t(statusNotice.key, statusNotice.params))));
          }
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
            highPressure: highPressure && pressureUiEnabled,
            pressureUiEnabled,
            busy,
            onRefresh,
            editedFields,
          }));
          if (highPressure && !sessionIsNew && pressureUiEnabled) {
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
          if (hasSnapshotOverrides) {
            sections.push(h(SnapshotEditedNote, {
              key: 'snapshot-edited',
              t,
              panelId,
              snapshotEdit,
              localeId,
              busy,
              revisionActive: fixModeActive,
              resetArmed,
              resetting: action === 'reset-snapshot',
              errorText: resetErrorText,
              onReset: resetSnapshot,
              onDismissError: dismissActionError,
            }));
          }
          if (canRevise && !baselineEmpty && !selectingActive) {
            sections.push(h('p', { key: 'revise-hint', className: 'po-revise-hint' },
              h(EditGlyph, { size: 12 }),
              h('span', null, t('revisionHint'))));
          }
          if (baselineEmpty) {
            sections.push(h('div', { key: 'empty-baseline', className: 'po-card po-empty-baseline' },
              h('h3', { className: 'po-section-title' }, t('panelEmptyBaselineTitle')),
              h('p', { className: 'po-state-text' }, t('panelEmptyBaselineBody')),
              h('p', { className: 'po-state-hint' }, t('panelEmptyBaselineAction'))));
          } else {
            sections.push(h(UnderstandingSection, {
              key: 'understanding',
              t,
              text: observer.understanding,
              revision: revisionApi,
              edited: editedSet.has('understanding'),
            }));
            sections.push(h(MadeSection, {
              key: 'made',
              t,
              milestones: observer.milestones,
              revision: revisionApi,
              edited: editedSet.has('milestones'),
            }));
            sections.push(h(NextStepsSection, {
              key: 'next-steps',
              t,
              nextSteps: observer.nextSteps,
              revision: revisionApi,
              edited: editedSet.has('nextSteps'),
            }));
            sections.push(h(RisksSection, {
              key: 'risks',
              t,
              risks: observer.risks,
              revision: revisionApi,
              edited: editedSet.has('risks'),
            }));
          }
          // Conversation scope is a first-class visible section: users can see
          // and choose which conversations under the project are observed (or
          // excluded) without opening any collapsible.
          if (scope !== null) {
            sections.push(typeof useSessions === 'function'
              ? h(ScopeSectionWithTitles, { key: 'scope', ...scopeSectionProps, useSessions })
              : h(ScopeSection, { key: 'scope', ...scopeSectionProps }));
          }
          if (settingsAvailable) {
            const settingsChildren = [];
            settingsChildren.push(h(DetailsSection, { key: 'details', t, observer, localeId }));
            settingsChildren.push(h(PrivacyNote, { key: 'privacy', t, observer }));
            sections.push(h(Disclosure, {
              key: 'settings',
              t,
              panelId,
              id: 'settings',
              icon: h(SlidersGlyph, { size: 14 }),
              title: t('sectionSettings'),
              open: settingsOpen,
              onToggle: onToggleSettings,
            }, settingsChildren));
          }
          if (!baselineEmpty) {
            const adviceChildren = [
              h('p', { key: 'advice-intro', className: 'po-hint' }, t('modelAdviceHint')),
              h(ModelAdviceSection, {
                key: 'model-advice',
                t,
                advice: observer.modelAdvice,
                revision: revisionApi,
                edited: editedSet.has('modelAdvice'),
              }),
              h(KeyFilesSection, {
                key: 'key-files',
                t,
                keyFiles: observer.keyFiles,
                revision: revisionApi,
                edited: editedSet.has('keyFiles'),
              }),
              h(HandoffSection, {
                key: 'handoff',
                t,
                observer,
                localeId,
                sessionInfo,
                scopeExcluded: currentSessionExcluded,
                revision: revisionApi,
                edited: editedSet.has('handoff'),
              }),
              h(RecentChangesSection, {
                key: 'recent-changes',
                t,
                observer,
                localeId,
                revision: revisionApi,
                edited: editedSet.has('changeSummary'),
              }),
            ];
            sections.push(h(Disclosure, {
              key: 'advice',
              t,
              panelId,
              id: 'advice',
              icon: h(AdviceGlyph, { size: 14 }),
              title: t('sectionModelAdvice'),
              headTitle: t('modelAdviceHint'),
              open: adviceOpen,
              locked: revisionInAdvice,
              lockedHint: t('toggleEditingLocked'),
              onToggle: onToggleAdvice,
            }, adviceChildren));
          }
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
                : (injectionPending ? t('actionsInjectPending') : t('actionsInject'))),
              canRevise && !baselineEmpty
                ? h('button', {
                  type: 'button',
                  ref: fixButtonRef,
                  className: 'po-btn po-btn-secondary',
                  disabled: busy,
                  'aria-pressed': selectingActive ? 'true' : 'false',
                  title: selectingActive ? t('revisionCancel') : t('revisionPickModeHint'),
                  onClick: toggleFixMode,
                }, h(EditGlyph, { size: 14 }), selectingActive ? t('revisionCancel') : t('revisionEditItem'))
                : null));
        }
      }

      const rootProps = {
        className: 'po-panel',
        'data-po-panel': '',
        'data-po-selecting': selectingActive ? 'true' : undefined,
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
          ref: scrollRef,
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
