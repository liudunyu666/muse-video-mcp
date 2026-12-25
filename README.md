# Muse Video MCP · V2

在 Codex 里描述你想拍的视频，交给自己 Chrome 里已登录的 Muse 会话。每个人使用自己的电脑、账号和额度。独立开发，未接入 Muse 官方视频 API。

**V2 用 Chrome 原生消息连接本机服务。** 不用粘贴会话网址，不用选择 `status.json`，助手面板也可以关闭。首次使用仍需本人允许安装扩展、登录 Muse 和决定是否开启直发。

## 把这段话发给 Codex

> 帮我安装 https://github.com/liudunyu666/muse-video-mcp 。先检查源码、Node.js 和已有配置，在本机固定目录运行安装程序。保留其他配置，告诉我 Chrome 要加载的准确路径。等我安装扩展并登录 Muse 后，运行 node check.cjs，再调用 muse_check 做无消耗检查。只检查连接，不要发送提示词或生成视频。

[下载当前版本 ZIP](https://github.com/liudunyu666/muse-video-mcp/archive/refs/heads/main.zip) · [V1 升级说明](#从-v1-升级) · [故障排查](#故障排查)

### 首次只需要配合这几步

1. **允许安装。** 在你自己的 Chrome 用户下打开 `chrome://extensions/`，开启「开发者模式」，点击「加载已解压的扩展程序」，选择安装程序打印的 **`runtime/extension`**。不要选源码中的 `extension`。如组织策略禁止安装，请联系管理员。
2. **登录并打开会话。** 在同一个 Chrome 用户下打开 [Muse](https://muse.ai/)，进入一个专用会话。只有一个会话时自动绑定。多个会话时，在助手中选一个。若同一会话开了两次，关闭重复页即可。
3. **按需开启直发。** 在扩展面板确认会话，点击「开启直发」。需要保存文件时，再勾选「允许下载视频」和自动保存。直发、下载默认关闭。选择其他会话时，直发自动关闭。

看到“本机通信自检通过”和“会话输入框已就绪”后，可以关闭助手面板。保持 Chrome 与选中的 Muse 标签页运行。Codex 若尚未发现新工具，请在新对话中检查，必要时重启应用。

![助手 V2 面板，使用模拟会话展示](docs/panel.png)

### 日常使用

- **先试连接**　「调用 muse_check，只检查连接，不发送消息。」
- **只准备草稿**　「用 muse_draft 帮我写一个雨夜街景的 8 秒视频提示词，不提交。」
- **生成一条**　「用 Muse 生成 8 秒竖屏视频，清晨海边，低机位沿沙滩慢慢前移，写实风格。只用现有额度，不发布。」
- **查询并保存**　「用 muse_status 检查刚才的任务。有唯一新增视频时帮我下载，不要重复提交。」

`roundTrip: true` 表示本机扩展已回应检查，`state: ready` 表示能定位会话输入框。两者都不能确认账号身份、生成权限或免费额度。Muse 决定功能、额度、价格及审批。此工具不会改变地区可用性，也不会替你批准网页上的收费或登录弹窗。安装和自检不会创建视频。

## 手动安装

适用于本机 Chrome、Codex 和 [Node.js 20+](https://nodejs.org/)。建议使用独立安装的 Node.js。无需安装第三方 npm 包。仅从可信来源下载，完整解压到固定、可写、个人使用的目录。

Windows 双击 `install-windows.cmd`，或在仓库根目录运行

```sh
node setup.cjs
```

安装程序为当前用户生成独立扩展 ID 和本机服务，仅允许该扩展来源连接。Windows 在当前用户的 Chrome NativeMessagingHosts 下登记一个条目，macOS 和 Linux 在当前用户的 Google Chrome 配置目录安装主机清单。程序随后通过 Codex CLI 注册名为 `muse-video` 的本机 stdio 服务，遇到不同的同名配置时会停止。安装程序不会替你修改开发者模式或安装 Chrome 扩展。

如果没有 Codex CLI，运行 `node setup.cjs --host-only`，按输出将 MCP 配置合并到个人 `~/.codex/config.toml` 或用 MCP 设置界面添加。只想检查生成文件时可用 `node setup.cjs --prepare-only`，这不会注册主机或 MCP。参阅 [Codex MCP 配置](https://developers.openai.com/codex/mcp/) 和 [Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)。

加载扩展后在项目目录运行 `node check.cjs`，它会检查本机服务、扩展往返和输入框。这个程序独立于 Codex，另在 Codex 中调用一次 `muse_check` 可确认 Codex 自身也能正常调用。

## 从 V1 升级

原来用的是无 MCP 的私人助手时，请保留原目录，按新安装流程使用全新目录。不要同时开启两套助手的直发。

使用本仓库 V1 时，先确认没有进行中的任务。关闭旧版面板、在 Chrome 中移除旧扩展，等待 90 秒。将 V2 源码更新到原仓库目录，保留原来的 `runtime`，运行

```sh
node setup.cjs --upgrade-v1
```

该命令会先核实原安装，再把旧运行目录改名为 `runtime-v1-backup`，已存在备份时不会覆盖。随后按上文加载新的 `runtime/extension`。第一次升级要重新选择是否直发。后续在同一目录更新 V2 时运行 `node setup.cjs`，然后在 Chrome 中重新加载扩展。

如果已经安装在其他路径，请先检查 `codex mcp get muse-video`。确认不再使用旧配置后才能移除它，避免同名冲突。

## 工具与结果

| 工具 | 实际操作 |
| --- | --- |
| `muse_status` | 读取最近状态、后台握手、授权、任务编号和进度 |
| `muse_check` | 通过本机通道做一次全程往返检测，不点发送 |
| `muse_draft` | 以 `prompt` 发送草稿到助手预览，不发送到 Muse |
| `muse_generate` | 接收明确的视频需求 `prompt`，获授权后尝试提交一条 |
| `muse_download` | 用最近的 `jobId` 作为 `job_id` 下载唯一新增视频，需要下载权限 |

- `sent_click` 表示发送按钮已点击且输入框清空。请到 Muse 核对是否受理。扩展不读取对话回复，无法判断限额消息或排队进度。
- `video_ready` 表示检测到一个稳定的新视频或直链。请核对内容。页面显示顺序可能变化，无法证明它对应哪一条远端任务。
- 自动保存只针对单个新增、可播放的视频。普通下载在 Chrome 下载目录的 `Muse` 文件夹，临时视频以 Chrome 下载记录为准。流式播放、多个结果或临时链接失效时，请在 Muse 手动保存。成片不会上传到 GitHub。
- `downloaded` 仅表示 Chrome 报告下载完成。若显示 `review`、`uncertain` 或工具超时，先检查 Muse，避免重复提交。新任务有效期为五分钟。一次跟踪一条，最长一小时。「结束跟踪」不会撤销平台任务。
- 面板可关闭，后台会在 Chrome 启动时尝试重连。浏览器重启或断线后，旧任务不会补发。进行中任务如果无法继续核对，会提示手动检查。

## 故障排查

| 现象 | 处理 |
| --- | --- |
| 找不到本机服务 | 检查是否运行完整安装程序、加载了本机生成的 `runtime/extension`。移动过目录或更换 Node 路径后重新核对安装。 |
| 显示未连接、连接被禁止 | 检查 Chrome 插件权限、组织策略和用户级本机服务注册。若有另一个 Chrome 用户加载同一份扩展，请只保留一份。 |
| 找不到输入框 | 登录正确账号并打开 `https://muse.ai/thread/…`，检查弹窗、空白页面、多个会话和现有草稿。页面改版可能影响识别。 |
| 直发按钮不可用 | 查看上方自检结果。会话未就绪、已有草稿或本机服务离线时不能开启。 |
| Codex 报启动失败 | 检查 `codex mcp get muse-video` 输出和 `node check.cjs`，确认有运行本机子进程的权限。检查失败时不要发送生成任务。 |

## 隐私与卸载

仅在本机运行，不监听 HTTP 端口。Chrome 扩展按网站权限查找 Muse 会话，保存绑定地址和直发设置，只在选定会话中操作。扩展不读取密码或 Cookie。**直发开启后，能调用此 MCP 或写入本机运行目录的程序可能消耗你的账号额度。** 请勿与别人共享安装目录，切换账号前先关闭直发。

本机进程仍在 `runtime/` 内交换状态、任务编号和最近一条明文提示词。无需手动授权文件夹。请勿公开或同步 `runtime/` 与 `runtime-v1-backup/`。只分享原始源码或下载链接。

卸载时关闭直发，在 Chrome 移除扩展，随后在原安装目录运行 `node setup.cjs --remove-host` 和 `codex mcp remove muse-video`。手动配置的用户只需删除相应 MCP 区段。确认无需保留后再清理本地目录。

开发测试使用 `node --test`。包含 MCP 协议、本机进程、安装隔离、后台重连和重复提交保护测试。网页和 Chrome 接口测试使用模拟数据。不同系统下的真实扩展加载、账号生成和下载需要分别验证。
