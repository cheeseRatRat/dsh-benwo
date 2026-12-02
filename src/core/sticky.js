/**
 * 相关记忆的「粘性」（2026-12-03）。
 *
 * 为什么要有它：DSH 的运行时上下文**只在渲染文本变化时才追加一条**
 * （dsh-agent-loop RuntimeContextProjection.project，靠整段文本严格相等去重）。
 * 咱们的相关记忆原来是「每轮按当前问句重选」，于是同一段话聊十轮，就追加十条。
 *
 * 做法不是写压缩算法，而是让「同一话题的连续几轮」复用上一次的选择：
 * 问句足够像、库里没写新东西、并且没过太久——就沿用上一轮的那几条。
 * 一旦换了话题、写了新记忆、或隔了两小时，就重新选。
 *
 * 这个模块只算「该不该复用」，不碰文件、不碰记录本身。
 */

/** 中文按 2-gram 切；英文/数字按整词；单个汉字也算一个特征。 */
export function shapeOf(text = '') {
  const lowered = String(text || '').toLowerCase().replace(/\s+/g, ' ')
  const set = new Set()
  for (const run of lowered.match(/[\u4e00-\u9fff]+|[a-z0-9_]+/g) || []) {
    if (/[\u4e00-\u9fff]/.test(run)) {
      if (run.length === 1) set.add(run)
      for (let i = 0; i + 1 < run.length; i += 1) set.add(run.slice(i, i + 2))
    } else if (run.length > 1) {
      set.add(run)
    }
  }
  return [...set]
}

/** Jaccard：两边特征集的交集 / 并集。 */
export function similarity(a = [], b = []) {
  const left = new Set(a)
  const right = new Set(b)
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const item of left) if (right.has(item)) shared += 1
  return shared / (left.size + right.size - shared)
}

/** 两小时内没说话才复用；隔太久，话题多半已经换了。 */
export const STICKY_TTL_MS = 2 * 60 * 60 * 1000
/** 0.34 是「明显同一话题」的线：同一个短句、同一件事换个说法都能过。 */
export const STICKY_MIN_SIM = 0.34

/**
 * 该不该沿用上一轮那几条。
 *
 * @param prev - 上一轮存下的 { ids, shape, recordCount, at }
 * @param query - 这一轮的问句
 * @param recordCount - 当前长期库条数（写了新记忆就必须重选）
 * @param now - 当前毫秒时间
 */
export function canReuse(prev, { query = '', recordCount = 0, now = Date.now(), ttlMs = STICKY_TTL_MS, minSim = STICKY_MIN_SIM } = {}) {
  if (!prev || !Array.isArray(prev.ids) || prev.ids.length === 0) return false
  if (!String(query || '').trim()) return false
  if (Number(prev.recordCount) !== Number(recordCount)) return false
  if (!(Number(now) - Number(prev.at) <= ttlMs)) return false
  return similarity(prev.shape, shapeOf(query)) >= minSim
}

/**
 * 话题（2026-12-03，阿渝提的「抽屉」）。
 *
 * 不再问「这句话像不像上一句」，而是问「还是不是在聊同一个话题」：
 * 像，就继续沿用上一抽屉；不像，也要等至少几分钟再换——
 * 免得一句话换一次，注入跟着一句一变。
 */
export const TOPIC_MIN_GAP_MS = 5 * 60 * 1000
/**
 * 话题相似用「覆盖率」而不是 Jaccard（2026-12-03 实测）。
 *
 * 「记忆插件的注入太长了」和「注入还是很长，记忆插件那边」Jaccard 只有 0.27，
 * 人看着是同一件事，机器差点判成换话题。覆盖率（重合 / 较短那一边）是 0.44，稳。
 */
export const TOPIC_COVER = 0.4

/** 话题特征：丢掉单个字，剩下的双字词。 */
export function topicShape(text = '') {
  return shapeOf(text).filter((token) => token.length > 1)
}

/** 两句话是不是同一个话题：看短的那边被盖住多少。 */
export function sameTopic(a = [], b = []) {
  const left = new Set(a)
  const right = new Set(b)
  if (left.size === 0 || right.size === 0) return false
  let shared = 0
  for (const token of left) if (right.has(token)) shared += 1
  return shared / Math.min(left.size, right.size) >= TOPIC_COVER
}

/**
 * 这一轮该不该换抽屉。
 *
 * - 库里写了新东西 → 必须换（新记忆可能更该浮）
 * - 同一个话题 → 沿用，不管过多久（6 小时内）
 * - 换了话题，但离上次换不到 5 分钟 → 先稳着，别一句话一换
 * - 换了话题且过了冷却 → 换
 */
export function canReuseTopic(prev, { query = '', recordCount = 0, now = Date.now(), ttlMs = 6 * 60 * 60 * 1000, minGapMs = TOPIC_MIN_GAP_MS } = {}) {
  if (!prev || !Array.isArray(prev.ids) || prev.ids.length === 0) return false
  if (!String(query || '').trim()) return false
  if (Number(prev.recordCount) !== Number(recordCount)) return false
  const age = Number(now) - Number(prev.at)
  if (!(age <= ttlMs)) return false
  if (sameTopic(prev.topic, topicShape(query))) return true
  return age < minGapMs
}

/**
 * 是不是「接着上一句」的短追问（2026-12-03）。
 *
 * 病：阿渝问完「记忆插件怎么升级」，下一句「然后呢」——
 * 这句话本身没有任何线索，检索一片空白，抽屉也换不动。
 * 认出来就把上一句的话题词接上来一起搜。
 */
export function isFollowUp(text = '') {
  const s = String(text || '').trim()
  if (!s) return false
  if (/^(然后|接着|那|这|还有|所以|后来|继续|再说)/.test(s)) return true
  if (/(然后呢|接着说|继续说|还有呢|后来呢|怎么弄|怎么办|咋办)$/.test(s)) return true
  // 很短、又只有一个「呢/吗」的尾巴，也当追问
  return [...s].length <= 8 && /[呢吗]$/.test(s)
}
