# 上线屏蔽 AI 对话（正式版）操作说明

> 状态：2026-12-02 起，`release/launch-1.0` 分支用于**正式版上线**（AI 关）；`feature/dongao-island` 继续开发 AI 对话，用于**项目汇报 / 体验版演示**（AI 开）。

## 1. 为什么不能靠运行时判断环境

官方文档「[wx.getAccountInfoSync](https://developers.weixin.qq.com/miniprogram/dev/api/open-api/account-info/wx.getAccountInfoSync.html)」对 `envVersion` 的合法值写着：`develop` = 「开发版，**提交代码审核时默认使用开发版进行审核**」。

也就是说提审时审核员看到的是 `develop`，不是 `release`。用 `envVersion === 'release'` 挡入口，挡不住审核这一步。

另外 tabBar 是 `app.json` 里的静态配置，运行时删不掉「问问遛遛」这一项（`wx.setTabBarItem` 只能改图标和文字，不能增删项）；要做动态 tabBar 得整套换自定义 tabBar 组件，代价远超本次目的。

结论：**正式版和体验版必须是两个代码包**，用分支区分，不能用一个包加运行时开关。

## 2. 两个包分别从哪来

| 用途 | 分支 | 工作目录 | `dongaoChatEnabled` | tabBar |
| --- | --- | --- | --- | --- |
| 正式版（提审 / 上线） | `release/launch-1.0` | `D:\liuliu-minimap-release` | `false` | 3 项：探索 / 历史足迹 / 我的 |
| 体验版（汇报演示） | `feature/dongao-island` | `D:\liuliu-minimap` | `true` | 4 项：多「问问遛遛」 |

两个目录是同一个仓库的两个 `git worktree`，共用 `.git`，各自检出各自分支，互不干扰；不需要来回 `git checkout`。

## 3. 上传顺序（先设体验版，再传正式版）

1. 在 `D:\liuliu-minimap` 用微信开发者工具上传 **AI 开的包**，版本号如 `1.0.0-trial`，备注写明「体验版演示用」；
2. 小程序后台 → 管理 → 版本管理 → 开发版本 → 把这一份**设为体验版**；
3. 在 `D:\liuliu-minimap-release` 上传 **AI 关的包**，版本号如 `1.0.0`；
4. 小程序后台 → 开发版本里这一份 → **提交审核** → 通过后发布。

坑：官方文档写明「开发版本只保留每人最新的一份上传的代码」，第 3 步会把第 1 步的**开发版本**顶掉。体验版是后台单独选定的一份，不受这次覆盖影响，但**上线前回后台核对一次体验版的版本号仍是 `1.0.0-trial`**，别让演示当天扫码进的是没 AI 的包。

## 4. 这个分支改了什么

只改入口与开关，AI 逻辑一行没删：

- `miniprogram/utils/config.js`：`dongaoChatEnabled: false`
- `miniprogram/app.json`：tabBar 去掉「问问遛遛」一项（`pages/chat/chat` 仍注册，只是不可达；图标文件 `images/tab-catface*.png` 保留，恢复时不用重新找素材）
- `scripts/verify_dongao_shell.js`、`scripts/verify_dongao_chat_panel.js`：tabBar 断言改为「跟随开关」（开关开 = 四项含 chat，关 = 三项不含 chat），两种状态都能自检
- 本文 + `docs/遛遛东澳二期设计说明.md`（§4.9 备注 + 变更记录 v1.13）+ `AGENTS.md` 一行口径

没动：`components/chat-panel`、`pages/chat`、`services/chat.js`、`services/api.js` 的 `dongaoChat` 端点、云函数 `dongaoChat`、语料、记录页「问」浮标代码（本来就由开关门控），以及任何漫步 / 打卡 / 足迹 / 画像 / 同行链路。

## 5. 审核口径

- 审核员拿到的包里没有 AI 入口：tabBar 无「问问遛遛」，`pages/chat` 不在任何可点路径上，记录页浮标不渲染；
- 后台「服务类目」不要勾 AI / 深度合成相关项；
- 「回复由 AI 生成，仅供参考」标注是类目硬要求，只存在于对话面板内部，屏蔽后不渲染，恢复时随面板一起回来，不用单独补；
- 云函数 `dongaoChat` 保持部署（客户端不调用就不产生内容），以后恢复不用重新部署，也不用动环境变量。

## 6. 提审清单

后台配置（备案 / 类目 / 隐私指引 / 地理位置接口权限 / 域名 / 客服）、上传顺序、审核备注模板与自检命令，统一见 [提审清单-东澳岛.md](D:/liuliu-minimap-release/docs/提审清单-东澳岛.md)。

## 6.1 验证

```bash
cd D:/liuliu-minimap-release
node scripts/verify_dongao_shell.js        # tabBar = 三项
node scripts/verify_dongao_chat_panel.js   # 开关分支 + tabBar 跟随开关
node scripts/verify_dongao_chat_entry.js   # 记录页浮标按开关门控
node scripts/verify_doc_code_regressions.js
```

2026-12-02 在 `release/launch-1.0` 上跑过 14 个静态脚本全部通过（shell / chat_entry / chat_panel / chat / chat_full / flow / profile / profile_page / profile_prompt / rank / spots / walk / card / doc_code_regressions）。

未验证：开发者工具与真机里的实际渲染。本次没有渲染逻辑改动，只删掉一个 tab 项；但**首次上传前建议在开发者工具里扫一眼 tabBar 和记录页**，确认没有残留的「问问遛遛」入口。

## 7. 以后拿到企业主体怎么恢复

```bash
git checkout release/launch-1.0
git revert <屏蔽提交 sha>        # 开关 / tabBar / 断言一次回到 AI 开
node scripts/verify_dongao_shell.js
```

或者直接把 `feature/dongao-island` 的最新代码合进 `release/launch-1.0`（AI 相关文件本来都在，只是开关不同）。恢复后仍要先补齐 AI 类目材料（算法备案 / 合作协议 / 生成标注），见 `docs/遛遛东澳二期设计说明.md` §9。

## 8. 收工清理

```bash
git -C D:/liuliu-minimap-release status   # 先确认没有未提交改动
git worktree remove D:/liuliu-minimap-release
```

上线稳定、不再需要单独出正式版包之后，可以删掉这个 worktree；分支 `release/launch-1.0` 和 tag 建议留着，作为「这次上线到底是哪份代码」的凭证。
