HF Lab v0.4.8 Formal Experiment Edition
G02 人因工程 · 取料盒高度與傾斜角度對肩部肌電活動之影響

Windows：執行「啟動本機版.bat」或 node serve.cjs。
GitHub Pages：將 website/ 內容部署於原站根目錄；保留站上既有 cloud-config.js。正式流程可完全在本機運作。
研究設定來源：website/study-config.js。study_config.json 是同版發布快照，研究核定值由網站保存及匯出。
操作、設定、資料字典及研究限制：docs/正式實驗-SOP.md、docs/資料與遷移.md、docs/data_dictionary.csv。
實機清單及測試結果：docs/正式前驗收.md。修改清單另見 CHANGELOG.md 及 docs/變更檔案.md。

目前有正式 MVC 參考值。新高度補充前測、正式取料距離、截頂門檻與最低有效試次數仍須研究團隊確認。
正式統計：解壓縮分析結果 ZIP，執行 Rscript analysis.R <結果目錄> [輸出目錄]。
analysis_lite.R 可使用同樣入口。舊前測腳本另以 --legacy 呼叫，勿混用。
