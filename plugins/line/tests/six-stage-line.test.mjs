// 遊戲形狀的產線（六欄）：和示範產線（四欄）用同一份程式，階段數、階段名、批准者都不同
// 值都是編的，不放任何真實產線的 ID 或階段名
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { validateConfig } from '../scripts/lib/config.mjs'
import { add, canMove, move, nextStage, show } from '../scripts/stage.mjs'
import { FIXTURES, fakeGitHub, noWait } from './helpers.mjs'

const SIX_PATH = path.join(FIXTURES, 'six-stage-line.json')
const config = JSON.parse(readFileSync(SIX_PATH, 'utf8'))
const [FIRST, SECOND, THIRD] = config.stages
const LAST = config.stages.at(-1)

describe('六欄產線', () => {
  it('設定合格：六個階段', () => {
    assert.equal(config.stages.length, 6)
    assert.doesNotThrow(() => validateConfig(config, ['approver', 'issueRepo', 'board', 'stages'], SIX_PATH))
  })

  it('add → 逐欄 move 到第六欄，每次讀回', async () => {
    const github = fakeGitHub(config)
    assert.equal(await add({ gql: github.gql, config, issue: 61, stage: FIRST, wait: noWait }), FIRST)
    for (const stage of config.stages.slice(1)) {
      assert.equal(await move({ gql: github.gql, config, issue: 61, stage, wait: noWait }), stage)
      assert.equal(await show({ gql: github.gql, config, issue: 61 }), stage)
    }
    assert.equal(nextStage(config.stages, LAST), null)
  })

  it('跳欄、往回、終點之後再移都拒絕，訊息寫出這條產線的批准者', () => {
    const skip = canMove(config, FIRST, THIRD)
    assert.equal(skip.ok, false)
    assert.match(skip.reason, /主理人/)
    assert.equal(canMove(config, THIRD, SECOND).ok, false)
    assert.equal(canMove(config, LAST, FIRST).ok, false)
    assert.equal(canMove(config, config.stages[4], LAST).ok, true)
  })
})
