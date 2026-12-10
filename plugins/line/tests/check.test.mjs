import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkLine, checkManual, parseChecklistTable } from '../scripts/check.mjs'
import { validateConfig } from '../scripts/lib/config.mjs'
import { FIXTURES } from './helpers.mjs'

const DEMO_REPO = path.join(FIXTURES, 'demo-repo')
const CHECK_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../scripts/check.mjs')
const demo = () => JSON.parse(readFileSync(path.join(DEMO_REPO, 'docs/agents/line.json'), 'utf8'))
const idea = () => readFileSync(path.join(DEMO_REPO, 'docs/manuals/idea.md'), 'utf8')
const KINDS = ['純文件', '改工具', '產品程式']
const DEFAULT = { itemKinds: KINDS, file: 'idea.md' }

// 每個問題是 { file, section, message }
const problemsOf = (text, options = DEFAULT) => checkManual({ text, ...options })
const sectionsOf = (problems) => problems.map((p) => p.section)

describe('checkManual：示範產線', () => {
  it('三份合格手冊通過', async () => {
    const result = await checkLine({ config: demo(), root: DEMO_REPO })
    assert.deepEqual(result.map((r) => [r.stage, r.file, r.problems]), [
      ['構想', 'docs/manuals/idea.md', []],
      ['設計', 'docs/manuals/design.md', []],
      ['開發', 'docs/manuals/build.md', []],
    ])
  })
})

describe('checkManual：不合格的情況', () => {
  for (const heading of ['階段清單', '人工閘門', '檢查清單']) {
    it(`缺「${heading}」段`, () => {
      const text = idea().replace(`## ${heading}`, `## ${heading}（改名）`)
      const problems = problemsOf(text)
      assert.ok(problems.some((p) => p.file === 'idea.md' && p.section === heading && /缺少/.test(p.message)), JSON.stringify(problems))
    })
  }

  it('階段清單段沒有清單表', () => {
    const text = idea().replace('| # | 項目 | 種類 | 先做完 |', '| 編號 | 名稱 | 類型 | 先做完 |')
    assert.deepEqual(sectionsOf(problemsOf(text)), ['階段清單'])
    assert.match(problemsOf(text)[0].message, /清單表/)
  })

  it('清單表有一列的種類欄不含任何 itemKinds', () => {
    const text = idea().replace('| 2 | 做最小可點的原型 | 產品程式 | 1 |', '| 2 | 做最小可點的原型 | 外包 | 1 |')
    const [problem] = problemsOf(text)
    assert.equal(problem.section, '階段清單')
    assert.match(problem.message, /第 2 項.*外包/)
  })

  it('人工閘門表頭和 gateColumns 不符', () => {
    const text = idea().replace('| 何時停 | 問什麼 | 記在哪 |', '| 何時停 | 記在哪 | 問什麼 |')
    const [problem] = problemsOf(text)
    assert.equal(problem.section, '人工閘門')
    assert.match(problem.message, /何時停、問什麼、記在哪/)
  })

  it('人工閘門段沒有任何表格', () => {
    const text = idea().replace(/\| 何時停[\s\S]*?\| 候選列好 \| 選哪一個 \| 產品 issue \|\n/, '沒有表格\n')
    assert.deepEqual(sectionsOf(problemsOf(text)), ['人工閘門'])
  })

  it('檢查清單沒有項目', () => {
    const text = idea().replace(/- \[ \] /g, '- ')
    const [problem] = problemsOf(text)
    assert.equal(problem.section, '檢查清單')
    assert.match(problem.message, /- \[ \]/)
  })

  it('設定指到不存在的手冊', async () => {
    const config = demo()
    config.manuals.stages['設計'] = 'nope.md'
    const result = await checkLine({ config, root: DEMO_REPO })
    const missing = result.find((r) => r.stage === '設計')
    assert.equal(missing.file, 'docs/manuals/nope.md')
    assert.match(missing.problems[0].message, /不存在/)
  })

  it('manuals.stages 有不在 stages 裡的階段', () => {
    const config = demo()
    config.manuals.stages['測試'] = 'test.md'
    assert.throws(() => validateConfig(config, ['stages', 'manuals'], 'line.json'), /line\.json.*manuals\.stages.*測試/s)
  })

  it('設定沒有 manuals 段', () => {
    const config = demo()
    delete config.manuals
    assert.throws(() => validateConfig(config, ['stages', 'manuals'], 'line.json'), /manuals/)
  })
})

