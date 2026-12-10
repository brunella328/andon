// 產線看板的移卡指令。一張卡是一款產品（產品 issue），欄位是產品階段。
// 用法見 USAGE；規則見 plugin 的 docs。
import { pathToFileURL } from 'node:url'
import { loadConfig } from './lib/config.mjs'
import { ghGraphql } from './lib/gh.mjs'

export const NEEDS = ['approver', 'issueRepo', 'board', 'stages']
const READBACK_DELAY_MS = 3000

export function nextStage(stages, current) {
  const index = stages.indexOf(current)
  return index >= 0 && index < stages.length - 1 ? stages[index + 1] : null
}

const unknownStage = (stages, stage) => `未知的階段「${stage}」，可用：${stages.join('、')}`
const emptyStage = (approver) => `階段是空的，請${approver}在網頁上確認`

// current：undefined 代表不在看板上，null 代表在看板上但階段空白
export function canMove({ stages, approver }, current, target) {
  if (!stages.includes(target)) return { ok: false, reason: unknownStage(stages, target) }
  if (current === undefined) return { ok: false, reason: '這張卡片不在產線看板上，第一次放上看板請用 add' }
  if (current === null) return { ok: false, reason: `這張卡片的${emptyStage(approver)}` }
  if (!stages.includes(current)) return { ok: false, reason: `目前是未知的階段「${current}」` }
  const last = stages[stages.length - 1]
  if (current === last) return { ok: false, reason: `已經在「${last}」，不能再移` }
  const next = nextStage(stages, current)
  if (target !== next) {
    return { ok: false, reason: `目前在「${current}」，下一欄是「${next}」；跳欄或往回由${approver}決定並在網頁上移動` }
  }
  return { ok: true }
}

const BOARD_QUERY = `query($owner: String!, $number: Int!, $field: String!) {
  user(login: $owner) {
    projectV2(number: $number) {
      id
      field(name: $field) { ... on ProjectV2SingleSelectField { id options { id name } } }
    }
  }
}`

const ITEM_QUERY = `query($owner: String!, $repo: String!, $number: Int!, $field: String!) {
  repository(owner: $owner, name: $repo) {
    issue(number: $number) {
      id
      projectItems(first: 50) {
        nodes {
          id
          project { id }
          fieldValueByName(name: $field) { ... on ProjectV2ItemFieldSingleSelectValue { name } }
        }
      }
    }
  }
}`

export const ADD_MUTATION = `mutation($project: ID!, $content: ID!) {
  addProjectV2ItemById(input: { projectId: $project, contentId: $content }) { item { id } }
}`

export const SET_MUTATION = `mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
  updateProjectV2ItemFieldValue(input: {
    projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option }
  }) { projectV2Item { id } }
}`

export async function loadBoard(gql, { board }) {
  const data = await gql(BOARD_QUERY, { owner: board.owner, number: board.number, field: board.field })
  const project = data.user?.projectV2
  if (!project) throw new Error(`找不到看板 #${board.number}（${board.owner} 的個人 Project）`)
  if (!project.field?.options) throw new Error(`看板 #${board.number} 沒有叫「${board.field}」的單選欄位`)
  return {
    projectId: project.id,
    fieldId: project.field.id,
    options: Object.fromEntries(project.field.options.map((o) => [o.name, o.id])),
  }
}

// 回傳 { issueId, itemId, stage }；不在看板上時 itemId 與 stage 是 undefined
export async function findCard(gql, config, board, issue) {
  const [owner, repo] = config.issueRepo.split('/')
  const data = await gql(ITEM_QUERY, { owner, repo, number: issue, field: config.board.field })
  const found = data.repository?.issue
  if (!found) throw new Error(`找不到 issue #${issue}（${config.issueRepo}）`)
  // addProjectV2ItemById 遇到既有 item 會直接回傳舊 id，所以「在不在看板上」要自己查
  const item = found.projectItems.nodes.find((n) => n.project.id === board.projectId)
  if (!item) return { issueId: found.id, itemId: undefined, stage: undefined }
  return { issueId: found.id, itemId: item.id, stage: item.fieldValueByName?.name ?? null }
}

