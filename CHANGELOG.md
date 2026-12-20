# Changelog

All notable changes to **Antigravity Context & Token Meter** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.2] - 2026-12-20

### Fixed

- **修正功能錯位，導致點選失敗的問題（`sidecars/panel/overlay.ps1`、`main.mjs`、`app.js`、`metrics.mjs`）**：
  - 改版側邊欄開啟流程：優先切換既有 `Context Meter` 分頁，其次透過 `New Tab`／`Toggle Side Panel`（`Ctrl+Shift+B`）開啟搜尋框並輸入 `Context Meter`（排除 `Search Google`），相容 `Software Engineering` 與 `Knowledge Work` 兩種 Layout 之本機對話與歡迎畫面。
  - 新增遠端對話自動降級：偵測到 `Search tabs, files and more` 或無法於右側欄命中外掛時，自動收合由腳本開啟之側邊欄，並經由 `127.0.0.1` 單次短效交換碼（`createStandaloneTicketStore`、`/api/standalone-ticket`、`/api/standalone-exchange`）啟動獨立 `--user-data-dir` 之 Edge App Mode 停靠視窗。
  - 修復浮動列頂部遮擋按鈕：調升頂部 BFS 深度上限（`12` → `24`）與節點上限（`220` → `500`），統一 `DwmGetWindowAttribute` 基準並加入冷啟動防呆，避免 `More actions` / `Toggle Overview Panel` 遭覆蓋。
  - 強化「開啟該外掛頁面」導覽穩定性（解決停在 `Marketplace` 誤點）：限定左側導覽列 `Plugins`、優先以 UIA Pattern 觸發、退回滑鼠點擊前驗證 `120 ms` 內位移 `<= 3 DIP`、確認 `Installed` 選取狀態，並支援以 `Search plugins...` 篩選卡片。
  - 補齊 4K / 2K 高 DPI、多螢幕混合 DPI 與非最大化視窗適配：啟用 Per-Monitor DPI V2、改用 `GetDpiForWindow` 與 `rcWork` 夾緊（含副螢幕負座標與外側停靠計算）。

### Changed

- **強化「懸浮列：開」按鈕視覺對比（`sidecars/panel/styles.css`）**：將 `.pill-btn.active` 改為與 `.range-tab.active` 一致之藍底白字（`#3b82f6` / `#ffffff`），並補上 hover 狀態樣式（`#2563eb`）。
- **更新中／英文說明文件（`Readme.md`、`Readme-EN.md`）**：新增「使用說明／Usage Guide」章節，將文中 `Customizations` 全面同步為 `Plugins`，並更新測試數量至 `12` 項。

## [0.4.1] - 2026-12-19

### Added

- **新增 Gemini Helium 模型資料（`sidecars/raw.js`）**：
  - `MODEL_DISPLAY_OVERRIDES`：新增 `MODEL_PLACEHOLDER_M561`（`Gemini Helium (High - Tiered)`）與 `MODEL_PLACEHOLDER_M562`（`Gemini Helium (XHigh - Tiered)`），區隔同名分流版與標準版。
  - `MODEL_FALLBACK_NAMES`：收錄 `M556`、`M557`、`M558`、`M559`、`M561`、`M562` 共 6 個 Gemini Helium 代號備援名稱。
  - `MODEL_PRICING_RULES`：新增 `gemini` + `helium` 定價規則（每 1M tokens：`input: 1.5`、`cache: 0.075`、`output: 7.5` USD）。

## [0.4.0] - 2026-12-18

### Added

- **面板作用域視覺區隔（目前對話 vs. 整個帳號）**：
  - 於側邊欄面板加入「目前對話範圍（青藍色）」與「整個帳號範圍（紫羅蘭色）」兩條全寬分隔帶，並為對應卡片加上左側 3px 色條，明確區分上半部單一對話指標與下半部跨對話帳號統計。
- **Windows 懸浮列標題列自動對齊與位置持久化**：
  - 新增剪枝式頂部 UIA 標題列按鈕掃描（`Resolve-TopBarAnchorLeftPx` / `Get-TopBarAnchorRightMargin`），預設對齊主對話標題列右上角選項按鈕左側，並於開啟或關閉右側輔助面板時自動重新對齊。
  - 強化右鍵按住拖曳調整位置，透過 `main.mjs` 新增 `/api/overlay-position` 端點將自訂位置合併儲存至 `settings.json`，並於懸浮選單新增一鍵恢復自動對齊按鈕與膠囊 Tooltip 提示。
