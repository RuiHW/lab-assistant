# 个人湿实验科学助手 · 三端（Windows / macOS / Android）移植与发布指南

本仓库采用**一份核心源码、四端共享运行**架构，将已有核心逻辑与 `GelNote` 100× 优化引擎直接打包到三大平台：

| 平台 | 运行载体 | 本地存储 | 同步与 MCP 联动 | 系统级提醒 |
| :--- | :--- | :--- | :--- | :--- |
| **Windows / macOS** | Tauri v2 桌面端（`.exe`/`.msi`/`.dmg`，约 10 MB） | 本地分片文件夹（可直选网盘同步目录） | 直连电脑同步盘与 **MCP Server 无缝共用**；或系统浏览器 OAuth PKCE 直连 Drive | 桌面系统弹窗提醒（倒计时 & 笼位） |
| **Android** | Capacitor 6 原生 `.apk` | App 私有持久目录（清理浏览器缓存不丢数据） | Chrome Custom Tabs OAuth PKCE + 5 秒防抖分片同步；支持相机直拍胶图 | 原生高优先级频道闹钟（锁屏可响） |
| **Web / PWA** | `npm run serve` 或静态 HTTPS | IndexedDB v3（含 `media` Blob 独立仓，默认零示例数据） | Google Identity Services OAuth 2.0 | 前台浏览器通知 |

---

## 一、免配置三端自动构建（GitHub Actions，推荐）

当前仓库已内置 [.github/workflows/build-release.yml](file:///home/antigravity/lab-assistant/.github/workflows/build-release.yml)，即使你手头只有一台电脑，也可以利用 GitHub 云端跑通三端打包：

1. 将本仓库推送到你的 GitHub 仓库（`main` 分支）。
2. 打开 GitHub 仓库的 **Actions** 页，选择 **Build & Release (Win / Mac / Android / PWA)** → 点击 **Run workflow** 即可在几分钟内产出：
   - **Windows 安装包**：`windows-installers`（`.exe` / `.msi`）
   - **macOS 安装包**：`macos-dmg-aarch64-apple-darwin`（Apple Silicon M 系列）和 `macos-dmg-x86_64-apple-darwin`（Intel 芯片）
   - **Android 安装包**：`android-apk`（默认包含免签名可直接侧载安装的 `app-debug.apk`）
3. 如果想直接生成 **GitHub Release 发布页**：给代码打上版本标签并推送：
   ```bash
   git tag v0.3.0 && git push origin v0.3.0
   ```

### 可选：启用正式签名 Android Release APK

若后续希望输出正式签名 `app-release.apk`，在 GitHub 仓库 **Settings → Secrets and variables → Actions** 中添加以下 4 个 Secrets 后重新触发构建即可：

| Secret 名称 | 说明 |
| :--- | :--- |
| `ANDROID_KEYSTORE_BASE64` | `base64 -w0 release.keystore` 编码后的密钥库内容 |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore 密码 |
| `ANDROID_KEY_ALIAS` | 密钥别名 (`alias`) |
| `ANDROID_KEY_PASSWORD` | Key 密码 |

---

## 二、Windows / macOS 桌面端使用与 MCP 共享设置

### 1. 与本地 MCP Server 共用 Google Drive 同步盘（最简单、免再次 OAuth）
1. 在电脑上安装官方 **Google Drive 桌面客户端**（例如同步目录在 `G:\我的云端硬盘\LabAssistant` 或 `~/Google Drive/My Drive/LabAssistant`）。
2. 打开 **湿实验助手桌面端 → 右上角设置 ⚙️ → 存储引擎**：
   - 点击 **「选择本地同步目录」**，选中上述 `LabAssistant` 文件夹。
   - 点击 **「复制桌面 AI MCP 配置 JSON」**，粘贴到 Claude Desktop / Cursor / Antigravity 的 MCP 配置文件。
3. 桌面端与 MCP Server 读写完全一致的分片 JSON 结构（`cohorts/`、`biobank/`、`assays/`、`schedules/`、`templates/`、`recipes/`、`dilutions/`、`audit_logs/`）。AI 通过 MCP 修改数据后，切回桌面端窗口会自动重载最新状态。

### 2. macOS 首次打开未签名安装包提示处理
由于 GitHub Actions 默认构建未付费 Apple Developer 公证的开源个人应用，macOS 首次双击打开如提示“无法验证开发者”或“已损坏”，在终端运行一次即可放行：
```bash
sudo xattr -cr /Applications/湿实验助手.app
```

---

## 三、Android 端安装与 Google Drive OAuth 配置

### 1. 权限说明
- 安装 `app-debug.apk` 后，打开 **设置 ⚙️ → 系统级提醒与动物巡检闹钟 → 申请通知权限**（默认每日 **09:00** 推送当天待检查小鼠笼位，可在设置页自由修改时间并点击「发送测试通知」验证）。
- 在 Tab 3 **「核酸电泳与基因型回写 → 真实胶图标注」** 中可直接点击 **「📷 相机直拍胶图」** 现场拍胶进行 256-LUT 处理和 Marker 条带标注。

### 2. Google Drive 云同步跨端凭据配置
因为 Google OAuth 安全性限制不同平台使用各自的凭据类型：
1. 在同一个 Google Cloud Console 项目下分别添加 **Google Drive API**（作用域 `https://www.googleapis.com/auth/drive.file`）：
   - **Web / PWA**：「Web 应用」Client ID。
   - **Windows / macOS 直连模式**（不经过桌面同步盘时）：「桌面应用 (Desktop app)」Client ID 与 Client Secret（填在桌面端设置页）。
   - **Android APK**：创建「Android」OAuth 客户端（包名填 `com.labassistant.app`，填入你的签名证书 SHA-1），记住生成的客户端前缀 `123456-xxxx`。
2. 触发 Android 构建时，在 GitHub Actions `workflow_dispatch` 的 `google_android_reversed_client_id` 输入框（或仓库 Actions Variable `GOOGLE_ANDROID_REVERSED_CLIENT_ID`）填入 `com.googleusercontent.apps.123456-xxxx`，打包脚本会自动写入 `AndroidManifest.xml` 深链回调，实现 Chrome Custom Tabs 安全登录回跳。

---

## 四、本机手动构建参考（如有本地工具链）

```bash
# 1. 生成全平台图标与 dist/web 打包资源
npm run icons && npm run build:web

# 2. Windows / macOS 本地构建桌面端 (需 Rust + Tauri 依赖)
cd apps/desktop && npm install && npm run icons && npm run build

# 3. Android 本地构建 APK (需 Java 21 + Android SDK)
cd apps/mobile && npm install && npm run android:init && npm run android:build:debug
```
