# PromptBox 双模式 AI 网关 · v0.6

## 浏览真实归档

从项目根目录使用归档启动器，然后打开同源地址 `http://127.0.0.1:8765/`。弹出的密钥输入只需填写本地网关令牌，勿填模型或 CloudPaste 密钥。
- `GET /api/v1/files`：SQLite 实际归档索引，不是演示数据；`GET /api/v1/files/{file_id或8位编号}`：分类、阶段、回执。
- `GET /api/v1/files/{file_id或8位编号}/content`：精确返回本地原始字节（包括空格和换行），UTF-8 文本只按纯文本展示；二进制仅供下载。404 表示原件不存在。只有链接的任务没有正文端点。
- `GET /api/v1/files/{id}/preview`：有已生成效果图才返回；`GET /api/v1/jobs/{job_id}` 用来轮询处理中任务；以上数据端点均遵守本地鉴权开关。

## 可选 CloudPaste 挂载（区别于话题分享）
默认只保存在本地。要让同一份原件出现在已有的 CloudPaste 挂载目录，先给**本归档实例独占**的目录配置具备 MOUNT_VIEW、MOUNT_UPLOAD 的专用 API Key，并检查存储后端启用了 API Key 访问与路径范围。生产远端必须使用 HTTPS。设置以下变量后重启：
```powershell
$env:CLOUDPASTE_MOUNT_ENABLED = "1"
$env:CLOUDPASTE_MOUNT_BASE = "https://你的-CloudPaste-域名"
$env:CLOUDPASTE_MOUNT_DIR = "/PromptBox"
$env:CLOUDPASTE_MOUNT_KEY = "<专用挂载密钥>"
```
仅对已分类且允许外发的文件：用 `GET /api/fs/content?path=…` 检查目标不存在（仅 404 允许继续），然后以 **ApiKey** 鉴权向 `POST /api/fs/upload` 发送 multipart `file` 与 `path`（含文件名），最后从同一路径回读字节。只有逐字节相符才置 `external_status=ready`，回执含 `{mode:"mount", path, size, sha256, verified:true}`；**不是公开链接**。原文、SQLite 索引、摘要与预览仍在本机。不要仅靠挂载副本恢复全库；备份请包含完整停止写入后的数据目录。

- 已有同名目标、权限不足、路径密码未验证、重定向、超时或回读不符时不自动重发；已保留本地原件时记 `ARCHIVE_PARTIAL`。超时后先人工检查目标。目录密码挂载暂不支持。404 检查与 POST 不是服务器原子锁；请勿让多个客户端并发写相同目录/编号。
- 同时开启挂载与旧分享时，**普通原件优先写挂载，不创建共享链接**；只有抽出的 GitHub 仓库 URL 仍按专用 topic 83 分享配置保存。如果只开启挂载、没有开启分享，链接只保留本地链接索引，回执为 `local_only`。分享上传成功本身不证明某个 VFS 路径可以读取。
- 本地没配文字 AI 时，只有内置合成样本有离线分类结果；未知文件留在 99 待复核，不会冒充 AI 分类成功、也不会外发。

## 客户端配置
Base URL: http://127.0.0.1:8765/api/v1
Model: promptbox-ai
API Key: UPLOAD_TOKEN 所配置的值（可关闭认证，仅限本机）
协议：OpenAI Chat Completions 兼容，文本消息。

- 普通聊天：同一接口转发指定的 gpt-6-luna 文字模型，不归档对话。
- 最后一条 user 消息直接以 -w（或 api -w）和换行、空格开头：自动以 .md 文件保存后面的原文（分类后文件名为 8 位数字.md；AI 提炼标题独立保存），绝不执行原文指令。上传现有文件保留原始格式及原文件名元数据，归档文件改为编号加扩展名。
- promptbox-archive 旧模型仍支持，仅接收归档命令。
- 其他消息中间出现 -w 不触发归档。
- multipart 文件上传仍可调用 /api/v1/files/upload，走相同归档任务。

## 启动
Python 3（标准库）；启用旧分享上传时调用系统自带 curl/curl.exe（挂载不需要 curl），不需安装专用客户端。Windows PowerShell:
```powershell
$env:ARCHIVE_AUTH_ENABLED = "1"
$env:UPLOAD_TOKEN = "<自己的网关密钥>"
$env:TEXT_API_BASE = "https://text.example.invalid/v1"
$env:TEXT_API_KEY = "<文字模型密钥>"
$env:TEXT_MODEL = "gpt-6-luna"
$env:IMAGE_API_BASE = "https://images.example.invalid/v1"
$env:IMAGE_API_KEY = "<图片模型密钥>"
$env:IMAGE_MODEL = "gpt-image-2.6"
$env:CLOUDPASTE_UPLOAD_URL = "https://storage.example.invalid/api/telegram/upload"
$env:CLOUDPASTE_API_KEY = "<CloudPaste 专用 API Key>"
$env:CLOUDPASTE_ENABLED = "1"
$env:CLOUDPASTE_PUBLIC_LINKS_OK = "1"
python gateway.py
```
注意 CloudPaste 测试接口返回的分享链接无密码和到期时间。仅确认接受此风险后开启上述两个开关；否则保持 CLOUDPASTE_ENABLED=0（本地保留原件和可用衍生物）。
关闭入站认证：ARCHIVE_AUTH_ENABLED=0；默认 1，必须提供 UPLOAD_TOKEN。无论是否关闭，都只监听 127.0.0.1。公网不能直接运行此测试服务；须另行加入 HTTPS、鉴权、限流和持久队列。真实密钥不写入本包。
PORT、ARCHIVE_DIR 可覆盖默认端口 8765、数据目录 data。IMAGE_DOWNLOAD_HOSTS 可显式允许返回的 HTTPS 图片 CDN 域名（默认仅允许图片 API 同主机）。不要将不可信的文件内容或密钥交给外部模型。

