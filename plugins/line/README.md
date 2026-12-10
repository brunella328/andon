# line：產線框架

把「一款產品從點子走到上線」做成固定的產線：一款產品一張卡，看板欄位是產品階段，
每個階段照一份手冊做，只在手冊列的人工閘門停下來問批准者。

設定檔驅動：階段名、看板、批准者稱呼、手冊位置都在產線 repo 的
`docs/agents/line.json`，plugin 本身不綁任何產品。

## 指令

| 指令 | 誰觸發 | 做什麼 |
|---|---|---|
| `/line:init` | 只有人 | 訪談設定 → 探測看板 → 寫出或更新 `line.json` → 實測看板讀寫 → 檢查手冊；`--verify-only` 只驗不寫 |
| `/line:new` | 只有人 | 開一款新產品：建產品 issue（帶第一個階段的清單）→ 掛容器 → 放進第一個階段 |
| `/line:stage` | 人或 AI | 移卡：`add`、`move`（只往下一欄）、`show` |
| `/line:check` | 人或 AI | 檢查手冊結構（階段清單、人工閘門、檢查清單） |
| `/line:spawn` | 人或 AI | 從模板產生產品 repo 的初始內容（只產生檔案） |

每個指令都可以加 `--config <路徑>` 指定設定檔，而且只檢查自己用到的欄位。

## 設定範例

```json
{
  "approver": "產品負責人",
  "issueRepo": "owner/widgets",
  "board": { "owner": "owner", "number": 7, "field": "進度" },
  "stages": ["構想", "設計", "開發", "發布"],
  "manuals": {
    "dir": "docs/manuals",
    "stages": { "構想": "idea.md", "設計": "design.md", "開發": "build.md" },
    "itemKinds": ["沒有程式碼", "補模板", "產品 repo", "開 repo"]
  },
  "newProduct": {
    "titleTemplate": "網頁小工具：新產品（{time}）",
    "bodyTemplate": "docs/templates/product.md",
    "container": 1
  },
  "spawn": {
    "exclude": ["docs/agents/line.json", "docs/manuals/"],
    "spec": { "file": "SPEC.md", "approvalPrefix": "**簽核**：", "placeholder": "（新產品請填）" },
    "rewrites": "scripts/line-rewrites.mjs"
  }
}
```

`manuals.gateColumns`、`newProduct.container`、`spawn.rewrites` 可以不設；產線不需要開
產品 repo 的話，`spawn` 整段不寫。

## 文件與範本

- [產線規則](docs/rules.md)：五條規則、人工閘門、三種項目與「開 repo」、已知限制
- [平行跑多款產品](docs/parallel-products.md)：只在 Claude 桌面 app 適用
- [產品 issue 內文範本](templates/product-issue.md)、[手冊範本](templates/manual.md)

## 開發

```bash
cd plugins/line && node --test
```

只用 Node 內建模組；外部指令只有 `gh` 與 `git`。andon 是公開 repo，測試會擋下
特定產品線的字（見 `tests/no-hardcoding.test.mjs`）。
