# 个人湿实验科学助手（Lab Assistant + GelNote 整合版 MVP）

面向**分子生物学与动物实验**的离线优先个人工作台（Web PWA + 本地 stdio MCP Server），实现从**动物个体 → `-80℃` 冻存样本 → 分子孔板 / 凝胶电泳条带 → 基因型回写**的全链路分片溯源。

---

## 一、Monorepo 架构与零依赖设计

```text
lab-assistant/
├── packages/
│   ├── shared/        # 分片 Schema 严格校验、Master Mix/缓冲液/微量稀释换算与终点取材分配
│   ├── gelnote-core/  # 100× 性能优化的纯粹胶图与条带标注算法库
│   ├── crispr-qc-core/# 零依赖原生 ESM CRISPR-Cas9 纳米孔扩增子测序 BGZF/BAM + FASTQ 离线质控与 1440×1000 SVG 引擎
│   ├── web/           # 零构建离线 PWA（IndexedDB v3 / 零内置演示数据 / 完整自录入与删除 / 4 大工作台 Tab）
│   └── mcp-server/    # 零外部依赖 Node 22 stdio MCP Server + 写前快照审计 + CLI 回滚工具
├── apps/
│   ├── desktop/       # Windows (.exe/.msi) & macOS (.dmg) Tauri v2 桌面端壳（直读本地分片目录 + MCP 共用）
│   └── mobile/        # Android (.apk) Capacitor 6 原生壳（Release 永久签名覆盖更新 + Chrome 外部 OAuth PKCE + 小米 2×4 今日桌面微件）
├── .github/workflows/
│   └── build-release.yml # GitHub Actions 三端自动打包与 Release 发布流水线
└── scripts/
    ├── generate-app-icons.mjs # 全平台图标 PNG 生成
    ├── prepare-web-dist.mjs   # 零依赖打包 dist/web 供桌面端与安卓封装
    ├── build-standalone.mjs   # 打包零网络单文件 HTML 原型 (dist/lab-assistant-preview.html)
    └── serve.mjs              # 本地静态开发预览服务器
```

> **Windows / macOS / Android 三端打包、签名、Drive OAuth PKCE 与系统提醒配置**，请查看 **[三端移植与发布指南 (CROSS_PLATFORM_GUIDE.md)](./docs/CROSS_PLATFORM_GUIDE.md)**。

---

## 二、GelNote 核心功能深度整合与 100× 性能优化

在保留 GelNote **保守标定红线**（**绝不修改原图像素**、**条带总数与 Marker 型号不匹配时强制清除 `bp` 并标记 `needsReview=true`**）的前提下，对核心胶图处理与标注管线进行了深度重构与性能优化：

1. **消除交互期 `toDataURL` 全量 PNG 编码**：交互渲染与亮度/对比度/Gamma 调节直接通过 `ctx.putImageData()` + Canvas 矢量叠加完成，仅在用户主动点击「导出 2× / 600 DPI PNG」时才序列化编码。
2. **256 项 Tone LUT 查找表**：以每通道 `Uint8Array(256)` 替代逐像素重复调用 `Math.pow`，滑块拖拽与动画切换可稳定运行于 `requestAnimationFrame`（60 FPS）。
3. **两阶段缓存管线 (`GelImagePipeline`)**：几何变换（旋转 / 镜像 / 裁边）与像素调色解耦缓存；仅调节亮度、对比度、反相等参数时零成本复用几何缓存。
4. **可分离 $O(N)$ 盒式滤波 (`boxBlurFloat32` / `boxBlurRgba`)**：替代四层嵌套邻域循环，复用同一基础模糊实现背景均衡化、去噪与锐化。
5. **修复导出可见性 Bug 与代码去重**：导出渲染严格遵循 `marker.visible`、`marker.nameVisible`、`band.labelVisible`；统一 `luminanceAt`、距离计算与文字避让算法至 `packages/gelnote-core`。
6. **媒体仓与 JSON 解耦**：IndexedDB 升级为 **v3**，增加独立 `media` 对象仓存储凝胶原图 `Blob` 及 `dilutions` 分片仓；`assays/*.json` 仅存 `mediaId`、SHA-256 与轻量 `gelnote-result` sidecar，避免大图片 Base64 重复落盘与同步阻塞，且启动时默认零示例数据。

---

## 2.5 CRISPR-Cas9 纳米孔扩增子测序质控（Tab 3 · CRISPR 测序质控）

内置零外部依赖的纯原生 ESM 引擎 [`packages/crispr-qc-core`](./packages/crispr-qc-core/)（基于浏览器原生 `DecompressionStream('gzip')` 与 BAM 二进制解码，无需 Python/WASM）：

- **桌面端 / 电脑端全流程本地离线分析**：支持单样本及**整批平铺目录自动配对**（`.ref.sort.bam` + `.fastq/.fastq.gz` + 可选 `.seq/.fasta`），完整实现概率空间 Phred Q 过滤、多联体及双端引物全长过滤、外显子（FS/IF/WT）与内含子模式切换、WT 阴性对照噪音扣减与动物基因型档案回写。
- **高密度出版级导出**：内嵌展示 `1440×1000` 横版三联矢量 SVG 报告，并支持浏览器本地光栅化导出 **2× Retina (`2880×2000`) PNG**、矢量 SVG、BOM UTF-8 质控/等位基因 CSV 及 `>Reference` 表头 `Reference.fasta`。
- **Android 手机端自动切换只读浏览模式**：检测到 Capacitor 原生手机环境后自动隐藏重型 `.bam`/`.fastq` 解析入口，专注查看由云盘同步过来的统计 KPI、1440×1000 横向可滑图谱与 Top 等位基因表格。

