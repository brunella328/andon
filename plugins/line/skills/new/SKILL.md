---
name: new
description: 開一款新產品：建產品 issue（內文帶第一個階段的清單）、掛到容器 issue、放進產線看板的第一個階段。只能由人觸發。
argument-hint: "[--config <路徑>]"
disable-model-invocation: true
---

# /line:new — 開一款新產品

執行下面這行，把輸出原樣回報：

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/new.mjs" $ARGUMENTS
```

依序：

1. 讀第一個階段的手冊，把清單表每一列變成 `- [ ] <編號>. <名稱>`，換掉內文範本的 `{{firstStageChecklist}}`
2. 建產品 issue，標題照 `newProduct.titleTemplate`（`{time}` 換成本機時間 `YYYY-MM-DD HH:MM`）
3. 有 `newProduct.container` 的話，掛到容器底下，並讀回容器的 sub-issues 確認
4. 用 `/line:stage add` 放進第一個階段，並讀回

成功後，照第一個階段的手冊開始做。產品名稱還沒定，所以標題先用時間；定名之後照手冊改標題。

失敗時訊息會寫出停在哪一步、已經建了什麼。不要重跑整條指令，不然會多建一張 issue：照訊息把沒做完的步驟補完，或請批准者處理。
