# P0 帳號與學校採購驗收（2026-12-26，第五輪）
本輪只更新隔離候選，不發布正式網站、不更動 NAS、既有離線授權、真實訂單或費用。

## 結果
- 126 項 Node 測試及靜態構建通過；帳號 nonce、簽章、到期、停權、互斥、品牌管理、校方採購、房間隔離均納入回歸。
- 新增學校一鍵批次配置 1–100 席：自訂前綴、起始編號與數量（例如 電腦教室-001 至 -030）。全部名稱、剩餘席位檢查完成才一次寫入；重名、超限、非校方、其他校方及寫入故障不產生部分帳號。設備登入憑證只顯示一次，資料庫只存摘要，關閉對話框同步清空；完整清單僅校方私下交付。重發單席及撤銷仍沿用原流程。
- 真實 Chromium（本機隔離測試 RSA 金鑰與假付款）批次建立 30 席成功；關閉後憑證欄清空、30 席已滿、設備登入成功，設備帳號不得看學校後台、個人訂單及 K LEAGUE 排行榜；同一設定檔複製遊玩分頁被拒，原頁保留有效授權。另修正返回／前進快取恢復時不繼續使用已釋放的遊玩鎖。
- 100 是授權可配置上限，而非實際 100 人 WAN 壓力測試結果。
- Mac 本機已查得 Chrome 與 Node 22，但 USB/HID 未發現 GX12、C8 或其他外接搖桿；Windows 未連線；Chromebook 尚待 12/29 實機。原 Mac 開發資料夾有未提交變更，未覆寫。

## 正式 Google 登入
參照 [Google Identity Services 官方設定](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)。
1. 使用獨立測試專案的 Web OAuth 用戶端，不開啟其他付費 API。
2. 本機隔離測試網站選定固定埠（例如 http://localhost:8766），OAuth Authorized JavaScript origins 登記 http://localhost 與 http://localhost:8766。實際服務主機須設定相符 origin（不要使用 127.0.0.1 混用）。
3. 配置 SIM_CLOUD_ACCOUNTS=1、SIM_CLOUD_LOOPBACK_QA=1、SIM_PUBLIC_ORIGIN=http://localhost:8766、SIM_GOOGLE_CLIENT_ID=<Web client ID>；測試資料與正式資料隔離，僅使用確認授權的測試人員。不得將真實憑證、私鑰或付款資料寫進儲存庫。實際 Google 登入必須由測試人員完成互動。
4. 正式服務確定獨立 HTTPS 網域後，再註冊該 exact origin，設定正式 OAuth 專案／品牌聲明、隱私告知及管理者私有入口。不要使用暫時 tunnel 或公開 NAS 管理頁作長期入口。

## 實機驗收（仍未完成）
- Mac / Windows / Chromebook：Chrome 或 Edge 開啟候選入口；正式 Google 登入、更新、兩分頁與跨設備互斥、換機、重開／斷線、撤銷、重新開通。勿將隔離的假簽章測試記為真實 Google 登入。
- GX12、C8：在設定中辨識各裝置及軸、按鍵、開關；逐一校正及獨立控制；有四支才測四格畫面；記錄不回報按鍵。不可將 OS 沒回報的按鍵列為可用。
- 三緯學校：批次建立設備、逐台登入、兩個獨立席位並行、撤銷其中一席、重發後舊憑證失效；教師管理不占用遊玩席位。班級成績尚不跨設備同步。
- K LEAGUE：專屬排行榜、競技房及其資格；三緯設備無權讀取排行榜。
- 伺服器及 WAN 仍待選定和真正測試；不新增費用前先完成本機與 Google 測試設定。
