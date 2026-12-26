# Changelog

All notable changes to **Antigravity Context & Token Meter** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.1] - 2026-12-26

### Added

- **主代理／蜂群／子代理切換列（`sidecars/panel/metrics.mjs`、`index.html`、`app.js`、`styles.css`、`i18n/`）**：
  - 新增唯讀 `loadConversationHierarchy()`（透過 Node 內建 `node:sqlite` 唯讀查詢 `%USERPROFILE%\.gemini\antigravity\conversation_summaries.db`，並讀取 `brain/<id>/.system_generated/swarm/members.json` 區分 Swarm 蜂群與一般子代理）與純函式 `buildAgentTree()`。
  - 於 `即時監控` 的 `#contextCard` 標題旁新增角色徽章（`主代理` / `蜂群 · <name>` / `子代理 · <name>`），標題下方新增切換膠囊列（`主`、`蜂1`、`蜂2`…、`子1`…），即時顯示各節點上下文佔比與燈號，點擊即可切換檢視；無子對話時自動隱藏。
  - 保留既有 `analyzeTrajectory()` 單一事實來源計算與 TTL 快取，僅在有子對話時讀取樹狀成員快照。

### Changed

- **隱藏空標題對話（`sidecars/panel/app.js`、`overlay.ps1`）**：`[監控對話]` 與懸浮列下拉選單過濾掉 `isUntitled`（原始 `title` 為空字串 `''`）的對話；檢視子蜂／子代理時，`[監控對話]` 下拉選單維持選中對應主對話。
- **精簡 `外掛設定` 語言選項按鈕文字（`i18n/{en,zh-TW,zh-CN}.json`、`index.html`）**：將按鈕文字縮短為 `EN` / `繁體` / `简体` / `隨應用`（`en.json` 末項為 `Auto`、`zh-CN.json` 為 `随应用`）。
- **全專案效能最佳化與邊界修正（`19ef879`）**：合併自 `v1.0.0` 以來的全專案效能優化（`15.98x` 加速）與 Critic 邊界修正；同步納入 `AGENTS.md` 的 `# 開工與收工分支規則`（`38e60cc`）。
- **擴充單元測試**：`metrics.test.mjs` 擴充至 `24` 項全數通過（新增 `buildAgentTree` 與 `getSnapshot` `agentTree` 豐富化測試）。

## [1.0.0] - 2026-12-25

### Added

- **頂層 4 分頁隔離架構（`sidecars/panel/index.html`、`app.js`、`styles.css`）**：
  - 新增等寬 4 分頁切換列（`即時監控` / `用量統計` / `速度對比` / `外掛設定`），採惰性載入與分頁範圍 30 秒輪詢，降低待機背景 RPC 請求。
- **詳細上下文組成拆解（`sidecars/panel/metrics.mjs`、`index.html`、`app.js`、`styles.css`）**：
  - 於 `即時監控` 的 `#contextCard` 內新增「上下文組成拆解」`<details>` 區塊，實作 2 大層（常駐底座 / 動態增長）× 10 主分類與 2 組可展開子項（`工具定義`、`工具結果`）。
  - 優先採用 `GetCascadeTrajectory` 的 `generatorMetadata.chatModel.chatStartMetadata.contextWindowMetadata.tokenBreakdown` 與 `messagePrompts` 真實欄位；缺省時退回活動步驟字元估算（CJK / 英文分段）並對齊最新 `inputTokens + cacheReadTokens` 總量校準（溢出等比縮放、不足歸入底座殘差），確保加總為 100%。
  - 保留既有 `analyzeTrajectory()` 所有核心指標計算結果不變，且零新增 RPC 呼叫。
- **速度對比分析分頁（`sidecars/panel/metrics.mjs`、`main.mjs`、`index.html`、`app.js`）**：
  - 新增共用單步解析 `parsePlannerStepMetrics` 與速度分析純函式（`computeMedian`、`matchesLengthBucket`、`parseModelFamilyAndTier`、`aggregateSpeedAnalysis`），以及 `/api/speed-analysis` 端點。
  - 支援 5 檔時間視窗（`5小時 / 1天 / 7天 / 14天 / 30天`）、4 檔輸出長度分桶（`全部 / 短 <500 / 中 500–2k / 長 >2k`）與 3 種中位數視角（`按日期`含今日 vs 近 7 天基準差、`按路由`嚴格區分 `modelId`、`按思考層級`強調總耗時與 TTFT 中位數），`n < 5` 自動標示「樣本不足」。
