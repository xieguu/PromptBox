# PromptBox

**此联合发行包可直接打开已构建的界面和归档 API。** Windows 安装 Python 3.10+ 后双击 `Start-Archive.cmd`，浏览器打开 `http://127.0.0.1:8765/`，点「API 归档库」。[中文快速上手与存储边界](QUICKSTART.zh-CN.md)。原 5173 本地离线库仍保留，两个端口的 IndexedDB 不相通。

极简本地提示词管理器。React + TypeScript + 普通 CSS，使用 `idb` 管理 IndexedDB，图标复用 Lucide。无需账号、远程接口或数据库服务，资源全部随项目提供。

界面采用奶白与浅紫配色，搭配小猫手账标识、紧凑工具栏和三列提示词卡片。主界面、编辑窗口及独立插件使用统一的浅色样式；标识为本地 SVG，无远程图片或字体依赖。

可选插件已分为 [接口工具](public/plugins/interface-tools/README.md)（获取模型、测试三种协议、手动保留配置）和 [AI 处理](public/plugins/ai-assistant/README.md)（调用模型处理提示词）。两个插件分别加载，可独立停用，共用接口配置；原有配置自动沿用。停用时移除 `index.html` 中对应的 script，提示词库仍可完全离线使用。

支持命名保存多套接口配置、另存为、重命名、确认删除和手动切换。每套配置可单独设置最大输出 tokens 和密钥记忆选项；旧单配置会作为「默认配置」沿用。

![PromptBox 图片效果展示](docs/screenshots/media-desktop.png)

## 启动

### 方式一：一体化启动（推荐，含界面 + API 归档库）

环境：Windows 10/11（或 macOS/Linux），Python 3.10+。若为首次从源码克隆，需先执行一次 `npm ci && npm run build` 生成 `dist/`。

- Windows：直接双击 `Start-Archive.cmd`（或在命令行执行 `cmd /c Start-Archive.cmd`）
- macOS / Linux：`python3 run_archive.py`（无桌面环境可加 `--no-browser`）

启动后浏览器打开 **http://127.0.0.1:8765/**，点击顶部「**API 归档库**」，粘贴终端输出的本次会话令牌（Local session token）即可连接。如需固定令牌，可提前设置环境变量 `UPLOAD_TOKEN`。

### 方式二：仅前端本地开发 / 离线库（5173 端口）

环境：Windows 10/11，Node.js 24 LTS，近期版本的 Edge 或 Chrome。

在项目目录运行：

```powershell
npm ci
npm run dev
```

打开 **http://127.0.0.1:5173/**。也可双击 `Start-PromptBox.cmd`：首次安装依赖，构建后自动打开本地页面。关闭命令窗口或按 Ctrl+C 停止服务。

> 注意：`8765` 与 `5173` 属于不同端口，浏览器的 IndexedDB 本地提示词库彼此独立；首页的浏览器卡片与「API 归档库」的本地 SQLite/文件仓库也是分开存储的。详细说明见 [QUICKSTART.zh-CN.md](QUICKSTART.zh-CN.md)。

构建并运行生产版本：

```powershell
npm run build
npm start
```

开发与生产预览固定使用同一地址、同一端口，避免因地址改变而打开另一份本地提示词库。端口被占用时会明确报错；先停止旧进程再启动。`dist/` 是完整静态产物，应通过 HTTP 服务运行，不能直接双击其中的 HTML。首次安装依赖需要网络；安装后运行和使用不需要外网。

这是本地网页应用，具有桌面管理器布局，未封装 EXE。可将浏览器快捷方式的目标追加 `--app=http://127.0.0.1:5173/`，以独立窗口打开；本地服务仍需保持运行。

## 使用

