// andon 是公開 repo：line plugin 不能帶任何特定產品線的字（設定才放各產線自己的值）
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const THIS_FILE = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = path.resolve(path.dirname(THIS_FILE), '..')

// 遊戲產線的 repo、看板 ID 前綴、批准者稱呼、平台名
const FORBIDDEN = ['game-table', 'PVT_', '大哥', 'Playgama']

function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : listFiles(full)
    return [full]
  })
}

export function findHardcoded(root, forbidden, { skip = [] } = {}) {
  const hits = []
  for (const file of listFiles(root)) {
    if (skip.includes(file)) continue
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
})
