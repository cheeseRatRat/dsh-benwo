import assert from 'node:assert/strict'
import { normalizeDriver, audienceAllows, CHANNELS } from '../src/core/drivers.js'

let passed = 0
let failed = 0
const check = (name, fn) => {
  try {
    fn()
    passed += 1
    console.log('ok  ' + name)
  } catch (error) {
    failed += 1
    console.log('FAIL ' + name + '\n     ' + error.message)
  }
}

check('缺省是桌面聊天：带相关记忆、能给主人看私密', () => {
  const d = normalizeDriver({})
  assert.equal(d.kind, 'chat')
  assert.equal(d.channel, 'desktop')
  assert.equal(d.audience, 'owner')
  assert.equal(d.includeRecall, true)
  assert.equal(d.includeSchedule, false)
  assert.equal(d.allowPrivate, true)
})

check('叫醒：没有问句，不带相关记忆，自己看', () => {
  const d = normalizeDriver({ wake: true })
  assert.equal(d.kind, 'wake')
  assert.equal(d.channel, 'wake')
  assert.equal(d.audience, 'self')
  assert.equal(d.includeRecall, false)
  assert.equal(d.includeSchedule, true)
  assert.equal(d.allowPrivate, true)
})

check('群聊：是聊天，但不给看私密', () => {
  const d = normalizeDriver({ channel: 'qq-group' })
  assert.equal(d.kind, 'chat')
  assert.equal(d.audience, 'group')
  assert.equal(d.includeRecall, true)
  assert.equal(d.allowPrivate, false)
})

check('来客私聊：audience=guest，也不给看私密', () => {
  const d = normalizeDriver({ channel: 'qq-dm' })
  assert.equal(d.audience, 'guest')
  assert.equal(d.allowPrivate, false)
})

check('诊断 / 面板：system，不召回', () => {
  const d = normalizeDriver({ driver: 'system' })
  assert.equal(d.kind, 'system')
  assert.equal(d.includeRecall, false)
})

check('字符串也能认：wake', () => {
  assert.equal(normalizeDriver('wake').kind, 'wake')
  assert.equal(normalizeDriver('chat').kind, 'chat')
})

check('认不出的通道回落到桌面，不抛错', () => {
  const d = normalizeDriver({ channel: '外星通道' })
  assert.equal(d.channel, 'desktop')
  assert.equal(d.audience, 'owner')
  assert.ok(CHANNELS.includes(d.channel))
})

check('场合门：主人什么都能看，群聊看不到私密', () => {
  const owner = normalizeDriver({})
  const group = normalizeDriver({ channel: 'qq-group' })
  const secret = { 名: '私密的一条', 私密: true }
  const normal = { 名: '普通的一条' }
  assert.equal(audienceAllows(secret, owner), true)
  assert.equal(audienceAllows(secret, group), false)
  assert.equal(audienceAllows(normal, group), true)
  assert.equal(audienceAllows(null, group), false)
})

console.log('\n驱动：' + passed + ' 通过 / ' + failed + ' 失败')
if (failed > 0) process.exit(1)
