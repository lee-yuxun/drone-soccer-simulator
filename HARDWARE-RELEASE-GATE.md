# 正式版：客戶自備主機

客戶自行準備電腦，不限定品牌或作業系統，但只對**購買前已在該機完成硬體驗證**的設備核發正式授權。平台名稱、CPU 架構、序號、瀏覽器資訊和可同步的登入金鑰都不是驗證結果。瀏覽器綁定版只能在本機測試。

## 購買前與售後

- **已驗證：** 正式驗證程式確認金鑰由該實體主機保護、不可匯出，才可開通。一份授權對應一台實體主機；同一台的支援瀏覽器共用授權，不需要把 Cookie 複製來複製去。
- **未驗證／不支援：** 不收款、不發正式授權。可以使用伺服器核發、累計 15 分鐘的試用。不把「還沒測過」寫成「不相容」，也不提供可跳過硬體驗證的付費模式。
- **換機：** 由管理員撤銷舊機並核准轉移；新機也要先過相同檢查。更新模擬器不應改變主機綁定。重灌、清除硬體金鑰或換主板若造成驗證失效，走重綁流程，不對外保證自動恢復。
- **資料最小化：** 授權庫留存硬體金鑰對應的識別資料和驗證結果，不靠蒐集 MAC 位址或完整硬體指紋。實體金鑰不得離開機器，後端收到的必須是針對當次驗證的證明；不能相信只由瀏覽器送來的「已通過」欄位。

## 相容性與驗收順序

1. 建議先驗 Windows／TPM 與 Apple Silicon Mac，先各做一種原生驗證程式，再接共用授權後端。平台能力參考 [Microsoft TPM 金鑰證明](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/manage/component-updates/tpm-key-attestation)與 [Apple Secure Enclave](https://developer.apple.com/documentation/Security/protecting-keys-with-the-secure-enclave?changes=latest_minor)。硬體支援與後端能確認來源是兩回事，兩者都通過才列為支援。
2. Windows、Mac 的正式支援型號與瀏覽器清單目前待實測，不應對外公布為已支援。校管 Chromebook 的驗證條件見 [Chromebook 與設備核准手冊](CHROMEBOOK-DEVICE-MANAGEMENT.md)。個人 Chromebook、ChromeOS Flex、Linux 或其他平台不可在驗證前開通正式授權。
3. 每平台至少需要一台實機和另一台作為對照：同機兩個支援瀏覽器能開啟；另一台沒有付費權限；舊授權撤銷後不能連線；新版維持已售授權；授權檔還原後不會誤綁。若驗證服務出問題，應顯示原因，不把連線失敗當成不相容。
