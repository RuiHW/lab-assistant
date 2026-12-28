## 核心更新要点 / Highlights
- **中文标题**：简要说明本版本核心功能与用户价值。
  *Short English summary of the highlight.*

## 修复清单 / Fixes
- 修复了什么问题及其影响范围。
  *Description of the fix and affected platform/module.*

## 多平台安装与升级说明 / Multi-Platform Installation & Upgrade
| 平台 / Platform | 安装包 / Artifact | 安装与升级说明 / Notes |
| :--- | :--- | :--- |
| **Windows (x64)** | `LabAssistant_x.y.z_x64-setup.exe` / `.msi` | 双击安装或覆盖升级（本地数据保留）。 |
| **macOS (Universal)** | `LabAssistant_x.y.z_universal.dmg` | 同时支持 Apple Silicon 与 Intel。首次打开若提示未公证，执行 `sudo xattr -cr /Applications/湿实验助手.app`。 |
| **Android** | `LabAssistant-x.y.z-android.apk` | 正式永久签名（`versionCode <CODE>`），可直接覆盖升级，无需卸载或重新授权。 |
| **Web / 离线版** | `lab-assistant-preview.html` / GitHub Pages | 在线版自动更新：[Lab Assistant PWA](https://ruihw.github.io/lab-assistant/)；离线单文件双击即可使用（不含网页 OAuth）。 |

**Full Changelog**: https://github.com/RuiHW/lab-assistant/compare/<prev_tag>...<new_tag>
