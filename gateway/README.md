# PromptBox 归档网关 v0.6

本地 SQLite 保存索引，原件按内部对象和八位归档号持久化。网关与主界面使用同一回环端口，不会向公网监听。原界面的 IndexedDB 词库保留，与服务端归档是不同数据源。

使用根目录归档启动器，或设置环境变量 `UPLOAD_TOKEN` 后运行 `python gateway.py`（Python 3.9+）。构建文件放在上一级 `dist/`。用 `ARCHIVE_DIR` 指向要继续使用的既有数据目录，尤其是从旧版本迁移时；默认值为本目录 `data/`。升级前完整备份此数据目录。

完整说明见 [API.md](API.md)，机器可读格式见 [openapi.json](openapi.json)。所有外部操作须显式配置。挂载读写和远程分享是两种不同的模式，持有分享令牌不等于获得挂载权限。

回归测试从本目录分别执行 `python test_api.py`、`python test_openai.py`、`python test_gateway.py`、`python test_numbering.py`、`python test_github_links.py`、`python test_archive_reader.py`、`python test_mount_archive.py`。前三类集成测试运行本机临时 HTTP 服务（旧分享测试用到 curl），不需要真实密钥；旧 `test_api.py` 会在该目录额外生成演示结果文件。请勿在自动回归中运行 `live_test.py`，该脚本需显式配置并会调用真实服务。
