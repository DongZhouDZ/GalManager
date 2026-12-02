# GalManager 项目架构与维护指南

本文档面向开发者与后续维护者，用于快速定位模块、理解前后端数据流、规避已知坑点并进行功能扩展或调试。

---

## 1. 技术栈总览

| 层级 | 技术选型 | 说明 |
| :--- | :--- | :--- |
| 桌面壳 / 原生后端 | **Tauri 2** + **Rust** (Edition 2024) | 负责本地 SQLite、进程启动/监控/结束、目录与 Steam 扫描、HTTP 刮削、窗口状态持久化 |
| 前端框架 | **React 19** + **TypeScript 6** + **Vite 8** | 单页状态管理，零重型状态库依赖 |
| 样式与动效 | **Tailwind CSS v4** (`@tailwindcss/vite`) + **Motion** | 4 套全局即时切换主题变量、3D 倾斜卡片、页面/弹窗微动效 |
| 图标库 | **lucide-react** | 统一线性图标风格 |
| 本地数据库 | **SQLite** (`rusqlite` `bundled` 特性) | 内嵌编译，零外部 DLL 依赖，单文件便携存储 |
| 进程监控 | **sysinfo** | 监控游戏及 Locale Emulator 子进程生命周期、支持主动停止游戏 |
| 网络请求 | **reqwest** (`json` + `rustls-tls`) | 访问 VNDB API v2、Bangumi API v0、Steam 封面与下载缓存 |

---

## 2. 目录结构与文件职责索引

