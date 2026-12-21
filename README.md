# Notes

用任意电脑的浏览器打开 [Notes](https://yfang777.github.io/notes/)，输入 Notes 密码，点「Unlock」。所有设备共用同一个笔记本，无需安装软件、导入登录文件或重新输入 GitHub 令牌。

## 访问和同步

- 知道密码的人都可以读取、编辑和删除所有笔记。只在自己的设备上勾选「Keep me signed in on this browser」。默认会话在刷新后需要重新登录，勾选保持登录后可以自动重连，最长 30 天。
- 通过「… → Synced → Lock」退出当前会话。其他设备上单独登录的会话仍然有效。
- 编辑后约 3 秒自动保存。页面可见时每隔 30 秒以及重新获得焦点时检查更新。要立即刷新，请点「… → Synced → Sync now」。同一篇笔记同时被编辑时，冲突内容会保存在 “(conflict copy)” 副本。
- 等「…」显示「Synced」后再关页面。断网时保持标签页打开，恢复网络后会重试。刷新后重新解锁，可以恢复当前标签页中尚未上传的草稿。
- 如果旧浏览器保留了草稿，可以在「… → Synced → Import browser drafts」勾选导入。导入会创建新副本，保留原件和云端已有版本。
- 旧版登录文件和 GitHub 令牌不再用于登录。若不再使用旧令牌，可以在 [GitHub](https://github.com/settings/personal-access-tokens) 撤销它。

## 公式、图片和换行

- 打开空白笔记时，光标会停在标题栏。输入标题后按 Enter 即可开始写正文。
- 正文里按 Enter 开始新段落，按 Shift+Enter 在段落内换行。行内公式用 `$x$`。
- 在空段落输入 `$$` 开始独立公式。按 Enter 或 Shift+Enter 换行，输入结尾的 `$$` 即可渲染。也可以直接输入 `$$$$`，光标会停在中间。
- 点公式进入编辑状态。行内公式右侧和独立公式编辑框右上角都有垃圾桶按钮，点一下删除整条公式。按 ⌘Z 可撤销删除。
- 将鼠标移到图片上或点选图片，点击右上角的垃圾桶即可删除这张图片。按 ⌘Z 可恢复。
- 点公式可重新编辑。按 Esc 或 ⌘+Enter 渲染并退出，按 ⌘+Shift+Enter 重新渲染整篇笔记。在 Windows 和 Linux 上用 Ctrl 代替 ⌘。

例如，下面两行会在等号处对齐。重新编辑或导出 Markdown 时保留原始 LaTeX。已有的 `aligned`、`cases` 和 `matrix` 等环境按原格式渲染。

```latex
$$f(x) = (x+1)^2
= x^2 + 2x + 1$$
```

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
