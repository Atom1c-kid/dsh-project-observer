// Bilingual copy and behavior for the Project Observer documentation site.
// Edit both `en` and `zh` entries together; `npm test` checks key parity and
// that every key referenced by index.html exists.

export const LANGUAGES = ['en', 'zh'];
export const STORAGE_KEY = 'project-observer:lang';

export const MESSAGES = {
  en: {
    'meta.title': 'Project Observer — Project memory outside the context window',
    'meta.description': 'An independent DeepSeek Harness plugin that observes project artifacts in a separate context, grounds every claim in files, and hands an evidence-based briefing to your next conversation.',
    'a11y.skip': 'Skip to content',
    'a11y.noscript': 'The language switch needs JavaScript. English content is shown by default.',
    'brand.name': 'Project Observer',
    'nav.aria': 'Primary navigation',
    'nav.why': 'Why',
    'nav.film': 'Film',
    'nav.how': 'How it works',
    'nav.features': 'Features',
    'nav.privacy': 'Privacy',
    'nav.install': 'Install',
    'nav.configure': 'Configure',
    'nav.limits': 'Limits',
    'nav.github': 'GitHub',
    'nav.githubAria': 'Project Observer on GitHub',
    'lang.aria': 'Language',

    'hero.eyebrow': 'Independent plugin for DeepSeek Harness',
    'hero.title1': 'Project memory,',
    'hero.title2': 'outside the context window.',
    'hero.lede': 'Project Observer reads only project artifacts, keeps a grounded progress picture in its own context, and hands a verified briefing to your next conversation.',
    'hero.primary': 'Install in DSH',
    'hero.film': 'Watch the film',
    'hero.secondary': 'Read the README',
    'hero.trust': 'No prompts, chat history, or tool output are ever read.',

    'mock.aria': 'Illustration of the Project Observer right-sidebar panel. While the main conversation context sits at 84%, the panel shows how far along the project is, the current stage, how sure the observer is, the overall judgment, already made outcomes, what you will see next, and a ready handoff.',
    'mock.window': 'DeepSeek Harness — project workspace',
    'mock.chat': 'Main conversation',
    'mock.context': 'Context pressure',
    'mock.contextChip': '84%',
    'mock.handoffChip': 'Handoff recommended',
    'mock.panelTitle': 'Project Observer',
    'mock.watching': 'Watching',
    'mock.progress': 'How far along',
    'mock.phase': 'Current stage · Handoff flow',
    'mock.understanding': 'Overall judgment',
    'mock.u1': 'Observer engine, state store, and panel are in place.',
    'mock.u2': 'Handoff injection works; browser QA is still open.',
    'mock.next': "What you'll see next",
    'mock.nextStep': 'The new conversation continues with the handoff snapshot and verifies injection.',
    'mock.handoffTitle': 'Handoff ready',
    'mock.handoffBody': 'Context 84% · threshold 80%',
    'mock.chipA': 'Artifacts only',
    'mock.chipB': 'No telemetry',

    'proof.1.title': 'Separate context',
    'proof.1.body': 'Observer memory and its auxiliary model request stay outside the main conversation budget.',
    'proof.2.title': 'Evidence-grounded',
    'proof.2.body': 'Key files, evidence for completed outcomes, and file references for what you will see next are checked against the scanned index.',
    'proof.3.title': 'Artifact-only',
    'proof.3.body': 'No prompts, chat history, tool transcripts, or attachments are read.',
    'proof.4.title': 'Local by default',
    'proof.4.body': 'Memory stays at <code>$DSH_HOME/state/project-observer/state.json</code> (mode <code>0600</code>).',

    'film.kicker': 'Product film · 56 seconds',
    'film.title': "Context ends. The project doesn't.",
    'film.lede': 'A no-narration film that follows one long task from a full context window to a grounded handoff — then shows the engineering behind the project, and the limits worth knowing.',
    'film.videoAria': 'Project Observer product film, 56 seconds, no narration. On-screen text is Chinese with English product labels; interface scenes are illustrations with fictional sample data.',
    'film.chipNarration': 'No narration',
    'film.chipScore': 'Original score & sound design',
    'film.download': 'Download the 1080p MP4 · about 39 MB',
    'film.fallback': 'Your browser cannot play MP4 video. <a href="assets/project-observer-1.0.1-film-1080p.mp4">Download the 1080p film</a>.',
    'film.notesTitle': 'What is real, and what is illustration',
    'film.notes1': "Interface scenes are motion illustrations, not a screen recording of DSH. The demo workspace shown as <code>项目工作区</code>, how far along (62%), context pressure (84%), and sample values are fictional example data; field names and actions draw on the real plugin's UI and documentation. Progress, stage, and confidence are observer inferences; file references are validated against the scanned index.",
    'film.notes2': 'The engineering badges — 27/27 tests, 0 runtime npm dependencies, MIT, and DSH 0.3.0-rc.2 — were verified in a local run of this repository. Rendered browser QA and live model calls are not covered by CI.',
    'film.notes3': 'No narration or subtitles: information is carried by on-screen text (Chinese, with English product labels), an original synthesized score, and sound design — no third-party music or samples.',
    'film.notes4': 'The film contains no links or QR codes. Its 80% handoff prompt is the default threshold; DSH compaction events can also recommend a handoff. Project Observer is an independent community plugin, not affiliated with or endorsed by DeepSeek.',
    'film.linkLimits': 'Compatibility & limits',
    'film.linkPrivacy': 'Privacy boundary',

    'why.kicker': 'Why Project Observer',
    'why.title': 'A long task deserves a memory that outlives one chat window.',
    'why.lede': 'When a conversation fills up, the next one usually starts by re-reading the repository. Project Observer keeps that understanding separate, current, and grounded in the files that actually exist.',
    'why.c1.title': 'A second context, not a bigger prompt',
    'why.c1.body': "The observer keeps its own memory and runs one auxiliary model request outside the main conversation. Its notes never consume the working agent's context window.",
    'why.c1.tag': 'Separate context',
    'why.c2.title': 'Every claim points to a real file',
    'why.c2.body': 'Key files, evidence for completed outcomes, and file references for what you will see next are validated against the scanned artifact index. Invented, absolute, traversal, and stale paths are dropped.',
    'why.c2.tag': 'Path grounding',
    'why.c3.title': 'Your conversation stays yours',
    'why.c3.body': 'Only workspace artifacts are observed. Prompts, chat history, tool transcripts, and attachments are never read or sent to the observer model.',
    'why.c3.tag': 'Artifact-only boundary',

    'how.kicker': 'How it works',
    'how.title': 'From workspace artifacts to a grounded handoff.',
    'how.lede': 'Four quiet steps run alongside your work. Nothing extra happens when the files have not changed.',
    'how.s1.title': 'Scan artifacts',
    'how.s1.body': 'Index text artifacts and skip hidden, credential-like, binary, and oversized files. Call the model only for a baseline or a real change.',
    'how.s2.title': 'Build an evidence-based picture',
    'how.s2.body': 'Capture the overall judgment, current stage, how far along the project is, how sure the observer is, already made outcomes, what you will see next, key files, and things to watch — with file references checked by the Host.',
    'how.s3.title': 'Watch context pressure',
    'how.s3.body': 'A pressure threshold (80% by default) or a DSH compaction event recommends a handoff. No pressure signal means no automatic injection.',
    'how.s4.title': 'Hand off the briefing',
    'how.s4.body': 'In an eligible new conversation, the snapshot joins the first step after your message. You can also inject it into the current conversation at any time.',

    'features.kicker': 'Inside the panel',
    'features.title': 'Useful, not noisy.',
    'features.lede': 'Everything on the panel answers one question: what does the next conversation need to know to keep moving?',
    'features.f1.title': 'Grounded references',
    'features.f1.body': 'When the model cites no valid key files, the scanner supplies representative ones, so the panel and handoff still point to real artifacts.',
    'features.f2.title': 'Change-triggered analysis',
    'features.f2.body': 'Periodic scans, turn-end debounce, and manual refresh. No model call when no artifact changed.',
    'features.f3.title': 'Opt-in per workspace',
    'features.f3.body': 'A one-time prompt for new workspaces, a sidebar guide entry for existing ones, and guards that avoid stealing focus or open tabs.',
    'features.f4.title': 'Manual control',
    'features.f4.body': 'Observe now, inject into the current conversation, correct a spot with Fix this (pick the spot, then describe the change), or continue in a new conversation whenever a handoff is recommended.',
    'features.f5.title': 'Durable local memory',
    'features.f5.body': 'Debounced atomic JSON with directory mode <code>0700</code> and file mode <code>0600</code>. Disabling keeps memory; deleting the state file clears it.',
    'features.f6.title': 'Bilingual by design',
    'features.f6.body': "Panel labels follow DSH's UI language; the observer narrative and Host messages switch between Chinese and English via the <code>language</code> config.",

    'privacy.kicker': 'Privacy boundary',
    'privacy.title': 'Strict by construction.',
    'privacy.lede': 'Project Observer is local-first and narrowly scoped. Here is the complete data story, without footnotes.',
    'privacy.readsLabel': 'Reads',
    'privacy.readsBody': 'Workspace artifact files only. Hidden paths, symlinks, lockfiles, excluded directories, and credential-like names are skipped.',
    'privacy.neverLabel': 'Never reads',
    'privacy.neverBody': 'User prompts, chat history, assistant replies, tool transcripts, attachments, or session logs.',
    'privacy.sentLabel': 'Sent to the model',
    'privacy.sentBody': 'The observer prompt, previous observer notes, and the artifact listing, change summary, and bounded excerpts for the selected route.',
    'privacy.storedLabel': 'Stored locally',
    'privacy.storedBody': 'Observer state at <code>$DSH_HOME/state/project-observer/state.json</code> (mode <code>0600</code>); no user message text and no file excerpts.',
    'privacy.networkLabel': 'Network requests',
    'privacy.networkBody': 'No telemetry, analytics, update checks, or direct network calls. The only outbound request is the DSH-configured model route.',
    'privacy.caveatTitle': 'One honest caveat',
    'privacy.caveat': 'Project Observer is not a secret scanner. Credential-looking names and directories are excluded, but sensitive content inside an ordinary text file can still be excerpted and sent to your configured model route. Keep secrets out of observed workspaces or use a secret manager.',
    'privacy.privacyLink': 'Read the privacy notes',
    'privacy.securityLink': 'Security policy',

    'install.kicker': 'Get started',
    'install.title': 'From clone to first handoff in a few minutes.',
    'install.lede': 'Project Observer ships as a DSH bundle from this repository. There is nothing to build and no runtime dependencies to install.',
    'install.step1.title': 'Add the plugin',
    'install.step1.body': 'In DSH, open Plugins → Add plugin and enter the repository URL, a release tarball path or URL, or the absolute path to a local checkout.',
    'install.step2.title': 'Enable it for a workspace',
    'install.step2.body': 'New workspaces get a one-time opt-in prompt. For existing workspaces, open the right sidebar and choose Project Observer.',
    'install.step3.title': 'Let it observe',
    'install.step3.body': 'The first scan establishes a baseline. Later scans call the model only when artifact files change; use Observe now whenever you want a fresh look.',
    'install.step4.title': 'Hand off when context fills',
    'install.step4.body': 'At 80% pressure or after compaction, open a new conversation in the workspace. The handoff snapshot arrives with the first message.',
    'install.requirements': 'Requirements: DeepSeek Harness 0.3.0-rc.2 or a compatible 0.3.x host. Node.js 24+ is only needed to run the test suite.',
    'install.terminalTitle': 'Local checkout',
    'install.releaseNote': 'Every tagged release attaches an installable tarball and a SHA-256 checksum.',
    'install.releaseLink': 'Browse releases',

    'config.kicker': 'Configuration',
    'config.title': 'Tune it to your workflow.',
    'config.lede': "Override the <code>project-observer</code> row in your profile's <code>cordis.patch.yml</code>. An override replaces the whole <code>config</code> block; omitted keys fall back to defaults.",
    'config.empty': 'empty',
    'config.i1': 'Observer narrative language: <code>zh</code> or <code>en</code>. Panel labels follow the DSH UI language.',
    'config.i2': 'Context-pressure ratio that recommends a handoff (0.1–0.99).',
    'config.i3': 'Attach the handoff automatically to the first message of an eligible new conversation; off means manual injection only.',
    'config.i4': 'Open the observer panel once for an enabled conversation, guarded for narrow screens and existing tabs.',
    'config.i5': 'Periodic artifact scan interval in milliseconds; the model is called only when files changed.',
    'config.i6': "Optional dedicated observer model route. Set both or leave both empty to follow DSH's default resolution.",
    'config.more': 'See the README for every key, range, and default.',

    'limits.kicker': 'Compatibility & limits',
    'limits.title': 'Honest about what is verified.',
    'limits.lede': 'Automated checks cover the Host engine, browser registration, local state, handoff gating, and path grounding. Real browser rendering and live model calls are verified in a connected DSH, not in CI.',
    'limits.c1.title': 'Verified baseline',
    'limits.c1.body': '<code>DSH 0.3.0-rc.2</code> (Desktop profile, macOS). <code>engines.dsh</code> accepts compatible <code>0.3.x</code> hosts; 0.4+ is not claimed.',
    'limits.c2.title': 'Automated in CI',
    'limits.c2.body': 'Node 24 runs static verification and unit tests for the Host, browser bundle, compatibility, and this site — no DSH desktop app, network, or model required.',
    'limits.c3.title': 'Known limitations',
    'limits.c3.body': 'File artifacts only — terminal output and chat are not observed. Progress, stage, and confidence are observer inferences, shown read-only and re-estimated after corrections. Very large repositories may be partially covered by scan and prompt budgets.',
    'limits.linkCompat': 'Compatibility details',
    'limits.linkReadme': 'Full README',
    'limits.linkChangelog': 'Changelog',
    'limits.linkReleases': 'Releases',

    'cta.title': 'Give your next conversation a running start.',
    'cta.body': 'Get Project Observer from GitHub and try it in your own DSH workspace.',
    'cta.primary': 'Install in DSH',
    'cta.secondary': 'View on GitHub',

    'footer.tagline': 'An independent community plugin for DeepSeek Harness. Not affiliated with or endorsed by DeepSeek.',
    'footer.product': 'Project',
    'footer.docs': 'Documentation',
    'footer.community': 'Community',
    'footer.readme': 'README',
    'footer.film': 'Product film',
    'footer.changelog': 'Changelog',
    'footer.releases': 'Releases',
    'footer.license': 'License',
    'footer.privacy': 'Privacy notes',
    'footer.security': 'Security',
    'footer.contributing': 'Contributing',
    'footer.compatibility': 'Compatibility',
    'footer.conduct': 'Code of conduct',
    'footer.repo': 'GitHub repository',
    'footer.issues': 'Issues',
    'footer.lang': 'Language',
    'footer.copyright': '© 2026 Project Observer contributors · MIT License',
    'footer.top': 'Back to top',

    'copy.label': 'Copy',
    'copy.done': 'Copied',
  },
  zh: {
    'meta.title': '项目观测者 — 把项目记忆放在上下文窗口之外',
    'meta.description': '一个独立的 DeepSeek Harness 插件：在独立上下文中观测项目文件产物，让每条判断都有文件依据，并把经过校验的交接简报带进下一段对话。',
    'a11y.skip': '跳到正文',
    'a11y.noscript': '切换语言需要启用 JavaScript；默认显示英文内容。',
    'brand.name': '项目观测者',
    'nav.aria': '主导航',
    'nav.why': '为什么',
    'nav.film': '影片',
    'nav.how': '工作方式',
    'nav.features': '功能',
    'nav.privacy': '隐私',
    'nav.install': '安装',
    'nav.configure': '配置',
    'nav.limits': '边界',
    'nav.github': 'GitHub',
    'nav.githubAria': '在 GitHub 上查看项目观测者',
    'lang.aria': '语言',

    'hero.eyebrow': '面向 DeepSeek Harness 的独立插件',
    'hero.title1': '把项目记忆，',
    'hero.title2': '放在上下文窗口之外。',
    'hero.lede': '项目观测者只读取项目文件产物，在独立上下文中维护有文件依据的进展判断，并在需要时把经过校验的交接简报交给你的下一段对话。',
    'hero.primary': '在 DSH 中安装',
    'hero.film': '观看产品影片',
    'hero.secondary': '阅读 README',
    'hero.trust': '不读取提示词、聊天记录或工具输出。',

    'mock.aria': '项目观测者右侧边栏面板示意图。当主对话上下文达到 84% 时，面板展示大概做到哪了、现在在哪个阶段、观测者有多确定、总体判断、已经做出来的、接下来会看到什么与可用的交接简报。',
    'mock.window': 'DeepSeek Harness — 项目工作区',
    'mock.chat': '主对话',
    'mock.context': '上下文压力',
    'mock.contextChip': '84%',
    'mock.handoffChip': '建议交接',
    'mock.panelTitle': '项目观测者',
    'mock.watching': '观测中',
    'mock.progress': '大概做到哪了',
    'mock.phase': '现在在哪个阶段 · 交接链路',
    'mock.understanding': '总体判断',
    'mock.u1': '观测引擎、状态存储与面板已就绪。',
    'mock.u2': '交接注入已实现；浏览器侧验证仍待完成。',
    'mock.next': '接下来会看到什么',
    'mock.nextStep': '在新对话中带着交接快照继续推进，并验证注入是否生效。',
    'mock.handoffTitle': '可以交接',
    'mock.handoffBody': '上下文 84% · 阈值 80%',
    'mock.chipA': '只读文件产物',
    'mock.chipB': '无遥测',

    'proof.1.title': '独立上下文',
    'proof.1.body': '观测记忆与辅助模型请求独立于主对话，不占用其 token 预算。',
    'proof.2.title': '有据可查',
    'proof.2.body': '关键文件、已做成果的依据与接下来会看到什么的文件引用都会对照扫描索引校验。',
    'proof.3.title': '只读产物',
    'proof.3.body': '不读取提示词、聊天记录、工具调用记录或附件。',
    'proof.4.title': '本地优先',
    'proof.4.body': '记忆保存在 <code>$DSH_HOME/state/project-observer/state.json</code>（权限 <code>0600</code>）。',

    'film.kicker': '产品影片 · 56 秒',
    'film.title': '上下文会结束，项目不会。',
    'film.lede': '一支无旁白的 56 秒影片：从上下文写满、新对话失忆，到观测面板与交接快照，再到工程底牌与边界说明。',
    'film.videoAria': '项目观测者产品影片，56 秒，无旁白；画面文字为中文并含英文产品标识；界面画面为动效示意，演示数据为虚构示例。',
    'film.chipNarration': '无旁白',
    'film.chipScore': '原创配乐与音效',
    'film.download': '下载 1080p MP4 · 约 39 MB',
    'film.fallback': '你的浏览器无法播放 MP4 视频。<a href="assets/project-observer-1.0.1-film-1080p.mp4">下载 1080p 影片</a>。',
    'film.notesTitle': '哪些是真实数据，哪些是界面示意',
    'film.notes1': '界面画面是按真实面板布局重绘的动效示意，不是 DSH 真实录屏。演示工作区（画面中显示为<code>项目工作区</code>）、大概做到哪了（62%）、上下文压力（84%）与示例数值均为虚构示例；字段名与操作取自真实插件的界面与文档。进度、阶段与把握等指标属于模型推断；文件引用会对照扫描索引校验。',
    'film.notes2': '工程徽章——27/27 项测试、0 运行时 npm 依赖、MIT 与 DSH 0.3.0-rc.2——来自本仓库的本地实跑。真实浏览器渲染与真实模型调用不在 CI 覆盖范围内。',
    'film.notes3': '无旁白、无字幕：信息由画面文字（中文，含英文产品标识）、原创合成配乐与音效承担；未使用第三方音乐或采样。',
    'film.notes4': '片中不含任何链接或二维码；80% 交接提醒为默认阈值，DSH 压缩事件同样可能触发交接建议。项目观测者是独立社区插件，与 DeepSeek 官方无隶属或背书关系。',
    'film.linkLimits': '兼容性与边界',
    'film.linkPrivacy': '隐私边界',

    'why.kicker': '为什么需要它',
    'why.title': '长任务，值得一份跨对话的记忆。',
    'why.lede': '当一段对话被填满，下一段往往从重新阅读仓库开始。项目观测者把这份理解独立保存、持续更新，并始终落在真实存在的文件上。',
    'why.c1.title': '独立上下文，而不是更长的提示词',
    'why.c1.body': '观测者维护自己的记忆，并在主对话之外发起一次辅助模型请求。它的记录不会占用工作 Agent 的上下文窗口。',
    'why.c1.tag': '独立上下文',
    'why.c2.title': '每条判断都指向真实文件',
    'why.c2.body': '关键文件、已做成果的依据和接下来会看到什么的文件引用都会与扫描到的文件索引核对；编造、绝对路径、目录穿越或已失效的路径会被丢弃。',
    'why.c2.tag': '路径校验',
    'why.c3.title': '你的对话始终属于你',
    'why.c3.body': '只观测工作区文件产物。提示词、聊天记录、工具调用记录与附件不会被读取，也不会发送给观测模型。',
    'why.c3.tag': '产物边界',

    'how.kicker': '工作方式',
    'how.title': '从工作区产物，到有依据的交接。',
    'how.lede': '四个安静运行的步骤与你的工作并行；文件没有变化时，不会产生额外调用。',
    'how.s1.title': '扫描文件产物',
    'how.s1.body': '为文本产物建立索引，跳过隐藏文件、疑似凭据、二进制与超大文件；仅在首次建立基线或检测到真实变化时调用模型。',
    'how.s2.title': '形成有依据的判断',
    'how.s2.body': '记录总体判断、当前阶段、大概做到哪了、观测者有多确定、已经做出来的、接下来会看到什么、关键文件与还需要留意的事项，并由 Host 校验所有文件引用。',
    'how.s3.title': '监测上下文压力',
    'how.s3.body': '上下文压力达到阈值（默认 80%）或 DSH 发生压缩时，才会建议交接；没有压力信号就不会自动注入。',
    'how.s4.title': '交接经过校验的简报',
    'how.s4.body': '在符合条件的新对话中，快照会附加到首条消息后的第一步；你也可以随时把它注入当前对话。',

    'features.kicker': '面板之中',
    'features.title': '有用，但不打扰。',
    'features.lede': '面板上的每一条信息都服务于同一个问题：下一段对话需要知道什么，才能立刻继续推进？',
    'features.f1.title': '可核对的引用',
    'features.f1.body': '模型没有给出有效关键文件时，会由扫描器提供代表性文件，确保面板与交接仍然指向真实产物。',
    'features.f2.title': '按变化触发分析',
    'features.f2.body': '定时扫描、轮次结束防抖与手动刷新；没有文件变化时，不调用模型。',
    'features.f3.title': '按工作区选择开启',
    'features.f3.body': '新工作区一次性确认弹窗；已有工作区可从右侧边栏引导入口开启；不会抢占焦点或已有标签页。',
    'features.f4.title': '手动掌控',
    'features.f4.body': '可立即观测、注入当前对话、用「改这里」点选内容后纠正判断，或在建议交接时新开对话继续推进。',
    'features.f5.title': '持久化本地记忆',
    'features.f5.body': '防抖原子写入 JSON，目录权限 <code>0700</code>、文件权限 <code>0600</code>；关闭观测会保留记忆，删除状态文件即彻底清除。',
    'features.f6.title': '原生双语',
    'features.f6.body': '面板标签跟随 DSH 界面语言；观测叙述与 Host 消息通过 <code>language</code> 配置切换中文或英文。',

    'privacy.kicker': '隐私边界',
    'privacy.title': '从设计上保持克制。',
    'privacy.lede': '项目观测者坚持本地优先、最小范围读取。以下是完整的数据流向，没有隐藏条款。',
    'privacy.readsLabel': '读取',
    'privacy.readsBody': '仅读取工作区文件产物。隐藏路径、符号链接、lockfile、排除目录与疑似凭据名称都会被跳过。',
    'privacy.neverLabel': '绝不读取',
    'privacy.neverBody': '用户提示词、聊天记录、助手回复、工具调用记录、附件或会话日志。',
    'privacy.sentLabel': '发送给模型',
    'privacy.sentBody': '观测提示词、此前的观测记录，以及发往所选模型路由的文件清单、变更摘要与限定长度的文本节选。',
    'privacy.storedLabel': '本地保存',
    'privacy.storedBody': '观测状态保存在 <code>$DSH_HOME/state/project-observer/state.json</code>（权限 <code>0600</code>）；不保存用户消息原文，也不保存文件节选。',
    'privacy.networkLabel': '网络请求',
    'privacy.networkBody': '无遥测、分析、更新检查或直接网络请求。唯一的外发请求是 DSH 所配置的模型路由。',
    'privacy.caveatTitle': '需要如实说明的一点',
    'privacy.caveat': '项目观测者不是秘密扫描器。名称或目录看起来像凭据的文件会被排除，但普通文本文件中的敏感内容仍可能被摘录并发送到你配置的模型路由。请勿把密钥放在被观测的工作区中，或改用密钥管理服务。',
    'privacy.privacyLink': '阅读完整隐私说明',
    'privacy.securityLink': '安全策略',

    'install.kicker': '开始使用',
    'install.title': '几分钟内，从获取代码到第一次交接。',
    'install.lede': '项目观测者以 DSH 插件 bundle 的形式从本仓库分发：无需构建，也没有需要安装的运行时依赖。',
    'install.step1.title': '添加插件',
    'install.step1.body': '在 DSH 中打开 插件 → 添加插件，填入本仓库地址、发布包路径或 URL，或本地检出目录的绝对路径。',
    'install.step2.title': '为工作区开启',
    'install.step2.body': '新建工作区会收到一次性开启提示；已有工作区可从右侧边栏的“项目观测者”入口开启。',
    'install.step3.title': '让它持续观测',
    'install.step3.body': '首次扫描建立基线；之后仅在文件产物变化时调用模型。需要立即更新时，点击“立即观测”。',
    'install.step4.title': '上下文将满时交接',
    'install.step4.body': '压力达到 80% 或发生压缩后，在同一工作区新开对话；交接快照会随首条消息带入。',
    'install.requirements': '环境要求：DeepSeek Harness 0.3.0-rc.2 或兼容的 0.3.x 主机；仅在运行测试套件时需要 Node.js 24+。',
    'install.terminalTitle': '本地检出并校验',
    'install.releaseNote': '每个带标签的发布都会附带可安装的压缩包与 SHA-256 校验文件。',
    'install.releaseLink': '查看发布',

    'config.kicker': '配置',
    'config.title': '按你的工作方式调优。',
    'config.lede': '在 profile 的 <code>cordis.patch.yml</code> 中按行 id <code>project-observer</code> 覆盖 <code>config</code>。覆盖会替换整块 config，未写字段使用默认值。',
    'config.empty': '空',
    'config.i1': '观测叙述语言：<code>zh</code> 或 <code>en</code>；面板标签跟随 DSH 界面语言。',
    'config.i2': '触发交接建议的上下文压力比例（0.1–0.99）。',
    'config.i3': '在符合条件的新对话首条消息中自动带入交接；关闭后仅手动注入。',
    'config.i4': '为已开启的会话自动打开一次观测面板；窄屏或已有其他标签页时不会抢占。',
    'config.i5': '定时扫描间隔（毫秒）；仅在文件变化时调用模型。',
    'config.i6': '可选的观测者专用模型路由；需成对设置，或同时留空以遵循 DSH 的默认解析顺序。',
    'config.more': '完整字段、取值范围与默认值见 README。',

    'limits.kicker': '兼容性与边界',
    'limits.title': '如实说明验证范围。',
    'limits.lede': '自动化检查覆盖 Host 引擎、浏览器注册、本地状态、交接门控与路径校验；真实浏览器渲染与真实模型调用在连接的 DSH 中验证，不在 CI 中执行。',
    'limits.c1.title': '已验证基线',
    'limits.c1.body': '<code>DSH 0.3.0-rc.2</code>（Desktop profile，macOS）。<code>engines.dsh</code> 接受兼容的 <code>0.3.x</code> 主机；未声明支持 0.4+。',
    'limits.c2.title': 'CI 自动化',
    'limits.c2.body': 'Node 24 运行静态校验与单元测试，覆盖 Host、浏览器 bundle、兼容性与本网站——不需要 DSH 桌面应用、网络或模型。',
    'limits.c3.title': '已知限制',
    'limits.c3.body': '只观测文件产物——终端输出与聊天不会被观测；大概做到哪了、现在在哪个阶段与观测者有多确定属于观测者推断（面板只读，并会在你改正总体判断或成果后自动重新推算）；超大仓库可能受扫描与提示词预算影响而只被部分覆盖。',
    'limits.linkCompat': '兼容性详情',
    'limits.linkReadme': '完整 README',
    'limits.linkChangelog': '更新日志',
    'limits.linkReleases': '发布记录',

    'cta.title': '让下一段对话，从更好的起点开始。',
    'cta.body': '从 GitHub 获取项目观测者，在你自己的 DSH 工作区里试用。',
    'cta.primary': '在 DSH 中安装',
    'cta.secondary': '在 GitHub 查看',

    'footer.tagline': '面向 DeepSeek Harness 的独立社区插件，与 DeepSeek 官方无隶属或背书关系。',
    'footer.product': '项目',
    'footer.docs': '文档',
    'footer.community': '社区',
    'footer.readme': 'README',
    'footer.film': '产品影片',
    'footer.changelog': '更新日志',
    'footer.releases': '发布',
    'footer.license': '许可证',
    'footer.privacy': '隐私说明',
    'footer.security': '安全策略',
    'footer.contributing': '参与贡献',
    'footer.compatibility': '兼容性',
    'footer.conduct': '行为准则',
    'footer.repo': 'GitHub 仓库',
    'footer.issues': '问题反馈',
    'footer.lang': '语言',
    'footer.copyright': '© 2026 项目观测者贡献者 · MIT 许可证',
    'footer.top': '回到顶部',

    'copy.label': '复制',
    'copy.done': '已复制',
  },
};