- **新建与编辑**：弹窗填写标题、正文、分类、标签和备注。正文不经过整理器，保存完整原文。标签支持中文或英文逗号分隔。关闭未保存的编辑会确认。
- **生成效果**：在新建或编辑窗口的「生成效果」中添加已有的图片、视频，每条最多 8 个文件、单个不超过 25 MB。支持 JPEG、PNG、WebP、GIF、AVIF、MP4、WebM、Ogg；视频能否播放取决于浏览器支持的编码。卡片在正文旁显示预览，点击后与完整提示词并排查看，可切换文件、放大图片、播放视频或下载原文件。附件保存到本地，取消编辑不会提交增删；复制一份会独立复制效果文件。此功能不调用图片或视频生成接口。
- **复制与使用记录**：复制完整正文，成功后更新使用次数与最近使用时间。拒绝剪贴板权限时显示手动复制窗口，不虚增次数。
- **卡片操作**：复制、查看、编辑；右侧三个图标依次为复制一份、归档/取消归档、删除。悬停可查看说明。右上星标切换收藏。删除必须确认。
- **筛选**：全部、收藏、最近使用、已归档；全文搜索覆盖标题、正文、分类、标签。多个空格分隔的关键词取交集。按 `/` 聚焦搜索。默认按修改时间排列，最近使用视图按实际复制时间排列。
- **分类**：可新增、重命名。删除时必须选择接收分类，分类内包括已归档的提示词一起迁移，至少保留一个分类。
- **整理器**：清理普通文本的多余空白、Markdown 标题与重复标点，可合并段落。左右对比、手动修改、复制或转入新建弹窗。仅在点击「整理文本」时处理。
- **长文本与大列表**：卡片显示四行预览、长标题截断；详情支持全文滚动与复制。列表每页 12 条，搜索覆盖全部记录。

## 数据与备份

数据库名称 `promptbox`，版本 `2`，对象仓库为 `prompts`、`categories`、`meta`、`media`。旧版本自动升级并保留数据。媒体原文件以 Blob 独立存储，列表只读取当前卡片的首个预览；提示词与附件的保存、删除、复制和整批导入使用原子事务，提交后才报告成功。首次启动包含 5 个分类、9 条示例；删除全部记录后刷新也不会重新插入示例。

数据属于当前浏览器、当前访问地址（包括端口）。`localhost` 与 `127.0.0.1` 是不同地址；隐私窗口、其他浏览器也使用独立存储。请固定使用上述地址。清除网站数据会清除本地库，定期导出 JSON 可保存可迁移副本。

**导出**包含完整提示词库（含归档），不受搜索或筛选影响，包含正文、分类、标签、备注、收藏、时间、使用次数、示例标识及所有效果文件。JSON v2 的 `media` 数组以 Base64 保存原文件，`prompts[].media` 保存对应元数据；导入后恢复原始文件字节。Base64 约增加三分之一体积，导入与导出会在内存中处理完整 JSON。

**导入**先校验格式与字段，展示重复数量，并要求选择处理方式：

| 方式 | 行为 |
| --- | --- |
| 跳过重复（默认） | 保留现有版本，只新增未重复记录 |
| 保留两份 | 重复记录使用新 ID，标题添加「导入副本」 |
| 覆盖重复 | 使用备份替换对应记录；存在重复时必须勾选确认 |

ID 相同或标题和正文均相同视为重复。同名分类合并，分类 ID 冲突时重新映射。其他现有记录不受影响。附件随对应记录一起跳过、复制或替换。导入只接受本项目的完整备份结构，兼容不含附件的旧版 v1 JSON；格式、附件引用或文件数据损坏时拒绝整批导入并显示原因。原有 50 MB 导入限制已移除，以支持包含视频的备份。

**恢复默认示例**只补充缺失的示例；不会清空用户记录，不会覆盖已经编辑的示例。

备份格式：

```json
{
  "format": "promptbox",
  "version": 2,
  "exportedAt": "2026-10-23T12:00:00.000Z",
  "categories": [{ "id": "cat-image", "name": "图像生成", "color": "#a78bfa" }],
  "prompts": [{
    "id": "unique-id",
    "title": "电影感人像",
    "content": "(soft lighting:1.2), {{subject}} --ar 3:4",
    "categoryId": "cat-image",
    "tags": ["写实", "电影感"],
    "notes": "",
    "favorite": false,
    "archived": false,
    "createdAt": "2026-10-23T12:00:00.000Z",
    "updatedAt": "2026-10-23T12:00:00.000Z",
    "lastUsedAt": null,
    "useCount": 0
  }],
  "media": []
}
```

