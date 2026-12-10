// andon 是公開 repo：line plugin 不能帶任何特定產品線的字（設定才放各產線自己的值）
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const THIS_FILE = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = path.resolve(path.dirname(THIS_FILE), '..')

// 中文字用 Unicode 跳脫寫，這支測試檔本身才不會含這些字（grep 也找不到）
// 遊戲產線的 repo、看板 ID 前綴、批准者稱呼、平台名
const APPROVER = '\u5927\u54e5'
const FORBIDDEN = ['game-table', 'PVT_', APPROVER, 'Playgama']
// 遊戲產線的階段名（製作、上架、結束是一般用字，不列）
const GAME_STAGES = ['\u767c\u60f3', '\u7f8e\u8853', '\u53d6\u5f97\u6578\u64da\u6539\u7248']

function listFiles(dir) {
  // 這支測試只管 plugins/line；andon 根目錄 README 另外檢查
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : listFiles(full)
    return [full]
  })
}

export function findHardcoded(root, forbidden, { skip = [], only = () => true } = {}) {
  const hits = []
  for (const file of listFiles(root)) {
    if (skip.includes(file) || !only(file)) continue
    const lines = readFileSync(file, 'utf8').split('\n')
    lines.forEach((line, i) => {
      for (const word of forbidden) {
        if (line.toLowerCase().includes(word.toLowerCase())) hits.push(`${path.relative(root, file)}:${i + 1}：${word}`)
      }
    })
  }
  return hits
}

describe('沒寫死遊戲產線', () => {
  it(`plugins/line 底下找不到 ${FORBIDDEN.join('、')}`, () => {
    assert.deepEqual(findHardcoded(PLUGIN_ROOT, FORBIDDEN, { skip: [THIS_FILE] }), [])
  })

  it(`.mjs 檔找不到遊戲的階段名 ${GAME_STAGES.join('、')}`, () => {
    assert.deepEqual(findHardcoded(PLUGIN_ROOT, GAME_STAGES, { skip: [THIS_FILE], only: (f) => f.endsWith('.mjs') }), [])
  })

  it('andon 根目錄的 README 找不到批准者的特定稱呼', () => {
    const readme = readFileSync(path.resolve(PLUGIN_ROOT, '../../README.md'), 'utf8')
    assert.ok(!readme.includes(APPROVER))
  })
})
