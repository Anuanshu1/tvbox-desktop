# 模块化源码结构（`src/`）

当前仓库正按 **分阶段迁移** 从历史预打包产物（`asar_build/out/`）过渡到模块化源码工程：

## Phase 1（已完成）
所有新增与核心算法逻辑已独立为纯 ESM 模块并纳入 CI 单元测试（[unit_tests.mjs](../scripts/unit_tests.mjs)）：

- `src/shared/category-filter.js`：分类可见性过滤规则
- `src/shared/m3u8-filter.js`：点播 M3U8 `#EXT-X-DISCONTINUITY` 异源贴片广告过滤（保守策略，绝不触碰直播与正片超过 30%）
- `src/shared/epg-parser.js`：零依赖 XMLTV 直播节目单解析与查询
- `src/shared/semver.js`：语义化版本比较、`versionCode` 计算与 `.srt → .vtt` 字幕转换
- `src/shared/remote-page.html`：手机扫码局域网推词 / 推源页面

## Phase 2（规划）
将 `asar_build/out/main/index.js`（Electron 主进程）与 `asar_build/out/renderer/`（React 19 + ArtPlayer + hls.js）逐步迁入 `src/main/` 与 `src/renderer/`，统一由 `electron-vite` 构建产出 `out/` 与 Android WebView bundle。
