# Notes

打开 [Notes](https://yfang777.github.io/notes/) 即可编辑和同步笔记。另一台电脑只需浏览器，无需克隆仓库、安装 Node.js 或保持原电脑开机。

## 设置 Notes 密码

1. 在自己信任的浏览器上打开 Notes。首次设置时，用 `yfang777` 账号[创建 GitHub fine-grained token](https://github.com/settings/personal-access-tokens/new?name=Notes&target_name=yfang777&contents=write)。Repository access 选 **Only select repositories**，只选私有仓库 `notes-data`。Contents 选 **Read and write**，其他权限保持默认。
2. 粘贴令牌，设置至少 12 个字符的独立 Notes 密码，点「Set up and open Notes」。请勿使用 GitHub 账号密码。密码只在浏览器中使用。令牌经验证后以加密形式保存在这个浏览器里。
3. 下次打开或刷新时，输入 Notes 密码并点「Unlock」。在「… → Synced · GitHub」中点「Lock」锁定当前页面。确认同步完成再锁定。

## 换电脑

在已解锁的浏览器点「… → Synced · GitHub → Password & devices → Download login file」。把 `notes-login.key` 私下传到另一台电脑，打开 Notes，点「Import login file」并输入原来的 Notes 密码。导入一次即可。也可以为新设备创建独立的令牌，便于分别撤销。

登录文件包含加密后的同步令牌，不包含笔记、密码或网站发布令牌。请妥善保管，不要上传到公开仓库。应用使用浏览器 Web Crypto，采用 PBKDF2-HMAC-SHA-256 和 AES-256-GCM。密码保护的是同步凭据。本机副本、标签页暂存的待同步草稿和 GitHub 私有仓库中的笔记本身没有额外加密。

- 忘记密码或令牌过期时，点「Set up again」并重新配置令牌和密码。新设置只影响当前浏览器，旧登录文件仍能使用，直到对应令牌到期或被撤销。
- 「Password & devices → Forget this browser」会移除本浏览器保存的登录信息。如果设备丢失、登录文件或令牌泄露，请在 [GitHub](https://github.com/settings/personal-access-tokens) 撤销对应令牌。切勿将令牌或密码发送到聊天。

## 本机开发和导入

使用 Node.js 22.12+ 或 24。在项目根目录运行 `npm ci`，然后运行 `npm run dev`。如果服务已在运行，直接打开 <http://127.0.0.1:5173/>。本机和线上网站的浏览器存储相互独立，可以用登录文件迁移设置。

本机开发页可以选择「Open local notes」打开本机副本。只有在连接私有仓库后，才会同步编辑。连接后点「… → Synced · GitHub」，勾选需要的笔记并点「Copy selected notes」。本机原件会保留。若同一篇笔记在本机有新版，选择「Update from this Mac」并确认才会覆盖云端版本。

## 同步和恢复

- 编辑时立即在当前标签页暂存。停止输入约 3 秒后自动保存到私有仓库。切回页面或页面可见时每 30 秒检查远端更新。可在同步窗口点「Sync now」。
- 等「…」显示「Synced · GitHub」后再关闭标签页或换电脑。断网时请保持标签页打开，重连后会重试。刷新后重新解锁可恢复该标签页的待同步草稿，关闭标签页可能丢失未同步内容。
- 每篇笔记对应默认分支的一个 `notes/<id>.json` 文件。多端同时编辑时，冲突版本会另存为 “(conflict copy)”。删除时当前版本的正文变为空，原文仍在私有仓库的 Git 历史里。恢复时可将历史版本的完整 JSON 复制回原路径并提交。

## 发布到个人博客

1. 打开一篇笔记，点「… → Publish to Blog」。预览会读取公开的博客目录。检查网址、摘要和全文，折叠的答案也会公开。
2. 点「Create on GitHub」创建独立的 fine-grained token。只选择网站仓库 `yfang777/yfang777`，授予 Contents 的 **Read and write** 权限。每次发布时在 Website token 输入框里粘贴，应用不会保存它。
3. 点「Publish post」新增文章，或点「Update post」更新原文。应用会把当前文章和 `blog.html` 一起提交到网站仓库的 `main` 分支。GitHub Pages 部署后可在 [博客](https://yfang.info/blog.html) 查看。

首次发布时，标题与旧文章一致（忽略开头的日期）会沿用原网址。之后即使修改笔记标题，网址也会保留。日常编辑、私有同步和删除笔记都不会自动修改公开文章。

## 更新 GitHub Pages

把网页源码推送到 `yfang777/notes` 后，到 Actions → Publish Notes → Run workflow 手动部署。工作流运行 `npm test`、`npm run build`，只发布 `dist/`。请保持数据仓库 `yfang777/notes-data` 私有。
