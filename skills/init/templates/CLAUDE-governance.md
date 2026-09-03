<!-- 由 /sdlc:init 產生。這一段是治理層；工藝層見 sdlc plugin 的各 skill。 -->

## 開發流程（Agent SDLC）

每次 session 開始先讀 `docs/agents/sdlc.md`（tracker 參數與驗證指令的唯一來源）。
原則背景見 sdlc plugin 的 `docs/PRINCIPLES.md`。

### 階段 → skill 對照

| 階段 | Status | 用哪個 skill |
|------|--------|-------------|
| Research（研究＋定 AC） | `1.Research` → `1.Research Review` | `/sdlc:spec`（必要時先 `/sdlc:grill-with-docs`） |
| Plan（拆票） | `3.Plan` → `3.Plan Review` | `/sdlc:plan` |
| Execute：建票 | `4.Execute` | `/sdlc:plan` 發布 → **`/sdlc:ticket-check`（金魚閘門）** |
| Execute：實作 | 同上 | `/sdlc:implement`（內部驅動 tdd） |
| Execute：收尾每張 task | 同上 | **`/sdlc:ship`**（自動接下一張） |
| Review（DOD） | `5.Review` → `Final Review` | `/sdlc:two-axis-review` ＋ DOD 逐條 |
| Sprint 邊界 | — | `/sdlc:sprint-review` → `/sdlc:retro`（順序固定） |

### 鐵律

<hard-rule>
1. **Research Review 與 Plan Review 兩道閘門，未獲批准者同意絕不通過。**
   Execute Review 與 Review 由 AI 自批；**`Done` 只有批准者能給。**
2. **`/sdlc:implement` 只能在 story Status 已是 `4.Execute` 時啟動。**
3. **Plan 階段禁止建立任何 issue。** 建票是 Execute 的第一個動作。
   順序：批准 → 建票 → 掛 Project → 金魚閘門 → 才寫程式。不可先做再補。
4. **先 push，才能發驗收請求。**
5. 偏離 Plan → 立即發 `DEVIATION DETECTED`，停止並回報。**AC 增修也是偏離。**
6. **相依關係、機制存不存在、設定的實際行為——先查證再陳述。**
   既有的註解與文件不算查證；只查證了一個環境不算查證。
   已寫進 issue 的錯誤陳述，發現後**回該 issue 發更正**，不能只在對話裡改口。
7. **批准閘門只在 story 邊界。** Task 做完直接接下一張，不逐張請示；
   Status 照樣即時同步。例外只有真正的偏離與驗證沒過。
8. Epic 容器 issue（設定檔有列的話）任何 skill 不得修改或關閉。
</hard-rule>

### Execute 做完之後的收尾，是一串連續動作

<hard-rule>
| 順序 | 動作 |
|:---:|------|
| 1 | 全部 task 完成 → story 設 `4.Execute Review` |
| 2 | 自行推進到 `5.Review` |
| 3 | 逐條跑 AC，附證據 |
| 4 | 逐條跑 DOD（`docs/agents/dod.md`）——每項要有**指令的輸出** |
| 5 | 結果貼上 issue，**開頭放三行「裁決點」段**（要決定什麼、證據在哪、有沒有豁免） |
| 6 | 設 `Final Review`，然後停 |

只有第 6 步之後才停。中途唯一該停的情況：AC 或 DOD 有任何一項**沒過**——
那時不是問，是回報哪項沒過、退回執行。
</hard-rule>

### 單一權威狀態

判斷一件事在哪個階段，**看 Project 板的 Status，不看 label、不看 issue 開關**。
關 issue 與 Status → `Done` 是同一步，不可拆開。
