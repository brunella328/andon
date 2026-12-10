---
name: stage
description: 移動產線看板上的產品卡（add／move／show）。一張卡是一款產品，欄位是產品階段；只能往下一欄，跳欄、往回由批准者在網頁上移。階段清單全過、在產品 issue 貼了「<階段名> 驗收」留言之後用。
argument-hint: "add|move|show <issue> [階段] [--config <路徑>]"
---

# /line:stage — 移卡

執行下面這行，把輸出原樣回報：

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/stage.mjs" $ARGUMENTS
```

- `add <issue> <階段>`：第一次放上看板，可以放任何已知階段；已在看板上會拒絕
- `move <issue> <階段>`：只能移到下一欄；跳欄、往回、移到目前那一欄、終點之後再移都會拒絕
- `show <issue>`：讀回目前的階段

`add`、`move` 寫入後等 3 秒讀回，讀回不符就失敗。設定預設讀產線 repo 根目錄的
`docs/agents/line.json`，`--config <路徑>` 可以覆寫。

指令失敗（結束碼不是 0）時，不要換別的方法硬移：把錯誤訊息原樣轉給批准者。
進終點欄之前要先有批准者的 Done，這條指令不檢查，由你遵守。
