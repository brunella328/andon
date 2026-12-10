// 產線設定：一份 JSON，預設在產線 repo 根目錄的 docs/agents/line.json
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { run as defaultRun } from './gh.mjs'

export const DEFAULT_CONFIG_PATH = 'docs/agents/line.json'

const isText = (v) => typeof v === 'string' && v.trim() !== ''

// 每個欄位一條規則：回傳不合格的說明清單（空的代表合格）
// 後面的指令（check、new、spawn）在這裡加自己的欄位
export const FIELD_RULES = {
  approver: (c) => (isText(c.approver) ? [] : ['approver（批准者稱呼，非空字串）']),
  issueRepo: (c) => (/^[^/\s]+\/[^/\s]+$/.test(c.issueRepo ?? '') ? [] : ['issueRepo（owner/name）']),
  board: (c) => {
    const b = c.board
    if (!b || typeof b !== 'object') return ['board（owner、number、field）']
    const problems = []
    if (!isText(b.owner)) problems.push('board.owner（看板擁有者帳號）')
    if (!Number.isInteger(b.number) || b.number <= 0) problems.push('board.number（看板編號，正整數）')
    if (!isText(b.field)) problems.push('board.field（階段欄位名稱）')
    return problems
  },
  stages: (c) => {
    const s = c.stages
    const ok = Array.isArray(s) && s.length >= 2 && s.every(isText) && new Set(s).size === s.length
    return ok ? [] : ['stages（依序的階段名，至少兩個、不重複，最後一個是終點）']
  },
  manuals: (c) => {
    const m = c.manuals
    if (!m || typeof m !== 'object') return ['manuals（dir、stages、itemKinds）']
    const problems = []
    if (!isText(m.dir)) problems.push('manuals.dir（手冊資料夾，相對產線 repo 根目錄）')
    if (!m.stages || typeof m.stages !== 'object' || !Object.keys(m.stages).length || !Object.values(m.stages).every(isText)) {
      problems.push('manuals.stages（階段名 → 手冊檔名）')
    } else {
      for (const stage of Object.keys(m.stages)) {
        if (!(c.stages ?? []).includes(stage)) problems.push(`manuals.stages 的「${stage}」不在 stages 裡`)
      }
    }
    if (!Array.isArray(m.itemKinds) || !m.itemKinds.length || !m.itemKinds.every(isText)) problems.push('manuals.itemKinds（項目種類的名稱清單）')
    if (m.gateColumns !== undefined && (!Array.isArray(m.gateColumns) || !m.gateColumns.length || !m.gateColumns.every(isText))) {
      problems.push('manuals.gateColumns（人工閘門表的欄名，可以不設）')
    }
    return problems
  },
  spawn: (c) => {
    const s = c.spawn
    if (!s || typeof s !== 'object') return ['spawn（exclude、spec、rewrites）']
    const problems = []
    if (!Array.isArray(s.exclude) || !s.exclude.every(isText)) problems.push('spawn.exclude（不帶進產品 repo 的檔案清單，可以是空的）')
    const spec = s.spec
    if (!spec || !isText(spec.file) || !isText(spec.approvalPrefix) || !isText(spec.placeholder)) {
      problems.push('spawn.spec（file、approvalPrefix、placeholder）')
    }
    if (s.rewrites !== undefined && !isText(s.rewrites)) problems.push('spawn.rewrites（改寫規則模組的路徑，可以不設）')
    return problems
  },
  newProduct: (c) => {
    const n = c.newProduct
    if (!n || typeof n !== 'object') return ['newProduct（titleTemplate、bodyTemplate、container）']
    const problems = []
    if (!isText(n.titleTemplate)) problems.push('newProduct.titleTemplate（產品 issue 的標題，{time} 換成本機時間）')
    if (!isText(n.bodyTemplate)) problems.push('newProduct.bodyTemplate（內文範本檔，相對產線 repo 根目錄）')
    if (n.container !== undefined && (!Number.isInteger(n.container) || n.container <= 0)) problems.push('newProduct.container（容器 issue 編號，可以不設）')
    return problems
  },
}

export function validateConfig(config, need, file) {
  const problems = need.flatMap((field) => {
    const rule = FIELD_RULES[field]
    if (!rule) throw new Error(`程式錯誤：沒有「${field}」這個設定欄位的規則`)
    return rule(config)
  })
  if (problems.length) throw new Error(`產線設定 ${file} 缺少或不合格：${problems.join('、')}`)
}

// git 根目錄；worktree 裡 .git 是檔案，所以交給 git 自己找
export function findRepoRoot(dir, run = defaultRun) {
  return run('git', ['rev-parse', '--show-toplevel'], { cwd: dir }).trim()
}

export async function loadConfig({ configPath, cwd = process.cwd(), need = [], run = defaultRun } = {}) {
  let file
  if (configPath) {
    file = path.resolve(cwd, configPath)
  } else {
    let root
    try {
      root = findRepoRoot(cwd, run)
    } catch {
      throw new Error(`找不到產線設定：${cwd} 不在 git repo 裡；請在產線 repo 裡執行，或用 --config <路徑> 指定設定檔`)
    }
    file = path.join(root, DEFAULT_CONFIG_PATH)
  }
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    throw new Error(`找不到產線設定：${file} 不存在；先跑 /line:init 建立，或用 --config <路徑> 指定`)
  }
  let config
  try {
    config = JSON.parse(text)
  } catch (error) {
    throw new Error(`產線設定 ${file} 不是合法的 JSON：${error.message}`)
  }
  validateConfig(config, need, file)
  return { config, path: file }
}
