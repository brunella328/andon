// 示範產線（網頁小工具）用同一份 plugin 程式從頭走到尾：new → 逐欄 move → show → check → spawn
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { runCli as checkCli } from '../scripts/check.mjs'
import { runCli as newCli } from '../scripts/new.mjs'
import { runCli as spawnCli } from '../scripts/spawn.mjs'
import { runCli as stageCli } from '../scripts/stage.mjs'
import { FIXTURES, fakeGitHub, noWait } from './helpers.mjs'

const URL_42 = 'https://github.com/demo-owner/widgets/issues/42'

function demoTemplate() {
  const root = mkdtempSync(path.join(tmpdir(), 'line-demo-'))
  cpSync(path.join(FIXTURES, 'demo-repo'), root, { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: root })
  execFileSync('git', ['add', '-A'], { cwd: root })
  return root
}

// git 照常執行；gh 換成假的
function makeRun(root) {
  const gh = []
  const run = (cmd, args, { cwd, input } = {}) => {
    if (cmd === 'git') return execFileSync(cmd, args, { cwd: cwd ?? root, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
    const line = args.join(' ')
    gh.push(line)
    if (line.startsWith('issue create')) return `${URL_42}\n`
    if (line === 'api repos/demo-owner/widgets/issues/42 --jq .id') return '9042\n'
    if (line.startsWith('api -X POST repos/demo-owner/widgets/issues/1/sub_issues')) return '{}'
    if (line.startsWith('api repos/demo-owner/widgets/issues/1/sub_issues')) return '42\n'
    throw new Error(`沒預期的 gh 呼叫：${line}`)
  }
  return { run, gh }
}

describe('示範產線全程', () => {
  it('new → 逐欄 move 到終點 → show → check → spawn，全部成功', async () => {
    const root = demoTemplate()
    const config = JSON.parse(readFileSync(path.join(root, 'docs/agents/line.json'), 'utf8'))
    const github = fakeGitHub(config)
    const { run } = makeRun(root)
    const out = []
    const io = { cwd: root, run, gql: github.gql, wait: noWait, log: (m) => out.push(m), error: (m) => out.push(m) }

    assert.equal(await newCli([], { ...io, now: new Date(2026, 11, 10, 9, 5) }), 0, out.join('\n'))
    assert.equal(github.items[42], '構想')

    for (const stage of config.stages.slice(1)) {
      assert.equal(await stageCli(['move', '42', stage], io), 0, out.join('\n'))
      assert.equal(github.items[42], stage)
    }
    assert.equal(await stageCli(['show', '42'], io), 0)
    assert.match(out.at(-1), /#42：發布/)

    assert.equal(await checkCli([], io), 0, out.join('\n'))

    const spec = path.join(mkdtempSync(path.join(tmpdir(), 'line-demo-spec-')), 'SPEC.md')
    writeFileSync(spec, readFileSync(path.join(root, 'SPEC.md'), 'utf8').replace('範例（新產品請填：名字／日期）', '產品負責人／2026-12-10'))
    const product = path.join(mkdtempSync(path.join(tmpdir(), 'line-demo-out-')), 'tip-calculator')
    assert.equal(await spawnCli(['--name', 'tip-calculator', '--title', 'Tip Calculator', '--spec', spec, '--out', product], { ...io, date: '2026-12-10' }), 0, out.join('\n'))
    assert.ok(existsSync(path.join(product, 'README.md')))
    assert.ok(!existsSync(path.join(product, 'docs/manuals')))
    assert.ok(!existsSync(path.join(product, 'docs/agents/line.json')))
    assert.deepEqual(readFileSync(path.join(product, 'SPEC.md')), readFileSync(spec))
  })
})
