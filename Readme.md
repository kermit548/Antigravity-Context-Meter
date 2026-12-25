# Antigravity 上下文與 token 用量面板（v1.0.0）

**語言 / Language**：繁體中文 | [English](Readme-EN.md)

方格子介紹文：[【AI應用】手搓了一個不踩官方紅線的 Antigravity 上下文與 Token 監控面板（開源分享）](https://vocus.cc/article/6b114f0bfd8978000187088e)

本專案為 Google Antigravity 官方 Sidecar 擴充外掛（`context-meter`），以純本機 `127.0.0.1` 官方 `language_server` Connect RPC 實作上下文視窗、輸出速度（TPS / TTFT）、Token 累計用量與官方額度池監控。整體實作零外部網路請求、零 `app.asar` 修補、零 OAuth 憑證擷取。

---

[使用說明](#使用說明)   ·   [實作功能](#一實作功能)   ·   [給AI安裝](#二給-ai-agent-的安裝方式)   ·   [安全說明](#三安全說明)

---

## 實際執行畫面

| 側邊統計面板 | Windows 桌面浮動視窗 |
| --- | --- |
| ![Panel](./assets/screenshot-panel.png) | ![Overlay](./assets/screenshot-overlay.png) |

---

## 使用說明

### 1. 安裝後如何啟用

1. 打開 Antigravity，點左側欄的 **外掛程式**。
2. 切到右上角的 **已安裝**，找到 **Context & Token Meter** 並開啟開關。
3. 如果原本已經開著、只是剛更新版本，先關掉再重開一次，或直接重開 Antigravity，新版才會載入。

### 2. 如何開啟右側面板（用搜尋的）

1. 在本機對話或歡迎畫面，按 `Ctrl+Shift+B`（或點右上角的 **切換側邊面板**）叫出右側欄。
2. 如果右側欄已經開著其他分頁，點上方 `+`（**新分頁**）開一個新分頁。
3. 在 `搜尋或輸入 URL` 搜尋框輸入 `Context Meter`，點 **外掛程式** 區塊底下的 **Context Meter** 就能打開面板（下方的 `透過 Google 搜尋「Context Meter」` 不要點）。
4. **遠端主機對話的例外狀況**：Antigravity 在遠端主機的 AGY 對話下不支援本機外掛，右側欄搜尋不到 **Context Meter**。這時改從 Windows 懸浮膠囊點選「在側邊面板開啟資訊面板」，程式會自動改開一個獨立的精簡視窗。

### 3. 如何開關懸浮列（僅 Windows）

1. **從面板切換**：點右側面板右上角的 **懸浮列：開**（藍底白字）或 **懸浮列：關**，就能直接顯示或隱藏桌面懸浮膠囊。
2. **從懸浮列收起**：左鍵點一下懸浮膠囊，在下拉選單按 **隱藏懸浮列** 即可關閉；之後要叫回來，一樣從右側面板點回 **懸浮列：關** 開啟。
3. **位置調整**：右鍵按住膠囊就能拖曳換位置。想貼回標題列原位，在下拉選單點 **恢復自動對齊** 就會還原。

---

## 一、實作功能

### 1.1 本機唯讀 RPC 遙測核心（`sidecars/panel/metrics.mjs`）

- **嚴格本機連線守衛**：透過 `isStrictLoopbackAddress` 強制驗證連線位址僅限 `127.0.0.1`、`localhost`、`::1` 或 `[::1]`，拒絕任何遠端或外部連線。
- **唯讀 RPC 白名單**：僅允許呼叫 `language_server` 的 5 個唯讀方法：
  - `GetUserStatus`
  - `GetAvailableModels`
  - `RetrieveUserQuotaSummary`
  - `GetAllCascadeTrajectories`
  - `GetCascadeTrajectory`
- **上下文與速度分析**：
  - 讀取目前模型之壓縮門檻（`compactLimit`）與上限（`maxTokens`），計算上下文使用率、未快取輸入（`inputTokens`）、快取命中（`cacheReadTokens`）與快取命中率。
  - 依序以 `< 80k`（安全）、`80k–140k`（警戒）、`>= 140k`（建議重開 / 壓縮）標記狀態燈號。
  - 計算最新步數的 `TPS`、`TTFT`，並以加權方式（`tpsOutputSum / tpsGenSecSum`）計算對話平均 `avgTps`，避免短步數極端值拉高平均。
- **配額節流與對話追隨**：
  - 配額查詢內建 60 秒快取 TTL 與 5 秒手動重新整理冷卻時間。
  - 依序透過明確指定 ID、視窗標題比對、面板心跳與執行中狀態自動追隨目前作用中對話；手動重新整理時同步清除軌跡快取。
- **跨對話各模型用量分佈與 API 等效金額換算（v0.2.0–v1.0.0）**：
  - 支援 `5 小時`、`1 天`、`7 天`、`14 天`、`30 天` 區間聚合本機留存對話的各模型消耗（依總 Token 由多到少排序，統計呼叫次數、未快取輸入、快取讀取與輸出），並以 `(lastModifiedTime, stepCount)` 快取對話步驟以降低重複 RPC 負載。
  - 內建官方 API 定價換算（Gemini 4 / 3 / 2.5 與 Claude Opus / Sonnet），於右上角總計與占比同行顯示等效金額（`$X.XX`）。
- **雙邊同步鎖定追蹤配額（v0.3.0 新增）**：
  - 支援於右側面板釘選特定配額池，或於 Windows 懸浮選單切換追蹤目標（含自動追蹤最低與指定池找不到時之自動降級），並持久化儲存於 `sidecars/panel/settings.json`。
- **作用域區隔、懸浮列自動對齊與模型目錄獨立化（v0.4.0 新增）**：
  - 右側面板加入「目前對話範圍」與「整個帳號範圍」分隔帶及左側色條，清楚區分單一對話與全帳號跨對話統計。
  - Windows 懸浮列自動對齊標題列右側按鈕並隨側欄開關動態調整，右鍵拖曳後持久化儲存於 `settings.json`。
  - 模型備援名稱、顯示覆寫與定價規則獨立抽離至 `sidecars/raw.js`，並於用量分佈底部追加區間總 USD 估算。
- **新增 Gemini Helium 模型資料（v0.4.1 新增）**：
  - 於 `sidecars/raw.js` 補齊 `MODEL_PLACEHOLDER_M556`–`M559`、`M561`、`M562` 備援名稱、`M561` / `M562` Tiered 分流版顯示覆寫與 `helium` API 定價規則。
- **修正功能錯位與跨環境點選穩定性（v0.4.2 修正）**：
  - 右側欄改以搜尋框 `Context Meter` 開啟並排除 Google 網頁搜尋；遠端對話自動降級為 `127.0.0.1` 單次短效交換碼驗證之 Edge App Mode 獨立停靠視窗。
  - 調升頂部 BFS 深度上限、統一 `DwmGetWindowAttribute` 基準、補齊 Per-Monitor DPI V2 與多螢幕工作區夾緊，並強化「開啟該外掛程式頁面」穩定度與「懸浮列：開」藍底白字樣式。
- **4 分頁隔離、上下文組成拆解、速度對比與雙主題設定（v1.0.0 新增）**：
  - 右側面板升級為 `即時監控` / `用量統計` / `速度對比` / `外掛設定` 4 個頂層分頁（採惰性載入與分頁 30 秒輪詢）；`[監控對話]` 移入 `#contextCard` 最上方並納入左側色條。
  - 新增「上下文組成拆解」（2 大層 × 10 主類 + 2 組可展開子項），優先解析 `generatorMetadata.tokenBreakdown` 與 `messagePrompts`，缺省時退回字元估算並對齊最新上下文總量校準。
  - `用量統計` 與 `速度對比` 各自抽出獨立 `[統計週期]` 資訊卡（5 檔含 `14 天`）；`用量統計` 未快取輸入文字不換色、長條左側採原色 + 40% 白色遮罩，金額估算標示 `USD` 並置於右上角總計／占比同行；新增 `[用量趨勢]` 每週 2 小時槽位熱力圖（`Token 用量 / 呼叫次數 / TTFT 延遲`；少於 7 天顯示「資料過少，無法顯示」）。
  - 新增 `速度對比`（中位數口徑、4 檔輸出長度分桶、`按日期`含 7 天基準差 / `按路由`嚴格區分 `modelId` / `按思考層級`，`n < 5` 標示樣本不足）。
  - 精簡側邊欄頂欄為「上下文比例、懸浮列開關、重整按鈕」；新增 `外掛設定`（雙主題 `淺色 / 深色 / 隨應用`、額度追蹤目標選單、懸浮列「上下文視窗組成拆解」顯示／隱藏開關）；`overlay.ps1` 修復深色 `ComboBox` `ControlTemplate`（與關閉態 `ItemTemplate` 亂碼）並加入獨立拆解資訊卡。
  - **API Key 模型代號補齊（`sidecars/raw.js`）**：新增 `M461`–`M468`、`M37` 顯示名稱並修正 `M669`（`Gemini Helium (Orchestrator)`）。
  - **全域多語系（i18n）與跟隨應用語言（`i18n/`、`sidecars/panel/i18n.mjs`）**：內建 `English` / `繁體中文` / `简体中文` 三語檔，預設讀取 Antigravity `app_storage.json["agy.locale"]` 並退回系統語系（`隨應用`）；`外掛設定` 提供語言切換（順序：`English` / `繁體中文` / `简体中文` / `隨應用`），側邊欄與 Windows 懸浮列（`Apply-OverlayLabels`）即時同步切換。
  - **Antigravity v2.43.1 多語 UIA 適配與穩定度修復（`overlay.ps1`）**：建立三語 `$uiaI18n` 匹配表（涵蓋 `外掛程式` / `插件` / `Plugins` 與官方側邊面板／分頁譯名）、納入 `ControlType::Hyperlink` 並限縮 `開啟該外掛程式頁面` 點擊區域；修復 `Find-SearchContextMeterResult` 因 `$matches` 自動變數衝突誤降級開啟 Edge 的問題，並補齊 `透過 Google 搜尋` 排除樣式。

### 1.2 三層互動介面

| 介面層級 | 檔案位置 | 功能說明 |
| --- | --- | --- |
| 桌面懸浮狀態膠囊（紅框） | `sidecars/panel/overlay.ps1` | Windows 原生 WPF 懸浮膠囊，預設自動對齊主對話標題列選項按鈕左側並隨側欄開關動態跟隨，支援右鍵拖曳調整位置並持久化至 `settings.json`，僅在 Antigravity 作用中顯示。即時顯示追蹤配額池百分比與週期（`5h` / `7d`）、上下文使用率、即時 `tok/s` 與累計 Token。 |
| 精簡資訊下拉面板（橘框） | `sidecars/panel/overlay.ps1` | 左鍵點擊懸浮膠囊展開。支援「自動跟隨目前對話」與手動切換對話選單、5 項核心數據總覽、獨立「上下文視窗組成拆解」資訊卡、即時多語同步、`在側邊面板開啟資訊面板`、`重新整理（對話＋額度）`、`定位模式（重設／恢復自動對齊）`、`隱藏懸浮列`，以及 `開啟該外掛程式頁面`（透過區域限縮 UIA 自動依序點選 `外掛程式` → `已安裝` → `Context & Token Meter`）。 |
| 原生右側輔助面板（`AUX_PANE`） | `sidecars/panel/index.html`、`app.js`、`styles.css` | 整合於 Antigravity 右側邊欄的 4 分頁儀表板（`即時監控` / `用量統計` / `速度對比` / `外掛設定`），提供懸浮列開關、雙主題與顯示語言切換、額度追蹤目標選單、上下文進度／快取拆解／10 類上下文組成拆解、最近 12 步明細表、官方配額池重置倒數與追蹤釘選、5 檔各模型用量分佈（長條原色 + 40% 白色遮罩、右上角 `USD` 金額）、每週時段熱力圖，以及中位數速度對比分析。 |

### 1.3 儲存庫目錄結構

```text
Antigravity-Context-Meter/
├── .gitignore
├── plugin.json                 # Antigravity 外掛清單
├── CHANGELOG.md                # 版本更新歷程（v0.1.0–v1.0.0）
├── Readme.md                   # 繁體中文說明文件
├── Readme-EN.md                # 英文說明文件
├── assets/
│   ├── logo.svg                # 外掛圖示
│   ├── screenshot-overlay.png  # Windows 桌面浮動視窗截圖
│   └── screenshot-panel.png    # 右側輔助面板截圖
├── i18n/
│   ├── en.json                 # 英文語系檔
│   ├── zh-TW.json              # 繁體中文語系檔
│   └── zh-CN.json              # 簡體中文語系檔
└── sidecars/
    ├── raw.js                  # 模型備援名稱、顯示覆寫與 API 定價規則表
    └── panel/
        ├── sidecar.json        # Sidecar AUX_PANE 宣告
        ├── main.mjs            # Node.js 本機 HTTP 伺服器、i18n API 與懸浮列管理
        ├── i18n.mjs            # 共用語系偵測、載入與佔位符模組
        ├── metrics.mjs         # 127.0.0.1 RPC 客戶端與遙測計算模組
        ├── metrics.test.mjs    # 21 項核心單元測試
        ├── index.html          # 右側輔助面板頁面
        ├── styles.css          # 面板樣式
        ├── app.js              # 前端輪詢與多語渲染邏輯
        └── overlay.ps1         # Windows WPF 懸浮狀態膠囊與選單
```

---

## 二、給 AI Agent 的安裝方式

您可以直接將以下安裝指引或提示詞（Prompt）交給 Antigravity 或其他支援本機檔案操作的 AI Agent 執行安裝，不需要手動修改 `~/.gemini/config/config.json`，也不需要修補 `app.asar`。

### 2.1 給使用者的提示詞範本

```text
請幫我將這個專案（https://github.com/kermit548/Antigravity-Context-Meter）安裝為 Google Antigravity 的本機外掛：
1. 把本儲存庫複製到 "%USERPROFILE%\.gemini\config\plugins\context-meter"（macOS/Linux 為 "~/.gemini/config/plugins/context-meter"），保留 plugin.json、assets/、i18n/ 與 sidecars/ 完整結構。
2. 執行單元測試 "node --test sidecars/panel/metrics.test.mjs" 確認通過。
3. 若為 Windows 環境，執行 "powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File sidecars/panel/overlay.ps1 -DryRun" 確認輸出 OVERLAY_DRYRUN_OK。
4. 請勿修改 app.asar、language_server 或手動編輯 ~/.gemini/config/config.json；完成後提醒我於 Antigravity 的「外掛程式」中啟用 Context & Token Meter。
```

### 2.2 AI Agent 執行的標準步驟

- **複製外掛目錄**：將本儲存庫完整複製至使用者全域外掛路徑：
  - **Windows**：`%USERPROFILE%\.gemini\config\plugins\context-meter`
  - **macOS / Linux**：`~/.gemini/config/plugins/context-meter`（提示：懸浮膠囊 `overlay.ps1` 僅於 Windows 啟動，其餘 `AUX_PANE` 右側輔助面板跨平台通用）。
- **驗證測試與環境**（以目標目錄為工作路徑）：
  ```powershell
  node --test sidecars/panel/metrics.test.mjs
  powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File sidecars/panel/overlay.ps1 -DryRun
  ```
  預期輸出為 `21` 項測試全數通過，且 `-DryRun` 輸出 `OVERLAY_DRYRUN_OK`。
- **啟用外掛**：通知使用者前往 Antigravity 的 **外掛程式 > 已安裝** 啟用 **Context & Token Meter**（若原本已啟用，需先停用再重新啟用或重開 Antigravity 以重新載入 Sidecar）。

---

## 三、安全說明

### 3.1 官方服務條款與合規結論

依據 Google Antigravity 官方服務條款（`https://antigravity.google/terms/`）：

- **明確禁止事項**：
  - 不得在官方執行環境以外的第三方軟體中擷取、轉發或使用 Antigravity OAuth 憑證。
  - 不得修改或繞過 Antigravity 執行環境（包含修補 `app.asar` 或 `language_server` 二進位執行檔）。
- **條款更新重點**：新版條款已取消「連坐停權 Google 主帳號」的處分，違規僅針對 Antigravity 服務權限並保留申訴管道；但修改宿主執行環境與直接偽造外部配額 API 請求仍屬違規高風險行為。
- **本專案合規設計**：本專案採用官方支援的 **Sidecar `AUX_PANE`** 擴充架構與注入環境變數（`ANTIGRAVITY_LS_ADDRESS`、`ANTIGRAVITY_CSRF_TOKEN`），僅對 `127.0.0.1` 發起唯讀 RPC，不修補 `app.asar`、不注入 CDP、不讀取 OAuth Token，亦不對外部 `cloudcode-pa.googleapis.com` 發起任何請求。

### 3.2 三款開源監控工具技術風險比較

以下技術風險說明係依據各專案公開原始碼實際實作機制所作之安全評估：

> 本對照表基於 2026-12-02 資料，未持續追蹤後續各專案是否依照官方使用條款做出修改。

| 工具名稱 | 關鍵技術行為 | 潛在風險分析 |
| --- | --- | --- |
| `yuhuan-dev/antigravity-usage-monitor` | 透過 `SetCloudCodeURL` RPC 竄改 `language_server` 上游位址以攔截並重寫 `fetchAvailableModels` 回應；內建 `riskyFeaturesEnabled`、`accountSwitchRiskAccepted` 與 `contextWindowRiskAccepted` 等多帳號切換及控制旗標。 | 屬於主動介入 `language_server` 請求流向與非官方多帳號切換操作，具備帳號與條款違規風險。 |
| `Nanako0129/Syrtis-Windows` | 除了支援本機 `127.0.0.1` 的 `GetUserStatus` 與 `RetrieveUserQuotaSummary` 之外，`agent_antigravity.rs` 同時內建 `oauth2.googleapis.com/token` 憑證刷新與直接呼叫 `cloudcode-pa.googleapis.com/v1internal` / `daily-cloudcode-pa.googleapis.com/v1internal` 邏輯。 | 當啟用外部 OAuth / Code Assist 查詢路徑時，會直接從官方環境外呼叫 Google 內部端點（其原始碼註解亦載明維護者已接受指紋辨識風險）。 |
| `elviscjn-cjn/antigravity-context-viewer` | 透過 `asar-engine.js` 修補 Antigravity 的 `resources/app.asar`、以 `meter-context-unlock.js` 二進位修補 `language_server` 上下文限制，並透過 `meter-accounts.js` 內建 OAuth 憑證組直接呼叫 `oauth2.googleapis.com/token` 與 `cloudcode-pa.googleapis.com`。 | 同時觸及「修改 Antigravity 執行環境（`app.asar` / 二進位檔）」與「第三方外部呼叫 OAuth 與內部配額 API」兩項條款禁區，風險最高。 |
| **本專案（`Antigravity-Context-Meter`）** | 僅以官方 Sidecar 機制對本機 `127.0.0.1` 發起 5 項唯讀 RPC，並以 Windows 原生 WPF + UIA 顯示桌面懸浮列與開啟原生側欄。 | **零執行環境修改、零外部憑證請求**，完全符合官方外掛擴充邊界。 |
