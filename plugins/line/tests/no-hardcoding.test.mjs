// andon 是公開 repo：line plugin 不能帶任何特定產品線的字（設定才放各產線自己的值）
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const THIS_FILE = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = path.resolve(path.dirname(THIS_FILE), '..')

// 禁用字一律用 Unicode 跳脫寫（英文的只跳脫第一個字），這支測試檔本身才不會含這些字：
// 對整個 plugins/line 跑 grep 也是零筆
// 遊戲產線的 repo、看板 ID 前綴、批准者稱呼、平台名
const APPROVER = '\u5927\u54e5'
const FORBIDDEN = ['\u0067ame-table', '\u0050VT_', APPROVER, '\u0050laygama']
// 遊戲產線的階段名。製作、上架是一般用字：只在腳本目錄擋（AC 8 的範圍），其他 .mjs 只擋前三個
const GAME_STAGES = ['\u767c\u60f3', '\u7f8e\u8853', '\u53d6\u5f97\u6578\u64da\u6539\u7248']
const ALL_GAME_STAGES = [...GAME_STAGES, '\u88fd\u4f5c', '\u4e0a\u67b6']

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
  // 這支測試檔自己也在掃描範圍內：禁用字都用跳脫寫，掃得到就是有人寫了字面值
  it(`plugins/line 底下（含這支測試檔）找不到 ${FORBIDDEN.join('、')}`, () => {
    assert.deepEqual(findHardcoded(PLUGIN_ROOT, FORBIDDEN), [])
  })

  it(`.mjs 檔找不到遊戲的階段名 ${GAME_STAGES.join('、')}`, () => {
    assert.deepEqual(findHardcoded(PLUGIN_ROOT, GAME_STAGES, { only: (f) => f.endsWith('.mjs') }), [])
  })

  it(`腳本目錄找不到五個遊戲階段名 ${ALL_GAME_STAGES.join('、')}`, () => {
    assert.deepEqual(findHardcoded(path.join(PLUGIN_ROOT, 'scripts'), ALL_GAME_STAGES), [])
  })

  it('andon 根目錄的 README 找不到批准者的特定稱呼', () => {
    const readme = readFileSync(path.resolve(PLUGIN_ROOT, '../../README.md'), 'utf8')
    assert.ok(!readme.includes(APPROVER))
  })
})

// 反假綠燈：把禁用字種回暫存資料夾，檢查必須抓到；skip、only 也照預期作用
describe('findHardcoded 的自我測試', () => {
  function withPlanted(files, check) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'line-hardcoded-'))
    try {
      for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content)
      check(dir)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  it('每個禁用字種進檔案都抓得到（不分大小寫），並寫出檔名與行號', () => {
    for (const word of [...FORBIDDEN, ...ALL_GAME_STAGES]) {
      withPlanted({ 'a.mjs': `ok\nconst x = '${word.toUpperCase()}'\n` }, (dir) => {
        assert.deepEqual(findHardcoded(dir, [word]), [`a.mjs:2：${word}`])
      })
    }
  })

  it('乾淨的檔案沒有命中；skip 與 only 會排除檔案', () => {
    withPlanted({ 'clean.mjs': 'const stage = config.stages[0]\n', 'note.md': FORBIDDEN[0] }, (dir) => {
      assert.deepEqual(findHardcoded(dir, FORBIDDEN, { only: (f) => f.endsWith('.mjs') }), [])
      assert.deepEqual(findHardcoded(dir, FORBIDDEN, { skip: [path.join(dir, 'note.md')] }), [])
      assert.equal(findHardcoded(dir, FORBIDDEN).length, 1)
    })
  })
})
