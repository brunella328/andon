import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { anchors, checkApproval, makeExcluder, runCli } from '../scripts/spawn.mjs'

const SPEC_PLACEHOLDER = '範例（新產品請填：名字／日期）'
const SIGNED_SPEC = '# 規格\n\n**簽核**：小明／2026-12-10\n\n內容\n'
const BINARY = Buffer.from([0, 1, 2, 0xff, 0xfe, 10, 13])

const CONFIG = {
  spawn: {
    exclude: ['pipeline/', 'docs/agents/line.json', 'rewrites.mjs', 'tests/line-*.test.js'],
    spec: { file: 'SPEC.md', approvalPrefix: '**簽核**：', placeholder: SPEC_PLACEHOLDER },
    rewrites: 'rewrites.mjs',
  },
}

const REWRITES = `export default {
  'package.json': (content, ctx) => content.replace('"name": "template"', \`"name": "\${ctx.name}"\`),
  'README.md': (content, ctx) => {
    const titled = ctx.replaceOnce(ctx.file, content, '# 範例模板', \`# \${ctx.title}（\${ctx.date}）\`)
    return ctx.removeSection(ctx.file, titled, '## 只在模板')
  },
}
`

// 示範模板：一個小 git repo
function makeTemplate({ config = CONFIG, rewrites = REWRITES } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'line-template-'))
  const files = {
    'README.md': '# 範例模板\n\n## 只在模板\n\n模板專用段\n\n## 開始\n\n說明\n',
    'package.json': '{\n  "name": "template",\n  "version": "0.0.1"\n}\n',
    'SPEC.md': `# 規格\n\n**簽核**：${SPEC_PLACEHOLDER}\n`,
    'docs/agents/line.json': JSON.stringify(config, null, 2),
    'pipeline/manual.md': '# 手冊\n',
    'rewrites.mjs': rewrites,
    'tests/line-a.test.js': 'excluded\n',
    'tests/deep/line-b.test.js': 'kept: * 不跨 /\n',
    'src/app.js': 'console.log("hi")\n',
    'gone.txt': 'tracked then deleted\n',
  }
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), content)
  }
  mkdirSync(path.join(root, 'assets'))
  writeFileSync(path.join(root, 'assets/logo.bin'), BINARY)
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' })
  git('init', '-q')
  git('add', '-A')
  rmSync(path.join(root, 'gone.txt'))
  writeFileSync(path.join(root, 'untracked.txt'), 'not tracked\n')
  return root
}

function specFile(content = SIGNED_SPEC) {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'line-spec-')), 'SPEC.md')
  writeFileSync(file, content)
  return file
}

const freshOut = () => path.join(mkdtempSync(path.join(tmpdir(), 'line-out-')), 'product')

// 指令執行器：記下每一次呼叫，git 照常執行
function recordingRun() {
  const calls = []
  const run = (cmd, args, { cwd, input } = {}) => {
    calls.push([cmd, ...args])
    if (cmd !== 'git') throw new Error(`不該呼叫 ${cmd}`)
    return execFileSync(cmd, args, { cwd, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
  }
  return { run, calls }
}

async function spawn(root, overrides = {}) {
  const args = { name: 'demo-widget', title: 'Demo Widget', spec: specFile(), out: freshOut(), ...overrides }
  const argv = Object.entries(args).filter(([, v]) => v !== undefined).flatMap(([k, v]) => [`--${k}`, v])
  const recorder = recordingRun()
  const messages = []
  const code = await runCli(argv, { cwd: root, run: recorder.run, log: (m) => messages.push(m), error: (m) => messages.push(m), date: '2026-12-10' })
  return { code, out: args.out, specPath: args.spec, calls: recorder.calls, output: messages.join('\n') }
}

const listOut = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath ?? e.path, e.name)))
    .sort()