```text
GalManager/
├── data/                           # [便携数据目录，开发模式使用；已加入 .gitignore]
│   ├── galmanager.db               # SQLite 单文件主数据库
│   ├── window-state.json           # 窗口位置、尺寸与最大化状态持久化
│   ├── covers/                     # 本地缓存的封面图片
│   └── journal/                    # 本地保存的游玩履历截图
│       └── thumbs/                 # 640px 宽 WebP 轻量缩略图缓存（导出备份时自动跳过）
├── src/                            # 前端 React + TypeScript 源码
│   ├── main.tsx                    # React 入口（按 getCurrentWindow().label 分发主窗口 / quick-note 悬浮速记窗）
│   ├── App.css                     # Tailwind v4 入口、4 套主题变量、主题自适应阴影、柱状图动效、滚动条样式
│   ├── motion.ts                   # Motion 动画预设与过渡配置
│   ├── types.ts                    # 前后端共享类型、STATUS_META、THEME_PRESETS、JOURNAL_TYPE_META
│   ├── api.ts                      # Tauri invoke 封装、文件选择器、时长中文格式化工具
│   ├── journalLayout.ts            # 游玩履历双视图纯函数（月份分组、卡片分类、真 Masonry 最短列分栏、作品胶片轨排序与发色渐变、旧视图偏好兼容）
│   ├── journalThumb.ts             # 前端 Canvas 异步生成 640px WebP 缩略图并落盘缓存
│   ├── routeColors.ts              # 10 种 Galgame 经典发色色板与跨窗口同步路线配色 Store
│   ├── App.tsx                     # 顶层状态编排、全局右键接管、多选逻辑、事件监听、弹窗托管
│   └── components/
│       ├── Sidebar.tsx             # 左侧导航、自定义收藏夹管理、运行中停止按钮、NSFW 快捷开关
│       ├── HomeView.tsx            # 主页（Hero 沉浸大图、今/周/月/收藏速览、按最近游玩时间倒序的近期游玩卡片、三档随机抽签）
│       ├── GameGrid.tsx            # 海报墙 & 列表双视图、Ctrl+滚轮缩放、卡片右上角/右侧省略号菜单、拖拽排序、多选高亮、滚动位置恢复、空状态引导
│       ├── LibraryFilterBar.tsx    # 顶部多维筛选条（状态多选、社团搜索下拉、标签多选交集、启动来源切换与已选胶囊）
│       ├── GameDetail.tsx          # 沉浸式详情页、启动/停止、LE/Magpie 开关、评分/笔记、手动补录游玩时段、单游戏时长趋势柱形图、本作游玩履历联动
│       ├── GamePlaytimeChart.tsx   # 单游戏时长统计柱形图（日/周/月/年/全部 5 尺度切换、周期翻页与点击柱条下钻次级尺度）
│       ├── JournalView.tsx         # 游玩履历双视图（主视图「CG 手账画廊」真 Masonry 瀑布流+全宽通关横幅+常驻流动浮现 + 切换视图「作品胶片轨」拖拽惯性与翻页箭头 + 单作平行路线轨）
│       ├── JournalEditorModal.tsx  # 新建/编辑游玩履历弹窗（可搜索作品选择、可选攻略路线与代表色定制、Ctrl+V 剪贴板贴图、拖拽传图、单图剧透与从暂存截图池预填多图）
│       ├── JournalLightboxModal.tsx# 履历沉浸式灯箱弹窗（左键全屏缩放看大图、悬停悬浮工具条 & 右键复制/另存为/定位原路径、路线改色、剧透解锁与编辑删除）
│       ├── PendingScreenshotsModal.tsx # 待整理游戏截图挑选弹窗（按作品分组、勾选/删除废图/另存为、一键带多图进履历编辑器汇总）
│       ├── QuickNoteWindow.tsx     # 游戏内悬浮速记独立置顶窗（本体视觉对齐与实时换肤、多图汇总与「再拍一张」追加抓拍、带入暂存截图、暂存收起保留草稿、Ctrl+Enter 秒存）
│       ├── RouteSwimlanesView.tsx  # 单作品多路线横向平行泳道轨迹视图（自定义发色轨道、顶部吸顶快捷导航与滑条、360° 全向画布拖拽、Shift+滚轮、Alpha 边缘羽化）
│       ├── RouteColorPicker.tsx    # 5×2 主角发色调色盘气泡（Portal 顶层挂载防遮挡）
│       ├── GameSearchSelect.tsx    # 可输入关键词搜索的库内作品下拉选择器
│       ├── InputContextMenu.tsx    # 全软件统一的输入框暗黑毛玻璃自定义右键菜单（剪切/复制/粘贴/全选）
│       ├── GameModal.tsx           # 添加/编辑游戏弹窗 + VNDB(优先)/Bangumi 在线刮削面板
│       ├── BatchImportModal.tsx    # 本地文件夹扫描 & Steam 库扫描批量导入弹窗
│       ├── AddToCollectionModal.tsx# 快速将游戏加入/移出收藏夹弹窗
│       ├── OnboardingModal.tsx     # 首次启动新手引导弹窗
│       ├── UpdateModal.tsx         # 联网检查更新弹窗（SemVer 预发布版对比、Preview 徽章、更新日志、进度条直下与自动升级）
│       ├── GameContextMenu.tsx     # 暗黑毛玻璃自定义右键/省略号菜单（前排多选入口含 Ctrl+左键提示、单选与批量操作、边缘防裁切）
│       ├── StatsView.tsx           # 日/周/月/年/生涯交互式柱状图（支持点击下钻次级尺度）、单列作品排行、26 周每日热力图、全库总览
│       ├── SettingsView.tsx        # 单页全览 + 左侧固定类别锚点导航（外观与常规 / 履历与快捷键 / 启动与工具 / 资料与封面 / 数据与关于）、快捷键录制器与即时自动保存
│       ├── BackupImportModal.tsx   # 备份包清单预览、分项勾选恢复（数据/存档）与导入结果报告弹窗
│       ├── CloseConfirmModal.tsx   # 关闭窗口行为选择弹窗（托盘/退出 + 不再提醒）与游戏运行中退出二次确认弹窗
│       ├── CustomSelect.tsx        # 通用毛玻璃自定义下拉组件（全应用替代原生 <select>）
│       ├── ConfirmDialog.tsx       # 暗黑自定义确认弹窗（全应用替代 window.confirm）
│       ├── TiltCard.tsx            # 3D 视差倾斜交互卡片容器
│       ├── FadeImage.tsx           # 图片渐显加载封装组件
│       └── RippleButton.tsx        # 点击水波纹反馈按钮组件
├── src-tauri/                      # Rust 后端与 Tauri 配置
│   ├── Cargo.toml                  # Rust 依赖（含 tauri-plugin-single-instance、tray-icon、png）与 [[bin]] GalManager、release 体积优化配置
│   ├── tauri.conf.json             # 窗口配置（1200x760）、开启 assetProtocol (scope: ["**"])
│   ├── capabilities/default.json   # 权限声明（main / quick-note 窗口、core:default、allow-start-dragging、opener、dialog）
│   └── src/
│       ├── main.rs                 # Windows 桌面入口（调用 gal_manager_lib::run）
│       ├── lib.rs                  # Tauri Builder（单实例置顶、系统托盘、关闭拦截）、便携目录解析、窗口状态持久化、全局热键回调、AppState、全部命令
│       ├── models.rs               # 前后端序列化数据结构（serde camelCase）
│       ├── db.rs                   # SQLite 建表、增量迁移、CRUD、相对路径封面/履历图归一化、一次性 thumbs 目录索引
│       ├── capture.rs              # Windows 自适应截屏（按确认窗口句柄/Magpie 抓拍）、高速 PNG / GDI+ JPEG 编码、纯原生 Win32 60fps 动画无焦点提示条、DWM 原生标题栏主题染色
│       ├── hotkeys.rs              # Windows 原生 RegisterHotKey 独立消息线程、组合键解析与运行时热重载
│       ├── launcher.rs             # 游戏启动（直启/LE/Steam）、Magpie 联动、进程监控计时与停止
│       ├── scanner.rs              # 本地目录智能扫盘（黑名单过滤）与 Steam 已安装游戏扫描
│       ├── scraper.rs              # VNDB API v2、Bangumi API v0 刮削、按 ID 精准拉取封面与下载缓存
│       ├── updater.rs              # GitHub Releases 联网检查更新（完整 SemVer 2.0 预发布比较）、进度条直下、NSIS/便携版自动更新
│       └── backup.rs               # 一键打包导出（SQLite 快照 + 封面 + 履历原图 + 游戏存档，自动跳过 thumbs）与异地导入
├── README.md                       # 项目简介与使用说明
└── ARCHITECTURE.md                 # 本文档
```

