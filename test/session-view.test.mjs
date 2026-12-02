/**
 * 每个会话各一份注入（2026-11-23）。
 *
 * 踩过的坑：personaCache / memoryCache / L 是整条插件一份的全局量。
 * 两个窗口一起开（一个蓝曦、一个千奈），谁后跑完 pre-step 谁赢——
 * 千奈那个会话拿到的人格段是蓝曦的，记忆段却是千奈自己的空核。
 * 翻会话原文才看清：两段各自取了一次「最后写入」。
 *
 * index.js 是插件本体，起不来单元测试，所以这里锁住「接线」：
 * 三段的 text 必须把 context 传下去、pre-step 必须落按会话的快照、
 * 轮次必须按会话记、工具入口必须把全局那份核拨回自己的。
 * 谁把这些顺手改回全局版，这个测试就红。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

let passed = 0
let failed = 0
const check = (name, fn) => {
  try {
    fn()
    passed += 1
  } catch (error) {
    failed += 1
    console.error('FAIL', name, '—', error.message)
  }
}

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..')
const src = fs.readFileSync(path.join(repo, 'index.js'), 'utf8')

check('三段注入都把 context 传下去', () => {
  for (const key of ['persona', 'memory', 'workshop']) {
    assert.ok(
      src.includes(`text: (context) => SHARED.${key}(context)`),
      `SHARED.${key} 没接 context——又回到整条插件一份了`,
    )
  }
})

check('共享槽不再用「只看全局」的旧形态', () => {
  for (const key of ['persona', 'memory', 'workshop']) {
    assert.ok(
      !new RegExp(`SHARED\\.${key} = \\(\\) =>`).test(src),
      `SHARED.${key} 又变成无参函数了，跨窗口会串味`,
    )
  }
})

check('pre-step 跑完给这个会话存一份快照', () => {
  assert.ok(src.includes('agentSnap.set('), '找不到按会话存的快照')
  assert.ok(/agentSnap\.set\([\s\S]{0,400}?root:\s*L\.root/.test(src), '快照里没带核路径，工具就没法拨回去')
})

check('轮次按会话记，不共用一个 lastTurn', () => {
  assert.ok(src.includes('lastTurnByAgent'), '轮次又变成全局的了：两个窗口都从 turn 1 数会互相跳过')
  assert.ok(!/let lastTurn = -1/.test(src), '旧的全局 lastTurn 还在')
})

check('pre-step 在全局账上串行', () => {
  assert.ok(src.includes('preStepChain'), '没有串行闸，两个会话会互相换掉 L')
})

check('工具绑在自己的核上跑，不靠改全局变量', () => {
  assert.ok(src.includes('agentViewOf(exec)'), '工具没接按会话取核，会写进别人的核')
  assert.ok(
    /viewStore\.run\(own\.view, body\)/.test(src),
    '工具没在异步上下文里跑——两个窗口同时调工具时会互相换掉核',
  )
  assert.ok(src.includes('new AsyncLocalStorage()'), '没有异步上下文存储，工具跑到一半会被换核')
})

check('「当前核」是只读代理，没人能半路改掉它', () => {
  assert.ok(/const L = new Proxy\(/.test(src), 'L 又不是代理了：工具跑到一半会被换掉')
  assert.ok(!/^\s*L = layout\(/m.test(src), '还有地方直接给 L 赋值')
})

check('没有 agent 时才回落全局', () => {
  assert.ok(/if \(agent\) return agentSnap\.get\(agent\) \|\| EMPTY_SNAP/.test(src), '回落分支不见了')
})

console.log(`每个会话各一份注入 ${passed} 通过 / ${failed} 失败`)
if (failed > 0) process.exit(1)