describe('checkManual：fenced code block 與無關表格', () => {
  it('code block 裡的 `## 階段清單` 不算段落', () => {
    const text = idea().replace('## 階段清單', '```\n## 階段清單\n```\n\n## 清單（不是那一段）')
    assert.ok(sectionsOf(problemsOf(text)).includes('階段清單'))
  })

  it('code block 裡的勾選項目不算', () => {
    const text = idea().replace(/- \[ \] .*\n/g, '').replace('## 檢查清單\n', '## 檢查清單\n\n```\n- [ ] 假的\n```\n')
    assert.deepEqual(sectionsOf(problemsOf(text)), ['檢查清單'])
  })

  it('清單段裡另一個無關的表格不影響判定', () => {
    const extra = '| 分類 | 門檻 |\n|---|---|\n| 甲 | 3 |\n\n'
    const text = idea().replace('| # | 項目 | 種類 | 先做完 |', `${extra}| # | 項目 | 種類 | 先做完 |`)
    assert.deepEqual(problemsOf(text), [])
  })
})

describe('照另一條產線的手冊格式', () => {
  const text = readFileSync(path.join(FIXTURES, 'other-line-style.md'), 'utf8')
  const options = {
    file: 'other-line-style.md',
    itemKinds: ['純文件', '開新庫', '產品程式'],
    gateColumns: ['何時停', '問負責人什麼', '答案記在哪'],
  }

  it('長種類表頭、一格兩種種類、無關表格、非預設閘門欄、多一欄：通過', () => {
    assert.deepEqual(problemsOf(text, options), [])
  })

  it('同一份手冊用預設的閘門欄就不合格', () => {
    assert.deepEqual(sectionsOf(problemsOf(text, { ...options, gateColumns: undefined })), ['人工閘門'])
  })
})

describe('parseChecklistTable：讀出每一列', () => {
  it('示範手冊', () => {
    assert.deepEqual(parseChecklistTable(idea()), [
      { number: '1', name: '列出三個候選', kind: '純文件' },
      { number: '2', name: '做最小可點的原型', kind: '產品程式' },
    ])
  })

  it('另一條產線格式：跳過無關表格，名稱保留原文', () => {
    const rows = parseChecklistTable(readFileSync(path.join(FIXTURES, 'other-line-style.md'), 'utf8'))
    assert.deepEqual(rows.map((r) => [r.number, r.name]), [['1', '[寫企劃](plan.md)'], ['2', '修元件'], ['3', '開 repo']])
    assert.match(rows[1].kind, /；有東西要修時/)
  })

  it('沒有清單表就報錯', () => {
    assert.throws(() => parseChecklistTable('## 階段清單\n\n沒有表格\n'), /清單表/)
  })
})

describe('命令列入口', () => {
  const repoCopy = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'line-check-'))
    cpSync(DEMO_REPO, dir, { recursive: true })
    spawnSync('git', ['init', '-q'], { cwd: dir })
    return dir
  }
  const runCli = (cwd, args = []) => spawnSync(process.execPath, [CHECK_SCRIPT, ...args], { cwd, encoding: 'utf8' })

  it('合格：結束碼 0，逐份列出', () => {
    const result = runCli(repoCopy())
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /docs\/manuals\/idea\.md/)
    assert.match(result.stdout, /docs\/manuals\/build\.md/)
  })

  it('不合格：結束碼 1，寫出檔名與段落', () => {
    const dir = repoCopy()
    const file = path.join(dir, 'docs/manuals/design.md')
    writeFileSync(file, readFileSync(file, 'utf8').replace('## 人工閘門', '## 閘門'))
    const result = runCli(dir)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /docs\/manuals\/design\.md.*人工閘門/)
  })

  it('--config 指到別處時，用設定檔所在的 repo 當根目錄', () => {
    const dir = repoCopy()
    const result = runCli(tmpdir(), ['--config', path.join(dir, 'docs/agents/line.json')])
    assert.equal(result.status, 0, result.stderr)
  })
})

describe('當模組載入', () => {
  it('node -e 載入不會執行命令列入口', () => {
    for (const script of ['check.mjs', 'stage.mjs']) {
      const url = new URL(`../scripts/${script}`, import.meta.url).href
      const result = spawnSync(process.execPath, ['-e', `import(${JSON.stringify(url)}).then(() => console.log('ok'))`], { encoding: 'utf8' })
      assert.equal(result.status, 0, result.stderr)
      assert.equal(result.stdout.trim(), 'ok')
    }
  })
})
