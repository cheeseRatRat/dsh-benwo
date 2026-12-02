/**
 * 心情（2026-12-03）。
 *
 * 为什么放核里：心情得跨窗口、跨入口（桌面 / QQ / 叫醒）都是同一个人；
 * 而且它会影响「记什么、想起什么」，属于记忆的一部分，不是插件的装饰。
 *
 * 为什么放 状态/ 而不是人格段：人格段走 system、字节冻结，动一个字整段缓存作废。
 * 心情会变，只能待在运行期的【状态】里——那里本来就是每轮可变的。
 */
import fs from 'node:fs/promises'
import path from 'node:path'

export const MOODS = ['平静', '高兴', '黏人', '低落', '烦躁', '犯困', '害羞', '安心']
const RECENT_MAX = 20

/** 读心情；没有文件就当「平静」，不造文件。 */
export async function readMood(L) {
  const raw = await fs.readFile(L.mood, 'utf8').catch(() => '')
  if (!raw.trim()) return { now: null, recent: [] }
  try {
    const data = JSON.parse(raw.replace(/^\uFEFF/, ''))
    return {
      now: data && data.now && MOODS.includes(data.now.mood) ? data.now : null,
      recent: Array.isArray(data.recent) ? data.recent.slice(-RECENT_MAX) : [],
    }
  } catch {
    return { now: null, recent: [] }
  }
}

/**
 * 记一次心情。只有真变了才写盘——不然每轮都在写文件。
 * @returns {{ok:boolean, mood?:object, reason?:string}}
 */
export async function writeMood(L, { mood, intensity = 0.6, why = '', at = new Date() } = {}) {
  const name = String(mood || '').trim()
  if (!MOODS.includes(name)) return { ok: false, reason: `心情只能是：${MOODS.join(' / ')}` }
  const current = await readMood(L)
  const entry = {
    mood: name,
    intensity: Math.max(0, Math.min(1, Number(intensity) || 0.6)),
    since: new Date(at).toISOString(),
    why: String(why || '').trim().slice(0, 60),
  }
  const same = current.now && current.now.mood === entry.mood && Math.abs((current.now.intensity || 0) - entry.intensity) < 0.15
  if (same) return { ok: true, mood: current.now, unchanged: true }
  const next = { version: 1, now: entry, recent: current.recent.concat(entry).slice(-RECENT_MAX) }
  await fs.mkdir(path.dirname(L.mood), { recursive: true })
  await fs.writeFile(L.mood, JSON.stringify(next, null, 2) + '\n', 'utf8')
  return { ok: true, mood: entry }
}

/**
 * 注入里的那一行。很短——它进的是每轮的【状态】。
 *
 * 2026-12-03：心情会自己变淡。不是改文件，是按「从什么时候起」算的：
 * 每过 6 小时，强度乘 0.75；淡到 0.25 以下就不写了（跟没情绪一样），
 * 这样长对话、QQ 连着聊的时候，不会几小时前的一句「黏人」一直挂着。
 */
export function moodLine(mood, now = new Date()) {
  const current = mood && mood.now
  if (!current) return ''
  const since = Date.parse(current.since || '')
  const hours = Number.isFinite(since) ? Math.max(0, (new Date(now).getTime() - since) / 3600000) : 0
  const effective = (Number(current.intensity) || 0) * 0.75 ** (hours / 6)
  if (current.mood === '平静' && effective < 0.5) return ''
  if (effective < 0.25) return ''
  const strength = effective >= 0.75 ? '很' : effective >= 0.45 ? '有点' : '稍微'
  const why = current.why ? `，因为${current.why}` : ''
  return `现在心情：${strength}${current.mood}${why}`
}
