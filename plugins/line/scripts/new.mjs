// 開一款新產品：建產品 issue（內文帶第一個階段的清單）→ 掛到容器 → 放進看板的第一個階段。
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseChecklistTable } from './check.mjs'
import { findRepoRoot, loadConfig } from './lib/config.mjs'
import { ghGraphql, run as defaultRun } from './lib/gh.mjs'
import { add } from './stage.mjs'

export const NEEDS = ['approver', 'issueRepo', 'board', 'stages', 'manuals', 'newProduct']
export const PLACEHOLDER = '{{firstStageChecklist}}'

export function formatTime(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// 第 1 步：建 issue 之前要確定的東西都在這裡算好，失敗就什麼都還沒建
export async function prepare({ config, root, now }) {
  const first = config.stages[0]
  const manual = config.manuals.stages[first]
  if (!manual) throw new Error(`第一個階段「${first}」在 manuals.stages 沒有手冊，沒辦法產生清單`)
  const manualText = await readFile(path.join(root, config.manuals.dir, manual), 'utf8')
  let rows
  try {
    rows = parseChecklistTable(manualText)
  } catch (error) {
    throw new Error(`第一個階段的手冊 ${path.posix.join(config.manuals.dir, manual)}：${error.message}`)
  }
  let template
  try {
    template = await readFile(path.join(root, config.newProduct.bodyTemplate), 'utf8')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    throw new Error(`內文範本 ${config.newProduct.bodyTemplate} 不存在`)
  }
  const count = template.split(PLACEHOLDER).length - 1
  if (count !== 1) throw new Error(`內文範本 ${config.newProduct.bodyTemplate} 的 ${PLACEHOLDER} 佔位出現 ${count} 次，應該剛好 1 次`)
  const checklist = rows.map((r) => `- [ ] ${r.number}. ${r.name}`).join('\n')
  return {
    first,
    title: config.newProduct.titleTemplate.replace('{time}', formatTime(now)),
    body: template.replace(PLACEHOLDER, () => checklist),
  }
}

function issueNumberFromUrl(url) {
  const number = Number(url.trim().match(/\/issues\/(\d+)$/)?.[1])
  if (!Number.isInteger(number)) throw new Error(`看不懂 gh issue create 的輸出：${url.trim()}`)
  return number
}

function attachToContainer({ run, repo, container, number }) {
  const id = run('gh', ['api', `repos/${repo}/issues/${number}`, '--jq', '.id']).trim()
  run('gh', ['api', '-X', 'POST', `repos/${repo}/issues/${container}/sub_issues`, '-F', `sub_issue_id=${id}`])
  const children = run('gh', ['api', `repos/${repo}/issues/${container}/sub_issues`, '--paginate', '--jq', '.[].number'])
    .split('\n')
    .filter(Boolean)
    .map(Number)
  if (!children.includes(number)) throw new Error(`讀回容器 #${container} 的 sub-issues 沒有 #${number}`)
}

export async function createProduct({ config, root, run, gql, wait, now }) {
  const { first, title, body } = await prepare({ config, root, now })
  const repo = config.issueRepo
  const { container } = config.newProduct

  let url
  try {
    url = run('gh', ['issue', 'create', '--repo', repo, '--title', title, '--body-file', '-'], { input: body }).trim()
  } catch (error) {
    throw new Error(`第 2 步（建 issue）失敗：${error.message}；還沒建任何東西`)
  }
  const number = issueNumberFromUrl(url)

  if (container) {
    try {
      attachToContainer({ run, repo, container, number })
    } catch (error) {
      throw new Error(`第 3 步（掛到容器 #${container}）失敗：${error.message}；issue #${number} 已建（${url}），但沒掛到容器、也沒放上看板`)
    }
  }

  try {
    await add({ gql, config, issue: number, stage: first, wait })
  } catch (error) {
    const attached = container ? `、已掛到容器 #${container}` : ''
    throw new Error(`第 4 步（放上看板）失敗：${error.message}；issue #${number} 已建（${url}）${attached}，但沒放上看板`)
  }
  return { number, url, stage: first }
}

const USAGE = '用法：new [--config <路徑>]（沒有其他參數；預設設定是產線 repo 根目錄的 docs/agents/line.json）'

export async function runCli(argv, { cwd = process.cwd(), run = defaultRun, gql = ghGraphql, wait, now = new Date(), log = console.log, error = console.error } = {}) {
  const ok = argv.length === 0 || (argv.length === 2 && argv[0] === '--config')
  if (!ok) {
    error(USAGE)
    return 1
  }
  try {
    const { config, path: configFile } = await loadConfig({ configPath: argv[1], cwd, need: NEEDS, run })
    const root = findRepoRoot(path.dirname(configFile), run)
    const result = await createProduct({ config, root, run, gql, wait, now })
    log(`✅ 已建 #${result.number}，放在「${result.stage}」：${result.url}`)
    return 0
  } catch (e) {
    error(`❌ ${e.message}`)
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2)).then((code) => process.exit(code))
}
