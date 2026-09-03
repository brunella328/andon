# SDLC 設定（由 `/sdlc:init` 產生）

> 這份是本專案所有 `/sdlc:*` skills 的**唯一參數來源**。
> 任何 skill 找不到這份檔案時應停下，請使用者先跑 `/sdlc:init`。

## 角色

| 角色 | 是誰 | 權限 |
|------|------|------|
| **批准者（Owner）** | {{OWNER_NAME}} | Research Review、Plan Review 的批准；`Done` 只有這個人能給 |
| **執行者** | Claude（AI） | 其餘一切，含 Execute Review 與 Review 的自批 |

## Tracker

- Issue repo：`{{ISSUE_REPO}}`（**所有 `gh` 指令都要帶 `--repo {{ISSUE_REPO}}`**）
- 程式碼 repo：{{CODE_REPO}}
- Project 板：{{PROJECT_NAME}}
  - Project ID：`{{PROJECT_ID}}`
  - Status 欄位 ID：`{{STATUS_FIELD_ID}}`
- Epic 容器 issue：{{EPIC_ISSUE}}
  <!-- 有 Epic 的話：任何 skill 不得修改或關閉它，story 一律掛在它底下 -->

### Status 選項 ID

| Status | option ID |
|--------|-----------|
| Todo | `{{OPT_TODO}}` |
| 1.Research | `{{OPT_RESEARCH}}` |
| 1.Research Review | `{{OPT_RESEARCH_REVIEW}}` |
| 3.Plan | `{{OPT_PLAN}}` |
| 3.Plan Review | `{{OPT_PLAN_REVIEW}}` |
| 4.Execute | `{{OPT_EXECUTE}}` |
| 4.Execute Review | `{{OPT_EXECUTE_REVIEW}}` |
| 5.Review | `{{OPT_REVIEW}}` |
| Final Review | `{{OPT_FINAL_REVIEW}}` |
| Done | `{{OPT_DONE}}` |

### 開票三步驟（每張票都要，缺一不可）

```bash
# 1. 取得 issue node_id
ISSUE_NODE_ID=$(gh api repos/{{ISSUE_REPO}}/issues/<number> --jq .node_id)

# 2. 加進 Project，取得 item_id
ITEM_ID=$(gh api graphql -f query='mutation {
  addProjectV2ItemById(input: {projectId: "{{PROJECT_ID}}", contentId: "'$ISSUE_NODE_ID'"}) {
    item { id }
  }
}' --jq .data.addProjectV2ItemById.item.id)

# 3. 設 Status（option ID 見上表）
gh api graphql -f query='mutation {
  updateProjectV2ItemFieldValue(input: {
    projectId: "{{PROJECT_ID}}"
    itemId: "'$ITEM_ID'"
    fieldId: "{{STATUS_FIELD_ID}}"
    value: { singleSelectOptionId: "<option-id>" }
  }) { projectV2Item { id } }
}'
```

掛 sub-issue（parent 底下）：

```bash
# ⚠️ sub_issue_id 要數字 id（.id），不是 node_id；要用 -F 不是 -f
SUB_DB_ID=$(gh api repos/{{ISSUE_REPO}}/issues/<child> --jq .id)
gh api -X POST repos/{{ISSUE_REPO}}/issues/<parent>/sub_issues -F sub_issue_id=$SUB_DB_ID
```

## 層級與術語

```
Epic（容器，不實作）
  └── story    ← 治理單位：各自走五階段、各自有 AC
        └── task ← 執行單位：/sdlc:plan 產出的垂直切片
```

## 驗證指令（`/sdlc:ship` 第 1 節逐條跑，任一項不過就停）

```bash
{{VERIFY_COMMANDS}}
```

## 選項

| 選項 | 值 | 影響 |
|------|----|------|
| worktree 流程 | {{USE_WORKTREE}} | 是 → ship 要合併回 main 並回主目錄實跑（路徑用 `git worktree list` 推導，不寫死） |
| 變異測試 | {{MUTATION}} | 指令：{{MUTATION_CMD}} |
| 契約檢查 | {{CONTRACT}} | 指令：{{CONTRACT_CMD}} |
| 本機部署驗證 | {{LOCAL_DEPLOY}} | 指令：{{LOCAL_DEPLOY_CMD}} |
| 對外義務對照表 | {{OBLIGATIONS}} | 有 → `docs/obligations.md`，sprint-review 必查 |

## 語言

- Issue、spec、comment：{{DOC_LANG}}
- 程式碼識別碼：英文，一律用 `CONTEXT.md` 的領域詞彙