- **雙主題設定與自動偵測（`sidecars/panel/main.mjs`、`app.js`、`styles.css`、`overlay.ps1`）**：
  - 新增 `外掛設定` 分頁與 `/api/ui-settings` 端點，支援「懸浮列顏色」與「側邊欄顏色」獨立切換（`淺色` / `深色` / `隨應用`，預設皆為 `隨應用`）並持久化於 `settings.json`。
  - 側邊欄偵測宿主 `--background` 亮度並監聽變動同步回報；Windows 懸浮列支援三層優先序 `隨應用` 偵測（前景標題列 3 點唯讀像素中位亮度 → 宿主回報主題 → Windows `AppsUseLightTheme`），並補齊深色 `ComboBox` 動態資源畫刷避免展開發白。
- **擴充 `14 天` 用量統計區間與 API 模型代號（`sidecars/panel/metrics.mjs`、`sidecars/raw.js`）**：
  - `USAGE_WINDOWS_MS` 新增 `14d` 統計視窗；`raw.js` 補齊 API Key 模型代號（`M461`–`M468`、`M37`）與修正 `M669`（`Gemini Helium (Orchestrator)`）。
- **全域多語系架構與跟隨應用語言（`i18n/{en,zh-TW,zh-CN}.json`、`sidecars/panel/i18n.mjs`、`main.mjs`、`metrics.mjs`、`index.html`、`app.js`、`overlay.ps1`）**：
  - 建立三語原創語系檔（`en`、`zh-TW`、`zh-CN`，扁平 `{var}` 佔位符且 key 集合完全一致），術語對齊官方詞條（`i18n/ref/` 列入 `.gitignore` 僅作本機參考，不納入倉庫）。
  - 新增共用模組 `sidecars/panel/i18n.mjs`，預設讀取 Antigravity `%APPDATA%\Antigravity\app_storage.json["agy.locale"]` 並退回系統語系（`auto` 跟隨應用）；後端新增 `/api/i18n` 與 `uiLocale`／`detectedClientLocale` 持久化，並於快照同步回傳 `effectiveLocale` 與 `overlayLabels`。
  - `tab4` 新增「顯示語言」切換列（按鈕順序：`English` / `繁體中文` / `简体中文` / `隨應用`，預設選中 `隨應用`）；切換時側邊欄全部文字（含動態拆解、熱力圖星期、速度對比、配額倒數）與 Windows 懸浮列（`Apply-OverlayLabels`）即時同步切換。
  - `metrics.mjs` 相容補入 `hasModelResponse`、`dayTag` / `isHourly` / `mmdd` / `hhmm`、`tierKey`、`isUntitled`、`isCurrentFallback` 等語系無關欄位。
- **新增服務條款合規最高準則（`AGENTS.md`）**：明確記錄本專案僅限本機 loopback 唯讀 RPC、零憑證擷取與零執行環境修補之合規檢核標準。

### Changed

- **重整 `即時監控` 與 `用量統計` 資訊配置**：
  - 精簡頂部 `#capsuleBar`，僅保留「上下文比例」「懸浮列開關」「重整按鈕」三項。
  - 將 `[監控對話]` 下拉列移入 `#contextCard` 最上方，納入左側色彩邊線範圍。
  - `用量統計` 與 `速度對比` 各自於上方獨立建立 `[統計週期]` 資訊卡（5 檔含 `14 天`）；`用量統計` 未快取輸入文字取消換色、長條改以模型原色加 40% 白色遮罩、單模型與合計 USD 金額皆移至右上角並標示 `USD`。
  - 新增 `用量統計 > 用量趨勢` 每週時段熱力圖（縱軸 `週日`～`週六`、橫軸每格 2 小時 `0`～`24`，支援 `Token 用量 / 呼叫次數 / TTFT 延遲` 切換；週期少於 7 天顯示「資料過少，無法顯示」）。
