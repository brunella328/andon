---
name: grill-with-docs
description: Research 階段的拷問——用 grilling 的一題一答把計畫問透，同時用 domain-modeling 隨手把詞彙寫進 CONTEXT.md、把硬決策寫成 ADR。
disable-model-invocation: true
---

跑一場 `grilling`（一次一題、每題附建議答案、事實自己查、決策留給人），
同時掛著 `domain-modeling`：詞彙一收斂就寫進 `CONTEXT.md`，
符合三條件（難回頭、沒脈絡會看不懂、真的有取捨）的決策當場寫 ADR
（用 `docs/adr/template.md` 的格式——日期、狀態、裁示人、出處四欄不可省）。

這是 `/sdlc:spec` 的前一步：拷問到沒有懸而未決的決策，spec 才寫得出可測的 AC。
