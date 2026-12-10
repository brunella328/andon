// 測試共用：示範產線設定與假的 GitHub GraphQL
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

export const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')
export const DEMO_CONFIG_PATH = path.join(FIXTURES, 'demo-line.json')

export function demoConfig() {
  return JSON.parse(readFileSync(DEMO_CONFIG_PATH, 'utf8'))
}

export const noWait = async () => {}

// 假的 GitHub：記住每張卡片的階段，記下每一次呼叫
// onBoard：issue 編號 → 階段（null 代表在看板上但階段空白）
// ignoreWrites：寫入階段的呼叫成功，但值沒有真的寫進去（測讀回不符）
// failOn：查詢字串含這個字的呼叫直接失敗（例：'updateProjectV2ItemFieldValue'）
export function fakeGitHub(config, { onBoard = {}, ignoreWrites = false, options = config.stages, failOn } = {}) {
  const projectId = 'PROJECT_board'
  const optionIds = Object.fromEntries(options.map((name, i) => [name, `OPT_${i}`]))
  const items = { ...onBoard }
  const calls = []
  const optionName = (id) => Object.keys(optionIds).find((k) => optionIds[k] === id)
  async function gql(query, variables = {}) {
    calls.push({ query, variables })
    if (failOn && query.includes(failOn)) throw new Error(`假的 ${failOn} 失敗`)
    if (query.includes('projectV2(number:')) {
      if (variables.owner !== config.board.owner || variables.number !== config.board.number) return { user: null }
      return {
        user: {
          projectV2: {
            id: projectId,
            field:
              variables.field === config.board.field
                ? { id: 'FIELD_stage', options: Object.entries(optionIds).map(([name, id]) => ({ id, name })) }
                : null,
          },
        },
      }
    }
    if (query.includes('projectItems')) {
      const n = variables.number
      const nodes = [{ id: 'ITEM_other', project: { id: 'PROJECT_other' }, fieldValueByName: { name: 'Todo' } }]
      if (n in items) {
        nodes.push({
          id: `ITEM_${n}`,
          project: { id: projectId },
          fieldValueByName: items[n] === null ? null : { name: items[n] },
        })
      }
      return { repository: { issue: { id: `ISSUE_${n}`, projectItems: { nodes } } } }
    }
    if (query.includes('addProjectV2ItemById')) {
      const n = Number(variables.content.replace('ISSUE_', ''))
      if (!(n in items)) items[n] = null
      return { addProjectV2ItemById: { item: { id: `ITEM_${n}` } } }
    }
    if (query.includes('updateProjectV2ItemFieldValue')) {
      const n = Number(variables.item.replace('ITEM_', ''))
      if (!ignoreWrites) items[n] = optionName(variables.option)
      return { updateProjectV2ItemFieldValue: { projectV2Item: { id: variables.item } } }
    }
    if (query.includes('deleteProjectV2Item')) {
      const n = Number(variables.item.replace('ITEM_', ''))
      delete items[n]
      return { deleteProjectV2Item: { deletedItemId: variables.item } }
    }
    throw new Error(`unexpected query: ${query}`)
  }
  const writes = () => calls.filter((c) => c.query.trimStart().startsWith('mutation'))
  return { gql, calls, items, writes }
}
