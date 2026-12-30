# Lab Assistant（科研小助手）— PRODUCT.md

## Product Mode
**Operate**（高频科研工具与实验台操作台）。界面首要目标是精密、克制、零冗余、低认知负荷，让熟悉湿实验流程的用户一步直达任务。

## Target Users & Real Usage Scenes
- **实验台 / 动物房移动端用户（`390×844`）**：常单手或佩戴丁腈手套操作，需要大触控热区、零横向滚动、清晰的状态对比度与极简卡片式入口。
- **桌面端分析与规划用户（`1280×800` 及以上）**：进行 qPCR 96 孔板布板/数据分析、CRISPR QC、跨日排期规划、批量表格编辑与键盘快捷键操作，重视首屏信息密度、对齐秩序与明确的键盘焦点。

## Core Modules
1. **今天（Today）**：进行中步骤倒计时、今日/逾期动物笼位巡检、当日取样清单、月/周统一日历（支持跨日排期色条、拖拽框选与自动归档）。
2. **动物（Animals）**：实验批次与笼位、繁育配笼与产仔（P14/P21 里程碑）、体重曲线。
3. **分子（Molecular）**：跑胶与 WB 分析、CRISPR 测序质控、一站式 qPCR 定量工作台（布板 / 加样打卡 / MIQE 2.0 分析）、通用孔板加样。
4. **样本库（Biobank）**：空间冻存库（网格 + 表格批量编辑 + 拍照导入）、抗体与试剂库、稀释计算器（支持精确 `V₁` / `V₂`、一步/两步与量程提醒）、Buffer / 试剂换算器、SOP 模板与变更记录。
5. **记录（Notebook / ELN）**：课题时间线实验记录与导出。

## Non-Negotiable Product Constraints
- **Zero built-in demo data**：所有集合初始为空数组，不预置示例小鼠、样本或排期。
- **Local-first & privacy**：数据优先存本机（IndexedDB / Tauri FS / Capacitor FS），Google Drive 为可选多端分片同步；AI 视觉密钥与快捷键配置严格仅存 `localStorage`，永不进入备份导出。
- **No nested modals**：删除/清空等危险操作一律使用行内二次确认，绝不弹窗套弹窗，绝不调用浏览器原生 `confirm`/`prompt`。
- **No `main` branch edits**：日常开发通过 Issue → 功能分支 PR 合并至 `release/v0.2.0`。
