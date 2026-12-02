/**
 * 经历层（0.4）：第一人称的过往。
 *
 * 和「日记」的区别：日记不进检索；经历进检索，是共同过往的一部分。
 * 和「认识/经历」的区别：那是按月机械生成的索引；这里是叙事。
 *
 * 文件：`记忆/经历/YYYY-MM-DD.md`，一天最多 1~2 段。
 * 格式：
 *   # 2026-12-03
 *
 *   ## 01:20
 *
 *   第一人称的一段话……
 *
 * 规矩（写进代码，不靠自觉）：
 *   - 一段 80~800 字，太短是流水，太长是小说；
 *   - 第一人称「我」；主人写「阿渝」；不许一段里两个「她」；
 *   - 只追加，不改写历史。
 */
import fs from 'node:fs/promises'
import path from 'node:path'

export const STORY_MIN = 80
export const STORY_MAX = 800
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

/** 本地日期（不用 toISOString：那是 UTC，晚上会差一天）。 */
export function localDay(now = new Date()) {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function storyFile(L, day) {
  return path.join(L.story, day + '.md')
}

/**
 * 写一段经历。
 * @returns { ok, file, day, hhmm } 或 { ok:false, reason }
 */
export async function writeStory(L, text, { now = new Date(), day = '' } = {}) {
  const body = String(text || '').trim()
  if (!body) return { ok: false, reason: '没写东西。' }
  const length = [...body].length
  if (length < STORY_MIN) return { ok: false, reason: `太短了（${length} 字）。经历是叙事，至少 ${STORY_MIN} 字。` }
  if (length > STORY_MAX) return { ok: false, reason: `太长了（${length} 字）。一段最多 ${STORY_MAX} 字。` }
  const d = day && DAY_RE.test(day) ? day : localDay(now)
  const at = new Date(now)
  const hhmm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
  const file = storyFile(L, d)
  const chunk = `## ${hhmm}\n\n${body}\n`
  const exists = await fs.access(file).then(() => true).catch(() => false)
  await fs.mkdir(L.story, { recursive: true })
  if (exists) await fs.appendFile(file, '\n' + chunk, 'utf8')
  else await fs.writeFile(file, `# ${d}\n\n${chunk}`, 'utf8')
  return { ok: true, file, day: d, hhmm }
}

/** 把一天的文件拆成若干段。坏文件返回空数组，不抛。 */
export async function readStoryDay(L, day) {
  const raw = await fs.readFile(storyFile(L, day), 'utf8').catch(() => '')
  if (!raw) return []
  const sections = []
  let current = null
  for (const line of raw.split(/\r?\n/)) {
    const head = line.match(/^##\s+(\d{1,2}:\d{2})\s*$/)
    if (head) {
      if (current) sections.push(current)
      current = { day, hhmm: head[1], text: '' }
      continue
    }
    if (!current) continue
    if (/^#\s/.test(line)) continue
    current.text += (current.text ? '\n' : '') + line
  }
  if (current) sections.push(current)
  return sections.map((section) => ({ ...section, text: section.text.trim() })).filter((section) => section.text)
}

/** 所有有经历的日子，从新到旧。 */
export async function storyDays(L) {
  const names = await fs.readdir(L.story).catch(() => [])
  return names
    .filter((name) => DAY_RE.test(name.replace(/\.md$/, '')))
    .map((name) => name.replace(/\.md$/, ''))
    .sort()
    .reverse()
}

/**
 * 最近一段经历（给【上次】用）。
 * @param today - 超过这一天的先不看（默认不限）
 */
export async function latestStory(L, { until = '' } = {}) {
  for (const day of await storyDays(L)) {
    if (until && day > until) continue
    const sections = await readStoryDay(L, day)
    if (sections.length) return sections[sections.length - 1]
  }
  return null
}

/**
 * 【上次】要不要放出来（2026-12-03，常驻瘦身）。
 *
 * 桌上只留「我是谁 / 你是谁 / 到哪了 / 今天几条」。
 * 上次那一段属于抽屉：**开场（这个窗口第一句）放一次**，之后想翻用 benwo_recall。
 * 不按话题相似度硬凑——那会把一段 200 字的老故事塞进每一轮。
 */
export function shouldShowLast(text, query, { firstTurn = false } = {}) {
  const body = String(text || '').trim()
  if (!body) return false
  if (!String(query || '').trim()) return true
  return firstTurn === true
}
export async function searchStories(L, query, { limit = 3 } = {}) {
  const text = String(query || '').toLowerCase().trim()
  if (!text) return []
  const grams = new Set()
  for (const run of text.match(/[\u4e00-\u9fff]+|[a-z0-9_]+/g) || []) {
    if (/[\u4e00-\u9fff]/.test(run)) {
      for (let i = 0; i + 1 < run.length; i += 1) grams.add(run.slice(i, i + 2))
      if (run.length === 1) grams.add(run)
    } else if (run.length > 1) grams.add(run)
  }
  const hits = []
  for (const day of await storyDays(L)) {
    for (const section of await readStoryDay(L, day)) {
      const lower = section.text.toLowerCase()
      let score = 0
      for (const gram of grams) if (lower.includes(gram)) score += 1
      if (score > 0) hits.push({ ...section, score })
    }
  }
  hits.sort((a, b) => b.score - a.score || (a.day < b.day ? 1 : -1))
  return hits.slice(0, Math.max(1, Number(limit) || 3))
}
