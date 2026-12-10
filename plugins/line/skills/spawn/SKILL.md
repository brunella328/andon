---
name: spawn
description: 從產線模板產生新產品 repo 的初始內容（只產生檔案）：套排除清單、檢查規格已簽核並換上簽核版、套產線自己的改寫規則。手冊說要開產品 repo、批准者同意後用。
argument-hint: "--name <repo 名稱> --title <顯示標題> --spec <簽核版規格檔> --out <輸出資料夾> [--config <路徑>]"
---

# /line:spawn — 產生產品 repo 的初始內容

執行下面這行，把輸出原樣回報：

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/spawn.mjs" $ARGUMENTS
```

四個旗標都必填。`--out` 要在模板 repo 外面，而且不存在或是空的。

做的事：

1. 檔案清單取模板 repo 的 `git ls-files`（還沒 `git add` 的新檔不會帶進去），內容讀工作目錄
2. 套產線設定 `spawn.exclude`（結尾 `/` 是整個資料夾，`*` 不跨 `/`）
3. `--spec` 要有 `spawn.spec.approvalPrefix` 開頭的簽核行、有簽名、不是佔位文字，才換掉 `spawn.spec.file`
4. 有 `spawn.rewrites` 時套改寫規則模組（`export default { 檔案路徑: (content, ctx) => string }`，`ctx` 有 `file`、`name`、`title`、`date` 與錨點工具 `replaceOnce`、`replaceLine`、`removeSection`）
5. 全部沒有錯誤才寫檔

**它不做**：建 GitHub repo、`git init`、`npm ci`、第一個 commit。那些照產線手冊做，建 GitHub repo 一定要先問批准者。