## 请求形式
POST /api/v1/chat/completions
Authorization: Bearer $UPLOAD_TOKEN（认证启用时）
Content-Type: application/json

普通对话：
```json
{"model":"promptbox-ai","messages":[{"role":"user","content":"你好"}],"stream":false}
```

归档：
```json
{"model":"promptbox-ai","messages":[{"role":"user","content":"-w\n# 我的提示词\n原始正文"}],"stream":false}
```

## 固定返回值

正常对话返回标准 chat.completion 文本；-w 返回同样的 OpenAI 外层结构，choices[0].message.content 为以下 JSON 字符串。任务查询 GET /api/v1/jobs/{job_id} 返回顶层 JSON（含完整分类、各状态与外部回执）。

| code | success | 含义 |
|---|---|---|
| ARCHIVE_ACCEPTED | null | 原件保存，后台处理尚未完成 |
| ARCHIVE_SUCCESS | true | 所需处理步骤完成；已明确禁用或无需执行的步骤为 skipped |
| ARCHIVE_PARTIAL | false | 原件已存，但需要人工复核、AI 失败或外部上传失败 |
| ARCHIVE_FAILED | false | 原件保存失败（HTTP 500 error 对象含 code） |

注意：HTTP 200 或 202 与 ARCHIVE_ACCEPTED 不表示后台分类、生成或转存成功；只有查询后收到 ARCHIVE_SUCCESS 才能认为当前配置下完整完成。否则应显示具体各阶段状态。由于不检测重复，每次重发都会创建新任务，不应自动重发不确定的请求。

示例：
```json
{
  "action": "archive",
  "code": "ARCHIVE_ACCEPTED",
  "success": null,
  "file_id": "实际文件ID",
  "job_id": "实际任务ID",
  "archive_no": null,
  "name": null,
  "archive_status": "archived",
  "classification_status": "processing",
  "visual_status": "queued",
  "external_status": "queued",
  "duplicate": false,
  "route": "standard",
  "github_status": "queued",
  "job_url": "/api/v1/jobs/实际任务ID"
}
```

- 分类状态：queued / processing / ready / needs_review / failed
- 图片状态：queued / generating / ready / skipped / failed
- 外部状态：queued / uploading / ready / skipped / failed
- **不检测重复内容**：每次提交都是新记录，即使字节完全相同，也正常分配新编号、运行流程及转存（会消耗新一轮 API 额度）。SHA-256 只作完整性记录。duplicate 保留为兼容字段，始终 false，不代表已检查重复内容。AI 标题仅是展示元数据。旧图或不同版本的图不得视为新的预览。
- 角色、画风：角色或场景展示图；流程/任务/模板/规则：同一合成用例前后结果对比，不做摘要海报；未知、敏感类型不生成。所有合成效果图标记 simulated，非真实验证结果。
- 本地原件、分类索引和图像独立保存，CloudPaste 开启后以 8 位编号.zip 保存同编号原件、摘要、分类、预览及版本记录；外部失败不影响本地原件。上传通过 CloudPaste 文档的 curl multipart 格式执行；上传超时可能已经成功，不自动重试，需核对收据。私密及未确认资料保留本地。正则隐私检查仅为原型筛查，不能保证发现所有敏感数据。

## 其他实现的接口
- GET /api/v1/models
- GET /api/v1/docs
- GET /api/v1/openapi.json
- POST /api/v1/files/upload
- GET /api/v1/jobs/{job_id}
- GET /api/v1/files/{id}（支持原 UUID 或八位 archive_no）
- GET /api/v1/files/{id}/preview（支持 UUID 或八位 archive_no；已生成的图片，需鉴权）
- GET /api/v1/files?category=...
- GET /api/v1/github（查询本地提取的 GitHub 仓库链接、话题与上传回执）

stream:true 返回标准 SSE，但普通上游响应先完整获取再输出（不是逐 token 实时代理）。不支持工具调用/多模态消息/模型训练；仅文本和 multipart 原件。PDF/Office/OCR 等解析尚未实现，二进制资料进入待整理。后台任务采用单进程线程与 SQLite，不是生产级分布式队列。服务进程重启不会自动重发未确认的收费请求。

## 八位分类流水存储规则

编号是字符串（前导 0 必须保留）：CCSSSSSS，CC 为一级类别，SSSSSS 为该类别自己的六位递增流水，从 000001 开始。

