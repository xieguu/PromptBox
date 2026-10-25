# AI 处理插件 1.4

本插件只负责调用模型处理提示词。获取模型列表和测试协议已移至独立的 [接口工具插件](../interface-tools/README.md)。

1.4 使用浅紫奶白界面：配置改为紧凑双列布局，原文与结果并排，底部操作按钮保持可见；窄屏自动改为单列。配置和调用方式保持不变。

## 使用

1. 点击首页「AI 处理」。可直接填写 API 地址、模型、协议和密钥，也可使用「接口工具」手动保存的配置。
2. 粘贴原文并填写处理要求，点击「开始处理」。仅发送当前窗口的原文和要求，不发送提示词库。
3. 结果可手动修改、复制，或保存到原有提示词编辑窗口。

支持 Chat Completions、Responses、Anthropic Messages。只使用所选协议，不自动切换或重试。请求最多等待 90 秒；停止、关闭或卸载会取消请求。失败保留已有结果。关闭窗口保留当前页面内的草稿，刷新页面会清除草稿。

地址支持 Base URL 或完整生成端点，保留路径前缀，不自动补 `/v1`。浏览器直接访问第三方接口，该接口须允许浏览器跨域请求；网络、认证、格式和截断错误会明确显示。

## 配置与独立加载

两个插件共用 `../shared/config.js` 的多配置存储。每套配置包含名称、地址、模型、协议、输出上限和独立的密钥记忆选项。

- 「新建配置」填写新服务；「另存为」复制当前配置，命名并保存后创建独立记录。
- 「已保存配置」下拉列表手动切换当前配置；未保存的配置改动会在切换前确认。原文与处理结果不受影响。
- 修改配置名称并保存即重命名；重名会报错，不覆盖其他配置。
- 删除配置需要确认，只删除所选配置；删除当前配置后需手动选择下一套。

沿用旧键 `promptbox.plugin.ai-assistant.v1`，无须重新导入配置。旧单配置读取为「默认配置」，第一次主动保存、切换或删除时转为 `version: 2` 的配置列表。未指定协议的旧配置按原有 Chat Completions 读取。损坏的存储会报错并保留原数据，写入失败不会改变当前选择。

密钥默认仅在本次页面内存中保留，并可供另一个插件使用。显式勾选「在本机记住密钥」并保存后才写入浏览器存储；取消勾选并保存将移除持久化密钥。配置不进入提示词 JSON 备份。

```text
plugins/
  ai-assistant/plugin.js   AI 处理窗口与生命周期
  interface-tools/        可选的接口检测与模型获取插件
  shared/client.js        共用协议客户端
  shared/config.js        共用配置存储与变更通知
  shared/profiles-ui.js   共用命名配置选择与管理控件
  shared/ui.css           共用深色弹窗样式
```

宿主只需原有的 `#promptbox-plugin-toolbar` 挂载点和 `promptbox:create-prompt` 保存事件。加载行：

```html
<script defer src="/plugins/ai-assistant/plugin.js" data-promptbox-plugin="ai-assistant"></script>
```

删除该行可停用本插件；「接口工具」及提示词库仍正常工作。运行时卸载：`window.PromptBoxAIPlugin.uninstall()`。单独安装或更新时，同时复制 `ai-assistant/` 和 `shared/`；共用目录不依赖另一个插件的窗口脚本。安装后运行 `npm run build`，启动 `npm run preview`。

## 最大输出长度

「最大输出 tokens」可填正整数，随每套配置保存。留空时 Chat Completions 与 Responses 不发送长度参数，沿用服务默认；Anthropic 默认为 4096。

| 协议 | 显式设置时发送的字段 |
| --- | --- |
| Chat Completions | `max_completion_tokens` |
| Responses | `max_output_tokens` |
| Anthropic Messages | `max_tokens` |

接口工具中的测试也使用该上限。服务商不支持字段或数值超过模型限制时会明确报错，不自动改参数重试。若返回截断结果，保留已有结果并提示调整输出上限。

本次更新未新增依赖，未修改 `src/` 中的提示词管理功能。
