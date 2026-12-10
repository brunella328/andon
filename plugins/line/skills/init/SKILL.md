---
name: init
description: 把一條產線接上 line plugin：訪談產線設定、探測看板、寫出或更新 docs/agents/line.json、實測一次看板讀寫、檢查手冊。只能由人觸發。
argument-hint: "[--verify-only] [--config <路徑>]"
disable-model-invocation: true
---

# /line:init — 接上一條產線

## 只驗證（`--verify-only`）

設定已經存在、只想確認它還能用時：

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/init.mjs" --verify-only $ARGUMENTS
```

會依序跑探測、看板實測、手冊檢查，不改設定檔。

## 新建或更新設定

### 1. 訪談：一次列出全部欄位

先偵測預設值，再把下面每一個欄位、偵測到的值一次列給使用者，請他確認或修改。
已經有 `docs/agents/line.json` 的話，預設值就是檔案裡的值，只問要改的欄位。

| 欄位 | 意思 | 預設值從哪來 |
|---|---|---|
| `approver` | 批准者稱呼（訊息裡會用） | 問使用者 |
| `issueRepo` | 產品 issue 開在哪個 repo（`owner/name`） | `gh repo view --json nameWithOwner` |
| `board.owner`、`board.number` | 產線看板（個人帳號的 Project） | `gh project list --owner <owner>` |
| `board.field` | 看板上代表階段的單選欄位 | `gh project field-list <number> --owner <owner>` |
| `stages` | 依序的階段名，最後一個是終點 | 那個欄位的選項，照看板順序 |
| `manuals.dir`、`manuals.stages` | 手冊資料夾、階段 → 手冊檔名（終點通常沒有手冊） | 找 repo 裡含「## 階段清單」的 `.md` |
| `manuals.itemKinds` | 項目種類名稱 | `["沒有程式碼","補模板","產品 repo","開 repo"]` |
| `manuals.gateColumns` | 人工閘門表的欄名（可以不設） | 不設＝何時停、問什麼、記在哪 |
| `newProduct.titleTemplate` | 產品 issue 標題，`{time}` 換成時間 | `<產線名>：新產品（{time}）` |
| `newProduct.bodyTemplate` | 產品 issue 內文範本 | 沒有就從 `${CLAUDE_PLUGIN_ROOT}/templates/product-issue.md` 複製一份進 repo |
| `newProduct.container` | 容器 issue 編號（可以不設） | 問使用者 |
| `spawn.exclude`、`spawn.spec`、`spawn.rewrites` | 開產品 repo 用；產線不需要開 repo 就整段不寫 | 問使用者 |

還沒有手冊的話，從 `${CLAUDE_PLUGIN_ROOT}/templates/manual.md` 複製，每個階段一份。

### 2. 把答案寫成 JSON 檔交給腳本

答案存成 scratchpad 裡的 JSON 檔（新建要完整；更新只放要改的欄位），然後：

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/init.mjs" --answers <答案 JSON 檔> $ARGUMENTS
```

腳本依序：

1. **探測**：設定的每一個階段都要是看板欄位的選項，不是就停下來列出差異，不寫檔
2. **寫檔**：新建，或只改答案裡有的欄位
3. **實測**：建一張測試 issue → 加進看板 → 設第一個階段 → 讀回 → 移出看板 → 關掉（not planned）；不碰其他卡
4. **檢查手冊**：同 `/line:check`

任何一步失敗都會寫出原因；實測失敗時會寫出測試 issue 的編號，以及清理做完了沒有。

### 3. 接上之後

- 產線規則見 `${CLAUDE_PLUGIN_ROOT}/docs/rules.md`，把重點寫進產線 repo 的 CLAUDE.md
- 要平行跑多款產品（Claude 桌面 app）：見 `${CLAUDE_PLUGIN_ROOT}/docs/parallel-products.md`