/** Pick the initial language: ?lang= > saved choice > browser preference > English. */
export function detectLanguage({ search = '', stored = null, browserLanguages = [] } = {}) {
  const normalize = (value) => {
    if (typeof value !== 'string') return null;
    const lower = value.trim().toLowerCase();
    if (lower === 'zh' || lower.startsWith('zh-')) return 'zh';
    if (lower === 'en' || lower.startsWith('en-')) return 'en';
    return null;
  };
  try {
    const query = new URLSearchParams(search).get('lang');
    const fromQuery = normalize(query);
    if (fromQuery) return fromQuery;
  } catch {
    // Ignore malformed query strings and fall through.
  }
  const fromStorage = normalize(stored);
  if (fromStorage) return fromStorage;
  for (const entry of Array.isArray(browserLanguages) ? browserLanguages : [browserLanguages]) {
    const fromBrowser = normalize(entry);
    if (fromBrowser) return fromBrowser;
  }
  return 'en';
}

function currentDocumentLanguage() {
  return document.documentElement.dataset.lang === 'zh' ? 'zh' : 'en';
}

export function applyLanguage(lang, { persist = true, updateUrl = false } = {}) {
  const next = LANGUAGES.includes(lang) ? lang : 'en';
  const messages = MESSAGES[next];
  const root = document.documentElement;
  root.dataset.lang = next;
  root.lang = next === 'zh' ? 'zh-CN' : 'en';

  for (const element of document.querySelectorAll('[data-i18n]')) {
    const key = element.getAttribute('data-i18n');
    if (Object.hasOwn(messages, key)) element.textContent = messages[key];
  }
  for (const element of document.querySelectorAll('[data-i18n-html]')) {
    const key = element.getAttribute('data-i18n-html');
    if (Object.hasOwn(messages, key)) element.innerHTML = messages[key];
  }
  for (const element of document.querySelectorAll('[data-i18n-aria-label]')) {
    const key = element.getAttribute('data-i18n-aria-label');
    if (Object.hasOwn(messages, key)) element.setAttribute('aria-label', messages[key]);
  }
  for (const link of document.querySelectorAll('[data-href-en][data-href-zh]')) {
    link.setAttribute('href', link.getAttribute(`data-href-${next}`));
  }
  for (const button of document.querySelectorAll('[data-set-lang]')) {
    button.setAttribute('aria-pressed', String(button.getAttribute('data-set-lang') === next));
  }
  for (const button of document.querySelectorAll('[data-copy-target]')) {
    resetCopyButton(button, messages);
  }

  document.title = messages['meta.title'];
  setMetaContent('meta-description', messages['meta.description']);
  setMetaContent('og-title', messages['meta.title']);
  setMetaContent('og-description', messages['meta.description']);
  setMetaContent('og-locale', next === 'zh' ? 'zh_CN' : 'en_US');
  setMetaContent('twitter-title', messages['meta.title']);
  setMetaContent('twitter-description', messages['meta.description']);

  if (persist) {
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* storage can be unavailable */ }
  }
  if (updateUrl) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('lang', next);
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    } catch { /* ignore history failures */ }
  }
  return next;
}

