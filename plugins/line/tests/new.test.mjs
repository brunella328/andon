import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { runCli } from '../scripts/new.mjs'
import { FIXTURES, fakeGitHub, noWait } from './helpers.mjs'

const NOW = new Date(2026, 11, 10, 9, 5)
const URL_42 = 'https://github.com/demo-owner/widgets/issues/42'

function demoRepo(edit) {
  const root = mkdtempSync(path.join(tmpdir(), 'line-new-'))
  cpSync(path.join(FIXTURES, 'demo-repo'), root, { recursive: true })
  const configFile = path.join(root, 'docs/agents/line.json')
  const config = JSON.parse(readFileSync(configFile, 'utf8'))
  edit?.(config, root)
  writeFileSync(configFile, JSON.stringify(config, null, 2))
  return { root, config }
}

// 假的 gh／git：記下每一次呼叫；failAt 指定哪一種呼叫要失敗
function fakeRun(root, { failAt, subIssues = [41, 42] } = {}) {
  const calls = []
  const run = (cmd, args, { input } = {}) => {
    calls.push({ cmd, args, input })
    const line = [cmd, ...args].join(' ')
    const fail = (kind) => {
      if (failAt === kind) throw new Error(`假的 ${kind} 失敗`)
    }
    if (line === 'git rev-parse --show-toplevel') return `${root}\n`
    if (line.startsWith('gh issue create')) return fail('create') ?? `${URL_42}\n`
    if (line === 'gh api repos/demo-owner/widgets/issues/42 --jq .id') return fail('attach') ?? '9042\n'
    if (line.startsWith('gh api -X POST repos/demo-owner/widgets/issues/1/sub_issues')) return fail('attach') ?? '{}'
    if (line.startsWith('gh api repos/demo-owner/widgets/issues/1/sub_issues')) return `${subIssues.join('\n')}\n`
    throw new Error(`沒預期的呼叫：${line}`)
  }
  return { run, calls }
}

async function runNew({ root, config }, { failAt, failBoard = false, subIssues } = {}) {
  const fake = fakeRun(root, { failAt, subIssues })
  const github = fakeGitHub(config)
  const gql = failBoard ? async () => { throw new Error('假的看板失敗') } : github.gql
  const messages = []
  const code = await runCli([], { cwd: root, run: fake.run, gql, wait: noWait, now: NOW, log: (m) => messages.push(m), error: (m) => messages.push(m) })
  return { code, calls: fake.calls, github, output: messages.join('\n') }
}

const ghCalls = (calls) => calls.filter((c) => c.cmd === 'gh')

describe('/line:new：開一款新產品', () => {
  it('建 issue、掛容器並讀回、放進第一個階段並讀回、印出網址', async () => {
    const repo = demoRepo()
    const { code, calls, github, output } = await runNew(repo)
    assert.equal(code, 0, output)

    const creates = calls.filter((c) => c.args[0] === 'issue' && c.args[1] === 'create')
    assert.equal(creates.length, 1)
    const args = creates[0].args
    assert.equal(args[args.indexOf('--repo') + 1], 'demo-owner/widgets')
    assert.equal(args[args.indexOf('--title') + 1], '網頁小工具：新產品（2026-12-10 09:05）')
    assert.match(args[args.indexOf('--title') + 1], /（\d{4}-\d{2}-\d{2} \d{2}:\d{2}）$/)

    const template = readFileSync(path.join(repo.root, 'docs/templates/product.md'), 'utf8')
    const expected = template.replace('{{firstStageChecklist}}', '- [ ] 1. 列出三個候選\n- [ ] 2. 做最小可點的原型')
    assert.equal(creates[0].input, expected)

    const attaches = calls.filter((c) => c.args.includes('-X') && c.args.includes('POST'))
    assert.equal(attaches.length, 1)
    assert.ok(attaches[0].args.includes('sub_issue_id=9042'))
    assert.equal(calls.filter((c) => c.args[1] === 'repos/demo-owner/widgets/issues/1/sub_issues').length, 1)

    const adds = github.writes().filter((c) => c.query.includes('addProjectV2ItemById'))
    assert.equal(adds.length, 1)
    assert.equal(github.items[42], '構想')
    assert.ok(output.includes(URL_42))
  })

  it('沒有 container：不掛容器，其他照常', async () => {
    const repo = demoRepo((c) => delete c.newProduct.container)
    const { code, calls, github, output } = await runNew(repo)
    assert.equal(code, 0, output)
    assert.equal(ghCalls(calls).filter((c) => c.args.join(' ').includes('sub_issues')).length, 0)
    assert.equal(github.items[42], '構想')
  })
})

describe('/line:new：失敗時寫出停在哪一步、已經建了什麼', () => {
  it('第 2 步建 issue 失敗', async () => {
    const { code, output } = await runNew(demoRepo(), { failAt: 'create' })
    assert.equal(code, 1)
    assert.match(output, /第 2 步（建 issue）失敗.*還沒建任何東西/s)
  })

  it('第 3 步掛容器失敗', async () => {
    const { code, output, github } = await runNew(demoRepo(), { failAt: 'attach' })
    assert.equal(code, 1)
    assert.match(output, /第 3 步（掛到容器 #1）失敗/)
    assert.match(output, /issue #42 已建.*沒掛到容器、也沒放上看板/s)
    assert.equal(github.writes().length, 0)
  })

  it('第 3 步讀回容器時沒有新 issue', async () => {
    const { code, output } = await runNew(demoRepo(), { subIssues: [41] })
    assert.equal(code, 1)
    assert.match(output, /第 3 步.*讀回容器 #1 的 sub-issues 沒有 #42/s)
  })

  it('第 4 步放上看板失敗', async () => {
    const { code, output } = await runNew(demoRepo(), { failBoard: true })
    assert.equal(code, 1)
    assert.match(output, /第 4 步（放上看板）失敗/)
    assert.match(output, /issue #42 已建.*已掛到容器 #1.*沒放上看板/s)
  })
})

describe('/line:new：建 issue 之前就擋下', () => {
  const cases = [
    ['範本沒有佔位', (c, root) => writeFileSync(path.join(root, 'docs/templates/product.md'), '# 沒有佔位\n'), /佔位/],
    ['範本有兩個佔位', (c, root) => writeFileSync(path.join(root, 'docs/templates/product.md'), '{{firstStageChecklist}}\n{{firstStageChecklist}}\n'), /佔位.*2/],
    ['範本檔不存在', (c) => { c.newProduct.bodyTemplate = 'docs/templates/nope.md' }, /nope\.md/],
    ['第一個階段沒有手冊', (c) => { delete c.manuals.stages['構想'] }, /第一個階段「構想」.*沒有手冊/],
    ['第一個階段的手冊沒有清單表', (c, root) => writeFileSync(path.join(root, 'docs/manuals/idea.md'), '## 階段清單\n\n沒有表格\n'), /清單表/],
  ]
  for (const [name, edit, message] of cases) {
    it(name, async () => {
      const { code, calls, output } = await runNew(demoRepo(edit))
      assert.equal(code, 1)
      assert.match(output, message)
      assert.equal(ghCalls(calls).length, 0)
    })
  }

  it('有參數就印用法', async () => {
    const repo = demoRepo()
    const messages = []
    const code = await runCli(['demo'], { cwd: repo.root, run: fakeRun(repo.root).run, error: (m) => messages.push(m) })
    assert.equal(code, 1)
    assert.match(messages.join('\n'), /用法/)
  })
})
