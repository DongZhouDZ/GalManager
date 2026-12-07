# GalManager

![AI-Assisted Vibe Coded](https://img.shields.io/badge/AI--Assisted-Vibe%20Coded%20%E2%9C%A8-8A2BE2?style=flat-square)

一款轻量、高颜值、纯本地的 Windows Galgame / 视觉小说游戏管理器，基于 **Tauri 2 + Rust + React 19 + TypeScript + Tailwind CSS v4** 构建，同时提供**中文安装版**与**绿色便携版**。

> [!NOTE]
> **关于本项目**：这是一个 **Vibe Coding（AI 辅助开发）** 项目，核心代码由作者主导需求设计与交互体验、与 AI 协作编写完成。虽然日常使用已基本稳定，但仍建议定期备份 `data/galmanager.db` 数据库文件。欢迎随时反馈问题或贡献代码！

![GalManager 主页](./docs/screenshots/home-dark.jpg)

## 界面预览

| Sakura 浅色主题 | 全部游戏海报墙 |
| :---: | :---: |
| ![Sakura 浅色主题](./docs/screenshots/home-sakura.jpg) | ![全部游戏海报墙](./docs/screenshots/library-grid.jpg) |

| 游戏详情页 | 生涯统计与作品排行 |
| :---: | :---: |
| ![游戏详情页](./docs/screenshots/game-detail.jpg) | ![生涯统计与作品排行](./docs/screenshots/stats-overview.jpg) |

| 游玩履历 · 手账画廊 | 游玩履历 · 作品胶片轨 |
| :---: | :---: |
| ![游玩履历 · 手账画廊](./docs/screenshots/journal-gallery.jpg) | ![游玩履历 · 作品胶片轨](./docs/screenshots/journal-tracks.jpg) |

<details>
<summary>展开查看：单作品多路线平行轨迹 & 近半年每日游玩热力图</summary>

![游玩履历 · 多路线平行轨迹](./docs/screenshots/journal-routes.jpg)

![近半年每日游玩热力图](./docs/screenshots/stats-heatmap.png)

</details>

## 核心特性

- **轻量本地、智能存储**：内置 SQLite 数据库，零外部依赖；独立文件夹内运行自动开启**绿色便携模式**（数据、封面与窗口状态存于同级 `data/` 目录，拷贝文件夹即可迁移），安装版或直接置于桌面/下载目录运行时则自动存于 `%APPDATA%\GalManager\data\`；并支持在设置页随时**自定义数据目录与一键迁移**。
- **一键扫盘与批量导入**：支持智能扫描本地游戏文件夹（自动过滤卸载/配置等无关程序）及扫描本地 **Steam** 游戏库，一键批量去重入库。
- **元数据与封面刮削**：支持在 **VNDB** 与 **Bangumi** 之间自由设置首选数据源，自动搜索并刮削游戏标题、社团、发售日、简介、标签与封面图，支持批量补全元数据与后台自动补全缺失封面（Steam 游戏支持官方竖版封面兜底）。
- **一站式启动与时长统计**：
  - 支持本地直接启动、**Locale Emulator (LE)** 自动转区启动、**Steam** 协议启动。
  - 支持联动 **Magpie** 缩放工具自动拉起。
  - 后台进程监控自动记录每次游玩时段与总时长，支持主动停止游戏及手动补录游玩记录。
- **多视图与个性化管理**：
  - 主页沉浸式 Hero 展示、今日/本周/本月/生涯游玩速览、随机抽签选游戏。
  - 海报墙 / 列表双视图、3D 倾斜卡片动效、多维筛选（状态 / 社团 / 多标签 / 启动来源）、自定义收藏夹与拖拽排序、多选批量操作、NSFW 封面模糊快捷开关。
  - 日/周/月/年/生涯游玩统计柱状图、作品排行与近半年每日热力图。
  - 内置 4 套全局即时切换主题（Slate / Sakura / Forest / Midnight）。
- **游玩履历与游戏内悬浮速记**：
  - 提供 **CG 手账画廊**（真 Masonry 瀑布流 + 全宽通关纪念横幅）、**作品胶片轨**（可拖拽惯性横滑，按最新记录排序）与单作**多路线平行轨迹**三种视图，支持自定义主角发色代表色与单图/整卡剧透模糊保护。
  - 支持全局热键游戏内**无打扰静默截屏**（可先收入待整理截图池，结束游玩后一键挑选汇总）与**悬浮速记窗**（多图连拍、「再拍一张」、暂存收起与 `Ctrl+Enter` 快捷入库）。
- **整包数据与存档备份**：支持一键打包导出数据库、封面、履历原图与游戏存档，并在异机恢复时自动预览清单与安全兜底隔离。
- **联网检查更新与一键升级**：启动自动静默检测 GitHub Releases 新版本，支持设置页手动检查、软件内进度条直下与无损升级（安装版自动锁定原路径覆盖，便携版退出后自动替换并重启），同时提供浏览器下载兜底。

## 快速使用（普通用户）

前往右侧 **[Releases](../../releases)** 页面，按需选择其一：

- **安装版（推荐小白）**：下载 `GalManager_x.x.x_x64-setup.exe`，双击一键安装，自动生成桌面与开始菜单快捷方式；数据保存在 `%APPDATA%\GalManager\data\`，卸载升级不丢记录。
- **绿色便携版**：下载 `GalManager.exe`，放入任意独立文件夹双击即可运行，数据自动保存在同级 `data/` 目录中（如果直接放在桌面或下载目录双击，软件会自动将数据存到 `%APPDATA%\GalManager\data\`，避免污染桌面）。

> **提示**：由于独立开发软件未购买商业代码签名证书，Windows 首次运行时可能会弹出 SmartScreen 安全提示，点击 **「更多信息」→「仍要运行」** 即可。

## 本地开发与编译

### 环境要求
- [Node.js](https://nodejs.org/) (推荐 v20+)
- [Rust](https://www.rust-lang.org/) (Edition 2024)
- Windows WebView2 Runtime（Windows 10/11 通常已自带）

### 常用命令

```powershell
# 安装前端依赖
npm install

# 启动开发模式（前端热更新 + Rust 后端自动编译）
npm run tauri dev

# 仅编译绿色单文件 Release 可执行程序
npm run tauri build -- --no-bundle

# 同时编译绿色单文件与中文 NSIS 安装包
npm run tauri build
```

编译产物位于 `src-tauri/target/release/GalManager.exe` 与 `src-tauri/target/release/bundle/nsis/`。

## 项目架构

更多模块划分、数据库表结构与前后端 IPC 接口说明，请参阅 [ARCHITECTURE.md](./ARCHITECTURE.md)。
