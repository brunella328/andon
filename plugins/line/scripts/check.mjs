// 手冊結構檢查：每個有手冊的階段，手冊要有「階段清單」「人工閘門」「檢查清單」三段，格式照產線設定。
// 只檢查結構，不檢查內容。
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { findRepoRoot, loadConfig } from './lib/config.mjs'
import { run as defaultRun } from './lib/gh.mjs'

export const NEEDS = ['stages', 'manuals']
export const SECTIONS = ['階段清單', '人工閘門', '檢查清單']
export const DEFAULT_GATE_COLUMNS = ['何時停', '問什麼', '記在哪']

// fenced code block（``` 或 ~~~）裡的行換成空行，行號不變
function linesOutsideFences(text) {
  let fence = null
  return text.split('\n').map((line) => {
    const marker = line.trimStart().match(/^(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
      return ''
    }
    if (marker) {
      fence = marker
      return ''
    }
    return line
  })
}

// 「## 標題」→ 那一段的行（到下一個「## 」為止，不含標題行）
function splitSections(lines) {
  const sections = new Map()
  let current = null
  for (const line of lines) {
    const heading = line.match(/^## (.+?)\s*$/)?.[1]
    if (heading !== undefined) {
      current = []
      if (!sections.has(heading)) sections.set(heading, current)
      continue
    }
    current?.push(line)
  }
  return sections
}

const normalizeCell = (cell) => cell.replace(/\*\*/g, '').trim()

function splitRow(line) {
  const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/)
  return cells.map((c) => c.trim().replace(/\\\|/g, '|'))
}

// 連續以 | 開頭的行是一個表格；第二行是分隔線
function parseTables(lines) {
  const tables = []
  let block = []
  const flush = () => {
    if (block.length >= 2 && /^[\s|:-]+$/.test(block[1])) {
      tables.push({ header: splitRow(block[0]).map(normalizeCell), rows: block.slice(2).map(splitRow) })
    }
    block = []
  }
  for (const line of lines) {
    if (line.trimStart().startsWith('|')) block.push(line)
    else flush()
  }
  flush()
  return tables
}

function findChecklistTable(tables) {
  for (const table of tables) {
    const number = table.header.indexOf('#')
    const name = table.header.indexOf('項目')
    const kind = table.header.findIndex((h) => h.startsWith('種類'))
    if (number >= 0 && name >= 0 && kind >= 0) return { table, number, name, kind }
  }
  return null
}

// 階段清單段的清單表：回傳 [{ number, name, kind }]，名稱保留原文（可能含連結）
export function parseChecklistTable(text) {
  const section = splitSections(linesOutsideFences(text)).get('階段清單')
  if (!section) throw new Error('沒有「## 階段清單」段')
  const found = findChecklistTable(parseTables(section))
  if (!found) throw new Error('「階段清單」段裡沒有清單表（表頭要有 #、項目、以「種類」開頭的欄）')
  return found.table.rows.map((row) => ({ number: row[found.number] ?? '', name: row[found.name] ?? '', kind: row[found.kind] ?? '' }))
}

export function checkManual({ text, file, itemKinds, gateColumns = DEFAULT_GATE_COLUMNS }) {
  const problems = []
  const report = (section, message) => problems.push({ file, section, message })
  const sections = splitSections(linesOutsideFences(text))

  for (const name of SECTIONS) {
    if (!sections.has(name)) report(name, `缺少「## ${name}」段`)
  }

  const list = sections.get('階段清單')
  if (list) {
    const found = findChecklistTable(parseTables(list))
    if (!found) {
      report('階段清單', '沒有清單表（表頭要有 #、項目、以「種類」開頭的欄）')
    } else {
      for (const row of found.table.rows) {
        const kind = row[found.kind] ?? ''
        if (!itemKinds.some((k) => kind.includes(k))) {
          report('階段清單', `第 ${row[found.number]} 項的種類「${kind}」不含任何一種項目種類（${itemKinds.join('、')}）`)
        }
      }
    }
  }

  const gate = sections.get('人工閘門')
  if (gate) {
    const [table] = parseTables(gate)
    if (!table) report('人工閘門', '沒有表格')
    else if (gateColumns.some((col, i) => table.header[i] !== col)) {
      report('人工閘門', `表頭前 ${gateColumns.length} 欄要依序是 ${gateColumns.join('、')}，現在是 ${table.header.join('、')}`)
    }
  }

  const checklist = sections.get('檢查清單')
  if (checklist && !checklist.some((line) => /^\s*- \[[ xX]\] /.test(line))) {
    report('檢查清單', '沒有任何 `- [ ]` 項目')
  }
  return problems
}

// 逐份檢查設定裡的手冊；回傳 [{ stage, file, problems }]，file 相對 root
export async function checkLine({ config, root, read = readFile }) {
  const { dir, stages, itemKinds, gateColumns } = config.manuals
  const results = []
  for (const stage of config.stages) {
    if (!stages[stage]) continue
    const file = path.posix.join(dir, stages[stage])
    let text
    try {
      text = await read(path.join(root, file), 'utf8')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      results.push({ stage, file, problems: [{ file, section: '（檔案）', message: `手冊不存在（設定 manuals.stages 的「${stage}」）` }] })
      continue
    }
    results.push({ stage, file, problems: checkManual({ text, file, itemKinds, gateColumns }) })
  }
  return results
}

function parseArgs(argv) {
  if (argv.length === 0) return {}
  if (argv.length === 2 && argv[0] === '--config') return { configPath: argv[1] }
  return null
}

const USAGE = '用法：check [--config <路徑>]（預設：產線 repo 根目錄的 docs/agents/line.json）'

export async function runCli(argv, { cwd = process.cwd(), run = defaultRun, log = console.log, error = console.error } = {}) {
  const args = parseArgs(argv)
  if (!args) {
    error(USAGE)
    return 1
  }
  try {
    const { config, path: configFile } = await loadConfig({ configPath: args.configPath, cwd, need: NEEDS, run })
    const root = findRepoRoot(path.dirname(configFile), run)
    let failed = false
    for (const { stage, file, problems } of await checkLine({ config, root })) {
      if (!problems.length) {
        log(`✅ ${stage}：${file}`)
        continue
      }
      failed = true
      for (const p of problems) error(`❌ ${stage}：${p.file}：${p.section}：${p.message}`)
    }
    return failed ? 1 : 0
  } catch (e) {
    error(`❌ ${e.message}`)
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2)).then((code) => process.exit(code))
}
