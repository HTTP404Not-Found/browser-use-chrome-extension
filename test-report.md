# Browser Use 0.5.6 測試與驗收

截圖路徑指向本機測試輸出。為避免將網頁內容公開，Git 儲存庫不包含 tests/evidence/；可依下方指令在本機重新產生。

## 0.5.6 網頁懸浮球
42/42 模組測試、JS 語法檢查、實機 tests/orb.mjs 及既有 tests/panel-cursor.mjs、tests/browser.mjs 通過。以 Chrome for Testing 156、Qwen 本機伺服器及其 /docs 網頁驗證；依下方說明啟動 18639 後執行 node tests/orb.mjs。

實機未開啟右側欄，經懸浮球開啟對話、接收模型回覆、擷取網頁、收合再開、啟停代理、拖至左邊吸附、開第二個分頁檢查位置及對話隔離、切回確認草稿、360px 排版、設定即時關閉與開啟。截圖見 tests/evidence/orb-bqmMri/；人工核對 live-chat.png、small.png 和 captured.jpg，內建網頁擷取沒有把對話框或懸浮球拍入。其他回歸為 panel-cPWCkT 與 run-nCqqLO。未測試每一個網站、專屬 CSP、瀏覽器保護頁或觸控硬體。

## 0.5.5 代理游標與完整懸浮

42/42 模組測試及 JS 語法檢查通過。使用 Chrome for Testing 156、實際未封裝外掛、Qwen 本機推理與 llama-cpp-python 的 /docs 頁面。依下方測試環境啟動 18639 後執行 node tests/panel-cursor.mjs 及 BU_NO_PIP=1 node tests/panel-cursor.mjs。截圖：tests/evidence/panel-PR2U8z 和 panel-1yhcgU。

- 實際透過 Chrome 分頁訊息調用正式內容腳本，驗證依 ref 點擊、文字點擊、輸入、捲動、指定座標位置、停用、清除與不攔截指標。核對欄位中心與座標誤差小於 2 CSS 像素。已檢視截圖。未把直接發送內容腳本訊息計為模型自選工具，未逐一實測跨來源 iframe、終端及 CDP 實體點擊。
- 原生子母畫面與一般彈出視窗都通過：切換對話／代理、游標設定重載、代理啟停、歷史／記憶／技能／續作、實際聊天、提示詞改寫、保留開啟的編輯器、浮窗及側欄雙向收回、關窗保留草稿。舊改寫小窗回歸 refine-U96F6G；一般功能回歸 run-LEKYEq。使用 manifest 指定的側欄頁測試，不宣稱在所有瀏覽器和桌面環境都能置頂。

## 0.5.4 改寫小窗

42/42 模組測試通過。Chrome for Testing 156 載入實際擴充功能側欄頁，使用 Qwen 本機服務。BU_FLOAT=1 node tests/refine-live.mjs 驗證原生文件子母畫面（refine-IyNi9P）；另加 BU_NO_PIP=1 以瀏覽器旗標停用子母畫面，驗證一般彈出視窗（refine-nzu1ZC）。兩輪均通過生成時懸浮、跨分頁鎖定、編輯後收回、關閉小窗保留結果、直接套用、復原且未新增模型請求。已目視截圖。未在使用者個人瀏覽器側欄或其他應用程式上方驗證系統層疊放順序。

## 0.5.3 改寫請求與分頁保留

42/42 模組測試通過。Chrome 156 + Qwen 本機實測：相同 README 審查草稿，兩則訊息文字合計由 558+126=684 字元減至 296+40=336 字元。單次舊版 4.195 秒、新版 2.362 秒；生成長度和快取會影響速度，並非統計基準。改寫流程讀取技能檔為零；普通聊天 Skills 不變。

設定測試環境後可執行 BU_SWITCH_TABS=1 node tests/refine-live.mjs。在請求中切走、生成後編輯再切走，驗證視窗保留、沒有重送、異頁禁止套用、切回原頁後內容一致，套用及復原通過。截圖位於 tests/evidence/refine-uiA1Pv，正常改寫位於 refine-0T3YFi。另以 tests/browser.mjs 驗證既有側欄功能，run-0EeOfM 無未捕捉例外。測試直接載入側欄頁並切換真實分頁，不涵蓋整個側欄被卸載或重啟。

