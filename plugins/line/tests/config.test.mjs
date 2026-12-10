import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { loadConfig, validateConfig } from '../scripts/lib/config.mjs'
import { DEMO_CONFIG_PATH, demoConfig } from './helpers.mjs'

const tmp = () => mkdtempSync(path.join(tmpdir(), 'line-config-'))

// 假的 git：toplevel 給 null 代表不在 git repo 裡
const fakeRun = (toplevel) => (cmd, args) => {
  assert.deepEqual([cmd, ...args], ['git', 'rev-parse', '--show-toplevel'])
  if (toplevel === null) throw new Error('fatal: not a git repository')
  return `${toplevel}\n`
}

describe('loadConfig：找設定檔', () => {
  it('給 --config 時讀那個檔', async () => {
    const { config, path: found } = await loadConfig({ configPath: DEMO_CONFIG_PATH })
    assert.equal(found, DEMO_CONFIG_PATH)
    assert.deepEqual(config, demoConfig())
  })

  it('沒給 --config 時讀 git 根目錄的 docs/agents/line.json', async () => {
    const root = tmp()
    mkdirSync(path.join(root, 'docs/agents'), { recursive: true })
    writeFileSync(path.join(root, 'docs/agents/line.json'), JSON.stringify(demoConfig()))
    const { config, path: found } = await loadConfig({ cwd: path.join(root, 'docs'), run: fakeRun(root) })
    assert.equal(found, path.join(root, 'docs/agents/line.json'))
    assert.equal(config.approver, '產品負責人')
  })

  it('不在 git repo 裡、又沒給 --config：說明要用 --config', async () => {
    await assert.rejects(loadConfig({ cwd: tmp(), run: fakeRun(null) }), /找不到產線設定.*--config/s)
  })

  it('git 根目錄沒有 docs/agents/line.json：寫出找的路徑', async () => {
    const root = tmp()
    await assert.rejects(loadConfig({ cwd: root, run: fakeRun(root) }), (error) => {
      assert.match(error.message, /找不到產線設定/)
      assert.ok(error.message.includes(path.join(root, 'docs/agents/line.json')))
      return true
    })
  })

  it('--config 指到不存在的檔', async () => {
    await assert.rejects(loadConfig({ configPath: path.join(tmp(), 'nope.json') }), /找不到產線設定.*nope\.json/s)
  })

  it('不是合法的 JSON', async () => {
    const file = path.join(tmp(), 'line.json')
    writeFileSync(file, '{ not json')
    await assert.rejects(loadConfig({ configPath: file }), /不是合法的 JSON/)
  })
})

describe('validateConfig：每個指令只檢查自己用到的欄位', () => {
  it('示範設定通過 stage 要的四個欄位', () => {
    assert.doesNotThrow(() => validateConfig(demoConfig(), ['approver', 'issueRepo', 'board', 'stages'], 'x.json'))
  })

  it('缺欄位時一次列出全部缺的', () => {
    const config = demoConfig()
    delete config.approver
    config.board.number = 'seven'
    config.stages = ['只有一個']
    assert.throws(
      () => validateConfig(config, ['approver', 'issueRepo', 'board', 'stages'], 'x.json'),
      (error) => {
        assert.match(error.message, /x\.json/)
        assert.match(error.message, /approver/)
        assert.match(error.message, /board\.number/)
        assert.match(error.message, /stages/)
        assert.doesNotMatch(error.message, /issueRepo/)
        return true
      },
    )
  })

  it('issueRepo 要是 owner/name', () => {
    const config = { ...demoConfig(), issueRepo: 'widgets' }
    assert.throws(() => validateConfig(config, ['issueRepo'], 'x.json'), /issueRepo/)
  })

  it('階段名重複', () => {
    const config = { ...demoConfig(), stages: ['構想', '構想', '發布'] }
    assert.throws(() => validateConfig(config, ['stages'], 'x.json'), /stages/)
  })

  it('沒用到的欄位不檢查', () => {
    assert.doesNotThrow(() => validateConfig({ stages: ['a', 'b'] }, ['stages'], 'x.json'))
  })
})
