import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { add, canMove, move, nextStage, parseArgs, show } from '../scripts/stage.mjs'
import { DEMO_CONFIG_PATH, demoConfig, fakeGitHub, noWait } from './helpers.mjs'

const config = demoConfig()
const [FIRST, SECOND, THIRD, LAST] = config.stages
const STAGE_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../scripts/stage.mjs')

describe('canMove：只能往下一欄', () => {
  it('每一欄都能移到下一欄', () => {
    for (let i = 0; i < config.stages.length - 1; i += 1) {
      assert.deepEqual(canMove(config, config.stages[i], config.stages[i + 1]), { ok: true })
      assert.equal(nextStage(config.stages, config.stages[i]), config.stages[i + 1])
    }
    assert.equal(nextStage(config.stages, LAST), null)
  })

  const refusals = [
    ['跳欄', FIRST, THIRD, new RegExp(`下一欄是「${SECOND}」.*產品負責人`)],
    ['往回', THIRD, SECOND, /跳欄或往回由產品負責人決定/],
    ['移到目前那一欄', SECOND, SECOND, /跳欄或往回由產品負責人決定/],
    ['終點之後再移', LAST, FIRST, new RegExp(`已經在「${LAST}」`)],
    ['不在看板上', undefined, FIRST, /不在產線看板上.*add/],
    ['階段空白', null, FIRST, /階段是空的，請產品負責人在網頁上確認/],
    ['未知階段', FIRST, '不存在的階段', /未知的階段「不存在的階段」/],
  ]
  for (const [name, current, target, reason] of refusals) {
    it(`${name}拒絕`, () => {
      const result = canMove(config, current, target)
      assert.equal(result.ok, false)
      assert.match(result.reason, reason)
    })
  }

  it('批准者稱呼跟著設定走', () => {
    const other = { ...config, approver: '值班主管' }
    assert.match(canMove(other, FIRST, THIRD).reason, /值班主管/)
    assert.doesNotMatch(canMove(other, FIRST, THIRD).reason, /產品負責人/)
  })
})

describe('add／move／show：示範產線從頭走到終點', () => {
  it('add 第一欄後 show 讀回，逐欄 move 到終點，每次都讀回', async () => {
    const github = fakeGitHub(config)
    assert.equal(await add({ gql: github.gql, config, issue: 42, stage: FIRST, wait: noWait }), FIRST)
    assert.equal(await show({ gql: github.gql, config, issue: 42 }), FIRST)
    for (const stage of [SECOND, THIRD, LAST]) {
      assert.equal(await move({ gql: github.gql, config, issue: 42, stage, wait: noWait }), stage)
      assert.equal(await show({ gql: github.gql, config, issue: 42 }), stage)
    }
    assert.equal(github.items[42], LAST)
  })

  it('add 可以放任何已知階段', async () => {
    const github = fakeGitHub(config)
    assert.equal(await add({ gql: github.gql, config, issue: 5, stage: THIRD, wait: noWait }), THIRD)
  })

  it('查詢用設定的看板與 issue repo', async () => {
    const github = fakeGitHub(config, { onBoard: { 9: FIRST } })
    await show({ gql: github.gql, config, issue: 9 })
    const [board, item] = github.calls
    assert.deepEqual(board.variables, { owner: 'demo-owner', number: 7, field: '進度' })
    assert.deepEqual(item.variables, { owner: 'demo-owner', repo: 'widgets', number: 9, field: '進度' })
  })

  it('寫入之後先等再讀回', async () => {
    const github = fakeGitHub(config, { onBoard: { 3: FIRST } })
    const order = []
    const gql = async (q, v) => {
      order.push(q.trimStart().startsWith('mutation') ? 'write' : 'read')
      return github.gql(q, v)
    }
    await move({ gql, config, issue: 3, stage: SECOND, wait: async () => order.push('wait') })
    assert.deepEqual(order.slice(-3), ['write', 'wait', 'read'])
  })
})