- **獨立模型目錄與區間總金額估算**：
  - 新增 `sidecars/raw.js`，集中管理 `MODEL_DISPLAY_OVERRIDES`、`MODEL_FALLBACK_NAMES` 與 `MODEL_PRICING_RULES`，補齊已下線模型顯示名稱並區隔同名分流版模型（如 Tiered 與 2.5 Flash 別名）。
  - 於「各模型用量分佈」底部彙整列追加該統計區間的總 API 等效金額（`相當於 $X.XX USD`）。

### Changed

- 將 Card 2「總計 Token」標籤調整為「本對話總計 Token」，降低與下方全帳號合計數據混淆的機會。
- 更新 `v0.3.0` 執行畫面截圖（`assets/screenshot-overlay.png`、`assets/screenshot-panel.png`），並於 `Readme.md` 與 `Readme-EN.md` 補齊 1.3 目錄結構及中文版方格子介紹文連結。

## [0.3.0] - 2026-12-09

### Added

- **雙邊同步鎖定追蹤配額**：支援於右側面板釘選特定官方配額池，或透過 Windows 懸浮選單下拉切換追蹤目標（含自動追蹤最低配額與找不到指定池時的自動降級），並持久化儲存於 `settings.json`。
- **30 天統計區間與單模型 USD 換算**：於「各模型用量分佈」新增 `30 天` 分頁切換，並依官方定價於各模型明細列顯示等效金額（`相當於 $X.XX USD`）。
- **一鍵開啟外掛設定頁**：Windows 懸浮下拉選單新增「開啟該外掛頁面」，透過多階段 UIA 自動依序導覽至 `Plugins` → `Installed` → `Context & Token Meter`。

### Changed

- 將懸浮選單「更多資訊（開啟 Context Meter）」調整為「在側邊欄開啟資訊面板」。
- 更新 `plugin.json` 版本至 `0.3.0`，並同步更新 `Readme.md` 與 `Readme-EN.md` 功能說明。

## [0.2.0] - 2026-12-05

### Added

- **各模型用量分佈統計**：於官方配額池下方新增「各模型用量分佈」卡片，依總 Token 由多到少排序，呈現各模型呼叫次數、未快取輸入、快取讀取與輸出明細。
- **多時段統計切換與步驟快取**：支援 `5 小時`、`24 小時`、`7 天` 統計視窗切換，並以 `(lastModifiedTime, stepCount)` 快取對話步驟以降低重複 RPC 負載。

### Changed

- 更新 `plugin.json` 版本至 `0.2.0`，同步更新側邊欄截圖與中／英文 README 版本說明。

## [0.1.0] - 2026-12-02

### Added

- **初始發布（Initial Release）**：建立 `Antigravity-Context-Meter` 官方 Sidecar `AUX_PANE` 外掛基礎架構（`plugin.json`、`sidecar.json`、`main.mjs`）。
- **本機唯讀 RPC 遙測核心（`sidecars/panel/metrics.mjs`）**：
  - 強制驗證 `127.0.0.1` / `localhost` / `::1` 本機迴路與 5 項唯讀 `language_server` RPC 白名單，零外部網路請求、零 `app.asar` 修補。
  - 提供上下文視窗使用率與燈號（`< 80k` / `80k–140k` / `>= 140k`）、最新及加權平均輸出速度（`TPS` / `TTFT`）、快取命中率、近期 12 筆請求明細、60 秒配額快取及自動對話追隨。
- **雙介面與測試驗證**：提供原生右側輔助面板與 Windows WPF 桌面懸浮膠囊／下拉選單（`overlay.ps1`），並附帶 `metrics.test.mjs` 單元測試與 `overlay.ps1 -DryRun` 驗證腳本。

[0.4.2]: https://github.com/kermit548/Antigravity-Context-Meter/compare/v0.4.1...HEAD
[0.4.1]: https://github.com/kermit548/Antigravity-Context-Meter/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/kermit548/Antigravity-Context-Meter/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/kermit548/Antigravity-Context-Meter/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/kermit548/Antigravity-Context-Meter/releases/tag/v0.2.0
[0.1.0]: https://github.com/kermit548/Antigravity-Context-Meter/commits/af7b4bb
