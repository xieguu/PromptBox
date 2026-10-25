# 接口工具插件 1.2

通过独立的「接口工具」按钮获取模型、并行测试三种 API 协议和保存接口配置。插件不读取提示词原文、处理要求或 AI 处理结果。

1.2 采用浅紫奶白配色与紧凑双列表单，精简重复说明，保留全部配置、模型获取和协议检测操作。

```html
<script defer src="/plugins/interface-tools/plugin.js"></script>
```

插件挂载到 `#promptbox-plugin-toolbar`，与 AI 处理插件共用 `../shared/client.js`、`../shared/config.js` 和 `../shared/ui.css`，不需要额外依赖。

1. 填写 API 地址、协议与 API Key，点击「获取模型」。无需预先填写模型名称，成功后可从「可用模型」列表选择；选择只填入表单，不会自动保存或处理提示词。也可直接输入模型名称。
2. 点击「测试所有协议」，并行测试 Chat Completions、Responses 和 Anthropic Messages。各请求仅发送「连接测试」与「仅回复 OK。」；只有收到对应协议的有效文本才通过。每项显示路径、耗时和结果。
3. 给配置命名，点击通过项的「保留此协议」，保存该协议及对应完整地址；或自行填写配置后点击「保存配置」。AI 处理插件立即共享当前配置。

通过「新建配置」或「另存为」保存多套服务，每套独立记住地址、模型、协议、输出上限与密钥选项。在「已保存配置」中手动切换，检测本身不会自动切换。修改名称后保存即重命名；同名不会覆盖其他配置。删除前二次确认，删除当前配置后不自动选其他服务。

「最大输出 tokens」可填正整数或留空。三协议分别使用 `max_completion_tokens`、`max_output_tokens`、`max_tokens`；留空时前两者使用服务默认值，Anthropic 使用 4096。修改上限会清除过期检测结果，测试和正式处理使用相同设置。服务不支持该参数时会明确报错。

模型列表和协议测试每次请求最长等待 30 秒，不自动切换协议或重试。获取失败或列表为空会显示中文错误；修改地址、密钥或协议会清除旧模型列表，修改地址、模型或密钥会清除旧检测结果。请求期间禁用配置输入，点击「停止」、关闭窗口或卸载插件均会取消请求，迟到结果不会更新界面。

配置沿用 `promptbox.plugin.ai-assistant.v1` 存储键。密钥默认只保留在本页面的共享内存中，勾选「在本机记住密钥」并保存后才写入浏览器存储。未保存的表单改动不影响 AI 处理。共享配置变更通过无 detail 的 `promptbox:ai-config-changed` 事件通知，插件收到后重新读取配置并清除旧列表与检测结果；存储读取或写入错误会直接显示。

删除上述 script 标签即可停用；当前页面也可以独立卸载：

```js
window.PromptBoxInterfaceToolsPlugin.uninstall();
```

公开标识为 `{ id: "interface-tools", version: "1.2.0", uninstall }`。卸载只移除本插件的按钮、弹窗、样式链接和监听器，保留共享配置及 AI 处理插件。

单独安装时复制 `interface-tools/` 与 `shared/` 两个目录到 `public/plugins/`，添加上述加载行，运行 `npm run build` 后使用 `npm run preview`。模型列表按所选协议请求同路径前缀下的 `GET /models`，Chat Completions 与 Responses 使用 Bearer，Anthropic 使用 `x-api-key` 并按 `after_id` 获取后续页。不支持模型列表的服务可手动填写模型名称，列表失败不会自动换协议。

接口字段参考：[OpenAI 模型列表](https://developers.openai.com/api/reference/resources/models/methods/list)、[Anthropic 模型列表及分页](https://platform.claude.com/docs/en/api/models/list)。
