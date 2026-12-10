// 從產線模板產生產品 repo 的初始內容。只產生檔案：不呼叫 gh、不做 git init、不 npm ci。
import { mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { findRepoRoot, loadConfig } from './lib/config.mjs'
import { run as defaultRun } from './lib/gh.mjs'

export const NEEDS = ['spawn']

// 結尾是 / 代表整個資料夾；* 不跨 /
function patternToRegExp(pattern) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')
  return new RegExp(pattern.endsWith('/') ? `^${escaped}` : `^${escaped}$`)
}

export function makeExcluder(patterns) {
  const res = patterns.map(patternToRegExp)
  return (file) => res.some((re) => re.test(file))
}

export function checkApproval(specText, { approvalPrefix, placeholder }, label) {
  const line = specText.split('\n').find((l) => l.startsWith(approvalPrefix))
  if (line === undefined) throw new Error(`${label} 沒有「${approvalPrefix}」開頭的那一行，規格還沒簽核`)
  const value = line.slice(approvalPrefix.length).trim()
  if (!value) throw new Error(`${label} 的「${approvalPrefix}」後面沒有簽名`)
  if (value.includes(placeholder)) throw new Error(`${label} 的「${approvalPrefix}」還是模板的佔位文字`)
}

// --- 錨點工具：找不到或不只一個一律報錯 ---

function replaceOnce(file, content, anchor, replacement) {
  const count = content.split(anchor).length - 1
  if (count !== 1) throw new Error(`${file}：錨點「${anchor.slice(0, 40)}」出現 ${count} 次，應該剛好 1 次`)
  return content.replace(anchor, () => replacement)
}

function replaceLine(file, content, prefix, replacement) {
  const lines = content.split('\n')
  const hits = lines.flatMap((line, i) => (line.startsWith(prefix) ? [i] : []))
  if (hits.length !== 1) throw new Error(`${file}：錨點「${prefix.slice(0, 40)}」開頭的行有 ${hits.length} 行，應該剛好 1 行`)
  lines[hits[0]] = replacement
  return lines.join('\n')
}

// 拿掉「整行等於 heading」的那一段，到下一個 `## ` 標題之前；heading 要剛好出現 1 次
function removeSection(file, content, heading) {
  const lines = content.split('\n')
  const hits = lines.flatMap((line, i) => (line === heading ? [i] : []))
  if (hits.length === 0) throw new Error(`${file}：錨點「${heading.slice(0, 40)}」找不到`)
  if (hits.length > 1) throw new Error(`${file}：錨點「${heading.slice(0, 40)}」出現 ${hits.length} 次，應該剛好 1 次`)
  const [start] = hits
  const end = lines.findIndex((line, i) => i > start && line.startsWith('## '))
  const before = start > 0 ? `${lines.slice(0, start).join('\n')}\n` : ''
  const after = end === -1 ? '' : lines.slice(end).join('\n')
  return before + after
}

export const anchors = { replaceOnce, replaceLine, removeSection }

