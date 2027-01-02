# 0.7 正确界面重新打包说明

- 双击 `Start-Archive.cmd`（或 `Start-PromptBox.cmd`），需要 Python 3.10+。默认首页是已确认的 PromptBox 2.0 单行列表、右侧 AI 预览工作台，不需要安装 npm。
- 左侧「本地提示词库」保留之前优化界面的本地编辑功能及示例；「API 归档库」在同一三栏界面读取实际网关，输入启动终端提供的密钥，直接提交文本或上传文件。点击记录自动读取正文、显示分类和独立处理状态；外部存储未启用、分类待复核时不会伪造成功。
- 左侧「原版词库 (IndexedDB)」打开 `/classic.html`，保留原仓库的 IndexedDB 数据功能；没有自动迁移或覆盖原先数据。实际用户文件、密钥和测试数据库均未打包。
- 从源码重新构建：`npm ci && npm run build`（Node.js 与本项目锁文件兼容）。此命令先编译原版，再用 `scripts/assemble_approved_ui.mjs` 将确认界面作为默认首页。API 归档通过 Python 同源启动器工作，不是静态 Vite preview。
- 网关仍默认仅监听 127.0.0.1，并启用鉴权。AI 与 CloudPaste 可选配置请看下文，默认关闭；浏览器的本地接口设置独立于网关。

---

# PromptBox 联合优化版：从打开到看到原文

## 1. 打开

1. 把整个 ZIP **解压到可写目录**。包内已有构建后的 `dist/`，仅运行不需要 npm、Node 或重新打包。需要 Python 3.10+；没有 Python 的机器不是免安装版本。
2. Windows 双击 **Start-Archive.cmd**；macOS/Linux 在项目目录执行 `python3 run_archive.py`。在没有桌面的服务器使用 `--no-browser`，复制终端显示的地址在**同一台机器**打开。默认是 `http://127.0.0.1:8765/`。
3. 在首页点 **API 归档库**，把终端产生的本次会话令牌粘入连接框。程序不会把它放在 URL，也不会在浏览器持久保存。关闭终端停止服务；重新启动可能产生新令牌，但原件不会丢。要固定令牌，可预设环境变量 `UPLOAD_TOKEN`。
4. 本机历史浏览器库在它原来的浏览器和端口。要看旧的本地卡片，继续打开原来的 `127.0.0.1:5173`；需要时用原界面导出/导入备份，不要删除旧库。**首页的浏览器卡片不是 API 上传清单**。

![归档工作台：本地合成测试记录](docs/screenshots/archive-workbench.png)

## 2. 写入、查看、分辨结果

设置 OpenAI 兼容客户端的 Base URL 为 `http://127.0.0.1:8765/api/v1`，Model 为 `promptbox-ai`，Key 为该服务的令牌。向它发送下面的两行。第二行原样入库，不会作为命令执行：

```text
-w
给编辑使用的角色提示词：请用简洁的语言校对一段文字。
```

若要直接上传磁盘文件，在另一窗口运行这条 **Windows PowerShell** 示例。将令牌仅保存在当前会话，文件路径换成自己的：

```powershell
$env:UPLOAD_TOKEN = Read-Host "粘贴本次本地网关令牌"
curl.exe --fail-with-body -H "Authorization: Bearer $env:UPLOAD_TOKEN" -F "file=@.\example.md" http://127.0.0.1:8765/api/v1/files/upload
```

回执里的 `job_id` 是任务 ID；用同一请求头读 `GET /api/v1/jobs/{job_id}` 可查进度。回到「API 归档库」点刷新，选中条目读原文。没有配置外部服务也可以本地存储；本地规则不等于真实模型分类，没有图片凭据就不会出现真实效果图。普通聊天转发另外需要文字模型凭据。Python 进程只监听回环地址；别把它直接暴露公网。

| 回执 | 表示 |
|---|---|
| ARCHIVE_ACCEPTED | 已接收，后续步骤正在执行，不等于已成功。 |
| ARCHIVE_SUCCESS | 当前配置范围内的步骤已完成；未启用的外部步骤是 skipped。 |
| ARCHIVE_PARTIAL | 原件已存，但部分步骤失败、需复核或仅本地保留。 |
| ARCHIVE_FAILED | 未成功写入，不能据此认为已存。 |

文本片段以八位编号 `.md` 存储；前两位是类别、后六位是该类别的流水号。重复提交不是覆盖，会另占号。原文件保留字节。纯 GitHub 仓库链接单列为话题 83 路由，不进入普通内容列表；混合文本走普通归档并额外提取链接。本机仓库目录默认为 `gateway/data/`，可用 `ARCHIVE_DIR` 改到持久目录。做本机归档备份前先停止服务，再整体复制数据目录；浏览器 JSON 不备份这份数据库。

## 3. CloudPaste 不是一个“万能地址”

- **本地 API 列表**是当前网关的 SQLite 记录，不是 TG 聊天记录，也不是 CloudPaste 所有挂载的远程实时目录。直接经其他客户端上传到 CloudPaste 的旧文件不会自动导入这个本地列表。
- **分享模式**：`POST /api/telegram/upload` 返回分享回执；话题链接使用 `?topic=83`。获得分享地址不能证明任意目标挂载路径可读，也不代表一定已在本站建档。有权限获取分享链接的人可能访问其内容。启用外部分享之前先阅读 `gateway/API.md`。
- **挂载模式**：对应的是 CloudPaste 文件系统。上传 `POST /api/fs/upload`（multipart，`file` 加完整目标 `path`）；读原文 `GET /api/fs/content?path=完整文件路径`（返回原始字节，不是 JSON）。目录列表为 `GET /api/fs/list?path=目录`。云端使用 **Authorization: ApiKey …**，不同于 PromptBox 入站的 **Bearer …**。需有挂载查看和上传权限，并满足该目录及存储 ACL。拿到 403 不等于目录为空；请修正专用 key 权限，勿用公开分享绕过。
- 若已有专用空目录，启用挂载保存的环境变量是 `CLOUDPASTE_MOUNT_ENABLED=1`、`CLOUDPASTE_MOUNT_BASE=https://你的域名`（不含 `/api`）、`CLOUDPASTE_MOUNT_DIR=/PromptBox` 和 `CLOUDPASTE_MOUNT_KEY`（填专用密钥）。普通编号原件写入并回读比对；目标编号已存在时不会主动覆盖，回执会提示部分成功。一个挂载目录请只交给一个网关实例写。
- 默认不上传到外网。仅在自己的部署上手动配置作用域受限的密钥；不要把工作资料或密钥写进仓库或发给不可信的模型。归档文本的 AI 分类/生图与远端存储是独立步骤。

## 4. 从源码重新构建和验证

原项目技术栈不变。使用 Node.js 24、npm、Python 3.10+：

```text
npm ci
npm test
node --test tests/archive-view.node.mjs
npm run build
python scripts/test_release.py
```

完整浏览器套件：`npm run test:e2e`（默认 Microsoft Edge）；可用 `PROMPTBOX_BROWSER_EXECUTABLE` 指向自己的 Chromium 可执行文件。网关测试以 `gateway/test_*.py` 为入口，全部只使用临时库及合成数据；不要把可选的 `live_test.py` 当作离线回归运行。生产集成需单独验证自己的 CloudPaste 挂载、真实模型与 Windows 环境。第三方运行时代码的许可在 `THIRD_PARTY/`。