整理器采用保守规则，不调用模型、不进行语义重写。权重、嵌套括号、变量、模型标签、参数、网址、JSON、公式、代码块和行内代码作为受保护片段保留。中文无标点段落合并时可能插入句号，英文段落之间保留空格；最终结果可手动调整。普通编辑和复制不会调用整理器。

## API 归档库与网关

网关 0.6 联合优化版在原有本地提示词库的基础上，新增了同源的 **API 归档库** 与 **本地网关服务**（默认仅监听 `127.0.0.1:8765`）：

- **归档工作台**：通过首页顶部「API 归档库」（`/archive/index.html`）进入，可浏览、筛选与查看已归档的原文记录与任务状态。
- **OpenAI 兼容接口**：Base URL 为 `http://127.0.0.1:8765/api/v1`，Model 为 `promptbox-ai`，支持以 `-w` 指令直接写入提示词或文本片段并自动编号归档。
- **文件直传接口**：支持 `POST /api/v1/files/upload` 上传本地文件，并通过 `GET /api/v1/jobs/{job_id}` 查询处理进度。
- **本地存储与可选挂载**：默认保存在 `gateway/data/`（可通过 `ARCHIVE_DIR` 自定义），并支持按需配置 CloudPaste 挂载模式。

![归档工作台展示](docs/screenshots/archive-workbench.png)

更多接口与配置说明请查阅 [QUICKSTART.zh-CN.md](QUICKSTART.zh-CN.md) 与 [gateway/API.md](gateway/API.md)。

## 验证

```powershell
npm test
node --test tests/archive-view.node.mjs
npm run build
python -m unittest discover -s gateway -v
python scripts/test_release.py
npm run test:e2e
```

- Vitest：真实存储接口配合 `fake-indexeddb` 验证原文往返、并发计数、事务迁移、备份格式与重复策略、示例安全恢复；整理器用例覆盖中文标点与模型语法。
- Playwright：使用本机 Microsoft Edge，独立临时上下文，不改动日常浏览器数据；覆盖真实页面交互、刷新持久化和异常场景。其他平台可在 `playwright.config.ts` 调整 `channel`。
- `node scripts/capture.mjs`：需先启动本地服务，生成桌面、编辑弹窗和窄屏截图，并检查页面/控制台错误及横向溢出。
- `node scripts/capture-media.mjs`：在独立临时浏览器中通过真实编辑界面添加本地绘制的测试图片，生成效果展示截图，并检查原尺寸查看和窄屏布局；不向日常浏览器的提示词库写入样例。

## 目录

```text
src/
  App.tsx                 页面状态、筛选、操作与弹窗组合
  components/             卡片、导航、对话框
  data/                   IndexedDB、备份验证、示例数据
  lib/organizer.ts         保守文本整理器
  types.ts                数据结构
  styles.css              响应式浅紫界面
  media.css               图片、视频展示样式
public/
  archive/                API 归档库前端页面与逻辑
  plugins/                独立接口工具与 AI 处理插件
gateway/                  Python 归档网关、OpenAI 兼容接口、测试与示例
tests/                    存储、文本整理与归档视图测试
e2e/                      浏览器端到端测试
docs/screenshots/         实际运行截图
run_archive.py            一体化本地服务启动脚本（8765）
Start-Archive.cmd         Windows 一键启动脚本（界面 + 归档 API）
Start-PromptBox.cmd       Windows 一键启动脚本（5173 离线库）
QUICKSTART.zh-CN.md       中文快速上手与存储边界说明
THIRD_PARTY/              第三方运行时许可文件
```

技术参考：[Vite 官方文档](https://vite.dev/guide/)、[idb 官方仓库](https://github.com/jakearchibald/idb)。
