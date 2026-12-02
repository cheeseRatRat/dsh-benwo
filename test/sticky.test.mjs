import assert from 'node:assert/strict'
import {
  canReuse,
  canReuseTopic,
  isFollowUp,
  shapeOf,
  similarity,
  sameTopic,
  topicShape,
  STICKY_TTL_MS,
  TOPIC_MIN_GAP_MS,
  TOPIC_COVER,
} from '../src/core/sticky.js'

let failed = 0
const check = async (name, fn) => {
  try {
    await fn()
    console.log('ok  ' + name)
  } catch (error) {
    failed += 1
    console.log('FAIL ' + name + '\n     ' + (error && error.message ? error.message : error))
  }
}

const now = Date.UTC(2026, 11, 3, 0, 0, 0)

await check('同一个话题的两句话，相似度过线', () => {
  const a = shapeOf('接着改记忆插件，注入太长了')
  const b = shapeOf('记忆插件的注入还是太长，接着改')
  assert.ok(similarity(a, b) >= 0.34, '相似度 ' + similarity(a, b))
})

await check('换了话题，相似度不过线', () => {
  const a = shapeOf('接着改记忆插件，注入太长了')
  const b = shapeOf('明天画一张海边的图，蓝色调')
  assert.ok(similarity(a, b) < 0.34, '相似度 ' + similarity(a, b))
})

await check('同一话题、库里没变：可以复用', () => {
  const prev = { ids: ['a', 'b'], shape: shapeOf('接着改记忆插件'), recordCount: 10, at: now, weak: false }
  assert.equal(canReuse(prev, { query: '记忆插件接着改', recordCount: 10, now: now + 60000 }), true)
})

await check('写了新记忆（条数变了）：必须重选', () => {
  const prev = { ids: ['a'], shape: shapeOf('接着改记忆插件'), recordCount: 10, at: now }
  assert.equal(canReuse(prev, { query: '接着改记忆插件', recordCount: 11, now: now + 60000 }), false)
})

await check('隔了两小时以上：必须重选', () => {
  const prev = { ids: ['a'], shape: shapeOf('接着改记忆插件'), recordCount: 10, at: now }
  assert.equal(canReuse(prev, { query: '接着改记忆插件', recordCount: 10, now: now + STICKY_TTL_MS + 1 }), false)
})

await check('没有问句 / 没有上一轮：不复用', () => {
  assert.equal(canReuse(null, { query: '随便', recordCount: 1, now }), false)
  const prev = { ids: ['a'], shape: shapeOf('x'), recordCount: 1, at: now }
  assert.equal(canReuse(prev, { query: '   ', recordCount: 1, now }), false)
})

await check('空 id 列表不复用', () => {
  const prev = { ids: [], shape: shapeOf('接着改记忆插件'), recordCount: 1, at: now }
  assert.equal(canReuse(prev, { query: '接着改记忆插件', recordCount: 1, now }), false)
})

await check('话题：同一件事换种说法，认得出是同一个话题', () => {
  const a = topicShape('记忆插件的注入太长了')
  const b = topicShape('注入还是很长，记忆插件那边')
  assert.equal(sameTopic(a, b), true)
  assert.ok(TOPIC_COVER > 0)
})

await check('话题：两件不相干的事，不当成同一个话题', () => {
  assert.equal(sameTopic(topicShape('记忆插件注入'), topicShape('明晚画海边蓝调')), false)
})

await check('抽屉：同一话题过了三小时也沿用', () => {
  const prev = { ids: ['a'], topic: topicShape('记忆插件注入'), recordCount: 10, at: now }
  assert.equal(canReuseTopic(prev, { query: '记忆插件注入还是太长', recordCount: 10, now: now + 3 * 3600 * 1000 }), true)
})

await check('抽屉：刚换话题不到五分钟，先稳着不换', () => {
  const prev = { ids: ['a'], topic: topicShape('记忆插件注入'), recordCount: 10, at: now }
  assert.equal(canReuseTopic(prev, { query: '明晚画海边蓝调', recordCount: 10, now: now + 60 * 1000 }), true)
})

await check('抽屉：换了话题、也过了冷却，就该换', () => {
  const prev = { ids: ['a'], topic: topicShape('记忆插件注入'), recordCount: 10, at: now }
  assert.equal(canReuseTopic(prev, { query: '明晚画海边蓝调', recordCount: 10, now: now + TOPIC_MIN_GAP_MS + 1 }), false)
})

await check('抽屉：写了新记忆必须换', () => {
  const prev = { ids: ['a'], topic: topicShape('记忆插件注入'), recordCount: 10, at: now }
  assert.equal(canReuseTopic(prev, { query: '记忆插件注入', recordCount: 11, now: now + 1000 }), false)
})

await check('追问：认得出「然后呢」这种短追问', () => {
  assert.equal(isFollowUp('然后呢'), true)
  assert.equal(isFollowUp('接着改'), true)
  assert.equal(isFollowUp('怎么办'), true)
  assert.equal(isFollowUp('那这个呢'), true)
  assert.equal(isFollowUp('深渊怎么打'), false)
  assert.equal(isFollowUp('好'), false)
})

if (failed > 0) {
  console.log('\n' + failed + ' 条没过')
  process.exit(1)
}
console.log('\n全过')