## 0.5.2 金鑰儲存與背景相容性

41 項模組測試通過。live-restart.mjs 在隔離 Chromium 使用實際需認證的本機服務，確認從設定介面新增金鑰、重載後遮罩、空白再存及重啟後仍能通過認證。另以 0.5.0 封裝中的背景程式與新版側欄做混版測試，確認提示重新載入、原草稿保留且不送出。使用者實際安裝版本與供應商狀態未經檢查，不據此推斷個別金鑰有效性。

## 0.5.1 提示詞改寫增量回歸

- Node：41/41 通過，含 7 項新增改寫測試。涵蓋條件規則、常見敏感資料遮蔽、檔案標記隔離、唯讀限制、分版、貼回前版修訂及新增數字衝突。
- 使用下方 18639 的 Qwen 服務執行 node tests/refine-live.mjs。實際載入外掛，驗證未設定模型、三語按鈕、改寫請求不帶工具及附頁、分版選擇、套用保留文字附件、復原、代理模式停止、沒有新增聊天或自動送出。最終畫面見 tests/evidence/refine-HBUPW5/。人工檢查 320px 寬度未見按鈕重疊。一般回歸 tests/browser.mjs 亦通過，證據 run-lFOT4u。
- 早期測試出現範本照抄、漏掉限制、變更數字。改用結構化回覆、依規則本地組版及衝突過濾。這不是完整語義驗證，仍可能漏判個資、矛盾、技術名詞和數字。沒有啟動瀏覽器工具查證草稿提及的外部資料，請在送出前自行檢閱。僅用本機模型驗收，不宣稱所有遠端模型均支援同樣的格式。

## 0.5.0 基準紀錄

測試日期：2026-12-25。使用原專案所在的 macOS arm64，Chrome for Testing 156.0.8078.4、Playwright Core 1.64.0、Node 26.13.0。以隔離設定檔實際載入未封裝 MV3；測試直接開啟 manifest 指定的側欄及設定頁，非模擬 HTML，未操作個人的瀏覽器設定檔。這不等同於驗證 Chrome 原生側邊框、商店發佈或所有 Chromium 分支。

## 測試結果

| 項目 | 結果與依據 |
| --- | --- |
| 模組測試 | 34/34 通過，0 失敗、0 跳過。上下文 7、記憶 7、技能 5、供應商和 SSE 9、歷史和附件 3、用量 3。涵蓋摘要優先順序、工具配對、敏感欄位、去重、語系、費用、重複工具名稱與純文字工具標籤阻擋。 |
| MV3 啟動及 UI | Chrome 載入 worker、對話與代理切換、三語選擇與重新載入通過。320×720 窄側欄、設定頁寬 360 和 1100 像素。人工檢查截圖，抽查範圍未見遮擋或橫向溢出；長清單在面板內捲動。 |
| 模型及設定 | 真實本機 GET /models、模型下拉、手動 ID、測試連線、雙供應商切換、儲存重開。第二個需認證的服務驗證未授權 401、舊設定加密遷移、快照與設定無明文金鑰、跨重啟成功解密連線。 |
| 普通對話 | 最後一輪 Qwen 實測 6 次正常結束、1 次主動停止、84 個串流文字事件、12 個含非零用量事件，未捕捉頁面錯誤 0。事件數不是計費 token 數。重答、編輯重送、搜尋、分類、恢復及分頁隔離皆有實測。 |
| 長對話 | 實測 8,000 token 視窗，估計輸入 6,821 → 4,912，輸出估計 6，總用量約 4,918。測試也以實際專案 README 作為長文字輸入觸發壓縮及停止。數字是近似值，非供應商帳單或精確 tokenizer。 |
| 記憶 | 實際聊天自動擷取，跨分頁和重啟檢索，手動新增、編輯、關閉後重載、重新開啟、刪除通過；更新及去重另有模組測試。 |
| 技能 | 透過 UI 建立兩個技能、多選，從檔案匯入 SKILL.md、編輯、停用、啟用、斜線指令、自動匹配、刪除、狀態重設通過。過大的技能阻擋傳送，避免宣稱全部套用。 |
| 渲染和附件 | 實際 UTF-8 檔案讀取、PNG 預覽和移除通過；實際側欄載入正式 Markdown 模組驗證表格、粗體、程式碼、原始 HTML 當文字，以及複製寫入成功提示，未讀取個人剪貼簿。 |
| 中斷及恢復 | live-restart.mjs 使用實際代理啟動、停止、完整重啟、確認續作、完成後清除檢查點，修正後重跑通過。live-question.mjs 透過真實模型指定 browser_ask_user 工具取得串流問題，直接呼叫正式 savePoint，連續兩次重開 Chrome 並手動恢復仍等待同一問題，移除當前供應商後以原任務設定回答並清除檢查點。未假裝測到模型自主選擇該工具。 |

