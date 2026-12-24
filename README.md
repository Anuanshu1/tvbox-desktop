# TVBox Desktop（电脑 / 安卓手机 / TCL 智能电视）

纯白极简多端影视聚合客户端，支持自动构建、在线视频源订阅与双端通用 APK。

## 下载与自动更新

- **最新自动构建 APK（手机 + TCL 电视通用）**：前往本仓库 **Releases → `latest`** 下载 `TVBox-v1.0.0.apk`
- **在线视频源订阅地址**（在软件「影视源 → 添加订阅」填入一次，后续点「同步」即可秒更源，无需重装）：
  ```text
  https://raw.githubusercontent.com/Anuanshu1/tvbox-desktop/main/sources.json
  ```

## 主要优化特性

- **13 个精选源**：前 8 个为直连高速实测源（`hhzy` / `guangsu` / `zdzy` / `jczy` / `wjzy` / `hnzy` / `ukzy` / `hyzy`），后 5 个为备用大站（`ffzy` / `lzi` / `dyttzy` / `bfzy` / `subo`）。
- **极速翻页与自动熔断**：每页固定 20 部（5×4 均衡网格），分类列表与浏览分页超时收紧至 5s，异常站点自动冷却 90s（不再拖慢每次翻页），并支持双端缓存与下一页预加载。
- **多源封面秒切与兜底**：优先高速图床 CDN，2.2s 超时自动切备用源封面，最后一张 4.5s 未出图自动回退渐变首字封面，告别灰框卡顿。
- **TCL 智能电视适配**：支持 Leanback 桌面横幅、方向键二维空间导航、全屏播放确认暂停/左右快进退/返回退出（修复重复进入同集不自动全屏与双倍 seek 问题）。
- **稳定性提升**：修复 Android `LocalServer` 连接断开释放与 `soTimeout`、`MainActivity` 异步回调生命周期防护及 WebView 释放、清空分类缓存同步清空浏览页缓存。

## 自动构建（GitHub Actions）

每次推送到 `main` 分支，GitHub Actions 会自动执行：
1. JS 语法校验
2. 打包 Android 后端与前端资源
3. 编译、对齐、签名并校验手机 + 电视通用 APK
4. 上传 Artifact 并自动更新 `latest` Release

> 推送 `v*` 标签会自动创建对应的版本 Release。若希望每次云端构建使用与本地相同的签名证书（支持无缝覆盖安装），请在仓库 **Settings → Secrets and variables → Actions** 中配置 `ANDROID_KEYSTORE_B64`、`KEYSTORE_PASS`、`KEY_ALIAS`。