// 進版控的檔案清單，內容讀工作目錄（位元組）；已追蹤但工作目錄裡刪掉的檔案略過
export async function readTemplate(root, run = defaultRun) {
  const listed = run('git', ['ls-files', '-z'], { cwd: root }).split('\0').filter(Boolean)
  const files = new Map()
  for (const file of listed) {
    try {
      files.set(file, await readFile(path.join(root, file)))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return files
}

// 全部在記憶體做完；回傳 Map（檔案 → Buffer）
export function transform({ files, spawn, spec, rewrites = {}, name, title, date }) {
  const excluded = makeExcluder(spawn.exclude)
  const out = new Map()
  for (const [file, content] of files) {
    if (!excluded(file)) out.set(file, content)
  }
  for (const [file, rewrite] of Object.entries(rewrites)) {
    if (!out.has(file)) throw new Error(`${file}：改寫規則指到的檔案不在模板裡（不存在或被排除）`)
    if (typeof rewrite !== 'function') throw new Error(`${file}：改寫規則要是函式`)
    const result = rewrite(out.get(file).toString('utf8'), { file, name, title, date, ...anchors })
    if (typeof result !== 'string') throw new Error(`${file}：改寫規則要回傳字串`)
    out.set(file, Buffer.from(result))
  }
  if (!out.has(spawn.spec.file)) throw new Error(`${spawn.spec.file}：規格檔不在模板裡（不存在或被排除）`)
  out.set(spawn.spec.file, spec)
  return out
}

async function loadRewrites(root, modulePath) {
  if (!modulePath) return {}
  const mod = await import(pathToFileURL(path.join(root, modulePath)).href)
  if (!mod.default || typeof mod.default !== 'object') throw new Error(`${modulePath}：改寫規則模組要用 export default 匯出 { 檔案路徑: 函式 }`)
  return mod.default
}

// 解析捷徑（例：macOS 的 /var → /private/var）；還不存在的部分接在最近的既有上層後面
async function realPathOf(target) {
  const rest = []
  let current = path.resolve(target)
  for (;;) {
    try {
      return path.join(await realpath(current), ...rest)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      const parent = path.dirname(current)
      if (parent === current) return path.resolve(target)
      rest.unshift(path.basename(current))
      current = parent
    }
  }
}

function isInside(parent, child) {
  const relative = path.relative(parent, child)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

export async function spawnProduct({ root, config, name, title, specPath, out, date, run = defaultRun }) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) throw new Error(`repo 名稱「${name}」只能用小寫英數字與 -`)
  if (!title.trim()) throw new Error('--title 不能是空的')
  if (isInside(await realPathOf(root), await realPathOf(out))) throw new Error(`輸出資料夾 ${out} 在模板根目錄裡面；請輸出到模板外面`)
  let existing = null
  try {
    existing = await readdir(out)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (existing?.length) throw new Error(`輸出資料夾 ${out} 已存在而且不是空的`)
  const spec = await readFile(specPath)
  checkApproval(spec.toString('utf8'), config.spawn.spec, specPath)
  const rewrites = await loadRewrites(root, config.spawn.rewrites)
  const result = transform({ files: await readTemplate(root, run), spawn: config.spawn, spec, rewrites, name, title, date })
  for (const [file, content] of result) {
    const target = path.join(out, file)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, content)
  }
  return result
}

function today() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const FLAGS = ['name', 'title', 'spec', 'out', 'config']

export function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]?.replace(/^--/, '')
    if (!argv[i]?.startsWith('--') || !FLAGS.includes(flag) || argv[i + 1] === undefined) return null
    args[flag] = argv[i + 1]
  }
  return ['name', 'title', 'spec', 'out'].every((k) => args[k]) ? args : null
}

const USAGE = `用法：spawn --name <repo 名稱> --title <顯示標題> --spec <簽核版規格檔> --out <輸出資料夾> [--config <路徑>]
  四個旗標都必填。檔案清單取模板的 git ls-files，內容讀工作目錄；只產生檔案，不碰 GitHub、不做 git init。`

export async function runCli(argv, { cwd = process.cwd(), run = defaultRun, log = console.log, error = console.error, date = today() } = {}) {
  const args = parseArgs(argv)
  if (!args) {
    error(USAGE)
    return 1
  }
  try {
    const { config, path: configFile } = await loadConfig({ configPath: args.config, cwd, need: NEEDS, run })
    const root = findRepoRoot(path.dirname(configFile), run)
    const out = path.resolve(cwd, args.out)
    const result = await spawnProduct({ root, config, name: args.name, title: args.title, specPath: path.resolve(cwd, args.spec), out, date, run })
    log(`✅ 已產生 ${result.size} 個檔案到 ${out}`)
    return 0
  } catch (e) {
    error(`❌ ${e.message}`)
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2)).then((code) => process.exit(code))
}
