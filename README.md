# Notes

一个支持 LaTeX 的个人笔记本。网页源码放在 `yfang777/notes`，笔记只同步到私有仓库 `yfang777/notes-data`。本机使用不需要登录或配置密钥。

## 在 Mac 上运行

使用 Node.js 22.12+ 或 24。在项目根目录运行 `npm ci`，然后运行 `npm run dev`。如果服务已在运行，直接打开 <http://127.0.0.1:5173/>。

本机笔记保存在浏览器里。导入时请使用原来的浏览器、用户配置和上述地址。`localhost` 和 `127.0.0.1` 的存储是分开的。

## 首次同步

1. 登录 GitHub 的 `yfang777` 账号。如果还没有数据仓库，[新建 notes-data](https://github.com/new?owner=yfang777&name=notes-data&visibility=private)。选择 **Private** 并勾选添加 README。请始终保持仓库私有，不要在数据仓库上启用 Pages。
2. [创建 Fine-grained personal access token](https://github.com/settings/personal-access-tokens/new?name=Notes&target_name=yfang777&contents=write)。Resource owner 选 `yfang777`，Repository access 选 **Only select repositories** 并且只选 `notes-data`，Contents 选 **Read and write**。其他权限保持默认。详见 [GitHub 的令牌设置说明](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)。
3. 在本机笔记页打开「… → GitHub sync」，粘贴令牌并点「Connect to GitHub」。如果仓库已有笔记，连接后可再次点「… → Synced · GitHub」查看导入选项。
4. 勾选需要的本机笔记，点「Copy selected notes」。原件保留在本机。相同 ID 的笔记不会重复导入。此后请在已连接的页面编辑，选择「Open local notes」仅会修改本机副本。

如果本机导入了同一篇笔记的新版，在「… → Synced · GitHub」中勾选「Update from this Mac」并确认，才会更新 GitHub 上的旧版。未勾选时会保留原有的云端版本。

令牌是密码，只粘贴到自己信任的笔记页面，切勿发送到聊天或写进仓库。应用在当前标签页的 sessionStorage 保存令牌，点击「Disconnect」清除它。在新电脑或新标签页使用时需再次输入。可为每台电脑创建单独的令牌，方便独立撤销。

## 同步和恢复

- 编辑时立即在当前标签页暂存。停止输入约 3 秒后自动保存到私有仓库，切换页面时也会尝试保存。切回页面或页面可见时每 30 秒检查远端更新。可以在「…」的同步窗口点「Sync now」。
- 等「…」显示「Synced · GitHub」后再关闭标签页或换电脑。断网时请保持标签页打开，重连后会重试。刷新页面能恢复该标签页的待同步草稿，关闭标签页可能丢失未同步内容。令牌过期可在同步窗口更换。
- 每篇笔记对应默认分支的一个 `notes/<id>.json` 文件。按文件版本检查冲突，同时编辑会把较晚提交的版本另存为 “(conflict copy)”。删除时当前版本的正文变为空，原文仍在私有仓库的 Git 历史里。恢复时可将历史版本的完整 JSON 复制回原路径并提交。

## GitHub Pages

确认可以发布后，把网页源码推送到 `yfang777/notes`。在该仓库的 Settings → Pages 选择 GitHub Actions，再到 Actions → Publish Notes → Run workflow 手动部署。工作流运行 `npm test`、`npm run build`，只发布 `dist/`，无需填写令牌或仓库变量。

部署后，在另一台电脑打开 <https://yfang777.github.io/notes/>，输入只授权给私有数据仓库的令牌，即可读取和编辑同一组笔记。