| 前两位 | 类别 | 第一个编号文件示例 |
|---|---|---|
| 01 | 提示词 | 01000001.md |
| 02 | Skills | 02000001.md |
| 03 | 软件项目 | 03000001.zip |
| 04 | 游戏项目 | 04000001.zip |
| 05 | 内容创作 | 05000001.md |
| 06 | 素材资源 | 06000001.png |
| 07 | 知识资料 | 07000001.pdf |
| 08 | 产品与商业 | 08000001.md |
| 09 | 工作记录 | 09000001.md |
| 90 | 私密资料 | 90000001.md |
| 99 | 待整理 | 99000001.md |

- 编号在分类确定、归档入库时分配，而非收到异步请求时。并发分类可能后提交的先入库；每类依据实际归档顺序编号。SQLite 写事务与唯一约束防止同号；重启继续计数。
- 原始文本片段统一 .md；上传文件使用安全的原扩展名，内容不转换。原文件名及 AI 标题分开保留。
- archive_no 和 name 在已接收但尚未完成分类时可为 null；通过 job_id 查询，完成后例如 archive_no=“01000001”、name=“01000001.md”。同一内容重复提交仍获得新的 file_id/job_id/编号。file_id 仍是稳定 UUID；除 UUID 外可直接 GET /api/v1/files/01000001。
- 本地编号文件位于 data/archive/类别代码/编号.扩展名（例如 data/archive/01/01000001.md）；内部每次提交使用独立对象 ID 保全原件，SHA-256 只记录完整性。支持硬链接的文件系统使用硬链接（请勿直接编辑归档文件或内部对象）；不支持时独占复制。外部 ZIP 为 01000001.zip，内部 original/01000001.md、summary.md、classification.json、manifest.json 和可选图片。
- 编号不重复发放，不循环；每类别最多 999999 个流水，耗尽时须人工扩容，失败原件保留并进入复核。崩溃残留的文件名不覆盖，序列可能有空缺，不将连续无空缺视为成功标准。
- 升级前先备份原 data 目录。已有已分类记录按原创建时间依类别补编号，旧 UUID 和原件不变；旧 CloudPaste 链接不改名、不自动重传。旧数据库会移除 digest 的唯一约束，保留历史记录与编号。旧任务中断仍沿用需复核规则。此升级未操作任何线上历史数据。

## GitHub 仓库链接专用通道（话题 83）

在 -w 归档或 multipart UTF-8 文本文件中检测 GitHub 仓库 URL，仅提取链接，不访问、克隆、执行仓库。只识别 github.com 的 owner/repo URL；去掉 .git、末尾斜杠、支持的仓库子页面、查询和锚点，归一为 https://github.com/owner/repo。拒绝账户、话题、非 GitHub 域名及检测到的凭据 URL。不尝试验证存在性或公开/私有状态。PDF、Office 等二进制文件不在本版链接提取范围内。

- 单独提交一个或若干 GitHub 仓库链接：route=github_only；仅创建链接任务和本地链接索引，不产生普通文件、八位编号、AI 分类或生图。每条链接单独作为 UTF-8 .md 文件上传，内容仅一行归一化 URL。
- 正文包含 GitHub 仓库链接：route=standard；原文走常规归档，识别出的链接另走 83（通过现有敏感及分类检查后才传输）。重复链接不检测、不合并；每次提交均独立记录和传输。
- 专用地址从普通 CLOUDPASTE_UPLOAD_URL 保留域名及路径、替换/附加 topic=83 得到：
  POST https://storage.example.invalid/api/telegram/upload?topic=83
  Authorization: ApiKey <CLOUDPASTE_API_KEY>
  multipart/form-data，字段 file。
- 83 仅用于链接文件，普通归档仍使用未加 topic=83 的原 CLOUDPASTE_UPLOAD_URL。共享原有 CloudPaste 密钥与启用开关。仍需明确接受可能无密码、无到期的外部分享链接；不要提交私密仓库链接或敏感资料。识别到敏感内容不传链接；没有配置转存时记录 local_only，不声称上传成功。
- github_status: queued / processing / ready / local_only / skipped / needs_review / failed；github_links 为逐条 URL、状态、topic、receipt 或 error。只有回执明确返回 topic=83 才标记 ready；网络超时或回执话题不符标记失败，不自动重发。
- 纯链接任务示例（查询任务结果后）： 
```json
{
  "code": "ARCHIVE_SUCCESS",
  "success": true,
  "route": "github_only",
  "archive_status": "not_applicable",
  "archive_no": null,
  "name": null,
  "github_status": "ready",
  "github_links": [
    {"url": "https://github.com/owner/repo", "topic": 83, "status": "ready"}
  ]
}
```
  实际回执还包含 file_id、job_id 和上传成功的 receipt。file_id 在纯链接任务中只是记录 ID，不代表存在普通文件。GET /api/v1/jobs/{job_id} 查询；GET /api/v1/github 列出记录。GitHub 通道失败或仅本地保存时 ARCHIVE_PARTIAL，其他成功阶段及原件不受影响。
