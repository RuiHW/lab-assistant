# Lab Assistant — DESIGN.md

## Surface Mode
**Operate**（克制、精密、熟悉感优先，拒绝装饰性花哨与 AI 模板味）。

## Typography（严格 4 档）
单一无衬线族（系统中文无衬线 + 等宽数据族），所有数值/坐标/倒计时/日期数字开启 `font-variant-numeric: tabular-nums`。

| Token | Size | Role |
| :--- | :--- | :--- |
| `--lab-fs-xs` | `12px` | 元数据、角标、时间戳、日历药丸/色条、辅助说明、导航短标签 |
| `--lab-fs-sm` / `--lab-fs-base` | `14px` | 正文、按钮、表单输入、表格主体、笼位/步骤行标题 |
| `--lab-fs-h2` | `18px` | 卡片主标题、弹窗标题、子页标题 |
| `--lab-fs-h1` | `24px` | 页面主标题、倒计时主数字 |

禁止在一屏内引入 5 档及以上随意字号。

## Spacing Scale（严格 4 档）
仅使用 **`4 / 8 / 16 / 24 px`**（对应 `--lab-space-1` 至 `--lab-space-4`；允许 `0`），禁止 `13 / 17 / 22` 等随意数值。

## Nested Border-Radius Formula
始终满足：**外圆角 = 内圆角 + 间距（padding）**。
- `.lab-subtabs`：`padding: 4px` + 子项 `8px` → 外圆角 `12px`。
- 移动端 `.lab-card`（`≤780px`）：`padding: 8px` + 内组件 `8px` → 外圆角 `16px`。
- 桌面端 `.lab-card`：`padding: 16px` + 内组件 `8px` → 外圆角 `24px`。

## Color, Saturation & Contrast
- 7 套低饱和主题（默认 `tongji-light` 同济蓝白），正文 `#1A1A1A`（浅色）非纯黑，强调色饱和度 `< 70%`。
- **WCAG AA 对比度底线**：正文、弱说明文字（`--lab-text-muted`）与警示文字（`--lab-amber`）在各自底色上均须达到 **≥ 4.5:1**。
- `tongji-light` 基准：`--lab-text-muted: #56697F`、`--lab-amber: #8C5618`；`light` 基准：`--lab-text-muted: #5A625C`、`--lab-amber: #8C5618`；`warm-sepia` 基准：`--lab-text-muted: #665745`、`--lab-amber: #844F18`；`mono-paper` 基准：`--lab-text-muted: #5A5A62`。
- 醒目彩色标签仅用于需要处理的异常/紧急状态（逾期、今日待查、冲突副本、库存偏低等），常规空态与默认信息使用弱文本。

## Focus, Touch & Responsive Rules
- **键盘焦点环（强制）**：所有交互元素（按钮、链接、输入框、选择框、日历格、排期色条、复选框）必须有清晰可见的 `:focus-visible` `2px` 主题主色轮廓（`outline-offset: 2px`）。
- **移动端触控热区（`≤780px`）**：主要按钮、筛选胶囊、顶栏图标与日历翻页按钮最小高度 **`≥ 40–44px`**，禁止 `23×34px` 级窄小热区；`390×844` 下全局零横向溢出（含 9×9 冻存盒、96 孔板、qPCR Q3）。
- **单入口去重与克制 Chrome**：
  - 设置入口：桌面端仅保留左下角 Rail 底部齿轮，移动端仅在顶栏显示齿轮；设置弹窗无多余底部「完成」栏（靠右上角 `✕` / `Esc` 关闭）。
  - 隐私政策与 GitHub 链接收口至设置中心底部，主工作台不放网页式页脚。
  - Toast 固定顶部居中、最多 1 条、驻留 `2.8s`、`pointer-events: none` 外壳不遮挡弹窗按钮与底部导航。
  - 移除表面 `Esc` / `⌘K` 键帽提示；禁止卡片左侧纯装饰彩条；禁止对非 AI 确定性功能使用 `✨` 星星图标；避免 3 层及以上套娃边框，优先用浅底色差与间距分层。
- **导航分离**：桌面端（`>780px`）使用顶部横向 `.lab-subtabs` 标签栏；移动端（`≤780px`）使用极简卡片式 `ModuleHub`（无数量角标、无圆框套圆框）。
- **日历归属规则**：月视图每周为独立区块，本周日期数字置顶，跨日排期色条紧贴本周日期下方，周与周之间保留清晰分隔，避免跨周归属歧义。
