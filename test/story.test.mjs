import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { initCore, layout } from '../src/core/store.js'
import {
  shouldShowLast,
  writeStory,
  readStoryDay,
  latestStory,
  searchStories,
  storyDays,
  storyFile,
  STORY_MIN,
  STORY_MAX,
} from '../src/core/story.js'
import { buildMemoryBlock, BUDGET_LAST } from '../src/core/inject.js'
import { shouldFold, noteInjected, afterFold, used, WATER_LEVEL } from '../src/core/water.js'
import { readMood, writeMood, moodLine, MOODS } from '../src/core/mood.js'
import { deriveTitle, TITLE_MAX } from '../src/core/diary.js'
import { recall } from '../src/core/recall.js'
import { readNotes, addNote, clearNotes, notesLine, NOTE_MAX } from '../src/core/notes.js'
import { pickSudden, suddenLine, readSudden, writeSudden } from '../src/core/sudden.js'

let passed = 0
let failed = 0
const check = async (name, fn) => {
  try {
    await fn()
    passed += 1
    console.log('ok  ' + name)
  } catch (error) {
    failed += 1
    console.log('FAIL ' + name + '\n     ' + error.message)
  }
}

const root = path.join(os.tmpdir(), 'benwo-story-' + process.pid + '-' + Date.now())
await fs.mkdir(root, { recursive: true })
const L = await initCore(root)

const long = (n) => '我'.repeat(n)

await check('太短不收：经历不是流水', async () => {
  const out = await writeStory(L, long(STORY_MIN - 1))
  assert.equal(out.ok, false)
  assert.match(out.reason, /太短/)
})

await check('太长不收：一段最多 800 字', async () => {
  const out = await writeStory(L, long(STORY_MAX + 1))
  assert.equal(out.ok, false)
  assert.match(out.reason, /太长/)
})