---

## 3. 便携数据存储与数据库结构

### 3.1 智能数据目录解析规则
位于 `src-tauri/src/lib.rs` 的 `resolve_portable_data_dir()`、`default_portable_data_dir()` 与 `should_use_appdata_dir()`：
- **自定义指针优先**：若默认数据目录父级存在 `data-dir.txt`（通过设置页「更改位置」写入），优先使用其指向的自定义目录，支持运行时无缝热切换（`Database` 内部通过 `RwLock<PathBuf>` 管理）。
- **开发模式** (`#[cfg(debug_assertions)]`)：`<项目根目录>/data/`
- **打包发布后** (`#[cfg(not(debug_assertions))]`)：
  1. 若 `exe` 同级**已存在 `data/` 文件夹** → 优先沿用同级 `data/`（老用户无缝兼容）；
  2. 若 `exe` 同级存在 `uninstall.exe`（NSIS 安装版）、或位于 `Desktop` / `Downloads` / `Program Files` / `AppData\Local`、或当前目录不可写 → 自动使用 `%APPDATA%\GalManager\data\`；
  3. 其他独立文件夹（如 `D:\GalManager\`）→ 使用 `<GalManager.exe 所在目录>/data/`（绿色便携模式）。

> 窗口位置和尺寸同样持久化在对应数据目录的 `window-state.json` 中；便携模式下整包搬迁只需拷走软件目录（或 `data/` 目录）即可。

### 3.2 封面相对路径策略
位于 `src-tauri/src/db.rs`：
- **写入时** (`normalize_media_path`)：若封面路径位于 `data/` 下，自动剥离前缀存为 `covers/<filename>` 相对路径。
- **读取时** (`resolve_media_path`)：若数据库存的是相对路径，自动拼上当前机器的 `data_dir` 返回给前端，前端通过 `convertFileSrc`（依赖 `tauri.conf.json` 中的 `assetProtocol`）渲染。
- 即使搬迁时只拷了 `galmanager.db` 而丢了 `covers/`，启动后自动封面补全也会按 VNDB 优先重新下载回 `data/covers/`。

### 3.3 SQLite 表结构（`data/galmanager.db`）

1. **`games`**：游戏主表
   - 基础信息：`id` (UUID)、`title`、`original_title`、`developer`、`release_date`、`description`、`cover_path`、`background_path`、`tags` (JSON 数组)、`notes`
   - 启动与路径：`exe_path`、`save_dir`、`use_locale_emulator`、`le_profile`、`use_magpie`、`launch_type` (`'local' | 'steam'`)、`steam_app_id`
   - 状态与统计：`status` (`'none' | 'unplayed' | 'playing' | 'completed' | 'shelved'`，默认 `'none'`)、`rating` (0–10)、`play_time_seconds`、`last_played_at`、`nsfw`、`created_at`
   - 外部 ID：`vndb_id`、`bangumi_id`
2. **`play_sessions`**：每次游玩会话明细（周/月/年统计与热力图的唯一数据源）
   - `id`、`game_id`、`started_at` (RFC3339)、`ended_at` (RFC3339)、`duration_seconds`
3. **`settings`**：键值配置表（`key TEXT PRIMARY KEY, value TEXT`）
   - `le_path`、`magpie_path`、`default_magpie`、`nsfw_blur`（默认 `false`）、`auto_fetch_covers`、`preferred_source` (`vndb | bangumi`)、`title_language` (`zh | ja`，默认 `zh`)、`theme` (`system | slate | sakura | forest | midnight`)、`startup_page` (`home | all`)、`close_action` (`ask | tray | exit`，默认 `ask`)、`hotkey_enabled`（默认 `true`）、`screenshot_hotkey`（默认 `Ctrl+Alt+S`）、`quick_note_hotkey`（默认 `Ctrl+Alt+D`）、`capture_mode` (`auto | window | screen`)、`capture_format` (`jpg | png`，默认 `jpg`)、`silent_screenshot_mode` (`inbox | instant`，默认 `inbox`)、`post_session_journal_prompt`（默认 `true`）、`route_colors`（JSON 对象，按 `gameId::route` 存路线代表色）
4. **`collections`** & **`game_collections`**：自定义收藏夹（多对多，支持自定义排序）
   - `collections`: `id`、`name`、`created_at`
   - `game_collections`: `(collection_id, game_id)` 复合主键
5. **`journal_entries`** & **`journal_images`**：游玩履历与截图（增量建表，100% 兼容旧版数据库）
   - `journal_entries`: `id`、`game_id`、`entry_type` (`'note' | 'milestone' | 'review'`)、`route`（可选攻略路线）、`title`、`content`、`tags` (JSON 数组)、`spoiler`、`session_duration_seconds`、`created_at`、`updated_at`
   - `journal_images`: `id`、`entry_id`、`image_path`（`journal/<uuid>.<ext>` 相对路径）、`caption`、`spoiler`、`sort_order`、`created_at`
6. **`pending_screenshots`**：静默截图待整理暂存池（增量建表，100% 兼容旧版数据库）
   - `id`、`game_id`、`image_path`（`journal/<uuid>.<ext>` 相对路径）、`width`、`height`、`used_magpie`、`created_at`

> 前端另有少量纯 UI 偏好存于 `localStorage`：`galmanager.cardWidth`（海报墙缩放宽度）、`galmanager.randomScope`（主页抽签范围）、`galmanager.journalViewMode`（履历视图模式 `gallery | tracks`，兼容旧值 `ribbon | wave`）、`galmanager.journalGalleryScale`（手账画廊缩放）、`galmanager.journalTrackCardWidth`（胶片轨卡片宽度）等。

---

## 4. 前后端通信清单（IPC）

### 4.1 Tauri Commands（前端 `src/api.ts` → 后端 `src-tauri/src/lib.rs`）

| 分类 | Command 名称 | 作用 |
| :--- | :--- | :--- |
| 游戏库 | `list_games` / `save_game` / `delete_game` | 查询、新增/更新、删除游戏 |
| 快捷与批量 | `update_game_quick` / `batch_update_games` | 快捷更新状态/评分/笔记/LE/Magpie/NSFW（单部或批量事务） |
| 扫盘与导入 | `scan_local_folder` / `scan_steam_games` / `batch_import_games` | 本地文件夹智能扫描、Steam 库扫描、批量去重导入 |
| 收藏夹 | `list_collections` / `create_collection` / `rename_collection` / `delete_collection` / `set_games_in_collection` / `reorder_collection_games` | 自定义收藏夹全套 CRUD、多对多关联与收藏夹内拖拽排序 |
| 游玩记录 | `list_play_sessions` / `list_all_play_sessions` / `list_daily_play_stats` / `add_manual_play_session` / `delete_play_session` | 单游戏/全量会话查询、手动补录与删除会话 |
| 游玩履历 | `list_journal_entries` / `save_journal_entry` / `delete_journal_entry` / `list_pending_screenshots` / `delete_pending_screenshots` / `import_journal_image_file` / `save_journal_image_bytes` / `cleanup_unused_journal_images` / `save_journal_thumbnail` / `get_route_colors` / `set_route_color` / `reveal_in_explorer` / `save_file_copy` | 游玩履历与待整理截图暂存池增删查、截图归档与 `data/journal/thumbs/` 缩略图缓存、路线发色持久化、资源管理器定位与另存为 |
| 快捷键与速记窗 | `get_hotkey_warnings` / `get_pending_quick_note` / `stash_quick_note_window` / `capture_quick_note_extra_shot` / `hide_quick_note_window` / `test_capture_toast` | 全局热键冲突检测、悬浮速记窗暂存收起与草稿拉取、「再拍一张」瞬隐追加抓拍、取消清理与原生 60fps 提示条预览 |
| 启动与停止 | `launch_game` / `stop_game` / `get_running_games` | 启动（含 LE/Magpie/Steam 原生协议）、按根 PID/进程树/目录与启动时间精准停止、查询运行态 |
| 刮削与封面 | `scrape_metadata` / `download_cover_image` / `set_local_cover` / `refetch_game_cover` / `sync_missing_covers` / `enrich_games_metadata` / `sync_game_titles` | VNDB/Bangumi 搜索（含中/日标题语言偏好）、封面下载归档、缺失封面补全、批量元数据补全与存量库一键同步标题语言 |
| 系统与设置 | `get_settings` / `save_settings` / `set_window_theme` / `open_folder` / `change_data_dir` / `hide_to_tray` / `exit_app` | 读写配置、Windows DWM 原生标题栏实时主题染色、打开目录、数据目录校验与原子迁移、托盘常驻与退出 |
| 联网更新 | `get_app_version` / `check_for_updates` / `download_and_install_update` | 获取版本与运行模式、请求 GitHub Releases、软件内进度条下载并自动安装/替换 |
| 备份与迁移 | `export_backup_bundle` / `inspect_backup_bundle` / `import_backup_bundle` | 一键打包导出数据库/封面/游戏存档为 `.zip`、解析备份清单、异地一键导入与路径自动清理 |

### 4.2 后端主动推送事件（Tauri Events）
- **`game-session-ended`**（`launcher.rs` → `App.tsx`）：游戏进程退出后推送 `{ gameId, durationSeconds, totalPlayTimeSeconds, saved, error }`（游玩明细与累计时长在单 SQLite 事务内提交），前端刷新游戏库与统计，若本局有待整理截图则优先提示「挑选截图」，否则弹出「记一笔」轻提示；写库失败则如实报错。
- **`pending-screenshots-updated`**（`lib.rs` → `App.tsx` / `QuickNoteWindow.tsx`）：静默截图入暂存池、删除废图或转入履历后推送，跨窗口实时刷新待整理数量与速记草稿引用。
- **`theme-updated`**（`lib.rs` → `QuickNoteWindow.tsx`）：主窗口切换主题或跟随系统变更时广播最新有效主题，速记窗即使处于打开状态也即时换肤。
- **`journal-updated`**（`lib.rs` → `App.tsx`）：履历保存/删除、即时截图入库或作品标记已通关自动生成里程碑后推送，通知前端同步刷新履历数据。
- **`quick-note-open`** / **`quick-note-resume`**（`lib.rs` → `QuickNoteWindow.tsx`）：首次抓拍打开推送完整载荷，暂存收起后再次唤醒发送 `quick-note-resume` 保留草稿并聚焦。
- **`route-colors-updated`**（`lib.rs` → `routeColors.ts`）：路线代表色变更后广播最新配色表，跨组件与跨窗口即时同步。
- **`cover-updated`**（`lib.rs` → `App.tsx`）：后台每补完一张缺失封面即推送 `{ gameId, coverPath, current, total }`，前端实时替换对应卡片封面。
- **`game-metadata-updated`**（`lib.rs::enrich_games_metadata` → `App.tsx`）：批量补全元数据或 Steam 官方竖版封面时，逐条推送 `{ game, current, total }` 供前端实时更新进度与卡片信息。
- **`update-download-progress`**（`updater.rs` → `UpdateModal.tsx`）：软件内下载更新包时实时推送 `{ downloaded, total, percent, stage }` 驱动进度条与状态提示。
- **`app-close-requested`**（`lib.rs` → `App.tsx`）：窗口点击关闭按钮（`"window-close"`）或系统托盘右键退出且有游戏运行时（`"tray-quit"`）推送，由前端按 `closeAction` 与 `runningGames` 决定直接隐藏到托盘、直接退出或弹出 `CloseConfirmModal.tsx`。

---

## 5. 核心机制与排错定位指南

### 5.1 启动、转区、Magpie 与停止游戏（`src-tauri/src/launcher.rs`）
- **LE 路径容错**：如果用户在设置里选了 `LEGUI.exe`，`resolve_le_executable()` 会自动探测同目录的 `LEProc.exe` 用于命令行静默拉起。
- **转区与汉化启动器接力计时**：`LEProc.exe` 或汉化注入壳/协议弹窗在拉起真正游戏本体后会立刻退出。因此监控线程在初始进程退出后会进入 4–5 秒接力宽限期，并通过「同名 exe + 游戏目录 (`work_dir`) 内进程 + 关联进程树子进程」三重匹配持续轮询，且需连续两次空窗（4 秒）才结算时长，避免协议弹窗切真身时误判退出。
- **停止游戏**：`stop_running_game()` 通过相同的三重进程匹配（记录的 `pid`、同名 exe、同目录/子进程树）终止游戏进程；终止后原有监控线程会自动完成时长入库与事件推送。
- **Magpie 联动**：启动前通过 `sysinfo` 检查 `Magpie.exe` 是否已在运行，未运行则自动拉起。
- **「未标记」状态保护**：`record_play_session` 仅在 `status = 'unplayed'` 时自动转为 `'playing'`；当 `status = 'none'`（未标记）时**不会**强行修改状态。

### 5.2 元数据、多语言标题与缺失封面补全（`src-tauri/src/scraper.rs`）
- **中 / 日标题语言偏好（`title_language: zh | ja`）**：VNDB 查询额外请求 `titles{lang, title, official, main}` 提取 `zh-Hans`（官方优先）→ `zh-Hant` → `ja` / `alttitle`；Bangumi 读取 `name_cn` / `name`。批量导入与单条刮削均支持实时中日切换，且设置页提供 `sync_game_titles` 为已绑定 VNDB / Bangumi ID 的存量游戏一键切换标题语言（VNDB 无中文名时自动回退 Bangumi 补全，仅改主副标题）。
- 补全优先级遵循用户设置 `preferred_source`（默认 **VNDB 优先**，可切换为 **Bangumi 优先**）：优先按首选源的 ID 精准拉取 → 按原名/标题搜索 → 自动回退另一数据源（Steam 游戏未命中时自动兜底拉取 Steam 官方 `600x900` 竖版封面）。
- `AppState.cover_syncing`（`AtomicBool`）防止启动静默补全与手动按钮并发冲突；每次请求间隔 `350ms` 防止触发 API 限流。

### 5.3 主题配色系统（`src/App.css`）
- 通过 `:root[data-theme="slate | sakura | forest | midnight"]` 覆写 Tailwind CSS v4 的 `--color-zinc-*`、`--color-fuchsia-*`、`--color-indigo-*` 变量实现零闪烁全局换肤。
- **跟随系统 (`system`)**：`src/motion.ts::resolveEffectiveTheme()` 结合 `window.matchMedia("(prefers-color-scheme: light)")` 将 `"system"` 实时映射为 `sakura`（浅色）或 `slate`（深色），并在 `App.tsx` 中监听系统模式变更即时同步。
- **浅色主题注意**：在 `sakura` 浅色主题下，`zinc-100` 会反转为深色文字、`zinc-950/900` 反转为浅色背景。**切勿在普通卡片文字上硬编码 `text-white`**（应使用 `text-zinc-100`）；仅在彩色渐变按钮或深色大图蒙版上使用 `text-white`。

### 5.4 已解决的 UI/WebView2 坑点（后续修改请勿破坏）
1. **禁止使用 `window.confirm()` / `window.alert()`**：Tauri WebView2 下不仅样式为突兀的白色系统框，且存在异步/非阻塞误删风险。统一使用 `ConfirmDialog.tsx`。
2. **禁止使用原生 `<select>`**：Windows 原生下拉菜单风格割裂。统一使用 `CustomSelect.tsx`（底部悬浮栏传 `openUp` 向上展开）。
3. **全局右键屏蔽与自定义右键菜单**：`App.tsx` 与 `QuickNoteWindow.tsx` 在 `window` 上全局拦截 `contextmenu`，所有 `INPUT` / `TEXTAREA` 统一弹出暗黑毛玻璃 `InputContextMenu.tsx`（剪切/复制/粘贴/全选），游戏卡片统一复用 `GameContextMenu.tsx`，其余区域禁止弹出浏览器默认菜单。
4. **海报墙悬浮动画 1px 亚像素细缝**：`GameGrid.tsx` 中封面容器使用 `isolate` + `-bottom-1` 渐变遮罩，下方文字底栏使用 `relative z-20 -mt-px bg-zinc-900` 物理压住封面底边 1px，避免 Windows 小数 DPI（125%/150%）缩放时悬浮 `translateY` 产生合成层缝隙。
5. **全应用时长单位**：`src/api.ts::formatPlayTime` 统一输出纯中文（`X 秒` / `X 分钟` / `X 小时 Y 分钟`），禁止混用 `h` / `m`。
6. **单实例防多开与系统托盘**：`src-tauri/src/lib.rs` 在 `tauri::Builder` 最前面注册 `tauri-plugin-single-instance`，重复启动时自动取消最小化、显示并聚焦 `main` 窗口，防止多实例并发读写 SQLite 或导致 `RunningMap` 游玩计时冲突；同时通过 Tauri 内置 `tray-icon` 提供系统托盘图标（左键还原窗口、右键显示/退出），并在 `CloseRequested` 拦截窗口关闭交由前端按 `closeAction`（`ask | tray | exit`）与游戏运行状态处理。
7. **一键备份与异地迁移（`src-tauri/src/backup.rs`）**：导出时通过 SQLite `VACUUM INTO` 生成一致性数据库快照，先写临时 ZIP 刷盘后再原子替换目标，避免失败毁掉旧备份。导入预览与恢复共用全条目路径越界检查与重解析点（Junction/符号链接）拦截，先校验临时库并确保 `.before-import.bak` 备份成功后才提交替换，媒体覆盖失败自动回滚；存档逐项暂存替换并向前端回报 `resolvedTargetDir` 与 `failedSaves`。运行中有游戏时禁止恢复数据库、切换数据目录或执行自动更新。
8. **Windows 多窗口与抓拍避坑要点（`capture.rs` / `hotkeys.rs` / `lib.rs`）**：
   - **禁止在主线程同步调用 `WebviewWindowBuilder::build()`**：Windows WebView2 创建窗口需要主线程泵送 COM 回调，必须在独立后台线程或 `async` 命令中创建，严禁套在 `run_on_main_thread` 内，否则会导致整个应用主线程死锁。
   - **辅助窗口路由不用 URL query**：`WebviewUrl::App("index.html?...")` 会将 `?` 转义为 `%3F` 导致 404，统一传 `WebviewUrl::App("index.html")` 并在 `main.tsx` 通过 `getCurrentWindow().label` 分发。
   - **悬浮速记窗禁用 WebView2 透明合成**：使用 `.decorations(false).transparent(false).shadow(true)` 避免部分显卡/Win11 下动态透明 WebView2 空白渲染问题。
   - **零卡顿抓拍与原生动画提示条**：`BitBlt` 禁止带 `CAPTUREBLT`（仅用 `SRCCOPY` 防 DWM 同步回读冻帧），PNG 使用 `Filter::NoFilter` + `Compression::Fast`；右下角 1.5 秒提示条使用纯原生 Win32 + `DWMWA_WINDOW_CORNER_PREFERENCE` 双缓冲 60fps 动画绘制，零 WebView2 进程、不抢焦点、不打断 Magpie。
   - **窗口最大化状态防污染**：`setup_window_state_persistence` 通过 `is_size_fullscreen_like` 拦截 Windows 最大化过渡态误记的全屏宽高，并在启动时自动自愈已污染的 `window-state.json`。

---

## 6. 常用命令

```powershell
# 启动开发模式（热更新前端 + 自动编译 Rust 后端）
npm run tauri dev

# 仅检查前端 TypeScript 类型与 Vite 打包
npm run build

# 仅检查 Rust 后端编译与类型（需确保 ~/.cargo/bin 在 PATH 中）
cargo check --manifest-path src-tauri/Cargo.toml

# 打包绿色免安装单文件 Release（推荐，产物位于 src-tauri/target/release/GalManager.exe）
npm run tauri build -- --no-bundle

# 打包完整安装器（产物位于 src-tauri/target/release/bundle/）
npm run tauri build
```

> **提示**：若新开终端找不到 `cargo`，请确认 `C:\Users\<用户名>\.cargo\bin` 已在系统环境变量 `PATH` 中。
