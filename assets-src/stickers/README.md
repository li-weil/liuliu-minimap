# 海风贴纸源文件（不打包）

这里是小程序里 `miniprogram/assets/stickers/*.png` 的 SVG 源文件。
只用于改图；不参与小程序打包（在 miniprogramRoot 之外）。

## 改图流程

1. 编辑/新增 `*.svg`（画布 200×200，线稿 + 少量淡彩，白色描边是贴纸刀模）。
2. 用本机 Chrome headless 导出透明 PNG（320×320）：

```bash
CHROME="C:/Users/admin/AppData/Local/ms-playwright/chromium-1228/chrome-win64/chrome.exe"
for f in assets-src/stickers/*.svg; do
  n=$(basename "$f" .svg)
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars \
    --default-background-color=00000000 --window-size=320,320 \
    --screenshot="D:/liuliu-minimap/miniprogram/assets/stickers/$n.png" \
    "file:///D:/liuliu-minimap/$f"
done
```

3. 重启/刷新模拟器看效果（贴纸是本地 PNG，`<image>` 可直接引用）。

## 约定

- 墨线 `#3f382e`，淡彩只用海绿 `#2f6f6a` / 朱红 `#a55449` / 沙色 `#b99a6b`，与 `--m4-*` 色板一致。
- 每张内容收在画布中间 80% 区域，四周留白，方便 CSS 用方形尺寸缩放。
- 贴纸只做点缀：每屏 1–2 枚，不压正文，`pointer-events: none`。
- 组件内使用时注意样式隔离：组件 wxss 里自己写绝对定位尺寸，不要依赖全局 `.j-sticker`。
