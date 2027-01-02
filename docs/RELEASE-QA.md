# 网关 0.7 / 正确界面重新打包

默认页面采用此前确认的 PromptBox 2.0 三栏 UI，网关持久化和 CloudPaste 对接保留上次的 0.6 代码。旧 React/IndexedDB 入口为 classic.html。

新增本地 Chromium 实际入口检查：打开优化 UI → API 归档库 → 读取合成 Markdown → 提交安全合成文本 → 生成新编号 → 点击查看完整原文；全部通过。此浏览器测试使用隔离目录、关闭外部模型和 TG，分类待复核与外部跳过都明确显示。鉴权仍以默认开启为准，实际 HTTP 回归验证匿名 401、授权按编号和 ID 原文保真、重复提交新 ID。未测试线上服务或真实 Windows。

以下为 0.6 原版构建、测试与联合验收（保留记录，不把旧测试冒充新 UI 的完整回归）。

---

# 联合优化版验收

本次以 Git 提交 `f6239a5` 的完整 React 工程与已交付的 0.5 归档网关为基础。只在独立工作副本改动，不覆盖原仓库，不读取真实数据库，也没有部署线上服务。原项目的 `docs/VERIFICATION.md` 是历史结果，不能代替这一轮。

| 范围 | 证据 |
|---|---|
| 源码构建 | 从锁文件安装；TypeScript + Vite 生产构建通过。Vite 关于两个经典插件脚本不内联的提示为预期：脚本随 dist/plugins 原样分发。 |
| 前端单元 | Vitest 218 项通过；另有新归档视图模型 Node 测试 3 项通过。 |
| 发布入口 | 从不含私有变量的临时目录启动 `run_archive.py`，匿名能看到首页、未认证读库返回 401；按 `-w` 写入、按任务取状态，以两种 ID 读回原始中文和 CRLF，重复提交取新 ID。 |
| 网关 | 七个离线测试文件分别执行通过：API、读原文、双模式、GitHub 分流、挂载校验、编号并发/重启、OpenAI 兼容。上游响应为本机模拟，不是线上模型/Telegram 调用。 |
| 真实 UI 归档路径 | 另外用实际 Chromium、生产构建、真实本地 SQLite 和 Python HTTP 服务走过「提交 -w → 首页 → 密钥连接 → 选中编号 → 原文字节 → 断开」；样例截图随包。 |
| CloudPaste 协议 | 约定区分话题分享与挂载存储；挂载 write→read 比对字节才报告成功。网关离线验证了同号已存在、内容不一致时返回部分成功。另用两个项目的实际应用代码联测：同一 Markdown 两次 -w 得到两个不同的连续编号；通过真实 CloudPaste Hono 路由和 SQLite 列出文件、读回原始字节。仅最外层 Telegram 被内存实现替代。复跑脚本在配套 CloudPaste 包：从 backend 运行 `node --import tsx --test ../scripts/qa/check-peer.mjs`。 |
| 完整浏览器回归 | 开发服务器 37/39，两个脚本移除场景仅因为 Chromium 拒绝 Vite 热更新 WebSocket 产生控制台错误；改在实际生产预览服务器针对这两项复测，2/2 通过。不是生产服务器全量重跑。 |

环境：云端 Linux，Node 24.24、Python 3.12、Chromium 158（本地无头）。不把本轮结果当作真实 Windows/Edge、手机、个人外部模型或线上云盘的认证。Windows 启动脚本未在真实 Windows 上双击实测。多实例共用挂载目录、跨库冲突合并、线上部署限流/队列等没有在本轮解决，请按使用指南边界配置。

## 本次实际使用的 Skill

- [Matt TDD](https://github.com/mattpocock/skills/blob/558baad/skills/engineering/tdd/SKILL.md)：围绕公开 HTTP/启动入口，先写失败回归，再实现启动器；用合成数据验证行为而非只查看源码。
- Software Engineering / Review Agent：分离修改、独立验收，检查发布树和各数据源边界。
- Library：检查压缩包文件清单、CRC、解包运行，再保存并交付源码包。
