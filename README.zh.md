# 项目观测者（预览版）

> 面向 DeepSeek Harness（DSH）复杂长任务的独立上下文项目观测者：只读取项目文件产物，形成有文件依据的进展判断，并在上下文将满时把交接摘要交给新对话。

[English](README.md) · **简体中文** · [中英双语项目主页 ↗](https://atom1c-kid.github.io/dsh-project-observer/?lang=zh) · [观看 56 秒产品影片 ↗](https://atom1c-kid.github.io/dsh-project-observer/?lang=zh#film)

[![CI](https://github.com/Atom1c-kid/dsh-project-observer/actions/workflows/ci.yml/badge.svg)](https://github.com/Atom1c-kid/dsh-project-observer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0B1C2E?style=flat-square)](LICENSE)
[![DSH ^0.3.0-rc.2](https://img.shields.io/badge/DSH-%5E0.3.0--rc.2-2F63D4?style=flat-square)](docs/COMPATIBILITY.md)
[![Runtime dependencies: 0](https://img.shields.io/badge/dependencies-0-0E8F80?style=flat-square)](package.json)

<p align="center">
  <img src="docs/preview.svg" alt="项目观测者把项目文件产物转化为经过校验的交接简报，并展示在 DSH 右侧边栏面板中" width="820">
</p>

**快速跳转：** [为什么需要它](#为什么需要它) · [功能概览](#功能概览) · [安装](#安装) · [隐私与本地数据](#隐私与本地数据) · [配置](#配置) · [兼容性与版本演进](#兼容性与版本演进) · [已知限制](#已知限制)

- **English name:** Project Observer
- **包名：** `dsh-project-observer`
- **版本：** `1.0.1`
- **DSH 兼容范围：** `^0.3.0-rc.2`（已在 DSH `0.3.0-rc.2` 验证）
- **许可证：** [MIT](LICENSE)
- **运行时依赖：** 无

项目观测者（预览版）是一个独立、以证据为中心的项目观测者。它维护自己的模型上下文与本地观测记忆，不读取用户要求或聊天历史，并在右侧边栏的独立标签页中展示观测结果。当上一段对话接近上下文上限（或 DSH 触发压缩）时，它可以把经过校验的交接快照附加到新对话的第一步，让下一个 Agent 基于清晰的交接继续推进，避免重新扫描整个项目。

> **验证范围。** Host、浏览器注册、本地状态、交接门控与文件路径校验均有自动化测试覆盖，并在 DSH `0.3.0-rc.2` 上完成激活验证；CI 不包含真实浏览器渲染与真实模型调用，详见[已知限制](#已知限制)与 [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)。

## 为什么需要它

复杂长任务中，对话上下文一旦填满，开发者通常需要新开对话，再让 Agent 重新扫描项目、重建已有理解。项目观测者把这份理解从主对话中拆离出来：

- **独立上下文：** 观测记忆与辅助模型请求独立于主会话历史，不占用主对话 token 预算。
- **只观测产物：** 只读取工作区文件与观测者自己此前的记录，不读取用户输入、聊天记录、工具调用内容或附件。
- **文件定位可校验：** 观测结果要求输出 `keyFiles`、里程碑 `evidence`、下一步 `files`。Host 会把所有引用路径与当前文件索引逐一核对，丢弃编造、绝对路径、目录穿越或已失效的路径。
- **专业、清晰的判断：** 每次观测给出观测理解、当前阶段、推测进度、证据置信度、里程碑、建议下一步、关键文件、风险与交接摘要。
- **本地隐私：** 观测记忆只保存在本机 `$DSH_HOME/state/project-observer/state.json`（权限 `0600`）；无遥测、无额外网络请求；唯一的外发数据是发送给所配置 DSH 模型路由的项目文件清单与节选。
- **工作区创建时选择开启：** 新建工作区会出现一次性开启提示；已有工作区可以从右侧边栏的项目观测者引导入口或面板开关开启。

## 功能概览

| 方面 | 行为 |
|---|---|
| 观测触发 | 首次基线、定时扫描、轮次结束/工作区变化防抖、手动刷新。没有文件变化时不调用模型。 |
| 右侧边栏 | 独立项目观测者标签页：观测理解、推测进度、证据置信度、当前阶段、里程碑（含依据文件）、建议下一步（含相关文件）、关键文件、风险与待确认、最近变化、交接状态、上下文压力与观测信息。 |
| 工作区开启 | 新建工作区弹窗；已有工作区通过引导入口或面板开关。自动打开经过保护：窄屏、已有其他内容标签页、用户主动关闭后不抢占。 |
| 交接 | 仅在压力/压缩给出“建议交接”后自动执行；随时可手动注入。交接消息是持久化的 `user/message`，`source.kind = "project-observer"`，在聊天中显示为上下文注入行，不是用户气泡。 |
| 文件路径 | 相对路径与扫描索引对齐；模型未给出有效关键文件时，自动回退到扫描器选出的代表性/变更文件。 |
| 本地状态 | `$DSH_HOME/state/project-observer/state.json` 原子写入、防抖落盘；关闭观测保留记忆，删除该文件即彻底清除。 |
| 版本兼容 | 易变的 DSH Host 接口集中在 `src/dsh-bridge.js`，契约版本在 `src/contract.js`；详见 [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)。 |
| 包装与文档 | 中英文 README、支持页内中英文一键切换并内嵌 56 秒产品影片的静态项目主页（部署到 GitHub Pages），以及本地化的 DSH 插件管理详情文档与示意图。 |

## 环境要求

- DeepSeek Harness `0.3.0-rc.2`，或满足 `engines.dsh: ^0.3.0-rc.2` 且提供标准 Host 服务（`llm`、`connection`、`workspaceRegistry`、`agents`、`sessions`、`sessionProjections`）与浏览器槽位的兼容 `0.3.x` 主机。
- 无运行时 npm 依赖。
- 运行测试与校验脚本建议使用 Node.js 24+。

## 安装

项目观测者以 DSH 插件 bundle 形式通过 GitHub 分发；包根目录即 bundle 目录（`package.json` 含 `dsh.bundle.patch`）。

### 在 DSH 中安装

1. 打开 **DSH → 插件 → 添加插件**。
2. 填入本仓库的 Git 地址、打包文件的路径/URL，或本地 checkout 的绝对路径。DSH 的 **添加插件** 支持包名、Git 地址、tarball 或绝对本地路径。
3. 从源码安装时，先 clone 仓库或下载并解压打包文件，再选中/填入该本地目录。
4. 安装完成后，插件条目显示 `dsh-project-observer` / `project-observer` 且状态为 active。

### 从本地检出安装

在本地 checkout 中运行 `npm run check`，然后在 DSH 中选择 **插件 → 添加插件** 并选中该目录（或由管理流程用 `install_bundle` 指向绝对路径）。

## 快速使用

1. **新建工作区**。工作区出现后，会弹出一次性确认框：*“为‘<工作区名称>’开启项目观测者（预览版）？”*，选择 **开启观测者**。
2. **或打开已有工作区**：展开右侧边栏 → 在引导页点击 **项目观测者（预览版）** 卡片 → 在面板中打开开关。
3. 观测者扫描工作区、建立首次基线并更新面板；也可随时点击 **立即观测**。
4. 继续工作。观测者会在轮次结束/工作区变化后重扫，并按间隔定时扫描；仅在文件产物变化时调用辅助模型。
5. 当上下文压力达到阈值（默认 80%）或 DSH 记录压缩事件时，面板会提示交接并显示 **新开对话继续推进**。在新对话发送首条消息时，观测者会把交接快照插入用户消息之后。
6. 也可点击 **注入当前对话**，把快照排队到当前对话的下一步/下一轮；面板显示“待生效”，直到观测者消息真正进入会话。

工作区为空时不会发起首次基线模型调用；没有压力/压缩信号的新对话**不会**自动注入，如需交接可在面板手动注入。

## 面板操作

| 操作 | 行为 |
|---|---|
| 开启观测者 / 关闭观测者 | 开关当前工作区的观测。关闭会中止正在进行的模型调用，并保留本地观测记忆。 |
| 立即观测 | 立刻扫描；只有文件变化或尚未建立基线时才调用模型。 |
| 注入当前对话 | 把交接快照排队到下一个被接纳的步骤/轮次。消息提交后“待生效”清除；消息被丢弃或所在步骤被拒绝时也会清理待生效状态，可重试。 |
| 新开对话继续推进 | 出现于“建议交接”已触发时。在当前工作区打开新对话；`autoHandoff` 开启时，首条消息会带入交接摘要。 |

## 交接行为

- **触发条件：** 工作区已开启、已有完成的观测简报、当前为顶层且非 seeded 的新对话、`autoHandoff` 开启、尚无已注入/待注入交接，且上一段对话给出了压力或压缩建议。
- **资格限制：** 子 Agent、侧对话、rewind（`header.origin`）与 fork 继承会话不会自动注入；仍可手动注入。
- **提交确认：** 在 `agent/pre-step` 中把快照插到用户消息之后，并通过展开 decision 保留 `startsRequestSeries`。只有观察到已提交的 `user/message` 才记录 `lastHandoff` 并清除建议；步骤被拒绝时可重试。
- **消息结构：** 持久化 `user/message`，`source.kind = "project-observer"`、`source.form = "snapshot"`、`source.sections = [...]`，附带原因（`pressure` / `manual`）、工作区信息与生成时间。
- **内容：** 观测理解、阶段/推测进度/置信度、里程碑与依据文件、关键文件（优先核对）、建议下一步与相关文件、风险、交接摘要、最近产物变化。明确声明这是推测性交接而非用户指令，且不包含任何用户消息原文。

## 观测字段与文件定位

观测模型输出一个 JSON 对象，Host 归一化后由面板渲染：

```json
{
  "understanding": "3-5 条有文件依据的观察，区分事实、推断与待验证",
  "phase": "当前阶段",
  "progress": 42,
  "confidence": "high | medium | low",
  "milestones": [{ "title": "…", "status": "done | active | pending", "evidence": ["相对路径"] }],
  "nextSteps": [{ "title": "…", "reason": "…", "files": ["相对路径"] }],
  "keyFiles": [{ "path": "相对路径", "why": "为什么优先查看" }],
  "risks": ["具体、可验证的缺口或未确认项"],
  "handoff": "2-4 句给新对话的交接摘要",
  "changeSummary": "一句话总结本次变化"
}
```

- 引用路径（`keyFiles[].path`、`milestones[].evidence`、`nextSteps[].files`）必须与当前工作区索引匹配。`./path`、工作区绝对路径、`path:line` 后缀与唯一大小写变体会被规整为索引中的相对路径；编造、目录穿越、工作区外绝对路径、已删除或已跳过文件会被丢弃。
- 若模型没有给出有效关键文件，会回退到扫描器选出的代表性/变更文件，保证面板与交接仍然指向真实文件。
- 面板按相对路径原样展示，不通过 UI 链接打开文件内容。

## 隐私与本地数据

项目观测者以“观测记忆本地优先、最小化数据暴露”为设计原则：

| 数据 | 处理方式 |
|---|---|
| 用户输入 / 聊天历史 / 工具调用记录 | 绝不读取，绝不发送给观测模型。会话事件只检查类型与 `source.kind`（以及数值压力）。 |
| 工作区文件产物 | 只读取所选工作区。文本候选文件会被列出，变化时计算哈希，限定长度的节选可能发送给所配置的模型路由；未知后缀、二进制、超大文件只记录元数据，不读取正文。 |
| 疑似凭据文件 | 按目录/命名规则排除（`.env*`、`*.pem`、`*.key`、`*.p8`、`*.tfvars`、`credentials*`、`secrets/`、`id_rsa` 等）。**注意：项目观测者不是秘密扫描器**，普通文本文件中的敏感内容仍可能被读取；请勿把密钥放进工作区，或使用密钥管理服务。 |
| 观测模型请求 | 只包含观测者系统提示词、此前观测记录，以及当前文件清单/变更摘要/限定节选。它是走 DSH 所配置模型路由的独立辅助请求，不携带聊天历史；该模型路由会收到项目文件节选，请确认这符合你的隐私要求。 |
| 观测记忆 | 仅存于本机 `$DSH_HOME/state/project-observer/state.json`（目录权限 `0700`，文件 `0600`）。包含观测状态、文件元数据/理解记录与交接历史，不包含用户消息原文。 |
| 遥测 / 外部请求 | 无。插件自身不发起网络请求；唯一外部调用是 DSH 模型路由的观测请求。 |
| 清除数据 | 在工作区关闭观测可停止观测与模型调用；删除 `$DSH_HOME/state/project-observer/state.json` 可彻底清除观测记忆。 |

本仓库不包含任何 DeepSeek API Key、Token 或 profile 凭据，插件也没有 provider 密钥配置项——它只使用 DSH 已配置的模型路由。详见 [PRIVACY.md](PRIVACY.md) 与 [SECURITY.md](SECURITY.md)。

## 配置

在 profile 的 `cordis.patch.yml` 中按 row id `project-observer` 覆盖 `config`（覆盖会替换整块 config，未写字段使用代码默认值）。随包 `cordis.patch.yml` 已给出默认值：

```yaml
- id: project-observer
  config:
    scanIntervalMs: 30000
    turnDebounceMs: 2500
    pressureThreshold: 0.8
    language: zh
    autoHandoff: true
    autoOpen: true
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `scanIntervalMs` | `30000` | 定时扫描间隔（毫秒，5000–3600000）。 |
| `turnDebounceMs` | `2500` | 轮次结束/工作区变化后的防抖扫描延迟。 |
| `pressureThreshold` | `0.8` | 上下文压力告警阈值（0.1–0.99）。 |
| `language` | `zh` | 观测叙述语言（`zh` / `en`），也影响 Host 状态与错误说明；面板标签跟随 DSH 界面语言。 |
| `autoHandoff` | `true` | 出现压力/压缩建议后，符合条件的新对话首条消息自动带入交接快照；`false` 时仅手动注入。 |
| `autoOpen` | `true` | 已开启工作区的会话自动打开一次项目观测者面板。窄屏（<768px）仅在刚确认开启后打开；已有其他内容标签页时不抢占。 |
| `provider` / `model` | 空 | 观测者专用模型路由；需成对提供，留空则按 DSH 顺序解析。 |
| `maxOutputTokens` | `4096` | 单次观测输出上限（256–8192），包含模型可能产生的推理输出。 |
| `llmTimeoutMs` | `90000` | 单次观测模型调用超时。 |
| `maxScanFiles` | `2000` | 单次扫描最多索引文件数（50–20000）。 |
| `maxDepth` | `6` | 工作区递归深度（1–16）。 |
| `maxFileBytes` | `200000` | 超过该大小的文件只记录元数据。 |
| `maxExcerptChars` | `1600` | 单个文件节选字符上限。 |
| `maxBaselineFiles` | `6` | 首次基线最多摘录的代表性文件数。 |
| `maxDeltaFiles` | `12` | 单次增量提示词最多包含的变更文件节选数。 |
| `maxPromptChars` | `16000` | 提示词硬上限（保留结尾 JSON 指令的预算）。 |
| `excludeDirs` | `[]` | 在内置排除规则之外追加排除的目录名。 |

## 兼容性与版本演进

项目观测者把 DSH 适配集中管理，避免上游假设散落在引擎各处：

- **`src/contract.js`**：包名/row id、`WIRE_API_VERSION`（1）、投影 key/版本、已测试/最低 DSH 版本、source kind 与状态文件路径的唯一来源，也是发布校验的基准。
- **`src/dsh-bridge.js`**：易变的 DSH Host 接口（状态投影注册、会话目录解析、压力读取、模型路由解析、provider 目录、认证路由注册、prepared/stream 模型调用与结束状态处理）。DSH 变更某个 API 时优先改这里；少数稳定的 Cordis/agent 接入点仍在 `observer.js` / `index.js`（工作区注册表查询、logger、`agent.inject`/inbox 对账、事件监听），完整清单见 [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)。
- **`client.js`**：浏览器侧对可选 DSH UI 能力做能力检测（`uiWorkspace`、`useDocumentPortal`、右侧栏标签/关闭 API 等）。
- **`docs/COMPATIBILITY.md`**：兼容矩阵、接口清单、弃用观察项与升级检查清单。
- **`npm run check:dsh`**：检查本机 DSH 版本是否满足 `engines.dsh`，并确认预期的 `@deepseek-ai/*` 接口包存在；找不到可读 DSH 时输出 `SKIP` 并退出 0（`--strict` 则视为失败）。

升级流程：

1. 当前版本在 DSH `0.3.0-rc.2` 验证，`engines.dsh` 接受兼容的 `0.3.x`。
2. 在 `npm run check:dsh`（或 `--strict`）、单元测试以及连接的 DSH 环境冒烟测试全部通过前，不要放宽 `engines.dsh` 或宣称支持新的 DSH 版本线。
3. 若 DSH 接口变化，先改 `src/dsh-bridge.js`（Host）或浏览器侧受保护的 UI helper，补充兼容测试；只有项目观测者自身 wire 形状变化时才提升对应契约版本。

## 开发与测试

```sh
npm run verify      # 语法、manifest/契约/locale、发布文件完整性与卫生/命名扫描
npm test            # Host、Client、兼容性单元测试
npm run check       # verify + tests
npm run check:dsh   # 可选的 DSH 兼容性检查（需要本机已安装 DSH）
```

在当前 DSH Desktop 环境中，Node 由 DSH 运行时提供：

```sh
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" --test test/host.test.mjs test/client.test.mjs test/compat.test.mjs test/site.test.mjs
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/verify.mjs
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/check-dsh-compat.mjs
```

测试覆盖：扫描隐私与凭据排除、提示词隔离、路径接地、观测归一化、交接门控/提交/重试、压力、持久化、桥接降级、客户端注册/槽位/自动打开/弹窗契约、中英文一致性，以及双语主页的文案对齐、版本元数据、内嵌影片播放器与本地资源。CI 在普通 Node 24 上运行 `npm run check`，不依赖 DSH 桌面应用。

静态项目主页位于 `site/`，无需构建即可本地预览：

```sh
python3 -m http.server 4173 --directory site
# 打开 http://127.0.0.1:4173/；可用 ?lang=en 或 ?lang=zh 直接链接到指定语言
```

推送到 `main` 且改动涉及 `site/` 时，`Docs site` 工作流会把 `site/` 部署到 GitHub Pages。首次使用前，需要在仓库 Settings → Pages → Source 中选择 **GitHub Actions**。

主页的 `#film` 区域内嵌 `site/assets/project-observer-1.0.1-film-1080p.mp4`（56 秒、1920×1080、H.264/AAC、无旁白），附封面图、下载链接与双语披露说明。影片属于示意性内容：界面画面为动效示意、演示数据为虚构示例；测试与兼容性徽章来自本仓库的本地实跑。完整边界见主页的「哪些是真实数据，哪些是界面示意」说明。

仓库结构：

```
index.js               Host 插件入口（路由、监听、生命周期）
client.js              浏览器 Module Loader bundle（右侧标签页、开启弹窗、自动打开）
src/contract.js        版本化标识与契约版本
src/dsh-bridge.js      DSH Host 兼容适配层
src/observer.js        引擎：状态、扫描、模型调用、压力与交接门控
src/scanner.js         产物扫描、隐私/后缀规则、限定节选
src/prompt.js          观测提示词、归一化与路径接地
src/handoff.js         交接快照消息与分段
src/config.js          配置默认值与边界
src/util.js            公共工具
locale/                中/英文插件元数据（标题、描述、详情文档）
docs/                  设计、兼容性、本地化详情文档与示意图
site/                  双语项目主页（中英文切换、产品影片，部署到 GitHub Pages）
scripts/               verify.mjs、check-dsh-compat.mjs
test/                  Host / Client / 兼容性 / 站点测试
```

## 已知限制

- **验证范围：** CI 与本地单元测试使用模拟 DSH 上下文与脚本化模型；真实浏览器浅色/深色渲染、已认证路由真实往返、真实 DeepSeek/模型调用建议在连接的 DSH 环境中验证。
- 仅作用于已注册的 DSH 工作区；未关联工作区的对话显示未关联状态。
- 通过 Host 本地文件系统读取路径；远程执行主机/远程工作区路径不保证可见。
- 只观测文件产物：不读取测试 stdout、终端输出或用户对话；只运行命令且不产生文件变化的任务不会被观测到新内容。
- 推测进度与置信度属于模型推断，请以实际文件与测试为准。
- 二进制/大文件/未知后缀不读取正文；文件数、深度、提示词预算可能使超大仓库只被部分覆盖。
- 不是秘密扫描器：按命名/目录规则排除常见凭据文件，但普通文本文件中的敏感内容仍可能被读取并作为节选发送给所配置的模型路由。
- 上下文压力依赖 DSH token 计量与模型路由提供的 contextWindow/usage；信息缺失时仅依赖压缩事件给出“建议交接”，仍可手动注入。
- 自动交接使用最近一次已完成的观测；轮次结束后的扫描有防抖（默认 2.5 秒）并受模型延迟影响。若轮次结束后立刻新开对话，交接可能尚未包含该轮最新变化；可在新对话点击 **立即观测** 后重新注入。
- 子 Agent、侧对话、rewind 与 seeded fork 会话不会自动注入。
- 自动打开策略偏保守：已有其他内容标签页不替换，窄屏不隐式打开；可随时从引导入口或面板打开。
- 暂无独立设置页，调优请编辑 profile patch 的 `project-observer` 行配置。

## 参与、安全与许可

- [CONTRIBUTING.md](CONTRIBUTING.md) — 开发流程、编码约束与 DSH 兼容性要求。
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — 社区行为准则。
- [SECURITY.md](SECURITY.md) — 漏洞报告方式；请勿在 issue 中附上真实密钥。
- [PRIVACY.md](PRIVACY.md) — 完整的数据流与本地留存说明。
- [CHANGELOG.md](CHANGELOG.md) — 版本记录。

基于 [MIT License](LICENSE) 开源。

---

*项目观测者（预览版）是面向 DeepSeek Harness 的独立社区插件，与 DeepSeek 官方无隶属或背书关系。*
