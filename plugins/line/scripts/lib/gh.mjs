// 外部指令只有 gh 與 git，都從這裡出去；測試換成假的
import { execFileSync } from 'node:child_process'

export function run(cmd, args, { cwd, input } = {}) {
  return execFileSync(cmd, args, { cwd, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
}

export async function ghGraphql(query, variables) {
  const out = run('gh', ['api', 'graphql', '--input', '-'], { input: JSON.stringify({ query, variables }) })
  const body = JSON.parse(out)
  if (body.errors?.length) throw new Error(body.errors.map((e) => e.message).join('; '))
  return body.data
}
