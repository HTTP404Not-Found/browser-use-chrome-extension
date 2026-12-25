# Browser Use 0.5 系統架構

## 0.5.6 網頁懸浮球
content/orb.js 只在 HTTP/HTTPS 頂層頁面建立一個封閉 Shadow DOM，空白區不攔截點擊。首次使用者點擊後才建立擴充功能來源 iframe。只公開 sidepanel/index.html 作為嵌入入口。啟動前透過 worker 向同一分頁的頂層腳本核對隨機識別值，綁定該分頁。UI 資料不透過網頁 postMessage 傳輸。頁面模式的收合只隱藏介面，不中止進行中的回覆。位置保存至 orbPosition，開關為 pageOrb，兩者都在本機。網頁擷取和代理座標操作前暫時隱藏浮層，完成後還原。瀏覽器側欄與子母畫面仍可另行使用。

## 0.5.5 代理游標及完整側欄
背景讀取 showAgentCursor，沿用目標 tabId 和 frameId 傳遞給 extractor。使用固定定位、pointer-events:none、aria-hidden 的隔離視覺層標記位置，約 1.45 秒自動移除。捲動標記為方向提示，不代表真實滑鼠位置。座標點擊沿用原有 CSS 座標換算；代理截圖前發出清除標記訊息。未新增工具或權限。

installPanelFloat 轉移既有 #bu-panel DOM 及樣式，維持原側欄持有的 Port、分頁歸屬、請求及編輯器。關閉浮窗時還原。完整懸浮期間隱藏重複的改寫小窗按鈕。設定頁仍獨立開啟，原側欄卸載時不保證浮窗續存。

## 0.5.4 懸浮視窗
sidepanel/floating.js 使用 Document Picture-in-Picture 或同源空白彈出視窗，把既有控制項移入小窗，原側欄保留任務生命週期及分頁檢查。小窗 pagehide 時把控制項收回，不重新送出請求。原側欄被關閉或卸載時無法獨立運作。

## 0.5.3 改寫路徑

sidepanel/refiner.js 以 modal 隔離編輯流程。lib/refiner.js 直接用內嵌的 Prompt Refiner 核心規則和符合草稿的條件規則建立 system 訊息，user 只含已遮蔽的草稿。原 SKILL.md 留作參考，不在改寫時抓取或解析，修改原檔不會自動變更新規則。回覆串流會逐步預覽已完成的欄位。換頁時不關閉對話框或取消請求，套用時核對原分頁與草稿，切回可繼續。使用者關閉對話框仍會取消。未支援瀏覽器關閉後恢復改寫視窗。改寫不用工具、不送網頁、聊天記憶或標記附件；敏感詞過濾不保證全部遮蔽。

這是 Chrome Manifest V3 外掛，不需建置或常駐自製後端。瀏覽器載入 src/，側欄透過 bu-stream Port 聯絡背景 Service Worker。供應商必須相容 Chat Completions 串流；代理工具需要另外支援結構化 function calling。

## 執行路徑

1. sidepanel/sidepanel.js 管理分頁、附件和串流；integration.js 串接歷史、記憶、技能、用量、停止與續作。Port 斷線只重建連線，不重新執行前一個請求。
2. background.js 將一般對話與 Agent 分開，依起始分頁註冊任務。重新生成會讀取記憶而不重複擷取；編輯會替換該輪及後續回覆。切換設定不更換既有任務使用的供應商。
3. lib/memories.js 只分析附件標記前的輸入；附件、選文、網頁、工具輸出不作為自動擷取來源。依規則更新偏好、事實與決策，最多 200 筆，每次檢索最多 5 筆、1,200 字元。可關閉或逐筆管理。規則不保證辨識所有敏感資訊。
4. lib/skills.js 只在普通聊天讀取啟用技能的中繼資料，依勾選、/skill、名稱、關鍵詞和描述分詞選取。命中才讀正文，限制每份 128 KiB；使用本地 js-yaml CORE_SCHEMA，授權見 src/lib/vendor/js-yaml/LICENSE。技能是送給模型的文字而非可執行腳本；顯示已套用代表指示已送出且回覆完成，非保證語意遵循。
5. lib/context.js 和 usage.js 先估算工具 schema、圖文與輸出保留空間，再依 50–90% 門檻（預設 75%）處理。優先保留系統提示、首末需求及近期工具群組，抽取舊對話的決策、限制、進度、待辦。重要訊息仍可能因單筆超長被裁剪。技能若不能完整傳送，直接報錯。壓縮不額外呼叫模型。費用以每百萬輸入／輸出 token 的自填美元單價計算，不是帳單，未定價不顯示。回傳 usage 優先於估算。
6. lib/llm.js 處理 UTF-8、SSE 分段、完整 JSON 及工具名稱。lib/providers.js 處理端點和授權；探索逾時 15 秒、串流閒置逾時 90 秒。最多重試一次，限 429、探索的特定 5xx 或明確不支援 stream_options 的拒絕。半途失敗不重播。模型來源不在程式內預設；舊值僅用於辨識未修改的舊版初始設定。
7. Agent 保留原有 lib/tools.js 的 23 個工具定義。content/extractor.js 處理 DOM 與 iframe；背景透過 Chrome debugger 執行特定鍵鼠和截圖操作。一般聊天不取得 Agent 工具。關閉「附上網頁內容」不會取消代理讀取網頁的能力。

## 儲存及信任邊界

| 儲存 | 內容與保留策略 |
| --- | --- |
| Worker 記憶體 | 執行中的工具、分頁擁有權、停止訊號、圖像與回播紀錄。任務結束釋放執行用訊息及設定。 |
| chrome.storage.session | chatByTabId 短期對話、pendingSelection；活頁暫存不保存圖片資料。 |
| chrome.storage.local | llmConfig v2、多語設定、附頁偏好、技能索引與正文、記憶、對話歷史、任務摘要。限制 TRUSTED_CONTEXTS，內容腳本只取得徽章偏好。 |
| IndexedDB bu-private | 不可匯出的 AES-GCM CryptoKey。密文綁定供應商 ID 和完整 API 根網址；已儲存金鑰不回填表單。不可防禦整個瀏覽器設定檔或外掛遭控制。 |
| buHistoryV1 | 最多 150 個對話、合計約 3 MiB。只保存可見文字和圖片數量，包含輸入的文字附件；新對話不等於從歷史刪除。 |
| agentCheckpointsV1 | 最近 12 個摘要。任務、最近對話片段、等待中的問題和工具結果狀態；不保存原始工具參數、截圖、舊分頁控制權。 |

手動續作由使用者核對目前分頁並確認。恢復時重建提示及設定，若原先等待回答則先顯示問題。完成後移除檢查點，錯誤或停止保留。外部操作與本機保存不是同一交易，網頁操作成功後若立刻崩潰，應先核對外部狀態；不能據此保證恰好執行一次。

## 開發維護

UI 共用 lib/i18n.js 的 t(en,tw,cn)，選項頁以 data-t 對照。動態模型內容、使用者資料、模型 ID 與技術詳情保持原文。sidepanel/extras.js 使用固定 DOM 節點繪製 Markdown 子集，不執行原始 HTML。測試位於 tests/，截圖按每次執行建立新目錄，重現方法見 test-report.md。
