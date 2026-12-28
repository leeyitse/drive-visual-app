# Google Drive 視覺化管理 App（PWA）

零自建後端、純靜態原生 ES Modules PWA。所有資料僅在「你的裝置 ↔ Google Drive API」之間傳輸，不經過任何第三方伺服器。

## 核心安全原則
- **雙通道白名單隔離電腦同步區**：不依賴資料夾名稱比對，透過 `root` 祖先鏈建立通道 A（我擁有的）與通道 B（別人分享給我，僅檢視）；電腦同步區與孤兒檔於同步層直接丟棄，絕不寫入 IndexedDB。
- **M1–M2 全程唯讀**：僅申請 `https://www.googleapis.com/auth/drive.metadata.readonly`。
- **離線優先快取**：使用 IndexedDB 儲存快取，登出即撤銷 Token 並清空全部本機快取。
- **標準級免費**：使用 Google Drive API v3 標準配額，不綁卡、不開帳單。