describe('spawn：從模板產生產品 repo 的初始內容', () => {
  it('排除、改寫、換規格檔，其他逐位元組照抄', async () => {
    const root = makeTemplate()
    const { code, out, specPath, output } = await spawn(root)
    assert.equal(code, 0, output)
    assert.deepEqual(listOut(out), ['README.md', 'SPEC.md', 'assets/logo.bin', 'package.json', 'src/app.js', 'tests/deep/line-b.test.js'])
    assert.equal(readFileSync(path.join(out, 'README.md'), 'utf8'), '# Demo Widget（2026-12-10）\n\n## 開始\n\n說明\n')
    assert.match(readFileSync(path.join(out, 'package.json'), 'utf8'), /"name": "demo-widget"/)
    assert.deepEqual(readFileSync(path.join(out, 'SPEC.md')), readFileSync(specPath))
    assert.deepEqual(readFileSync(path.join(out, 'assets/logo.bin')), BINARY)
    assert.deepEqual(readFileSync(path.join(out, 'src/app.js')), readFileSync(path.join(root, 'src/app.js')))
  })

  it('只呼叫唯讀的 git：沒有 gh、git init、npm', async () => {
    const { code, calls } = await spawn(makeTemplate())
    assert.equal(code, 0)
    const allowed = ['git rev-parse --show-toplevel', 'git ls-files -z']
    assert.deepEqual([...new Set(calls.map((c) => c.join(' ')))].sort(), allowed.sort())
  })

  it('沒設 rewrites 時只排除與換規格檔', async () => {
    const config = { spawn: { ...CONFIG.spawn, rewrites: undefined } }
    const root = makeTemplate({ config })
    const { code, out } = await spawn(root)
    assert.equal(code, 0)
    assert.equal(readFileSync(path.join(out, 'README.md'), 'utf8'), readFileSync(path.join(root, 'README.md'), 'utf8'))
  })

  it('輸出資料夾已存在但是空的：可以', async () => {
    const out = mkdtempSync(path.join(tmpdir(), 'line-empty-'))
    const { code } = await spawn(makeTemplate(), { out })
    assert.equal(code, 0)
  })
})

describe('spawn：拒絕的情況都不寫檔', () => {
  const cases = [
    ['簽核行缺少', () => ({ spec: specFile('# 規格\n\n沒有簽核\n') }), /沒有「\*\*簽核\*\*：」開頭的那一行/],
    ['簽核行空白', () => ({ spec: specFile('**簽核**：   \n') }), /後面沒有簽名/],
    ['簽核行還是佔位文字', () => ({ spec: specFile(`**簽核**：${SPEC_PLACEHOLDER}\n`) }), /佔位文字/],
    ['--name 不合格', () => ({ name: 'Demo_Widget' }), /小寫英數字/],
    ['缺 --title', () => ({ title: undefined }), /用法/],
    ['缺 --spec', () => ({ spec: undefined }), /用法/],
    ['缺 --out', () => ({ out: undefined }), /用法/],
    ['缺 --name', () => ({ name: undefined }), /用法/],
  ]
  for (const [name, overrides, message] of cases) {
    it(name, async () => {
      const result = await spawn(makeTemplate(), overrides())
      assert.equal(result.code, 1)
      assert.match(result.output, message)
      if (result.out) assert.equal(existsSync(result.out), false)
    })
  }

  it('輸出資料夾不是空的', async () => {
    const out = mkdtempSync(path.join(tmpdir(), 'line-full-'))
    writeFileSync(path.join(out, 'keep.txt'), 'x')
    const result = await spawn(makeTemplate(), { out })
    assert.equal(result.code, 1)
    assert.match(result.output, /不是空的/)
    assert.deepEqual(readdirSync(out), ['keep.txt'])
  })

  it('--out 在模板根目錄裡面', async () => {
    const root = makeTemplate()
    const out = path.join(root, 'build/product')
    const result = await spawn(root, { out })
    assert.equal(result.code, 1)
    assert.match(result.output, /模板根目錄裡面/)
    assert.equal(existsSync(out), false)
  })

  for (const [name, target] of [['不存在的檔案', 'nope.md'], ['被排除的檔案', 'pipeline/manual.md']]) {
    it(`改寫規則指到${name}`, async () => {
      const rewrites = `export default { ${JSON.stringify(target)}: (c) => c }\n`
      const result = await spawn(makeTemplate({ rewrites }))
      assert.equal(result.code, 1)
      assert.match(result.output, new RegExp(`${target.replace('.', '\\.')}.*不在模板裡`))
      assert.equal(existsSync(result.out), false)
    })
  }

  it('改寫規則的錨點出錯：不寫任何檔', async () => {
    const rewrites = `export default { 'README.md': (c, ctx) => ctx.replaceOnce(ctx.file, c, '不存在的錨點', 'x') }\n`
    const result = await spawn(makeTemplate({ rewrites }))
    assert.equal(result.code, 1)
    assert.match(result.output, /README\.md：錨點「不存在的錨點」出現 0 次/)
    assert.equal(existsSync(result.out), false)
  })
})