---

## 三、本地运行、测试与独立预览

前置环境：**Node.js >= 22**（零外部 npm 依赖，离线开箱可运行）。

```bash
# 1. 运行全套 5 个核心包的单元测试与 MCP/GelNote/CRISPR QC 测试
npm test

# 2. 启动本地 Web PWA 预览服务 (默认端口 4173，可通过 PORT=8080 npm run serve 指定)
npm run serve

# 3. 构建单文件离线原型 HTML (自动完成 vm.Script 语法检查)
npm run build:standalone
```

---

## 四、Google Cloud `Client ID` 配置指南（Google Drive 多端分片同步）

未配置 `Client ID` 时，应用自动优雅降级为纯本地 IndexedDB 模式，并在右上角设置弹窗提供完整 JSON 备份导入/导出。若需开启 `/LabAssistant` 多端分片同步：

1. 登录 [Google Cloud Console](https://console.cloud.google.com/)，新建或选择项目，在 **API 和服务 → 库** 中启用 **Google Drive API**。
2. 配置 **OAuth 同意屏幕**：选择「外部 (External)」，将你的 Google 账号加入测试用户，并添加最小作用域：
   - `https://www.googleapis.com/auth/drive.file`
3. 在 **凭据 → 创建凭据 → OAuth 客户端 ID** 中选择「Web 应用」，将你的访问源加入 **已获授权的 JavaScript 来源**（例如 `http://localhost:4173` 或你的私有托管域名）。
4. 复制生成的 Client ID，填入页面右上角 **设置 ⚙️ → Google Drive Client ID** 输入框（或在部署注入 `window.__LAB_CONFIG__ = { googleClientId: "..." }` / `VITE_GOOGLE_CLIENT_ID`），点击「连接并授权 Google Drive」。

### 同步与安全边界
- **5 秒防抖推送**：本地写入后 5 秒防抖合并推送至网盘 `/LabAssistant/{cohorts,biobank,assays,templates,schedules,recipes,dilutions,audit_logs}/`。
- **并发冲突保护**：上传前比对远端 `modifiedTime`，一旦检测到多端并发修改，**严禁静默覆盖**，自动另存为 `*_conflict_{deviceId}.json` 并提示人工合并。
- **原始测序与胶图隐私边界**：`.bam` / `.fastq` / `.seq` 原始测序文件仅在本地内存解析，**永不持久化到云盘**，仅轻量质控结果随 `assays/` 同步（方便手机端只读查看）；电泳原始大图默认**仅存本地 IndexedDB `media` 仓**，仅当你在 Tab 3「真实胶图标注」侧栏显式勾选 **「允许同步此胶图原图至云盘 `/LabAssistant/media/`」** 后才会推送原图。

---

## 五、接入桌面 AI 客户端的 MCP 配置示例 & 一键回滚

本地 stdio MCP Server 直接读写本地分片同步目录（`LAB_DATA_DIR`，可直接指向你的 Google Drive 桌面同步 `/LabAssistant` 目录）。

### 桌面 AI 客户端 MCP JSON 配置（Claude Desktop / Cursor / Antigravity）

```json
{
  "mcpServers": {
    "lab-assistant": {
      "command": "node",
      "args": ["/你的绝对路径/lab-assistant/packages/mcp-server/src/index.js"],
      "env": {
        "LAB_DATA_DIR": "/你的本地数据目录/LabAssistant",
        "MCP_MODE": "read-write",
        "ALLOW_DELETE": "false"
      }
    }
  }
}
```

### 已暴露工具与安全护栏

| 类别 | 工具名称 | 说明 |
| :--- | :--- | :--- |
| 只读 | `list_entities` / `get_entity` / `search_samples` | 按分片集合、ID 或冻存盒坐标/小鼠/组织检索 |
| 写入 | `upsert_cohort` / `log_animal_measurements` / `batch_store_samples` / `create_assay` / `apply_sop_template` / `save_dilution` | 全部经过 Schema 严格校验；修改已有文件前**强制先写入完整 `beforeSnapshot` 到 `audit_logs/`** |
| GelNote | `gelnote_list_marker_profiles` / `gelnote_inspect_image` / `gelnote_detect_lane` / `gelnote_record_result` | 支持零依赖 8-bit PNG 解码、保守条带匹配与基因型回写（绝不猜 `bp`、绝不往 JSON 内塞原图） |
| 审计恢复 | `rollback_audit_log` | 根据审计日志恢复修改前完整旧快照 |

- **权限控制**：设置 `MCP_MODE=read-only` 可锁定只读；除非显式设置 `ALLOW_DELETE=true`，任何实体删除操作均会被拒绝。

### 命令行一键回滚（CLI Rollback）

即使桌面客户端断连，也可直接用命令查看或恢复任意历史操作：

```bash
# 查看可回滚的操作日志列表
npm run rollback -- --dir /你的本地数据目录/LabAssistant --list

# 执行回滚（恢复到修改前完整快照）
npm run rollback -- --dir /你的本地数据目录/LabAssistant <logId>
```
