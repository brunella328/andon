import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { mergeAnswers, runCli } from '../scripts/init.mjs'
import { NEEDS as CHECK_NEEDS } from '../scripts/check.mjs'
import { validateConfig } from '../scripts/lib/config.mjs'
import { NEEDS as NEW_NEEDS } from '../scripts/new.mjs'
import { NEEDS as SPAWN_NEEDS } from '../scripts/spawn.mjs'
import { NEEDS as STAGE_NEEDS } from '../scripts/stage.mjs'
import { FIXTURES, fakeGitHub, noWait } from './helpers.mjs'

const NOW = new Date(2026, 11, 10, 9, 5)
const TEST_URL = 'https://github.com/demo-owner/widgets/issues/77'
const configIn = (root) => path.join(root, 'docs/agents/line.json')
const fullAnswers = () => JSON.parse(readFileSync(path.join(FIXTURES, 'demo-repo/docs/agents/line.json'), 'utf8'))

// 示範 repo：withConfig=false 時拿掉設定檔（init 從零開始）
function demoRepo({ withConfig = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'line-init-'))
  cpSync(path.join(FIXTURES, 'demo-repo'), root, { recursive: true })
  if (!withConfig) rmSync(configIn(root))
  return root
}

function answersFile(answers) {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'line-answers-')), 'answers.json')
  writeFileSync(file, JSON.stringify(answers))
  return file
}

// 假的 gh／git，和假的 GraphQL 共用一份事件記錄，才看得出先後
function harness(root, config, { failOn, options, closeFails = false } = {}) {
  const events = []
  const github = fakeGitHub(config, { failOn, options })
  const gql = async (query, variables) => {
    const kind = query.includes('addProjectV2ItemById') ? 'add'
      : query.includes('updateProjectV2ItemFieldValue') ? 'set'
      : query.includes('deleteProjectV2Item') ? 'remove'
      : query.includes('projectItems') ? 'read-card'
      : 'read-board'
    events.push({ kind, variables })
    return github.gql(query, variables)
  }
  const run = (cmd, args, { input } = {}) => {
    const line = [cmd, ...args].join(' ')
    if (line === 'git rev-parse --show-toplevel') return `${root}\n`
    if (line.startsWith('gh issue create')) {
      events.push({ kind: 'create', args, input })
      return `${TEST_URL}\n`
    }
    if (line.startsWith('gh issue close')) {
      events.push({ kind: 'close', args })
      if (closeFails) throw new Error('假的 close 失敗')
      return ''
    }
    events.push({ kind: 'other', args: [cmd, ...args] })
    throw new Error(`沒預期的呼叫：${line}`)
  }
  return { events, github, gql, run }
}

async function init(root, argv, options = {}) {
  const config = options.config ?? fullAnswers()
  const h = harness(root, config, options)
  const messages = []
  const code = await runCli(argv, { cwd: root, run: h.run, gql: h.gql, wait: noWait, now: NOW, log: (m) => messages.push(m), error: (m) => messages.push(m) })
  return { code, ...h, output: messages.join('\n') }
}

const kinds = (events) => events.map((e) => e.kind)
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

describe('init：寫出設定', () => {
  it('完整答案寫出的 line.json 通過 stage、check、new、spawn 各自的設定檢查', async () => {
    const root = demoRepo({ withConfig: false })
    const { code, output } = await init(root, ['--answers', answersFile(fullAnswers())])
    assert.equal(code, 0, output)
    const written = JSON.parse(readFileSync(configIn(root), 'utf8'))
    for (const need of [STAGE_NEEDS, CHECK_NEEDS, NEW_NEEDS, SPAWN_NEEDS]) {
      assert.doesNotThrow(() => validateConfig(written, need, 'line.json'))
    }
    assert.match(output, /新建/)
  })

  it('更新模式：只給兩個欄位，只有那兩個欄位改變，其他逐字相同', async () => {
    const root = demoRepo({ withConfig: false })
    assert.equal((await init(root, ['--answers', answersFile(fullAnswers())])).code, 0)
    const before = readFileSync(configIn(root), 'utf8')
    const { code, output } = await init(root, ['--answers', answersFile({ approver: '值班主管', board: { number: 8 } })], {
      config: { ...fullAnswers(), board: { ...fullAnswers().board, number: 8 } },
    })
    assert.equal(code, 0, output)
    const after = readFileSync(configIn(root), 'utf8')
    const changed = before.split('\n').filter((line, i) => line !== after.split('\n')[i])
    assert.deepEqual(changed, ['  "approver": "產品負責人",', '    "number": 7,'])
    const parsed = JSON.parse(after)
    assert.equal(parsed.approver, '值班主管')
    assert.equal(parsed.board.number, 8)
    assert.equal(parsed.board.owner, 'demo-owner')
    assert.match(output, /更新.*approver.*board\.number/s)
  })

  it('答案不完整的新設定：不寫檔，寫出缺什麼', async () => {
    const root = demoRepo({ withConfig: false })
    const { code, output } = await init(root, ['--answers', answersFile({ approver: '產品負責人' })])
    assert.equal(code, 1)
    assert.match(output, /issueRepo/)
    assert.equal(existsSync(configIn(root)), false)
  })

  it('mergeAnswers：物件逐層合併，陣列整個換掉', () => {
    const merged = mergeAnswers({ a: 1, b: { c: 2, d: 3 }, e: [1, 2] }, { b: { d: 4 }, e: [9] })
    assert.deepEqual(merged, { a: 1, b: { c: 2, d: 4 }, e: [9] })
  })
})

