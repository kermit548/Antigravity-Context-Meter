# Antigravity Context & Token Meter (v1.0.0)

**Language / 語言**：[繁體中文](Readme.md) | English

An official Google Antigravity Sidecar UI plugin (`context-meter`) that monitors the context window, generation speed (TPS / TTFT), cumulative token usage, and official quota pools exclusively through local `127.0.0.1` `language_server` Connect RPCs. It makes zero external network requests, performs zero `app.asar` patching, and extracts zero OAuth credentials.

---

[Usage Guide](#usage-guide)   ·   [Features](#1-implemented-features)   ·   [AI Install](#2-installation-guide-for-ai-agents)   ·   [Security](#3-security--tos-compliance)

---

## Screenshots

| Side Statistics Panel | Windows Desktop Floating Overlay |
| --- | --- |
| ![Panel](./assets/screenshot-panel.png) | ![Overlay](./assets/screenshot-overlay.png) |

---

## Usage Guide

### 1. How to Enable After Installing

1. Open Antigravity and click **Plugins** in the left sidebar.
2. Switch to **Installed** in the top-right corner, find **Context & Token Meter**, and toggle it on.
3. If it was already enabled and you just updated it, toggle it off and back on, or restart Antigravity so the new version loads.

### 2. How to Open the Side Panel (via Search)

1. In a local conversation or the welcome screen, press `Ctrl+Shift+B` (or click **Toggle Side Panel** in the top-right corner) to open the right sidebar.
2. If another tab is already open in the sidebar, click `+` (**New Tab**) at the top to open a new tab.
3. Type `Context Meter` into the `Search or enter a URL` box, then click **Context Meter** under the **Plugins** section (avoid clicking `Search Google for "Context Meter"` under **Web**).
4. **Remote Host Conversations**: Antigravity does not support local plugins inside remote host AGY conversations, so **Context Meter** will not appear in the sidebar search. Instead, click **Open Side Panel** (`在側邊欄開啟資訊面板`) from the Windows floating capsule menu, and it will automatically open a standalone compact window.

### 3. How to Toggle the Floating Bar (Windows Only)

1. **From the side panel**: Click **懸浮列：開** (blue button with white text) or **懸浮列：關** in the top-right corner of the panel to show or hide the desktop capsule.
2. **From the capsule menu**: Left-click the floating capsule and select **隱藏懸浮列** to hide it. To bring it back, turn **懸浮列：關** back on from the side panel.
3. **Adjusting position**: Hold right-click on the capsule to drag it anywhere. To snap it back to the titlebar, select **恢復自動對齊** from the dropdown menu.

---

## 1. Implemented Features

### 1.1 Local Read-Only RPC Telemetry Core (`sidecars/panel/metrics.mjs`)

- **Strict Loopback Guard**: `isStrictLoopbackAddress` restricts RPC targets strictly to `127.0.0.1`, `localhost`, `::1`, or `[::1]`, rejecting any remote or non-loopback host.
- **Read-Only RPC Allowlist**: Permits only 5 read-only `language_server` methods:
  - `GetUserStatus`
  - `GetAvailableModels`
  - `RetrieveUserQuotaSummary`
  - `GetAllCascadeTrajectories`
  - `GetCascadeTrajectory`
- **Context & Speed Analytics**:
  - Reads each model's compaction threshold (`compactLimit`) and upper bound (`maxTokens`), computing context utilization, uncached input (`inputTokens`), cache reads (`cacheReadTokens`), and cache hit rate.
  - Classifies context pressure into `< 80k` (safe), `80k–140k` (warning), and `>= 140k` (reopen / compact recommended).
  - Calculates per-step `TPS` and `TTFT`, plus weighted session `avgTps` (`tpsOutputSum / tpsGenSecSum`) to prevent short-step outliers from skewing the average.
- **Quota Throttling & Active Conversation Tracking**:
  - Enforces a 60-second quota cache TTL and a 5-second manual refresh cooldown.
  - Resolves the active conversation automatically via explicit ID, window title matching, panel heartbeat, and running status; manual refresh also invalidates trajectory caches.
- **Per-Model Usage Distribution & API Cost Estimation (v0.2.0–v1.0.0)**:
  - Aggregates cross-conversation token consumption across `5h`, `1d`, `7d`, `14d`, and `30d` windows sorted descending by total tokens (calls, uncached input, cache read, and output), caching parsed steps by `(lastModifiedTime, stepCount)` to avoid redundant RPC calls.
  - Estimates API-equivalent USD cost using official per-1M token pricing (Gemini 4 / 3 / 2.5 and Claude Opus / Sonnet), displayed inline at the top-right beside total tokens and share percentage.
- **Synced Tracked Quota Selection (New in v0.3.0)**:
  - Supports pinning a specific quota bucket in the side panel or switching via the Windows floating menu (with auto-lowest fallback when unset or missing), persisted in `sidecars/panel/settings.json`.
- **Scope Separation, Titlebar Auto-Alignment & Model Catalog (New in v0.4.0)**:
  - Added "Current Conversation" and "Account-Wide" scope banners with colored left card accents to separate per-conversation telemetry from cross-conversation account usage.
  - Windows floating overlay auto-aligns with titlebar action buttons across sidebar toggles and persists manual right-drag positions in `settings.json`.
  - Extracted model fallback names, display overrides, and API pricing rules into `sidecars/raw.js`, plus total estimated USD in the distribution footer.
- **Added Gemini Helium Model Data (New in v0.4.1)**:
  - Added fallback names for `MODEL_PLACEHOLDER_M556`–`M559`, `M561`, and `M562`, tiered display overrides for `M561` / `M562`, and the `helium` API pricing rule in `sidecars/raw.js`.
- **Fixed UI Misalignment & Click Reliability (Fixed in v0.4.2)**:
  - Switched side-panel opening to sidebar search for `Context Meter` (excluding web search results), with automatic fallback to a standalone Edge App Mode docked window authenticated via single-use `127.0.0.1` tickets in remote host conversations.
  - Raised top-bar BFS traversal limits, unified `DwmGetWindowAttribute` bounds, added Per-Monitor DPI V2 and multi-monitor work-area clamping, stabilized `Open Plugin Page` navigation, and updated `懸浮列：開` to high-contrast blue/white styling.
- **4-Tab Architecture, Context Breakdown, Speed Comparison & Dual Themes (New in v1.0.0)**:
  - Reorganized the side panel into 4 top-level tabs (`即時監控` / `用量統計` / `速度對比` / `外掛設定`) with lazy fetching and tab-scoped 30s polling; moved `[監控對話]` inside the top of `#contextCard`.
  - Added collapsible `上下文組成拆解` (2 layers × 10 categories + 2 expandable child groups), reading `generatorMetadata.tokenBreakdown` and `messagePrompts` first, falling back to CJK/ASCII text estimation calibrated to total context tokens.
  - Extracted standalone `統計週期` cards (`5h / 1d / 7d / 14d / 30d`) above both `用量統計` and `速度對比`; rendered uncached input in `用量統計` with a 40% white overlay over the model color (plain text sub-row), labeled USD costs explicitly, and added a `用量趨勢` weekly 2-hour-slot heatmap (`Token 用量 / 呼叫次數 / TTFT 延遲`; shows `資料過少，無法顯示` for `< 7d` windows).
  - Added `速度對比` (median-based metrics, 4 output-length buckets, `byDate` with 7-day baseline deltas, `byRoute` separated strictly by `modelId`, and `byThinkingTier` highlighting median total/TTFT time with `n < 5` low-sample badges).
  - Simplified the top capsule bar to 3 items (context ratio, overlay toggle, refresh), moved quota tracking selection to `外掛設定`, added a show/hide switch for the overlay context breakdown card, and replaced WPF `ComboBox` templates (and closed-state `ItemTemplate` binding) in `overlay.ps1` for true dark-mode dropdown rendering.
  - **API Key Model IDs (`sidecars/raw.js`)**: Added `M461`–`M468` and `M37` display labels and updated `M669` (`Gemini Helium (Orchestrator)`).
  - **Full i18n Support with Follow-App Default (`i18n/`, `sidecars/panel/i18n.mjs`)**: Added original `en`, `zh-TW`, and `zh-CN` locale catalogs aligned with official terminology; automatically reads Antigravity's `app_storage.json["agy.locale"]` (falling back to system locale). Added a `Language` switcher in Tab 4 (`English` / `繁體中文` / `简体中文` / `Follow App`) that updates both the side panel and Windows floating overlay (`Apply-OverlayLabels`) live.
  - **Antigravity v2.43.1 Multilingual UIA & Stability Fixes (`overlay.ps1`)**: Added a trilingual `$uiaI18n` matcher table (including `Hyperlink` support for left-nav `Plugins`/`外掛程式`/`插件` and official side-panel/tab labels), bounded `Open Plugin Page` click targets to the main content area, fixed `Find-SearchContextMeterResult` `$matches` automatic-variable shadowing that caused spurious Edge fallbacks, and added `透過 Google 搜尋` exclusion matching.

### 1.2 Three-Tier User Interface

| UI Surface | File(s) | Description |
| --- | --- | --- |
| Floating Status Capsule (Red Box) | `sidecars/panel/overlay.ps1` | Native Windows WPF capsule anchored by default to the left of the main conversation titlebar options button (auto-realigning when toggling the side panel, right-click draggable with persistent position saved to `settings.json`, auto-hides when unfocused or minimized). Displays tracked quota % and window (`5h` / `7d`), context usage %, live `tok/s`, and total tokens. |
| Compact Info Dropdown (Orange Box) | `sidecars/panel/overlay.ps1` | Left-click the capsule to open. Includes auto-follow / manual conversation selector, 5 core metric rows, standalone Context Breakdown card, live i18n sync, `Open in Side Panel`, `Refresh (Chat + Quota)`, `Alignment Mode (Reset / Restore Auto-Align)`, `Hide Overlay`, and `Open Plugin Page` (region-bounded UIA navigation through `Plugins` → `Installed` → `Context & Token Meter`). |
| Native Side Panel (`AUX_PANE`) | `sidecars/panel/index.html`, `app.js`, `styles.css` | 4-tab dashboard inside Antigravity's right auxiliary pane (`Live Monitor` / `Usage Stats` / `Speed Compare` / `Settings`) with dual-theme and language settings, quota tracking target selector, floating-bar toggle, conversation selector inside `#contextCard`, context progress/cache split/10-category breakdown, last 12 steps table, quota pool countdowns with pin toggles, 5-window per-model usage distribution (40% white overlay uncached bar and top-right `USD` costs), weekly time heatmap, and median-based speed comparison. |

### 1.3 Repository Structure

```text
Antigravity-Context-Meter/
├── .gitignore
├── plugin.json                 # Antigravity plugin manifest
├── CHANGELOG.md                # Version history (v0.1.0–v1.0.0)
├── Readme.md                   # Traditional Chinese documentation
├── Readme-EN.md                # English documentation
├── assets/
│   ├── logo.svg                # Plugin icon
│   ├── screenshot-overlay.png  # Windows desktop floating overlay screenshot
│   └── screenshot-panel.png    # Side panel screenshot
├── i18n/
│   ├── en.json                 # English catalog
│   ├── zh-TW.json              # Traditional Chinese catalog
│   └── zh-CN.json              # Simplified Chinese catalog
└── sidecars/
    ├── raw.js                  # Model fallback names, display overrides, and API pricing rules
    └── panel/
        ├── sidecar.json        # Sidecar AUX_PANE configuration
        ├── main.mjs            # Local Node.js HTTP server, i18n API & overlay launcher
        ├── i18n.mjs            # Shared locale detection, loader & formatter module
        ├── metrics.mjs         # 127.0.0.1 RPC client & telemetry analyzer
        ├── metrics.test.mjs    # 21 core unit tests
        ├── index.html          # Side panel HTML
        ├── styles.css          # Side panel styles
        ├── app.js              # Frontend polling & i18n rendering logic
        └── overlay.ps1         # Windows WPF floating capsule & dropdown menu
```

---

## 2. Installation Guide for AI Agents

You can hand the prompt below directly to Antigravity or any local file-capable AI Agent to install this plugin cleanly without editing `~/.gemini/config/config.json` or patching `app.asar`.

### 2.1 Prompt Template for Users

```text
Please install this repository (https://github.com/kermit548/Antigravity-Context-Meter) as a local Google Antigravity plugin:
1. Copy this repository into "%USERPROFILE%\.gemini\config\plugins\context-meter" (or "~/.gemini/config/plugins/context-meter" on macOS/Linux), keeping plugin.json, assets/, i18n/, and sidecars/ intact.
2. Run the unit tests with "node --test sidecars/panel/metrics.test.mjs" and verify all tests pass.
3. On Windows, run "powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File sidecars/panel/overlay.ps1 -DryRun" and verify it prints OVERLAY_DRYRUN_OK.
4. Do not modify app.asar, language_server, or manually edit ~/.gemini/config/config.json; once finished, remind me to enable Context & Token Meter under Antigravity Plugins.
```

### 2.2 Standard Steps for the AI Agent

- **Copy Plugin Files** ([Antigravity-Context-Meter](https://github.com/kermit548/Antigravity-Context-Meter)): Copy the repository contents to the user's global Antigravity plugins directory:
  - **Windows**: `%USERPROFILE%\.gemini\config\plugins\context-meter`
  - **macOS / Linux**: `~/.gemini/config/plugins/context-meter` (note: the `overlay.ps1` floating bar runs on Windows only; the `AUX_PANE` dashboard works cross-platform).
- **Run Verification Checks** (inside the target plugin directory):
  ```powershell
  node --test sidecars/panel/metrics.test.mjs
  powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File sidecars/panel/overlay.ps1 -DryRun
  ```
  Expected result: all `21` unit tests pass, and `-DryRun` outputs `OVERLAY_DRYRUN_OK`.
- **Enable the Plugin**: Instruct the user to enable **Context & Token Meter** in Antigravity under **Plugins > Installed** (if already enabled, toggle it off and back on, or restart Antigravity, to reload the sidecar process).

---

## 3. Security & ToS Compliance

### 3.1 Official Terms & Compliance Conclusion

Under the official Google Antigravity Terms of Service (`https://antigravity.google/terms/`):

- **Explicitly Prohibited Actions**:
  - Extracting, forwarding, or using Antigravity OAuth tokens/credentials in third-party software outside the official runtime.
  - Modifying or bypassing the Antigravity runtime (including patching `app.asar` or `language_server` binaries).
- **Updated Enforcement Scope**: Recent updates removed cascading suspensions against the broader Google account (violations now target Antigravity access with an appeal path), yet runtime modification and unauthorized external quota API calls remain high-risk ToS violations.
- **Why This Project Is Safe**: This project uses Antigravity's official **Sidecar `AUX_PANE`** interface with host-injected environment variables (`ANTIGRAVITY_LS_ADDRESS`, `ANTIGRAVITY_CSRF_TOKEN`), restricts RPCs to read-only `127.0.0.1` loopback calls, and never patches `app.asar`, never injects CDP, never reads OAuth tokens, and never contacts `cloudcode-pa.googleapis.com`.

### 3.2 Risk Comparison of Three Existing Open-Source Tools

The following comparison is based on direct source-code inspection of each repository:

> Note: This comparison table is based on data as of 2026-12-02 and does not continuously track whether those projects have subsequently been modified to comply with the official Terms of Service.

| Tool | Observed Technical Mechanism | Risk Assessment |
| --- | --- | --- |
| `yuhuan-dev/antigravity-usage-monitor` | Calls `SetCloudCodeURL` RPC to intercept and rewrite `fetchAvailableModels` responses on `language_server`, and ships multi-account switching and control flags explicitly marked `riskyFeaturesEnabled`, `accountSwitchRiskAccepted`, and `contextWindowRiskAccepted`. | Actively alters `language_server` upstream routing and performs non-official multi-account operations, carrying account and ToS violation risks. |
| `Nanako0129/Syrtis-Windows` | Supports local `127.0.0.1` `GetUserStatus` and `RetrieveUserQuotaSummary`, but `agent_antigravity.rs` also embeds `oauth2.googleapis.com/token` refresh and direct `cloudcode-pa.googleapis.com/v1internal` / `daily-cloudcode-pa.googleapis.com/v1internal` calls. | When external OAuth / Code Assist paths are used, requests hit Google internal endpoints outside the official runtime (source comments explicitly note the maintainer accepted the fingerprint risk). |
| `elviscjn-cjn/antigravity-context-viewer` | Patches `resources/app.asar` via `asar-engine.js`, binary-patches `language_server` context limits via `meter-context-unlock.js`, and embeds OAuth client credentials in `meter-accounts.js` to call `oauth2.googleapis.com/token` and `cloudcode-pa.googleapis.com` directly with multi-account switching. | Triggers both prohibited categories (modifying the Antigravity runtime and calling internal quota/OAuth APIs externally), representing the highest risk profile. |
| **This Project (`Antigravity-Context-Meter`)** | Runs as an official Sidecar `AUX_PANE` calling 5 read-only `127.0.0.1` RPCs, paired with a native Windows WPF + UIA floating capsule. | **Zero runtime modification and zero external credential calls**, staying strictly within official extension boundaries. |