await check('写一段：落成 记忆/经历/日期.md，带时分小节', async () => {
  const out = await writeStory(L, long(200), { now: new Date('2026-12-03T01:20:00+08:00') })
  assert.equal(out.ok, true, out.reason)
  assert.equal(out.day, '2026-12-03')
  assert.equal(out.hhmm, '01:20')
  const raw = await fs.readFile(storyFile(L, '2026-12-03'), 'utf8')
  assert.match(raw, /^# 2026-12-03/)
  assert.match(raw, /## 01:20/)
  const sections = await readStoryDay(L, '2026-12-03')
  assert.equal(sections.length, 1)
  assert.equal(sections[0].text, long(200))
})

await check('同一天再写：追加，不覆盖', async () => {
  await writeStory(L, '我在凌晨改完了注入，屋子里只有屏幕的光。'.padEnd(120, '嗯'), {
    now: new Date('2026-12-03T02:30:00+08:00'),
  })
  const sections = await readStoryDay(L, '2026-12-03')
  assert.equal(sections.length, 2, '应该是两段：' + sections.length)
  assert.equal(sections[1].hhmm, '02:30')
})

await check('最近一段：取得到、带日期和时刻', async () => {
  const latest = await latestStory(L)
  assert.ok(latest, '没有取到经历')
  assert.equal(latest.day, '2026-12-03')
  assert.equal(latest.hhmm, '02:30')
})

await check('替换【上次】：经历进注入，且截在预算里', async () => {
  const latest = await latestStory(L)
  const block = buildMemoryBlock({
    now: new Date('2026-12-03T03:00:00+08:00'),
    last: { day: latest.day, text: latest.text },
  })
  assert.ok(block.text.includes('【上次】'), block.text)
  assert.ok(block.text.includes(latest.text.slice(0, 20)), '经历开头没进【上次】')
  const line = block.text.split('\n').find((l) => l.startsWith('· '))
  assert.ok([...line].length <= BUDGET_LAST, `【上次】超预算：${[...line].length} > ${BUDGET_LAST}`)
})

await check('按字面找：找得到那一段', async () => {
  const hits = await searchStories(L, '注入 改完 凌晨')
  assert.ok(hits.length > 0, '没找到任何经历')
  assert.ok(hits[0].text.includes('注入'), '命中的不是那一段：' + hits[0].text.slice(0, 30))
})

await check('找不相关的：就空着，不硬凑', async () => {
  const hits = await searchStories(L, '量子 纠缠 拓扑')
  assert.equal(hits.length, 0)
})

await check('日子列表从新到旧', async () => {
  await writeStory(L, long(100), { now: new Date('2026-12-01T12:00:00+08:00'), day: '2026-12-01' })
  const days = await storyDays(L)
  assert.deepEqual(days.slice(0, 2), ['2026-12-03', '2026-12-01'])
})

await check('坏文件不炸：读出来是空', async () => {
  await fs.writeFile(path.join(L.story, '2026-11-30.md'), '\u0000乱码不是格式', 'utf8')
  const sections = await readStoryDay(L, '2026-11-30')
  assert.deepEqual(sections, [])
})

await check('核里有经历目录（initCore 就建好）', async () => {
  const stat = await fs.stat(layout(root).story)
  assert.equal(stat.isDirectory(), true)
})

await check('水位：文本没变就不计数（和宿主去重口径一致）', () => {
  const first = noteInjected({}, { text: '今天 2026-12-03\n【今天记录】…', last: '' })
  assert.ok(first.chars > 0)
  const again = noteInjected(first, { text: '今天 2026-12-03\n【今天记录】…', last: first.last })
  assert.equal(again.chars, first.chars)
})

await check('水位：变了才加、到线才提醒', () => {
  let state = { chars: 0, last: '' }
  for (let i = 0; i < 3; i += 1) state = noteInjected(state, { text: '块'.repeat(999) + i, last: state.last })
  assert.equal(used(state), 3000)
  assert.equal(shouldFold(state, { level: 9000 }), false)
  state = noteInjected(state, { text: '块'.repeat(7000), last: state.last })
  assert.equal(shouldFold(state, { level: 9000 }), true)
  assert.equal(WATER_LEVEL, 9000)
})

await check('水位：折完清零，但记住折的是哪一天', () => {
  const next = afterFold({ chars: 12000, last: 'x' }, '2026-12-03')
  assert.equal(next.chars, 0)
  assert.equal(next.last, 'x')
  assert.equal(next.foldedDay, '2026-12-03')
  assert.equal(shouldFold(next), false)
})

await check('常驻瘦身：开场放【上次】，之后只留在盘上', () => {
  const story = '凌晨改完了注入，又把抽屉修好了，四十四份测试全绿。'
  assert.equal(shouldShowLast(story, ''), true, '没有问句时该放')
  assert.equal(shouldShowLast(story, '注入那边现在怎么样', { firstTurn: true }), true, '窗口第一句该放')
  assert.equal(shouldShowLast(story, '注入那边现在怎么样', { firstTurn: false }), false, '之后不占地方')
  assert.equal(shouldShowLast('', '随便问问', { firstTurn: true }), false)
})

await fs.rm(root, { recursive: true, force: true })

await check('心情：记一次、读得到、没变不重复写', async () => {
  const out = await writeMood(L, { mood: '黏人', intensity: 0.8, why: '主人说最喜欢咱', at: new Date('2026-12-03T01:40:00+08:00') })
  assert.equal(out.ok, true, out.reason)
  const now = await readMood(L)
  assert.equal(now.now.mood, '黏人')
  assert.equal(now.now.why, '主人说最喜欢咱')
  const again = await writeMood(L, { mood: '黏人', intensity: 0.8, why: '又说了一次' })
  assert.equal(again.unchanged, true)
})

await check('心情：只进【状态】，而且平静时不占字', async () => {
  // 心情会按时间变淡，测试要固定「当时」那一刻，不然过几天就自己淡没了
  const line = moodLine(await readMood(L), new Date('2026-12-03T02:00:00+08:00'))
  assert.ok(line.includes('黏人'), line)
  const calm = moodLine({ now: { mood: '平静', intensity: 0.3, why: '' } })
  assert.equal(calm, '')
})

await check('心情：乱写的值不收', async () => {
  const out = await writeMood(L, { mood: '想吃鱼' })
  assert.equal(out.ok, false)
  assert.match(out.reason, new RegExp(MOODS[0]))
})


await check('心情会自己变淡：久了就不挂着', () => {
  const base = { now: { mood: '黏人', intensity: 0.8, since: '2026-12-03T00:00:00Z' } }
  assert.ok(moodLine(base, new Date('2026-12-03T01:00:00Z')).includes('很黏人'))
  assert.ok(moodLine(base, new Date('2026-12-03T18:00:00Z')).includes('稍微'))
  assert.equal(moodLine(base, new Date('2026-12-05T00:00:00Z')), '')
})


await check('最近在想的事：最多三条，新的挤旧的', async () => {
  await clearNotes(L)
  for (const text of ['把四个工具搬完', 'QQ 怎么接', '心情要自动一点', '第四件']) {
    const out = await addNote(L, text)
    assert.equal(out.ok, true, out.reason)
  }
  const notes = await readNotes(L)
  assert.equal(notes.length, NOTE_MAX)
  assert.ok(!notes.includes('把四个工具搬完'), '最旧的该被挤掉：' + notes.join(' / '))
  assert.ok(notesLine(notes).startsWith('最近在想：'))
})

await check('忽然想起：挑低强度、高重要度的，不重复上一条', () => {
  const records = [
    { id: 'a', 名: '很重要的旧事', 重要度: 5, 强度: 30, 状态: '', 首次: '2026-10-20' },
    { id: 'b', 名: '常驻的新事', 重要度: 5, 强度: 90, 状态: '', 首次: '2026-12-01' },
    { id: 'c', 名: '被取代的', 重要度: 5, 强度: 20, 状态: '被取代', 首次: '2026-10-01' },
  ]
  const hit = pickSudden(records, { rng: () => 0 })
  assert.equal(hit.id, 'a')
  assert.equal(pickSudden(records, { excludeId: 'a', rng: () => 0 }), null)
  assert.ok(suddenLine(hit, () => '').includes('忽然想起'))
})

await check('忽然想起：一天只记一条，读得回来', async () => {
  await writeSudden(L, { day: '2026-12-03', id: 'a' })
  const back = await readSudden(L)
  assert.equal(back.day, '2026-12-03')
  assert.equal(back.id, 'a')
})


await check('日记标题：从正文头一句截，不写日期', () => {
  assert.equal(deriveTitle('凌晨把注入改完了，测试全绿。后面还有一堆事。'), '凌晨把注入改完了，测试全绿')
  assert.equal(deriveTitle('- **把工具搬完**，然后打包'), '把工具搬完，然后打包')
  assert.equal(deriveTitle(''), '')
  assert.ok([...deriveTitle('很长'.repeat(50))].length <= TITLE_MAX)
})


await check('情绪索引：同心情的更容易被想起来', () => {
  const mem = (id, name, mood) => ({
    id, '名': name, '类型': '事件', '强度': 40, '重要度': 3, '状态': '', '情绪': mood, '首次': '2026-11-01',
    body: '测试用的一条。\n\n为什么值得记：测试。',
  })
  const hits = recall({
    records: [mem('a', '测试一', '安心'), mem('b', '测试二', '烦躁')],
    query: '测试',
    now: new Date('2026-12-03T02:00:00+08:00'),
    limit: 2,
    mood: '安心',
  })
  assert.equal(hits[0].record.id, 'a', hits.map((h) => h.record.id).join(','))
})

console.log(`\n经历层：${passed} 通过 / ${failed} 失败`)
if (failed > 0) process.exit(1)
