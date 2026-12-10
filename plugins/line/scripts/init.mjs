// 產線設定的接入：探測看板 → 寫出或更新 docs/agents/line.json → 實測一次看板讀寫 → 檢查手冊。
// 訪談由 skill 負責，答案用 --answers <JSON 檔> 交給這支腳本。
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkLine } from './check.mjs'
import { DEFAULT_CONFIG_PATH, findRepoRoot, loadConfig, validateConfig } from './lib/config.mjs'
import { ghGraphql, run as defaultRun } from './lib/gh.mjs'
import { formatTime } from './new.mjs'
import { ADD_MUTATION, SET_MUTATION, findCard, loadBoard } from './stage.mjs'

const CORE = ['approver', 'issueRepo', 'board', 'stages']
export const WRITE_NEEDS = [...CORE, 'manuals', 'newProduct']
export const VERIFY_NEEDS = [...CORE, 'manuals']

const DELETE_ITEM_MUTATION = `mutation($project: ID!, $item: ID!) {
  deleteProjectV2Item(input: { projectId: $project, itemId: $item }) { deletedItemId }
}`

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

// 物件逐層合併，其他（含陣列）整個換掉
export function mergeAnswers(existing, answers) {
  const merged = { ...existing }
  for (const [key, value] of Object.entries(answers)) {
    merged[key] = isPlainObject(value) && isPlainObject(existing[key]) ? mergeAnswers(existing[key], value) : value
  }
  return merged
}

// 有改到的欄位（點號路徑），給輸出用
function changedPaths(before, after, prefix = '') {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])
  return [...keys].flatMap((key) => {
    const [a, b, p] = [before?.[key], after?.[key], `${prefix}${key}`]
    if (isPlainObject(a) && isPlainObject(b)) return changedPaths(a, b, `${p}.`)
    return JSON.stringify(a) === JSON.stringify(b) ? [] : [p]
  })
}

// 設定的每一個階段都要是看板階段欄位的選項
export async function probe({ gql, config }) {
  const board = await loadBoard(gql, config)
  const options = Object.keys(board.options)
  const missing = config.stages.filter((s) => !options.includes(s))
  if (missing.length) {
    throw new Error(`看板 #${config.board.number} 的「${config.board.field}」欄位沒有這些階段：${missing.join('、')}（現有選項：${options.join('、')}）`)
  }
  return board
}

// 建一張測試 issue → 加進看板 → 設第一個階段 → 讀回 → 移出看板 → 關掉（not planned）
// 中途失敗也盡量清理；只碰這張測試 issue
export async function liveTest({ gql, run, config, wait, now }) {
  const repo = config.issueRepo
  const first = config.stages[0]
  let step = '建測試 issue'
  let number
  let board
  let itemId
  let failure
  try {
    const url = run('gh', ['issue', 'create', '--repo', repo, '--title', `line init 的看板實測（${formatTime(now)}）——可以忽略`, '--body-file', '-'], {
      input: '`/line:init` 建來實測看板讀寫的 issue，測完會移出看板並關掉（not planned）。\n',
    }).trim()
    number = Number(url.match(/\/issues\/(\d+)$/)?.[1])
    if (!Number.isInteger(number)) throw new Error(`看不懂 gh issue create 的輸出：${url}`)
    step = '加進看板'
    board = await loadBoard(gql, config)
    const card = await findCard(gql, config, board, number)
    const added = await gql(ADD_MUTATION, { project: board.projectId, content: card.issueId })
    itemId = added.addProjectV2ItemById.item.id
    step = '設第一個階段'
    await gql(SET_MUTATION, { project: board.projectId, item: itemId, field: board.fieldId, option: board.options[first] })
    step = '讀回'
    await wait()
    const { stage } = await findCard(gql, config, board, number)
    if (stage !== first) throw new Error(`讀回的階段是「${stage}」，不是「${first}」`)
  } catch (error) {
    failure = { step, error }
  }

  const cleanupErrors = []
  if (itemId) {
    try {
      await gql(DELETE_ITEM_MUTATION, { project: board.projectId, item: itemId })
    } catch (error) {
      cleanupErrors.push(`移出看板失敗：${error.message}`)
    }
  }
  if (number) {
    try {
      run('gh', ['issue', 'close', String(number), '--repo', repo, '--reason', 'not planned', '--comment', '看板實測完成，關掉。'])
    } catch (error) {
      cleanupErrors.push(`關掉失敗：${error.message}`)
    }
  }

  const cleanup = cleanupErrors.length
    ? `清理沒做完（${cleanupErrors.join('；')}），請手動把 #${number} 移出看板並關掉`
    : number
      ? `測試 issue #${number} 已移出看板並關掉`
      : '還沒建任何東西'
  if (failure) throw new Error(`實測停在「${failure.step}」：${failure.error.message}；${cleanup}`)
  if (cleanupErrors.length) throw new Error(`實測讀寫都成功，但${cleanup}`)
  return { number }
}