- **強化懸浮列深色選單、欄位精簡與獨立拆解卡（`overlay.ps1`、`main.mjs`）**：
  - 撰寫自訂 WPF `ComboBox`／`ComboBoxItem` `ControlTemplate` 修復深色模式白底白字問題。
  - `[目前 Context]` 改名為 `[上下文使用比例]`，移除 `[Context 詳情與歷史]`、`[即時請求明細]` 與懸浮列內額度追蹤下拉選單（移至側邊欄 `tab4`）。
  - 懸浮列新增獨立「上下文視窗組成拆解」資訊卡，並於 `tab4` 懸浮列操作區新增顯示／隱藏開關（預設顯示）。
- **擴充單元測試與 DryRun 檢驗**：`metrics.test.mjs` 擴充至 `21` 項全數通過（新增三語 key 一致性、語系正規化、`app_storage.json` 偵測優先序、佔位符回退與 `buildOverlayLabels` 測試）；`overlay.ps1 -DryRun` 驗證新增具名元素、移除舊元件、雙主題自訂 `ComboBox` 畫刷、三語 UIA 正則、`Apply-OverlayLabels` 切換與 `$matches =` 防回歸斷言無例外。
- **統一外掛顯示名稱為 `Context & Token Meter`**：同步更新側邊欄設定（`sidecars/panel/sidecar.json`）、懸浮列搜尋／比對與 `-DryRun` 樣本（`sidecars/panel/overlay.ps1`）以及說明文件（`Readme.md`、`Readme-EN.md`、`CHANGELOG.md`）。

### Fixed

- **修復懸浮列對話下拉選單關閉態顯示 `@{Id=; Label=...}` 亂碼（`sidecars/panel/overlay.ps1`）**：將 `DisplayMemberPath="Label"` 改為明確 `<ComboBox.ItemTemplate>`，並把自訂 `ControlTemplate` 內 `ContentSite.ContentTemplate` 改綁 `{TemplateBinding ItemTemplate}`。
- **修復 `開啟該外掛頁面` 跑偏與 Antigravity v2.43.1 多語介面 UIA 適配（`sidecars/panel/overlay.ps1`）**：建立純 `\uXXXX` 跳脫之 `$uiaI18n` 三語比對表（含官方譯名 `切換側面板`、`显示/隐藏侧边栏`、`显示/隐藏概览面板`、`新分頁`、`新标签页`）；`$UiaInteractiveCondition` 納入 `ControlType::Hyperlink` 以命中左側導覽列 `外掛程式`；移除 `findPlugins` 無界退回搜尋，並新增區域限縮之 `Find-InstalledTabElement` 與主內容區 `findPluginCard`。
- **修復 `在側邊欄開啟資訊面板` 搜尋已輸入卻誤降級開 Edge（`sidecars/panel/overlay.ps1`）**：將 `Find-SearchContextMeterResult` 內撞名 PowerShell 自動變數的 `$matches` 改名為 `$foundItems`（防止 `-imatch` / `-inotmatch` 覆寫為 `Hashtable`）；`pickSearchResult` 改為優先 `InvokePattern.Invoke()`、不支援時直接 `Click-UiaCenter`（避免僅選取高亮而未開啟分頁）；`excludeSearchResultPattern` 補齊實測字串 `透過 Google 搜尋` / `通过 Google 搜索`。

## [0.4.2] - 2026-12-20

### Fixed

- **修正功能錯位，導致點選失敗的問題（`sidecars/panel/overlay.ps1`、`main.mjs`、`app.js`、`metrics.mjs`）**：
  - 改版側邊欄開啟流程：優先切換既有 `Context & Token Meter` 分頁，其次透過 `New Tab`／`Toggle Side Panel`（`Ctrl+Shift+B`）開啟搜尋框並輸入 `Context & Token Meter`（排除 `Search Google`），相容 `Software Engineering` 與 `Knowledge Work` 兩種 Layout 之本機對話與歡迎畫面。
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

- 將懸浮選單「更多資訊（開啟 Context & Token Meter）」調整為「在側邊欄開啟資訊面板」。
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

[1.0.1]: https://github.com/kermit548/Antigravity-Context-Meter/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/kermit548/Antigravity-Context-Meter/compare/v0.4.2...v1.0.0
[0.4.2]: https://github.com/kermit548/Antigravity-Context-Meter/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/kermit548/Antigravity-Context-Meter/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/kermit548/Antigravity-Context-Meter/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/kermit548/Antigravity-Context-Meter/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/kermit548/Antigravity-Context-Meter/releases/tag/v0.2.0
[0.1.0]: https://github.com/kermit548/Antigravity-Context-Meter/commits/af7b4bb
