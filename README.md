# TVBox Desktop（Windows / Android 手机 / TCL 智能电视）

纯白极简多端影视聚合客户端，支持 GitHub Actions 自动构建发布、Windows 安装器与便携版 EXE、手机 + 智能电视双端通用 APK 及在线视频源订阅。

## 下载与自动更新

前往本仓库 **[Releases → `latest`](https://github.com/Anuanshu1/tvbox-desktop/releases/tag/latest)** 下载最新自动构建产物：

- **Windows 安装版（NSIS 安装器）**：`TVBox-Desktop-Setup-v1.2.2.exe`
- **Windows 便携免安装版**：`TVBox-Desktop-Portable-v1.2.2.exe`
- **Android 手机 + TCL 智能电视通用版**：`TVBox-v1.2.2.apk`
- **在线视频源订阅地址**（在软件「影视源 → 添加订阅」填入一次，后续点「同步」即可秒更源，无需重装）：
  ```text
  https://raw.githubusercontent.com/Anuanshu1/tvbox-desktop/main/sources.json
  ```

## 主要优化特性

- **15 个高画质精选源**：按实测 1080P/高码率、连通性与图床可用性排序（`zdzy` / `ukzy` / `wjzy` / `ffzy` / `hhzy` / `jczy` / `guangsu` / `modu` / `suoni` 等），支持详情页实时画质码率探测与高画质优先选源。
- **6 维 M3U8 广告监测拦截**：覆盖片头贴片、重复插播块、加密密钥突变、文件名模式断层与运行期跳变监测，支持保守/平衡/激进三档灵敏度及 `]` 一键跳过广告。
- **暗夜影院 / 清新日间双主题**：支持顶栏一键切换主题、沉浸式环境光详情页、剧场宽屏播放与可折叠流诊断抽屉。
- **极速翻页与自动熔断**：每页固定 20 部（5×4 均衡网格），分类列表与浏览分页超时收紧至 5s，异常站点自动冷却 90s（不再拖慢每次翻页），并支持双端缓存与下一页预加载。
- **多源封面秒切与兜底**：优先高速图床 CDN，2.2s 超时自动切备用源封面，最后一张 4.5s 未出图自动回退渐变首字封面，告别灰框卡顿。
- **TCL 智能电视适配**：支持 Leanback 桌面横幅、方向键二维空间导航、全屏播放确认暂停/左右快进退/返回退出（修复重复进入同集不自动全屏与双倍 seek 问题）。
- **稳定性提升**：修复 Android `LocalServer` 连接断开释放与 `soTimeout`、`MainActivity` 异步回调生命周期防护及 WebView 释放、清空分类缓存同步清空浏览页缓存。

## 自动构建（GitHub Actions）

每次推送到 `main` 分支，GitHub Actions 会并行自动执行：
1. **Android + TV 构建（`ubuntu-latest`）**：JS 语法校验 → 打包 Android 前后端 → 编译、对齐、签名并校验通用 APK。
2. **Windows EXE 构建（`windows-latest`）**：JS 语法校验 → 安装运行依赖 → 使用 `electron-builder` 生成 NSIS 安装器 `TVBox-Desktop-Setup-v1.2.2.exe` 与便携版 `TVBox-Desktop-Portable-v1.2.2.exe`。
3. **自动发布（`publish-release`）**：汇总双端产物并自动更新 `latest` Release（推送 `v*` 标签会自动创建对应的版本 Release）。

> 若希望每次云端 APK 使用与本地相同的签名证书（支持无缝覆盖安装），请在仓库 **Settings → Secrets and variables → Actions** 中配置 `ANDROID_KEYSTORE_B64`、`KEYSTORE_PASS`、`KEY_ALIAS`。

## 免责声明（Disclaimer）

1. **仅供学习与技术交流**：本项目仅作为桌面端与移动端跨平台开发（Electron / Android WebView / 遥控器空间导航 / 自动化构建）的技术学习与个人研究示例，**不提供任何商业服务**。
2. **不存储、不制作、不分发任何音视频内容**：本软件本身不包含、不托管、不上传、不缓存、不分发任何受版权保护的影视资源。所有音视频数据与接口信息均来自第三方公开站点或用户自行添加的外部配置源，其内容、可用性、广告与水印及版权归属均与本项目及作者无关。
3. **第三方资源风险自担**：用户通过外部接口或订阅源访问第三方内容时，应自行甄别并承担全部风险（包括但不限于隐私安全、网络环境、内容合法性及广告提示等）。作者不对任何第三方接口的稳定性、准确性、合法性或由此产生的任何直接/间接损失承担责任。
4. **遵守当地法律法规**：请使用者严格遵守所在国家或地区的相关法律法规，**切勿将本项目用于任何侵权、盗版、商业盈利或其他违法违规用途**。如您所在地区不允许使用相关工具，请立即停止使用并删除全部文件。
5. **权利人通知与移除**：若您认为本仓库中的任何示例链接、配置或说明侵犯了您的合法权益，请通过 GitHub Issue 联系并附相关权属证明，经核实后将第一时间予以处理或移除。