async function checkManuals({ config, configFile, run, log, error }) {
  const root = findRepoRoot(path.dirname(configFile), run)
  let ok = true
  for (const { stage, file, problems } of await checkLine({ config, root })) {
    if (!problems.length) log(`✅ 手冊 ${stage}：${file}`)
    for (const p of problems) {
      ok = false
      error(`❌ 手冊 ${stage}：${p.file}：${p.section}：${p.message}`)
    }
  }
  return ok
}

export function parseArgs(argv) {
  const args = { verifyOnly: false }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--verify-only') args.verifyOnly = true
    else if ((argv[i] === '--answers' || argv[i] === '--config') && argv[i + 1]) args[argv[i].slice(2)] = argv[(i += 1)]
    else return null
  }
  if (args.verifyOnly === Boolean(args.answers)) return null
  return args
}

const USAGE = `用法：
  init --answers <JSON 檔> [--config <路徑>]   探測 → 寫出或更新設定 → 實測 → 檢查手冊
  init --verify-only [--config <路徑>]        不改設定，只跑探測、實測、檢查手冊
預設設定：產線 repo 根目錄的 ${DEFAULT_CONFIG_PATH}`

export async function runCli(argv, { cwd = process.cwd(), run = defaultRun, gql = ghGraphql, wait, now = new Date(), log = console.log, error = console.error } = {}) {
  const args = parseArgs(argv)
  if (!args) {
    error(USAGE)
    return 1
  }
  const waitFn = wait ?? (() => new Promise((resolve) => setTimeout(resolve, 3000)))
  try {
    let config
    let configFile
    if (args.verifyOnly) {
      ;({ config, path: configFile } = await loadConfig({ configPath: args.config, cwd, need: VERIFY_NEEDS, run }))
      await probe({ gql, config })
      log(`✅ 探測：${config.stages.length} 個階段都是看板 #${config.board.number} 的選項`)
    } else {
      const answers = JSON.parse(await readFile(path.resolve(cwd, args.answers), 'utf8'))
      configFile = args.config ? path.resolve(cwd, args.config) : path.join(findRepoRoot(cwd, run), DEFAULT_CONFIG_PATH)
      let existing = null
      try {
        existing = JSON.parse(await readFile(configFile, 'utf8'))
      } catch (e) {
        if (e.code !== 'ENOENT') throw e
      }
      config = existing ? mergeAnswers(existing, answers) : answers
      validateConfig(config, config.spawn === undefined ? WRITE_NEEDS : [...WRITE_NEEDS, 'spawn'], configFile)
      await probe({ gql, config })
      log(`✅ 探測：${config.stages.length} 個階段都是看板 #${config.board.number} 的選項`)
      await mkdir(path.dirname(configFile), { recursive: true })
      await writeFile(configFile, `${JSON.stringify(config, null, 2)}\n`)
      log(existing ? `✅ 更新 ${configFile}：${changedPaths(existing, config).join('、') || '沒有欄位改變'}` : `✅ 新建 ${configFile}`)
    }
    const { number } = await liveTest({ gql, run, config, wait: waitFn, now })
    log(`✅ 實測：測試 issue #${number} 建立 → 加進看板 → 設「${config.stages[0]}」→ 讀回 → 移出看板 → 關掉`)
    return (await checkManuals({ config, configFile, run, log, error })) ? 0 : 1
  } catch (e) {
    error(`❌ ${e.message}`)
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2)).then((code) => process.exit(code))
}