describe('init：探測看板', () => {
  it('有階段不是看板選項：停下列出差異，不寫檔、不實測', async () => {
    const root = demoRepo({ withConfig: false })
    const { code, output, events } = await init(root, ['--answers', answersFile(fullAnswers())], { options: ['構想', '設計', '上線'] })
    assert.equal(code, 1)
    assert.match(output, /沒有這些階段：開發、發布/)
    assert.match(output, /構想、設計、上線/)
    assert.equal(existsSync(configIn(root)), false)
    assert.ok(!kinds(events).includes('create'))
  })
})

describe('init：看板實測', () => {
  it('寫入依序是建 issue、加進看板、設第一個階段、讀回、移出看板、關掉（not planned）', async () => {
    const root = demoRepo()
    const { code, events, output } = await init(root, ['--verify-only'])
    assert.equal(code, 0, output)
    const flow = kinds(events).filter((k) => k !== 'read-board')
    const create = flow.indexOf('create')
    const add = flow.indexOf('add')
    const set = flow.indexOf('set')
    const readBack = flow.indexOf('read-card', set)
    const remove = flow.indexOf('remove')
    const close = flow.indexOf('close')
    assert.ok(create >= 0 && create < add && add < set && set < readBack && readBack < remove && remove < close, flow.join(' → '))

    const closeArgs = events.find((e) => e.kind === 'close').args
    assert.deepEqual(closeArgs.slice(0, 3), ['issue', 'close', '77'])
    assert.equal(closeArgs[closeArgs.indexOf('--reason') + 1], 'not planned')
    assert.ok(!events.some((e) => e.kind === 'other'), '沒有其他 gh 呼叫（例如刪除 issue）')

    const title = events.find((e) => e.kind === 'create').args
    assert.match(title[title.indexOf('--title') + 1], /line init 的看板實測/)
    for (const e of events.filter((ev) => ['add', 'set', 'remove'].includes(ev.kind))) {
      const target = e.variables.content ?? e.variables.item
      assert.match(target, /_77$/, `寫入呼叫只針對測試 issue：${JSON.stringify(e.variables)}`)
    }
  })

  it('設第一個階段失敗：照樣移出看板並關掉，非 0 結束，訊息有測試 issue 編號', async () => {
    const root = demoRepo()
    const { code, events, output } = await init(root, ['--verify-only'], { failOn: 'updateProjectV2ItemFieldValue' })
    assert.equal(code, 1)
    assert.ok(kinds(events).includes('remove'))
    assert.ok(kinds(events).includes('close'))
    assert.match(output, /實測停在「設第一個階段」/)
    assert.match(output, /#77/)
    assert.match(output, /已移出看板並關掉/)
  })

  it('清理也失敗：訊息請人手動處理', async () => {
    const root = demoRepo()
    const { code, output } = await init(root, ['--verify-only'], { failOn: 'updateProjectV2ItemFieldValue', closeFails: true })
    assert.equal(code, 1)
    assert.match(output, /請手動.*#77/)
  })
})

describe('init --verify-only', () => {
  it('不改設定檔：前後 sha256 相同；探測、實測、手冊檢查都跑', async () => {
    const root = demoRepo()
    const before = sha256(configIn(root))
    const { code, output } = await init(root, ['--verify-only'])
    assert.equal(code, 0, output)
    assert.equal(sha256(configIn(root)), before)
    assert.match(output, /探測/)
    assert.match(output, /實測/)
    assert.match(output, /docs\/manuals\/idea\.md/)
  })

  it('手冊不合格時非 0 結束', async () => {
    const root = demoRepo()
    const file = path.join(root, 'docs/manuals/design.md')
    writeFileSync(file, readFileSync(file, 'utf8').replace('## 檢查清單', '## 清單'))
    const { code, output } = await init(root, ['--verify-only'])
    assert.equal(code, 1)
    assert.match(output, /design\.md.*檢查清單/)
  })

  it('--verify-only 和 --answers 不能一起用', async () => {
    const root = demoRepo()
    const { code, output } = await init(root, ['--verify-only', '--answers', answersFile({})])
    assert.equal(code, 1)
    assert.match(output, /用法/)
  })
})
