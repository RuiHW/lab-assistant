# Lab Assistant — DESIGN.md

## Surface Mode & Visual Direction
**V3「实验室白瓷 × 瑞士实验记录本」(Benchtop Precision / Swiss Lab Ledger)** — Operate 模式，克制、精密、高信息密度但呼吸感清晰。以扁平 `1px` 细线和浅冷灰面差建立层级，彻底取消厚重卡片堆叠、悬浮投影与肥皂块圆角。

## Typography（严格 4 档）
单一无衬线族（系统中文无衬线 + 等宽数据族），所有数值 / 坐标 / 倒计时 / 日期数字开启 `font-variant-numeric: tabular-nums`。

| Token | Size | Role |
| :--- | :--- | :--- |
| `--lab-fs-xs` | `12px` | 元数据、角标、时间戳、日历色条、辅助说明、表头 |
| `--lab-fs-sm` / `--lab-fs-base` | `14px` | 正文、按钮、表单输入、表格主体、侧栏导航、笼位/步骤行标题 |
| `--lab-fs-h2` | `18px` | 区块主标题、弹窗标题、子页标题、工具栏标题 |
| `--lab-fs-h1` | `24px` | 页面主标题、计时器/稀释核心读数 |

禁止在一屏内引入 5 档及以上随意字号。

## Spacing Scale（严格 4 档）
仅使用 **`4 / 8 / 16 / 24 px`**（对应 `--lab-space-1` 至 `--lab-space-4`；允许 `0`），禁止 `13 / 17 / 22` 等随意数值。

## Precision Border-Radius Scale
始终满足 **外圆角 = 内圆角 + 间距（padding）**，拒绝 `24px` 肥皂块卡片与无意义的 `9999px` 胶囊汤：
- `--lab-r-sm: 4px`：分段控件内部激活项、微型代码标签、细小标记
- `--lab-r-md: 6px`：按钮、输入框、下拉框、普通标签、日期方格、品牌标识
- `--lab-r-lg: 8px`：分段切换器外框（`4px + 4px padding`）、表格/容器外框、抽屉
- `--lab-r-xl: 12px`：弹窗（`.lab-modal`）、移动端极简入口卡片（`.lab-hub-card`）
- 圆形仅用于 `6–8px` 状态圆点与侧栏微型计数徽标。

## Color, Saturation & Contrast
- **90% 中性 / 10% 强调**：默认 `tongji-light` 采用纯白实验室瓷面主画布（`#FFFFFF`）、超浅中性冷灰侧栏（`#F6F7F9`）与克制实验室钴蓝（`#164E87`），剔除泛青/发蓝灰底。
- 保留全部 **7 套低饱和主题**（`tongji-light`、`tongji-dark`、`light`、`dark`、`mono-paper`、`academic-violet`、`warm-sepia`），浅色正文 `#1A1A1A`（非纯黑），强调色饱和度 `< 70%`。
- **WCAG AA 对比度底线**：正文、弱说明文字（`--lab-text-muted`）与警示文字（`--lab-amber`）在各自底色上均须达到 **≥ 4.5:1**。
- 扁平层级：`--lab-shadow-sm/md` 在工作台内以 `1px solid var(--lab-border)` 细线替代，无厚重阴影。
- 醒目彩色标签仅用于需要处理的异常/紧急状态（逾期、今日待查、冲突副本、库存偏低等），常规空态与默认信息使用弱文本。

## Layout Architecture
- **桌面端外壳（`>780px`）**：
  - 左侧可折叠侧栏 `.lab-rail`：`200px ↔ 56px`（水平图标 + 文字，`localStorage` 记忆折叠态），顶部 `24×24`（`6px`）品牌标识 + 折叠按钮，底部固定 **Google Drive 同步状态** 与 **设置** 入口，彻底解放顶栏。
  - 极简顶栏 `.lab-header`：`48px` 高，`1px` 底分隔线，仅放当前模块标题 + 搜索入口（无 `Esc`/`⌘K` 键帽提示）+ 本地存储状态徽标。
  - 全出血工作区 `.lab-main`：二级导航 `.lab-subtabs` 贴边贯穿顶栏下方，使用下划线激活指示（`bottom: 0` + `overflow-y: hidden` 避免滚动条裁切）；次级内容区统一 `.lab-page-pad`（`16px 24px`）。
- **核心模块布局**：
  - **今日工作台**：双栏工作台（左：单行精密计时条 + 印刷级细线月/周日历 + 可折叠排期管理；右：`352px` 固定行动栏显示当日日程、待处理笼位与取样清单）。
  - **实验动物**：按队列分组的细线结构化列表（每笼单行 + 底部紧凑可点击小鼠条；点击笼位行展开内联小鼠表格，告别 4 层套娃卡片）。
  - **分子实验 / qPCR**：紧凑工具栏 + 全出血高专注 96 孔板画布（左 `248px` 分隔线面板 + 右孔板与底部 Master Mix 条）。
  - **稀释计算器**：单样模式左 `420px` 表单、右浅底 `24px` `tabular-nums` 结果读数双栏分屏。
- **移动端（`≤780px`）**：
  - 顶部保留精简标题、搜索、同步指示与设置齿轮；底部原生固定底栏 `.lab-nav-mobile`。
  - 子模块入口使用极简卡片式 `ModuleHub`（`12px` 圆角，无圆框套圆框）。
  - 全局 `390×844` 零横向溢出（含 9×9 冻存盒、96 孔板、qPCR Q3），主交互热区 **`≥ 40px`**。

## Focus & Interaction Rules
- **全局焦点环**：所有交互元素必须有清晰 `:focus-visible` `2px` 主题主色轮廓（`outline-offset: 2px`）。
- **零 specificity 污染**：重置按钮/输入字体仅用 `:where(.lab-app button, ...)`，绝不使用 `.lab-app button { color: inherit; }` 覆盖主按钮文字色。
- **克制 Chrome**：无网页式页脚（隐私政策/GitHub 链接收口至设置中心底部）；Toast 固定顶部居中、最多 1 条、驻留 `2.8s`、`pointer-events: none` 外壳；无左侧纯装饰彩条；无按钮尾随 `→` 箭头；无非 AI `✨` 图标；无弹窗套弹窗。