function assertKnownStage({ stages }, stage) {
  if (!stages.includes(stage)) throw new Error(unknownStage(stages, stage))
}

function optionFor(config, board, stage) {
  const option = board.options[stage]
  if (!option) throw new Error(`看板的「${config.board.field}」欄位沒有「${stage}」這個選項；先在看板上加這個選項，或修正產線設定`)
  return option
}

// add 與 move 共用：寫入階段 → 等一下 → 讀回確認
async function setStage({ gql, config, board, issue, itemId, stage, wait }) {
  await gql(SET_MUTATION, { project: board.projectId, item: itemId, field: board.fieldId, option: optionFor(config, board, stage) })
  await wait()
  const { stage: actual } = await findCard(gql, config, board, issue)
  if (actual !== stage) throw new Error(`#${issue} 讀回的階段是「${actual}」，不是「${stage}」`)
  return actual
}

export async function add({ gql, config, issue, stage, wait = defaultWait }) {
  assertKnownStage(config, stage)
  const board = await loadBoard(gql, config)
  optionFor(config, board, stage)
  const card = await findCard(gql, config, board, issue)
  if (card.itemId) throw new Error(`#${issue} 已經在產線看板上（目前「${card.stage}」）；要往下一欄請用 move`)
  const added = await gql(ADD_MUTATION, { project: board.projectId, content: card.issueId })
  return setStage({ gql, config, board, issue, itemId: added.addProjectV2ItemById.item.id, stage, wait })
}

export async function move({ gql, config, issue, stage, wait = defaultWait }) {
  assertKnownStage(config, stage)
  const board = await loadBoard(gql, config)
  const card = await findCard(gql, config, board, issue)
  const verdict = canMove(config, card.stage, stage)
  if (!verdict.ok) throw new Error(`#${issue}：${verdict.reason}`)
  optionFor(config, board, stage)
  return setStage({ gql, config, board, issue, itemId: card.itemId, stage, wait })
}

export async function show({ gql, config, issue }) {
  const board = await loadBoard(gql, config)
  const { stage } = await findCard(gql, config, board, issue)
  if (stage === undefined) throw new Error(`#${issue} 不在產線看板上`)
  if (stage === null) throw new Error(`#${issue} 的${emptyStage(config.approver)}`)
  return stage
}

function defaultWait() {
  return new Promise((resolve) => setTimeout(resolve, READBACK_DELAY_MS))
}

// 回傳 { command, issue, stage, configPath }；參數不對回傳 null
export function parseArgs(argv) {
  const positional = []
  let configPath
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--config') {
      configPath = argv[i + 1]
      if (!configPath) return null
      i += 1
    } else {
      positional.push(argv[i])
    }
  }
  const [command, rawIssue, stage] = positional
  const issue = Number(rawIssue)
  if (!['add', 'move', 'show'].includes(command) || !Number.isInteger(issue) || issue <= 0) return null
  if (command !== 'show' && !stage) return null
  return { command, issue, stage, configPath }
}

const USAGE = `用法：
  stage add <issue 編號> <階段>    第一次放上看板（已在看板上會拒絕）
  stage move <issue 編號> <階段>   只能往下一欄
  stage show <issue 編號>          讀回目前的階段
  任何位置可以加 --config <路徑>（預設：產線 repo 根目錄的 docs/agents/line.json）`

export async function runCli(argv, { cwd = process.cwd(), run, gql = ghGraphql, wait, log = console.log, error = console.error } = {}) {
  const args = parseArgs(argv)
  if (!args) {
    error(USAGE)
    return 1
  }
  try {
    const { config } = await loadConfig({ configPath: args.configPath, cwd, need: NEEDS, ...(run && { run }) })
    const ops = { add, move, show }
    const result = await ops[args.command]({ gql, config, issue: args.issue, stage: args.stage, ...(wait && { wait }) })
    log(`#${args.issue}：${result}`)
    return 0
  } catch (e) {
    error(`❌ ${e.message}`)
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2)).then((code) => process.exit(code))
}
