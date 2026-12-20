---
description: Antigravity Context & Token Meter 專案改版同步與專案筆記規則
---

# 改版同步規則

當使用者輸入 `改版 {V____}`（例如 `改版 v0.5.0` 或 `改版 0.5.0`）時，必須同步完成以下檢查與更新（保留歷史版本既有標記，不覆蓋舊版條目）：

1. **全專案搜尋既有版本號**：先以 `git grep`（或 `Select-String`）搜尋目前的版號（例如 `0.4.0`），確認除了下列核心檔案外，是否還有其他檔案記載目前版本號。
2. **`plugin.json`**：將 `"version"` 更新為目標版號（不帶 `v` 前綴，符合 Semantic Versioning）。
3. **`CHANGELOG.md`**：
   - 依 Keep a Changelog 格式於最上方新增 `## [{X.Y.Z}] - {YYYY-MM-DD}` 區塊，整理自上一版 Tag 以來的實際 `git log` 與工作區變更。
   - 同步更新檔案底部的比較連結（將上一版連結收斂為 `compare/v{prev}...v{curr}`，並新增新版連結）。
4. **`Readme.md` 與 `Readme-EN.md`**：
   - 更新第 1 行標題中的版本號（`v{X.Y.Z}`）。
   - 於 `1.1` 與 `1.2` 節補充新版新增功能與介面異動（保留舊版功能的歷史標記）。
   - 更新 `1.3` 目錄結構中的 `CHANGELOG.md` 版本區間（如 `v0.1.0–v{X.Y.Z}`）及其他有異動的檔案或測試數量。
5. **其他檔案**：同步更新步驟 1 搜尋到的所有其他現行版本號引用。
6. **同步至外掛安裝目錄並回報**：將本次更新的檔案同步至 `%USERPROFILE%\.gemini\config\plugins\context-meter\` 並以雜湊確認一致；回報異動清單與未執行的 Git 動作（未獲指令前不主動執行 `git commit`、`git push` 或建立 Tag）。

# 專案筆記處理規則

當 `project_notes.md` 內的計劃已明確執行完畢後，必須主動詢問使用者選擇以下哪一種處理方式，不得自行決定或覆蓋：

1. **清空 `project_notes.md`**：移除已完成之計劃內容，恢復空白待記狀態。
2. **依收工流程處理（移至已完成）**：按 `/antigravity-workflow` 收工格式，將已執行項目移至「完成事項」，並同步整理「下一步」與「踩坑紀錄」。
