# Antigravity Context & Token Meter (v1.0.1)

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
3. Type `Context & Token Meter` into the `Search or enter a URL` box, then click **Context & Token Meter** under the **Plugins** section (avoid clicking `Search Google for "Context & Token Meter"` under **Web**).
4. **Remote Host Conversations**: Antigravity does not support local plugins inside remote host AGY conversations, so **Context & Token Meter** will not appear in the sidebar search. Instead, click **Open Side Panel** (`在側邊欄開啟資訊面板`) from the Windows floating capsule menu, and it will automatically open a standalone compact window.

### 3. How to Toggle the Floating Bar (Windows Only)

1. **From the side panel**: Click **懸浮列：開** (blue button with white text) or **懸浮列：關** in the top-right corner of the panel to show or hide the desktop capsule.
2. **From the capsule menu**: Left-click the floating capsule and select **隱藏懸浮列** to hide it. To bring it back, turn **懸浮列：關** back on from the side panel.
3. **Adjusting position**: Hold right-click on the capsule to drag it anywhere. To snap it back to the titlebar, select **恢復自動對齊** from the dropdown menu.

---

## 1. Implemented Features

### 1.1 Core Capabilities

#### Live Monitoring & Context Diagnostics

- **Context Window & 10-Category Breakdown**: Reads each model's compaction threshold (`compactLimit`) and upper bound (`maxTokens`) to compute real-time context utilization, uncached input (`inputTokens`), cache reads (`cacheReadTokens`), and cache hit rate, with pressure badges for `< 80k` (safe), `80k–140k` (warning), and `>= 140k` (reopen / compact recommended). Includes a collapsible Context Breakdown (4 base categories + 6 dynamic categories, with expandable child groups for `Tool Definitions` and `Tool Results`), prioritizing `generatorMetadata.tokenBreakdown` and `messagePrompts` and falling back to calibrated character-based estimation when unavailable.
- **Speed Metrics & Recent Step Details**: Tracks latest per-step output speed (`TPS`), time to first token (`TTFT`), and weighted session average speed (`tpsOutputSum / tpsGenSecSum`, preventing short-step outliers from skewing the average), paired with a recent 12-step detail table and colored left accents separating Current Conversation from Account-Wide cards.
- **Official Quota Pools & Synced Tracking**: Monitors 5-hour and weekly quota pools with reset countdowns, supporting pinned tracking from either the side panel or Settings (with auto-lowest tracking and graceful fallback), backed by a 60-second quota cache TTL and a 5-second manual refresh cooldown.
- **Smart Conversation Following & Agent Switching**: Automatically resolves the active conversation via explicit ID, window title matching, panel heartbeat, and running status. Hides untitled (`title === ''`) internal conversations from the dropdown selector, and renders a compact `M` / `W1` / `S1` pill switcher and role badge beneath the Context Window header when a conversation owns Swarm workers or subagents (read-only local SQLite index and `members.json` lookup).

#### Usage Analytics, Heatmap & Speed Comparison

- **Cross-Conversation Model Distribution & API Cost Estimates**: Provides a standalone Time Range selector (`5h`, `1d`, `7d`, `14d`, `30d`) to aggregate calls, uncached input, cache reads, and output tokens across locally retained conversations sorted by total tokens. Highlights uncached input with a 40% white overlay over each model's bar color, caches parsed steps by `(lastModifiedTime, stepCount)` to minimize RPC load, and uses an independent model catalog (`sidecars/raw.js`, covering Gemini 4 / 3 / 2.5, Gemini Helium, Claude Opus / Sonnet, and API Key model fallbacks) to display API-equivalent `USD` estimates inline at the top-right and in the footer summary.
- **Weekly Usage Trend Heatmap**: Displays a 7-day × 12-slot (Sun–Sat, 2-hour bins from `0` to `24`) heatmap under `Usage Stats`, switchable across `Token Usage`, `Calls`, and median `TTFT Latency`, synced with the selected time range (displays an insufficient-data notice for windows under 7 days).
- **Median Speed Comparison**: Analyzes throughput and latency under `Speed Compare` using median metrics across 3 views: `By Date` (with today vs. 7-day baseline deltas), `By Route` (strictly keyed by `modelId`), and `By Thinking Tier`, filterable by 5 time windows and 4 output-length buckets (`All`, `Short <500`, `Med 500–2k`, `Long >2k`), with automatic low-sample badges when `n < 5`.

#### Interactive Surfaces, i18n & Customization

- **4-Tab Architecture & Low-Overhead Polling**: Organizes the native right auxiliary pane (`AUX_PANE`) into 4 top-level tabs (`Live Monitor`, `Usage Stats`, `Speed Compare`, `Settings`) with lazy data loading and tab-scoped 30-second polling, keeping the top capsule bar focused on context ratio, floating-bar toggle, and refresh.
- **Windows Native Floating Overlay & Smart Panel Opening**: Renders a right-drag repositionable WPF capsule with persistent coordinates, Per-Monitor DPI V2 and multi-monitor work-area clamping, and automatic titlebar button alignment across sidebar toggles. Its dropdown offers core metrics, an optional standalone Context Breakdown card, one-click sidebar opening via search (compatible with both `Software Engineering` and `Knowledge Work` layouts and multilingual host UIs), automatic fallback to a standalone Edge App Mode docked window authenticated via single-use `127.0.0.1` tickets in remote host conversations, and region-bounded navigation to the plugin settings page.
- **Independent Dual Themes & Live i18n**: Configures `Overlay Theme` and `Panel Theme` independently (`Light`, `Dark`, or `Follow App`, with dark-mode WPF `ComboBox` templates). Bundles `English`, `繁體中文`, and `简体中文` catalogs (`i18n/`), defaulting to Antigravity's `app_storage.json["agy.locale"]` (`Follow App`) and updating both the side panel and Windows floating overlay live on language changes.

#### Local Read-Only RPC Core & Compliance Boundary

- **Strict Loopback Guard & Read-Only Allowlist**: `sidecars/panel/metrics.mjs` enforces loopback-only endpoints (`127.0.0.1`, `localhost`, `::1`, `[::1]`) via `isStrictLoopbackAddress` and restricts calls to 5 read-only `language_server` Connect RPC methods (`GetUserStatus`, `GetAvailableModels`, `RetrieveUserQuotaSummary`, `GetAllCascadeTrajectories`, `GetCascadeTrajectory`).
- **Zero-Modification Compliance**: Built strictly on the official Sidecar `AUX_PANE` interface and injected environment variables with zero `app.asar` patching, zero CDP injection, zero OAuth token extraction, and zero external network calls. See [CHANGELOG.md](CHANGELOG.md) for the complete version history.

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
├── CHANGELOG.md                # Version history (v0.1.0–v1.0.1)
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
        ├── metrics.test.mjs    # 24 core unit tests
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
  Expected result: all `24` unit tests pass, and `-DryRun` outputs `OVERLAY_DRYRUN_OK`.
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