function setMetaContent(id, value) {
  const element = document.getElementById(id);
  if (element) element.setAttribute('content', value);
}

function resetCopyButton(button, messages) {
  const label = button.querySelector('[data-copy-label]');
  if (label) label.textContent = messages['copy.label'];
  button.classList.remove('is-copied');
  if (button._copyTimer) {
    window.clearTimeout(button._copyTimer);
    button._copyTimer = undefined;
  }
}

async function copyFromTarget(button, lang) {
  const target = document.getElementById(button.getAttribute('data-copy-target'));
  if (!target) return;
  const text = target.textContent.trim();
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    try {
      const range = document.createRange();
      range.selectNodeContents(target);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      copied = document.execCommand('copy');
      selection.removeAllRanges();
    } catch {
      copied = false;
    }
  }
  const messages = MESSAGES[lang];
  const label = button.querySelector('[data-copy-label]');
  const status = document.getElementById('copy-status');
  if (copied) {
    if (label) label.textContent = messages['copy.done'];
    button.classList.add('is-copied');
    if (status) status.textContent = messages['copy.done'];
    window.clearTimeout(button._copyTimer);
    button._copyTimer = window.setTimeout(() => {
      if (label) label.textContent = MESSAGES[currentDocumentLanguage()]['copy.label'];
      button.classList.remove('is-copied');
      if (status) status.textContent = '';
    }, 1800);
  }
}

function init() {
  let stored = null;
  try { stored = window.localStorage.getItem(STORAGE_KEY); } catch { /* storage can be unavailable */ }
  const initial = detectLanguage({
    search: window.location.search,
    stored,
    browserLanguages: navigator.languages || [navigator.language],
  });
  applyLanguage(initial, { persist: false, updateUrl: false });

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const languageButton = target.closest('[data-set-lang]');
    if (languageButton) {
      applyLanguage(languageButton.getAttribute('data-set-lang'), { persist: true, updateUrl: true });
      return;
    }
    const copyButton = target.closest('[data-copy-target]');
    if (copyButton) void copyFromTarget(copyButton, currentDocumentLanguage());
  });
}

if (typeof document !== 'undefined') init();