describe('錨點工具', () => {
  const { replaceOnce, replaceLine, removeSection } = anchors

  it('replaceOnce：剛好一次才換', () => {
    assert.equal(replaceOnce('a.md', 'x Y z', 'Y', 'W'), 'x W z')
    assert.throws(() => replaceOnce('a.md', 'x z', 'Y', 'W'), /a\.md：錨點「Y」出現 0 次/)
    assert.throws(() => replaceOnce('a.md', 'Y Y', 'Y', 'W'), /a\.md：錨點「Y」出現 2 次/)
  })

  it('replaceLine：換掉唯一一行以 prefix 開頭的行', () => {
    assert.equal(replaceLine('b.md', 'a\nname: old\nc\n', 'name:', 'name: new'), 'a\nname: new\nc\n')
    assert.throws(() => replaceLine('b.md', 'a\n', 'name:', 'x'), /b\.md：錨點「name:」開頭的行有 0 行/)
    assert.throws(() => replaceLine('b.md', 'name: 1\nname: 2\n', 'name:', 'x'), /有 2 行/)
  })

  it('removeSection：拿掉標題到下一個 ## 之前', () => {
    assert.equal(removeSection('c.md', '# T\n\n## A\n\na\n\n## B\n\nb\n', '## A'), '# T\n\n## B\n\nb\n')
    assert.equal(removeSection('c.md', '# T\n\n## A\n\na\n', '## A'), '# T\n\n')
    assert.throws(() => removeSection('c.md', '# T\n', '## A'), /c\.md：錨點「## A」找不到/)
  })

  it('removeSection：標題出現 2 次以上就報錯（錨點要剛好 1 次）', () => {
    const twice = '# T\n\n## A\n\na\n\n## A\n\nb\n\n## B\n\nc\n'
    assert.throws(() => removeSection('c.md', twice, '## A'), /c\.md：錨點「## A」出現 2 次，應該剛好 1 次/)
    // 只是開頭相同的標題不算同一個錨點
    assert.equal(removeSection('c.md', '## AB\n\nx\n\n## A\n\na\n', '## A'), '## AB\n\nx\n\n')
  })

  it('removeSection：標題在第 1 行也找得到', () => {
    assert.equal(removeSection('c.md', '## A\n\na\n\n## B\n\nb\n', '## A'), '## B\n\nb\n')
  })

  it('錯誤訊息只帶錨點的前 40 個字', () => {
    const long = '很'.repeat(60)
    assert.throws(() => replaceOnce('d.md', 'x', long, 'y'), (error) => {
      assert.ok(error.message.includes('很'.repeat(40)))
      assert.ok(!error.message.includes('很'.repeat(41)))
      return true
    })
  })
})

describe('排除清單與簽核檢查', () => {
  it('結尾是 / 代表整個資料夾，* 不跨 /', () => {
    const excluded = makeExcluder(['pipeline/', 'tests/line-*.test.js', 'one.md'])
    assert.equal(excluded('pipeline/a/b.md'), true)
    assert.equal(excluded('pipelines/a.md'), false)
    assert.equal(excluded('tests/line-x.test.js'), true)
    assert.equal(excluded('tests/deep/line-x.test.js'), false)
    assert.equal(excluded('one.md'), true)
    assert.equal(excluded('one.mdx'), false)
  })

  it('checkApproval：簽了名才過', () => {
    const spec = CONFIG.spawn.spec
    assert.doesNotThrow(() => checkApproval(SIGNED_SPEC, spec, 'SPEC.md'))
  })
})