## 審查修復與證據

- 最終對話回歸：tests/evidence/run-E3kSX5，21 張 PNG。可檢閱 sidebar-320-zh-TW.png、sidebar-320-zh-CN.png、sidebar-320-en.png、settings-360.png、skill-import.png、automatic-skill.png、compaction.png 等。
- 等待狀態：tests/evidence/wait-pZgHnL/waiting.png、answered.png。先前 wait-GYjYnh/answered.png 呈現不合規的文字工具標籤。修正後對此類串流回傳錯誤，不將文字當操作，也不當成功；由負向解析測試驗證。修正重複顯示進度及答案，並驗證完整工具名重送時不會重複拼接。
- 早期批次截圖保留在 tests/evidence/；原始發現與複驗請見 review-report.md。單元測試使用固定輸入、SSE 分段及隔離儲存介面測邊界；未將此類測試當成 API 或瀏覽器實測。產品無假 API 或內建假回覆。

## 驗收邊界

- **模型品質不列為通過**：SmolLM2 有答非所問，Qwen 也曾產生文字工具標籤。最終等待測試回覆沒有明確重述 Blue；確認的是程式能保留問題、送出回答及完成傳輸，而不是模型能正確理解所有要求。建議搭配原生支援結構化工具的模型。
- **未逐一實測**：23 個既有工具在第三方網站上的所有操作、實際金流或外部副作用、所有 iframe／終端機、雲端視覺模型看圖、遠端付費 API、實際 429／5xx／逾時、強制配額耗盡、長時間壓力及各語系的每個異常分支。測試沒有把遠端操作或費用當作驗收條件。
- **資料邊界**：歷史、記憶、任務摘要為本機文字。可停用記憶及附頁。費用以填入的價格為準；未設定價格不顯示費用。恢復不保留圖片和分頁現場，續作前須核對網頁是否已有變動。

## 重現方式

從專案根目錄執行。測試依賴與模型非產品依賴；需另外準備 Playwright Core 對應的完整 Chromium、llama-cpp-python 0.3.38 與 GGUF。使用的模型檔：[SmolLM2 135M Instruct Q4_K_M](https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/resolve/main/SmolLM2-135M-Instruct-Q4_K_M.gguf)、[Qwen2.5 0.5B Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf)。設定 NODE_PATH 指向安裝 playwright-core 的 node_modules，PLAYWRIGHT_BROWSERS_PATH 指向對應快取。BU_PYTHON 為已安裝伺服器套件的 Python，BU_GGUF 指向 SmolLM2，QWEN_GGUF 指向 Qwen。

```sh
node --test tests/*.test.mjs
node tests/browser.mjs --smoke
node tests/live-restart.mjs
```

live-restart 使用 18638 和一次性隨機測試金鑰，自行啟動及關閉服務。以下三個服務分別在三個終端機執行，僅監聽回環。測試後停止服務。

```sh
"$BU_PYTHON" -m llama_cpp.server --model "$BU_GGUF" --model_alias smol-local --n_ctx 8192 --host 127.0.0.1 --port 18637 --verbose false
"$BU_PYTHON" -m llama_cpp.server --model "$QWEN_GGUF" --model_alias qwen-local --n_ctx 8192 --host 127.0.0.1 --port 18639 --verbose false
"$BU_PYTHON" -m llama_cpp.server --model "$QWEN_GGUF" --model_alias qwen-tools --chat_format chatml-function-calling --n_ctx 16384 --host 127.0.0.1 --port 18640 --verbose false
```

```sh
BU_LOCAL_URL=http://127.0.0.1:18639/v1 BU_MODEL=qwen-local node tests/browser.mjs
node tests/live-question.mjs
```