describe('add／move／show：拒絕的情況都不寫入', () => {
  const cases = [
    ['跳欄', { 1: FIRST }, () => ({ fn: move, stage: THIRD }), /下一欄是.*產品負責人/],
    ['往回', { 1: THIRD }, () => ({ fn: move, stage: SECOND }), /產品負責人/],
    ['終點之後再移', { 1: LAST }, () => ({ fn: move, stage: FIRST }), /已經在/],
    ['不在看板上 move', {}, () => ({ fn: move, stage: FIRST }), /不在產線看板上/],
    ['move 時階段空白', { 1: null }, () => ({ fn: move, stage: SECOND }), /請產品負責人在網頁上確認/],
    ['已在看板上 add', { 1: SECOND }, () => ({ fn: add, stage: FIRST }), /已經在產線看板上.*move/],
    ['未知階段 add', {}, () => ({ fn: add, stage: '亂寫' }), /未知的階段/],
    ['未知階段 move', { 1: FIRST }, () => ({ fn: move, stage: '亂寫' }), /未知的階段/],
  ]
  for (const [name, onBoard, pick, message] of cases) {
    it(name, async () => {
      const github = fakeGitHub(config, { onBoard })
      const { fn, stage } = pick()
      await assert.rejects(fn({ gql: github.gql, config, issue: 1, stage, wait: noWait }), message)
      assert.equal(github.writes().length, 0)
    })
  }

  it('讀回不符：寫入沒生效就報錯', async () => {
    const github = fakeGitHub(config, { onBoard: { 1: FIRST }, ignoreWrites: true })
    await assert.rejects(move({ gql: github.gql, config, issue: 1, stage: SECOND, wait: noWait }), /讀回的階段/)
  })

  it('show 不在看板上', async () => {
    const github = fakeGitHub(config)
    await assert.rejects(show({ gql: github.gql, config, issue: 1 }), /#1 不在產線看板上/)
  })

  it('show 時階段空白', async () => {
    const github = fakeGitHub(config, { onBoard: { 1: null } })
    await assert.rejects(show({ gql: github.gql, config, issue: 1 }), /階段是空的，請產品負責人在網頁上確認/)
  })

  it('看板欄位沒有這個階段的選項：寫入前就報錯', async () => {
    const github = fakeGitHub(config, { onBoard: { 1: FIRST }, options: [FIRST] })
    await assert.rejects(move({ gql: github.gql, config, issue: 1, stage: SECOND, wait: noWait }), /沒有「設計」這個選項/)
    assert.equal(github.writes().length, 0)
  })

  it('找不到看板', async () => {
    const github = fakeGitHub(config)
    const wrong = { ...config, board: { ...config.board, number: 99 } }
    await assert.rejects(show({ gql: github.gql, config: wrong, issue: 1 }), /找不到看板 #99/)
  })
})

describe('parseArgs：命令列', () => {
  it('--config 可以放在位置參數前後', () => {
    assert.deepEqual(parseArgs(['show', '124', '--config', 'a.json']), { command: 'show', issue: 124, stage: undefined, configPath: 'a.json' })
    assert.deepEqual(parseArgs(['--config', 'a.json', 'move', '3', '設計']), { command: 'move', issue: 3, stage: '設計', configPath: 'a.json' })
  })

  const bad = [
    ['不認得的指令', ['jump', '1', '設計']],
    ['issue 不是數字', ['show', 'abc']],
    ['move 沒有目標階段', ['move', '1']],
    ['add 沒有階段', ['add', '1']],
    ['--config 後面沒有路徑', ['show', '1', '--config']],
  ]
  for (const [name, argv] of bad) {
    it(`${name}：回傳 null`, () => assert.equal(parseArgs(argv), null))
  }
})

describe('命令列入口', () => {
  const runCli = (args, cwd) => spawnSync(process.execPath, [STAGE_SCRIPT, ...args], { cwd, encoding: 'utf8' })

  it('不在 git repo 又沒給設定：非 0 結束，訊息是腳本自己的', () => {
    const result = runCli(['show', '1'], mkdtempSync(path.join(tmpdir(), 'line-cli-')))
    assert.equal(result.status, 1)
    assert.match(result.stderr, /找不到產線設定/)
  })

  it('參數不對：印用法，非 0 結束', () => {
    const result = runCli(['move', '1', '--config', DEMO_CONFIG_PATH], tmpdir())
    assert.equal(result.status, 1)
    assert.match(result.stderr, /用法/)
  })

  it('設定缺欄位：非 0 結束，訊息寫出缺什麼', () => {
    const result = runCli(['show', '1', '--config', path.join(path.dirname(DEMO_CONFIG_PATH), 'missing-fields.json')], tmpdir())
    assert.equal(result.status, 1)
    assert.match(result.stderr, /approver/)
    assert.match(result.stderr, /board/)
  })
})
