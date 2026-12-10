# Andon（安燈）

> **EN** — *Andon*: the Toyota production-line lamp — anyone who spots a defect pulls the
> cord and the whole line stops. This repo is that cord for AI-driven development: a
> human-in-the-loop SDLC for AI coding agents, packaged as a Claude Code plugin.
> Five-phase governance (Research → Plan → Execute → Review → Done) keeps approval gates
> with the human, while craft-layer skills let the AI push work forward continuously between
> gates. Extracted from a real delivery project; every rule traces back to an incident it
> prevents. Docs are in Traditional Chinese — the flow itself is language-agnostic.

人與 AI 協作的產品開發流程，打包成 Claude Code plugin。

名字取自豐田生產線的**安燈（andon）**——任何人發現異常就拉繩，整條線停下來。
這套流程的兩個核心動作都是它：實作偏離計畫時的 `DEVIATION DETECTED`（拉繩停線），
以及「每道檢查都要證明自己抓得到」的反假綠燈原則（**燈要能變紅，綠燈才有意義**）。

從一個真實交付專案（2026-05 至 2026-09，地端部署、非技術客戶）的實戰流程萃取——
留下被驗證有效的部分，並把當時只寫在文件裡的教訓改成內建規則。

**設計給兩種人：**

- 已經有專案的人——`/sdlc:init` 十分鐘接上，其他 project 無痛沿用同一套工作流程
- 完全的新手——照著 init 印出的生命週期走，每一步都有 skill 接手

## 核心形狀

```
        治理層（誰批准）                工藝層（怎麼做好）
  ┌─────────────────────────┐
  │ Research ──▶ 人批准      │   /sdlc:grill-with-docs → /sdlc:spec
  │ Plan     ──▶ 人批准      │   /sdlc:plan
  │ Execute  ──▶ AI 自批     │   建票 → /sdlc:ticket-check → /sdlc:implement → /sdlc:ship
  │ Review   ──▶ AI 自批     │   /sdlc:two-axis-review ＋ DOD
  │ Done     ──▶ 只有人能給  │
  └─────────────────────────┘
  Sprint 邊界：/sdlc:sprint-review → /sdlc:retro（先事實，後檢討）
```

兩層正交：**skills 永遠不取代任何一道批准閘門。**
人只需要出現在三個點：批 AC、批拆票、給 Done——其餘 AI 連續推進，不逐張請示。

為什麼長這樣，見 [docs/PRINCIPLES.md](docs/PRINCIPLES.md)（16 條，每條附出處事故或戰果）。

## 安裝

```bash
# 先驗證（plugin.json 與 marketplace.json 都會檢查）
claude plugin validate /path/to/andon

# 本機 clone 直接當 marketplace 註冊，再安裝
claude plugin marketplace add /path/to/andon
claude plugin install sdlc@andon --scope user

# 或直接從 GitHub 註冊
claude plugin marketplace add brunella328/andon
claude plugin install sdlc@andon --scope user
```

裝完重啟 Claude Code，`/sdlc:*` 指令才會出現。

裝完在目標專案裡跑：

```
/sdlc:init
```

它會訪談（批准者是誰、issue 開在哪、用哪個 Project 板⋯）、探測 GraphQL ID
並實測一次、產生 `docs/agents/sdlc.md`（之後所有 skill 的唯一參數來源）、
`docs/agents/dod.md`、CONTEXT.md 與 ADR 模板，並把治理段附加進 CLAUDE.md。

## Skills 一覽

| 指令 | 階段 | 做什麼 |
|------|------|--------|
| `/sdlc:init` | 接入 | 訪談＋探測＋產生設定與治理文件 |
| `/sdlc:grill-with-docs` | Research | 一題一答拷問計畫，隨手寫 CONTEXT.md 與 ADR |
| `/sdlc:spec` | Research（DOR） | 對話收斂成 spec＋可測 AC，更新 story body，等批准 |
| `/sdlc:plan` | Plan | 拆 tracer-bullet 垂直切片＋blocking edges，等批准 |
| `/sdlc:ticket-check` | Execute 起點 | 金魚閘門：無知的 subagent 檢查票，最多三輪 |
| `/sdlc:implement` | Execute | 閘門檢查＋TDD＋DWA 偏差確認＋DEVIATION DETECTED |
| `/sdlc:ship` | Execute 收尾 | 驗證→變異驗證→commit→合併→CI→驗收 comment→**自動接下一張** |
| `/sdlc:two-axis-review` | Review | Standards 軸＋Spec 軸平行 review，不互相遮蔽 |
| `/sdlc:sprint-review` | Sprint 邊界 | 交付了什麼、卡在誰身上——每個數字有指令輸出 |
| `/sdlc:retro` | Sprint 邊界 | 流程檢討；改善行動最多三項，**預設出路是機制不是文件** |

Model-invoked（AI 視情境自己載入）：`tdd`、`domain-modeling`、`codebase-design`、`grilling`。

## line：產線框架

第二個 plugin `line`（在 [plugins/line](plugins/line/README.md)）：把「一款產品從點子走到上線」做成固定的產線。
一款產品一張卡，看板欄位是產品階段，每個階段照一份手冊做，只在手冊列的人工閘門停下來問批准者。
設定檔驅動，不綁任何產品。

```bash
claude plugin install line@andon --scope user
```

| 指令 | 做什麼 |
|------|--------|
| `/line:init` | 訪談設定＋探測看板＋寫出 `docs/agents/line.json`＋實測一次看板讀寫（只有人能觸發） |
| `/line:new` | 開一款新產品：建產品 issue、掛容器、放進第一個階段（只有人能觸發） |
| `/line:stage` | 移卡：`add`／`move`（只往下一欄）／`show` |
| `/line:check` | 檢查手冊結構：階段清單、人工閘門、檢查清單 |
| `/line:spawn` | 從模板產生產品 repo 的初始內容（只產生檔案，不建 GitHub repo） |

## 這套流程賭什麼

1. **批准者不逐行讀 AI 的程式碼**——他讀報告、跑 app、看數字。
   所以數字必須真的代表什麼：變異測試證明測試抓得到東西、
   契約檢查擋改了後端沒改前端、CI 讓兩者不靠人記得。
2. **檢查器自己也會騙人**——每道檢查都配「種回真實缺陷、斷言必須失敗」的自我測試。
3. **寫票的人看不見自己票裡的洞**——金魚閘門用檢查者的無知當工具。
4. **教訓寫進文件會重犯，寫進機制才會停**——retro 的改善行動預設出路是 CI／script，
   開票是次選，寫文件視同沒有對策。

## 出處與授權

- 工藝層 skills 改編自 [mattpocock/skills](https://github.com/mattpocock/skills)
  （MIT，原授權見 `LICENSE-mattpocock-skills`）：`tdd`、`codebase-design`、
  `grilling` 未改；`spec`、`plan`、`implement`、`two-axis-review`、`domain-modeling`
  加上了治理閘門與一般化改造。
- 金魚閘門的想法來自 [elephant-goldfish](https://github.com/vshvedov/elephant-goldfish)。
- 治理層（五階段、閘門分工、DOD、收尾連續動作、sprint 邊界）與
  `ship`／`ticket-check`／`sprint-review`／`retro`／`init` 為本專案實戰萃取。

MIT License.
