# Notes

用任意电脑的浏览器打开 [Notes](https://yfang777.github.io/notes/)，输入 Notes 密码，点「Unlock」。所有设备共用同一个笔记本，无需安装软件、导入登录文件或重新输入 GitHub 令牌。

## 访问和同步

- 知道密码的人都可以读取、编辑和删除所有笔记。只在自己的设备上勾选「Keep me signed in on this browser」。默认会话在刷新后需要重新登录，勾选保持登录后可以自动重连，最长 30 天。
- 通过「… → Synced → Lock」退出当前会话。其他设备上单独登录的会话仍然有效。
- 编辑后约 3 秒自动保存。页面可见时每隔 30 秒以及重新获得焦点时检查更新。要立即刷新，请点「… → Synced → Sync now」。同一篇笔记同时被编辑时，冲突内容会保存在 “(conflict copy)” 副本。
- 等「…」显示「Synced」后再关页面。断网时保持标签页打开，恢复网络后会重试。刷新后重新解锁，可以恢复当前标签页中尚未上传的草稿。
- 如果旧浏览器保留了草稿，可以在「… → Synced → Import browser drafts」勾选导入。导入会创建新副本，保留原件和云端已有版本。
- 旧版登录文件和 GitHub 令牌不再用于登录。若不再使用旧令牌，可以在 [GitHub](https://github.com/settings/personal-access-tokens) 撤销它。

## 公式和换行

- 打开空白笔记时，光标会停在标题栏。输入标题后按 Enter 即可开始写正文。
- 正文里按 Enter 开始新段落，按 Shift+Enter 在段落内换行。行内公式用 `$x$`。
- 在空段落输入 `$$` 开始独立公式。按 Enter 或 Shift+Enter 换行，输入结尾的 `$$` 即可渲染。也可以直接输入 `$$$$`，光标会停在中间。
- 点独立公式后，点编辑框右上角的「×」可删除整条公式。按 ⌘Z 可撤销删除。
- 点公式可重新编辑。按 Esc 或 ⌘+Enter 渲染并退出，按 ⌘+Shift+Enter 重新渲染整篇笔记。在 Windows 和 Linux 上用 Ctrl 代替 ⌘。

例如，下面两行会在等号处对齐。重新编辑或导出 Markdown 时保留原始 LaTeX。已有的 `aligned`、`cases` 和 `matrix` 等环境按原格式渲染。

```latex
$$f(x) = (x+1)^2
= x^2 + 2x + 1$$
```

## 在线聊天

在 [Notes](https://yfang777.github.io/notes/) 输入原来的笔记密码，点右上角的聊天图标即可使用云端 AI。右键点击聊天框可选择已配置的 Claude 或 OpenAI 模型，查看本月剩余额度。对话只保留一轮。可以粘贴截图、索要 LaTeX 源码、提问代码或输入 `/Correct` 自动校对。代码只以文本形式展示，不会执行。附件和校对范围见下文。

- 笔记密码也能使用付费聊天，请勿分享。锁定笔记会结束当前会话。云端版本无需在各台设备安装软件、登录模型账号或保存 API 密钥。
- 两家 API 共用每月 10 美元的预算，每月 1 日 UTC 零点重置。按所选模型的标准价格估算。请求前会预留额度，收到用量后结算。若生成中断、未收到用量，预留金额会保留至次月。此限制只针对 Notes，不包含税费、其他平台调用或未来调价。
- 管理员在 Notes sync 服务的环境设置中将 `ANTHROPIC_API_KEY` 和 `OPENAI_API_KEY` 配置为秘密变量并重新部署。可以只启用一家。尚未配置时，笔记仍可正常使用。API 单独计费，密钥需要有计算输入 token 数和生成回复的权限。

## 本机聊天框

在项目目录运行 `npm ci` 安装依赖，然后运行 `npm run chat`。打开 [本机 Notes](http://127.0.0.1:5173/)，解锁后点右上角的对话图标，即可在带下划线的输入框里打字。按 Enter 发送，Shift + Enter 换行。回复直接显示在问题下方。按 Esc 收起，生成回复时按 Esc 可停止。右键点击聊天框或按 Shift + F10 打开菜单。聊天框会根据正文右侧的留白调整宽度。窗口宽度不超过 1000 像素时，聊天框放在可滚动的编辑区下方。这个版本与线上 Notes 使用同一个笔记本，编辑会同步。GitHub Pages 使用上面的云端聊天，`npm run dev` 不启用聊天。两个本地命令共用端口 5173，一次只运行一个。

- 默认使用这台 Mac 上的 [Claude Code](https://code.claude.com/docs/en/setup)。如果尚未登录或登录已过期，在终端运行 `claude auth login --claudeai`，用订阅账号完成网页授权，再回到聊天框点「Check connection」。登录凭据由 Claude Code 管理。聊天时禁用文件读写、命令执行和外部工具。用量可在 [Claude 设置](https://claude.ai/settings/usage) 查看。
- 也可以在右键菜单选择 ChatGPT，点「Continue with ChatGPT」授权。模型和用量取决于账号提供的权限，可在 [ChatGPT 设置](https://chatgpt.com/settings/usage) 查看。ChatGPT 授权凭据保存在本机用户目录 `~/.config/yuan-notes/chatgpt/`，点「Sign out」退出。锁定 Notes 不会注销 Claude Code 或 ChatGPT。两种服务均不会自动改用单独计费的 API 密钥。
- 在输入框粘贴截图（⌘V）、拖入图片，或右键选择「Attach images」。每条消息最多附 4 张 PNG、JPEG 或 WebP，每张原图上限 20 MB。发送前可以点缩略图预览，再点「Remove image」移除。文字为空时按退格键也能移除最后一张图片。图片会在浏览器中缩放和重新编码，只在按回车后随本条消息发出。只发图片时，默认请模型解释图片。
- 只保留最新一轮问答。发送新问题时，上一轮会被替换，历史问答不会发给模型。在右键菜单用「Selection」或「Current note」预览这次要附加的文字和公式。整篇笔记包含标题和折叠段落，不包含笔记中的图片。附件只随本次问题发出。切换笔记、切换服务或刷新页面后会清空问答。右键点击回复可选择「Copy reply」复制或「Insert at end」插入笔记，插入后可撤销。
- 想复制公式时，可以问「给我二次方程的求根公式」，或粘贴截图后输入 `formula` 或 `give me formula`。模型会直接回复 LaTeX 源码，省略 `$`、`$$`、代码框和说明文字。需要推导或解释时，直接提问即可。

### 自动校对

在聊天框里单独输入 `/Correct` 并按 Enter。Notes 会将当前笔记的标题、正文（包含折叠内容）和公式交给所选模型检查语法和 LaTeX，校对后直接修改笔记并同步。代码、图片、链接地址和其他笔记不会作为校对内容发送。要只校对选中的文字，请先在右键菜单中选择「Selection」。

校对期间按 Esc 可取消。如果笔记有改动，或返回的修改无法匹配原文、公式无法编译，Notes 会放弃整次修改。完成后可以按 ⌘Z 一次撤销。请检查公式含义，能通过 KaTeX 编译的公式也可能有数学错误。

## 数据和备份

编辑器由 GitHub Pages 托管。Notes sync 服务在服务器上检查密码，并把当前笔记和历史版本保存到 Cloudflare R2。编辑器只获得笔记会话，无法借此访问 GitHub 账号。单次保存请求上限为 4 MiB。

私有仓库 `yfang777/notes-data` 的「Back up Notes」工作流每天 05:23 UTC 尝试备份一次，也可以手动运行。当前快照为 `notes-backup.json`，旧快照保存在 Git 历史中。旧版的 `notes/` 文件原样保留。备份是单向的，直接修改 GitHub 快照不会改动在线笔记。备份工作流使用 GitHub Actions 运行时间。

## 发布到个人博客

打开「… → Publish to Blog」查看预览。第一次点「Set up GitHub」，以 `yfang777` 登录，创建私有 GitHub App，安装时选择「Only select repositories」并只勾选 `yfang777/yfang777`。授权后回到 Notes，确认预览再点「Publish post」或「Update post」。不需要粘贴 GitHub 令牌。

- 授权只对当前 Notes 会话生效。在新电脑、重新登录或授权过期后，可能需要点「Connect GitHub」。服务端检查 GitHub 账号和网站写权限。只知道 Notes 密码的人不能发布文章。
- 普通编辑只同步笔记。点发布后，当前笔记的全文（含折叠内容）和博客目录才会一起提交到网站仓库。
- 每篇文章的 `data-post-key` 对应一条笔记，修改标题后仍会更新原文，保留原网址、日期和浏览量。导入的 DDPM 原笔记首次更新会沿用 `blog/ddpm.html`。导入的副本与原笔记独立。

## 开发和部署

使用 Node.js 22.12+ 或 24。在项目根目录运行 `npm ci`，然后运行 `npm run dev`。开发页和线上网页连接同一个笔记本，编辑会直接同步。

在 `yfang777/notes` 的 Actions → Publish Notes → Run workflow 部署编辑器。工作流运行 `npm test` 和 `npm run build`，只发布 `dist/`。服务端代码由独立的 Notes sync 项目管理。密码和备份密钥只配置于服务端，不能写入静态网页或提交到仓库。

本地开发时，Vite 将 GitHub App 的客户端配置保存在 `~/.config/yuan-notes/github-app.json`，仅当前用户可读。发布授权保存在进程内存中，重启后需要重新连接 GitHub。本地点击确认发布也会修改真实网站。仅查看预览不会写入 GitHub。

上线时先让 Notes sync 服务使用与 `server/publisher.js` 相同的代码，运行服务端构建和测试，再部署编辑器。若本机已完成 GitHub App 注册，用 Sites 的服务端秘密变量 `BLOG_APP` 配置上述 JSON，避免重复注册。也可以在上线后首次使用「Set up GitHub」，此时配置保存在服务端的私有存储中。开发时设置 `VITE_REMOTE_PUBLISHER=1` 可以使用已上线的发布服务。
