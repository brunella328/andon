// 文件與範本：範本要能直接用，規則與說明要涵蓋該有的項目
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkLine } from '../scripts/check.mjs'
import { PLACEHOLDER } from '../scripts/new.mjs'
import { FIXTURES } from './helpers.mjs'

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(path.join(PLUGIN, file), 'utf8')

describe('範本', () => {
  it('手冊範本照示範設定放好後，/line:check 通過', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'line-docs-'))
    cpSync(path.join(FIXTURES, 'demo-repo'), root, { recursive: true })
    const config = JSON.parse(readFileSync(path.join(root, 'docs/agents/line.json'), 'utf8'))
    config.manuals.itemKinds = ['沒有程式碼', '補模板', '產品 repo', '開 repo'] // init 建議的預設值
    for (const file of Object.values(config.manuals.stages)) {
      mkdirSync(path.join(root, config.manuals.dir), { recursive: true })
      writeFileSync(path.join(root, config.manuals.dir, file), read('templates/manual.md'))
    }
    const results = await checkLine({ config, root })
    assert.equal(results.length, 3)
    assert.deepEqual(results.flatMap((r) => r.problems), [])
  })

  it('產品 issue 內文範本剛好一個佔位', () => {
    assert.equal(read('templates/product-issue.md').split(PLACEHOLDER).length - 1, 1)
  })
})

describe('產線規則', () => {
  const rules = read('docs/rules.md')
  const expected = ['一款一張卡', '附證據才移卡', '驗收」留言', '進終點前要批准者給 Done', '跳欄、往回、提早放棄由批准者決定', '沒有程式碼', '補模板', '產品 repo', '「**開 repo**」自成一類']
  for (const phrase of expected) {
    it(`寫了「${phrase}」`, () => assert.ok(rules.includes(phrase)))
  }
})

describe('平行跑多款產品', () => {
  const doc = read('docs/parallel-products.md')
  it('開頭標明只在 Claude 桌面 app 適用', () => {
    assert.match(doc.split('\n').slice(0, 5).join('\n'), /只在 Claude 桌面 app 適用/)
  })
  const sections = ['一款產品一個 side session', '筆記資料夾的用法', '協調者核對回報的依據', '批准者原話記進產品 issue', '只有批准者給 Done']
  for (const heading of sections) {
    it(`有「${heading}」一節`, () => assert.match(doc, new RegExp(`^## \\d\\. ${heading}$`, 'm')))
  }
  it('核對的依據是產品 issue 的清單與證據、看板的欄位', () => {
    assert.match(doc, /產品 issue.*證據/)
    assert.match(doc, /看板的欄位/)
  })
})

describe('README', () => {
  for (const readme of ['README.md', '../../README.md']) {
    it(`${readme} 列出五個指令`, () => {
      const text = read(readme)
      for (const command of ['/line:init', '/line:new', '/line:stage', '/line:check', '/line:spawn']) assert.ok(text.includes(command), command)
    })
  }
})
