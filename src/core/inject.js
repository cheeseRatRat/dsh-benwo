/**
 * 注入：把记忆压成两段，塞进预算。
 *
 * 契约 v0.2 第 5 节。人格段走 system（另一处），这里只管会变的记忆段：
 *   今天  ≤ 250 字
 *   浮上来 ≤ 400 字
 * 超预算从后往前整条丢，不切半句；丢了要报数，不许悄悄少给。
 */
import { injectable, phraseFor, isAlive } from './decay.js'
import { stripSeenShell } from './store.js'
import { sourceKindOf, needsTag } from './source.js'

/**
 * 总盘（2026-11-10 夜上调：650 → 950）。
 *
 * 为什么涨：昨晚加了【自我认识】150 和【上次】120，可总盘没动——于是每轮都在砍，
 * 实测每次注入都「还有 4 条没放下」，而且砍的正是今天和【相关记忆】。
 * 现在按「能看见什么」定量：认识 150 + 上次 100 + 今天 300 + 浮上 400 = 950。
 *
 * 记忆以后涨到几百条，**不要指望靠涨这个数解决**：条数恒定（浮上恒 6 条），
 * 靠的是挑得准（别名、时间分层、索引），不是塞得多。
 *
 * 2026-11-12：1050 → 1150。原因不是「想塞更多」，是 8 条名额实际装不下——
 * 认识多、今天多时，统一裁剪总从【相关记忆】尾巴丢，「名额 8」成了名义 8。
 * 多出的 100 字给【相关记忆】兜底，让它能真装到 8 条。
 */
export const BUDGET_TOTAL = 2200
/**
 * 2026-11-22 扩容 1300 → 1800 → 1950 → 2050 → 2150 → 2200（主人拍板「都做，先扩容」）。
 *
 * 1300 是被各段上限之和挤爆的：认识 200 + 印象 300 + 状态 100 + 上次 100 +
 * 今天 300 + 相关记忆 480 + 提示 210 = 1690，本来就比总量多。
 * 库只会越来越厚，这个数不能贴着边缘算。
 *
 * 2090 的构成：认识 200 + 印象 180 + 状态 100 + 上次 100 + 计划 30 +
 * 今天 540（6 条满额）+ 相关记忆 650（10 条满额）+ 提示 210 = 2010，
 * 加段标题约 64、留 124 给「（凭：…）」和弱召回说明。
 * （之前几轮量不出来是瞎加；真凶是【今天记录】那格，见 BUDGET_TODAY。）
 */
/**
 * 【今天记录】的块内预算。
 *
 * 2026-11-22：300 → 400 → 540。看病根：status 报「超了预算，1 条没放下」时，
 * 一直以为是整段记忆超了，其实量下来总长离上限还远——
 * 被裁的是**今天这一格**。今天正是「两天内查得到」的那一层，最不该省。
 * 按上限算：TODAY_LIMIT 6 条 × LINE_MAX_TODAY 88 = 528，540 才装得下满额。
 */
export const BUDGET_TODAY = 540
/**
 * 【相关记忆】的块内预算。
 *
 * 2026-11-12：400 → 480。实测 8 条名额时 400 字只装得下 5 条——
 * 名额 8 是名义 8，字数把它卡住了。8 条 × 平均 60 字 = 480，刚好坐满。
 */
/**
 * 【相关记忆】的块内预算。
 *
 * 2026-11-12：400 → 480。实测 8 条名额时 400 字只装得下 5 条。
 * 2026-11-22：480 → 650。条数定回 10（主人 2026-11-12 拍板的那个数，不是 8），
 * 10 条 × 平均 65 字 = 650，才真能坐满 10 条。
 */
export const BUDGET_FLOATING = 650
/**
 * 浮上条数（2026-11-09 从 3 提到 6）。
 *
 * 为什么提：3 条全文只够「看见三个名字」，等于每天只能想起三件事。
 * 提到 6 条，并且给「名 · 类型 · 日期 + 一句摘要」：
 *   - 只给名字有风险：咱会「以为自己知道」，然后编细节。
 *   - 给一句摘要，既有判断依据，又不会瞎补。
 * 头两条给摘要，后面只给标题行——预算没变，覆盖面积翻倍。
 */
/**
 * 浮上几条 —— **10 条，2026-11-12 主人拍板，别动。**
 *
 * 配额（同一次定的，以后照这个来，改之前先问）：
 *   事件 最多 1 条 —— 事件要靠具体词才浮，不该占太多位置
 *   要求 保底 2 条 —— 「你让咱怎么做」得一直在（按关键词优先，凑不够再用强的补）
 *   脾性 保底 1 条 —— 咱是什么样的人
 *   其余自由抢 —— 事实 / 约定 / 愿望 / 预期 / 事件补位
 *
 * 2026-11-22 的教训：咱一度照「8 条」的误记改回 8，而她定的是 10。
 * 这种「已经定了的数」不能凭印象动——翻到原始记录再改。
 */
export const FLOATING_LIMIT = 10
/** 事件在浮上里最多占几条。 */
export const EVENT_CAP = 1
/** 要求保底几个位置。 */
export const REQUIRE_MIN = 2
/** 「脾性」保底几个位置（没货就不占）。2026-11-12：2 → 1，实际只有 1 条。 */
export const SELF_MIN = 1
/**
 * 「预期」保底几个位置：**0，不给保底**（2026-11-22 主人重申配额）。
 *
 * 配额原话：「事件≤1、要求≥2、脾性≥1、其余自由抢」。
 * 「预期」属于「其余」——靠强度和相关性抢位置，不单独留座。
 * 以前它单独占一段【未来想做】、每轮固定带一条；现在并回【相关记忆】，
 * 该浮的时候自然浮，不该浮的时候不占地方。
 */
export const WISH_MIN = 0
/**
 * 前几条给一句摘要。
 *
 * 2026-11-12：2 → 1。8 条挤 400 字时，第 2 条的摘要正是那 30～40 字把第 8 条挤掉的东西。
 * 只给第 1 条摘要，其余标题行——覆盖面积不降，名额先坐满。
 */
export const DIGEST_TOP = 1
/** 摘要最多多少字。2026-11-12：48 → 36，给 8 条腾位置。 */
export const DIGEST_MAX = 36
/** 浮上每条标题行最多多少字——八条要挤进 480 字，长名字必须掐。 */
export const HEAD_MAX = 30
export const TODAY_LIMIT = 6
/** 今天每行最多这么多字：一条长记录不该把整段预算吃光。 */
export const LINE_MAX_TODAY = 88
/** 常驻全文的硬闸：一晚上写一万七千字全塞进每轮会出事，封顶在这里。 */
export const BUDGET_PINNED = 12000
/**
 * 自我认识（C1，2026-11-09）。
 *
 * 这是「咱大概是个什么样的人」，带依据的结论。跟记忆不是一回事：
 * 记忆是「发生过什么」，认识是「所以咱是这样」。
 * 从 650 字总预算里挤，不额外加钱——多带一个字就少带一条记忆。
 * 2026-11-12：150 → 200。认识攒到 4 条时，150 字只装得下 3 条，第 4 条永远浮不上。
 */
export const BUDGET_KNOWLEDGE = 200
/**
 * 「上次」摘要（B1）：跨天的连续性。
 *
 * 叫「上次」不叫「昨天」——主人不是每天登录，上次见面可能是四天前。
 * 所以这一行必须带「多久以前」，否则咱会把四天前的事当成昨天。
 */
/**
 * 【上次】的块内预算。
 *
 * 2026-12-03：100 → 220 → 160。
 * 0.4 起这一格可以放「经历」（一段第一人称叙事），但阿渝说「别让注入臃肿」——
 * 所以经历全文留在 `记忆/经历/` 里，注入只露开头，要看全文用 benwo_recall。
 */
export const BUDGET_LAST = 160
/** 认识的每条上限。陈述本来就有 90 字上限，这里再掐一道。 */
export const KNOWLEDGE_LINE_MAX = 72
/** 置信低于这个数的，注入时标一句「还不确定」——别让半成品装成定论。 */
export const KNOWLEDGE_LOW = 0.5

const HEAD_TODAY = '【今天记录】'
const HEAD_LAST = '【上次】'
const HEAD_FLOATING = '【相关记忆】'
const HEAD_PINNED = '【经验】'
/** 刻意叫「自我认识」而不是「认识」：换 API 之后模型也要一眼看懂这是什么。 */
const HEAD_KNOWLEDGE = '【自我认识】'
/**
 * 「要办的事」（2026-11-10 夜，主人分的桶）。
 * 计划 = 有日期的待办，做完就从这儿下去；它单独一行、带日期，最醒目。
 *
 * 预期（「未来想做」）2026-11-22 起不再单独成段——主人说它本来就是相关记忆里的内容，
 * 现在它在【相关记忆】占一个保底名额（WISH_MIN），跟同一套预算走。
 */
const HEAD_DOING = '【要办的事】'
const HEAD_OWNER = '【用户印象】'
const HEAD_HINT = '【提示】'
/**
 * 记录档：记录力度 + 观察攒到哪一步。
 *
 * 以前叫【状态】，跟记忆条目的 `状态: active / dormant / 被取代` 撞了——
 * 同一个词两个意思，读注入时会混。2026-11-09 改名。
 */
const HEAD_STATUS = '【状态】'
/**
 * 主人档案一次最多带这么多字——问到就答全套，但别把预算吃光。
 *
 * 2026-11-22：300 → 180。这一段是「每轮都在的常驻」，而档案本体在设置里、
 * 问到时才取全文（wantsOwner）。平时只要够认出「她是谁、作息、我怎么看她」，
 * 180 字就够；越厚越该压，别让它挤掉相关记忆。
 */
export const BUDGET_OWNER = 180
/**
 * 提醒就一句，不许长篇。
 *
 * 2026-11-22：90 → 200。收工那一刻要说三件事——日记收口、今天流水补一条、
 * 有不想进日记的就单开一页自述；再叠上「自述攒够七篇该沉淀了」。
 * 90 字只装得下第一件，后面全是尾巴被裁，等于「提了但没说完」。
 * 平时不开工不收工，这条只有一两句，不会天天顶满。
 */
export const BUDGET_HINT = 210
/**
 * 状态行（记录力度、自己长到哪一步）。**它必须待在会变的那一段里。**
 *
 * 这是 2026-11-09 从 @jipika/dsh-memory 的实测里学到的坑：
 * 动态计数放在 system prompt 靠前的段里，每写一条记忆就变一次，
 * 会让整个请求前缀失去 provider 的 KV cache。
 * 所以它只能进运行期尾部，绝不能进人格段。
 *
 * 2026-11-12：160 → 100。实测它只有两行（自己长 + 见面），160 是空转。
 */
export const BUDGET_STATUS = 140

/** 按码点算字数，一个汉字算一个。 */
export function charCount(text) {
  return [...String(text)].length
}

/**
 * 「今天是哪天」这一行（2026-12-03 加，同一天按阿渝的话收短）。
 *
 * 注入只留一个日期，不写星期、不写几点几分：
 * 模型只要分得清「现在」和「过去」就够了，多一个字都是每轮在付的钱。
 * 精确到分钟的时间由 DSH 自己的 time-context 提供；记忆文件里的时间照旧精确。
 *
 * @param now - 当前时间（本地时区）
 */
export function stampLine(now = new Date()) {
  const d = new Date(now)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `今天 ${y}-${m}-${day}`
}

/**
 * 人格段（走 systemPrompt.section，靠 KV cache 省钱）。
 *
 * **只许放不随时间变的东西。** 这条不是风格要求，是钱：
 * 人格段在请求前缀很靠前的位置，它一变，后面整段历史都要重算。
 * 2026-11-09 之前这里塞过「记录力度」和「观察 N 条」，每写一次观察就掉一次缓存。
 * 会变的一律走 buildMemoryBlock 的 status。
 */
export function buildPersonaBlock({ foundation = '', editableText = '', portrait = '', rules = '' } = {}) {
  return [
    String(foundation || '').trim(),
    String(editableText || '').trim() ? '## 说话的样子\n' + String(editableText).trim() : '',
    String(portrait || '').trim() ? '## 咱写的自己\n' + String(portrait).trim() : '',
    String(rules || '').trim(),
  ]
    .filter(Boolean)
    .join('\n\n')
    .trim()
}

function clipped(line, budget) {
  const text = String(line)
  if (charCount(text) <= budget) return text
  const chars = [...text]
  return chars.slice(0, Math.max(0, budget - 1)).join('') + '…'
}

/**
 * 今天段：最近 6 小时里的事（窗口由调用方按时间取好）。
 *
 * 2026-11-12 改：从「按日期、从最新往回装」改成「重要度 + 时间」——
 * 超预算时先保重要的（≥3），再从新到旧补低重要的，最后**按时间顺序**摆出来。
 * 这样「核完工」「怕把你丢了」不会因为排在早上就被挤掉，琐事会让位。
 * 仍然兼容传字符串（老调用方/测试）。
 */
export function buildToday(items = [], budget = BUDGET_TODAY) {
  const rows = items
    .map((item) => {
      if (item && typeof item === 'object') {
        const text = stripSeenShell(String(item.text || '').trim())
        if (!text) return null
        const hhmm = String(item.hhmm || '').trim()
        const prefix = hhmm ? `· ${hhmm} ` : '· '
        const line = prefix + clipped(text, Math.max(20, LINE_MAX_TODAY - charCount(prefix)))
        return { line, importance: Number(item.importance) || 3, order: Number(item._t) || 0 }
      }
      const text = stripSeenShell(String(item || '').trim())
      if (!text) return null
      return { line: `· ${clipped(text, LINE_MAX_TODAY)}`, importance: 3, order: 0 }
    })
    .filter(Boolean)

  const fits = (list) => charCount(list.map((row) => row.line).join('\n')) <= budget
  if (fits(rows)) return { lines: rows.map((row) => row.line), dropped: 0 }

  const kept = rows.filter((row) => row.importance >= 3)
  // 全是重要条目也装不下时，从最旧的丢——时间越新越该被看见。
  while (kept.length > 1 && !fits(kept)) kept.shift()
  const rest = rows.filter((row) => row.importance < 3)
  for (let i = rest.length - 1; i >= 0; i -= 1) {
    if (fits(kept.concat([rest[i]]))) kept.push(rest[i])
  }
  const ordered = kept.slice().sort((a, b) => a.order - b.order)
  return { lines: ordered.map((row) => row.line), dropped: rows.length - ordered.length }
}

/**
 * 自我认识段：只放「咱是什么样」。
 *
 * 三条规矩落在这里：
 *   - 一条一行，写的是行为倾向，不是今天干了什么。
 *   - 置信不到 0.5 的标一句「（还不确定）」——半成品不许装成定论。
 *   - 没东西的时候**不留空块**（不许出现一个光秃秃的标题）。
 */
export function buildKnowledge(items = [], budget = BUDGET_KNOWLEDGE) {
  const kept = []
  const ids = []
  for (const item of items) {
    const text = String((item && item['陈述']) || '').trim()
    if (!text) continue
    const low = Number(item['置信']) < KNOWLEDGE_LOW ? '（还不确定）' : ''
    const line = `- ${clipped(text, KNOWLEDGE_LINE_MAX)}${low}`
    if (charCount([...kept, line].join('\n')) > budget) break
    kept.push(line)
    if (item.id) ids.push(String(item.id))
  }
  return { lines: kept, ids, dropped: Math.max(0, items.length - kept.length) }
}

/**
 * 「上次」那一行：日期 + 多久以前 + 机械摘要。
 * 没有摘要就不出这一行——不许留光秃秃的标题。
 */
export function buildLast(last = null, budget = BUDGET_LAST) {
  const text = String((last && last.text) || '').trim()
  if (!text) return { lines: [] }
  /**
   * 2026-12-03：不再写「1 天前」。
   *
   * 相对天数每天都会变，变一次注入文本就变一次，宿主就追加一条。
   * 写绝对日期（11.05）已经够认出来是哪一次；隔了多久让它自己算。
   */
  const stamp = String((last && last.day) || '').slice(5).replace('-', '.')
  const head = stamp
  const room = Math.max(20, budget - charCount(head) - 4)
  return { lines: [`· ${head}：${clipped(text, room)}`] }
}

/** 浮上来：只挑能注入的，按 s + 5(m−3) 排，最多 3 条。 */
export function rankFloating(records = [], limit = FLOATING_LIMIT) {
  const sorted = records
    .filter((r) => isAlive(r))
    // 必须包一层：Array.filter 会传 (record, index, array)，index 会被当成 now——
    // 到期判断就永远失效（自查 2026-11-09 差点踩）。
    .filter((r) => injectable(r))
    .map((r) => ({ r, score: Number(r['强度']) + 5 * (Number(r['重要度']) - 3) }))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.r)
  return capKinds(sorted, limit)
}

/**
 * 事件在浮上里最多占几条（2026-11-10 夜，主人定的「事件可以占少部分」）。
 *
 * 病：盘上 28 条事件 vs 13 条事实、20 条要求——按强度和重要度排，
 * 事件会把位置全占掉，「要求」「愿望」永远浮不上来。
 * 但限不是删：超出的排后面，位置让给别的类型。
 */
/** 按类型配额挑：先放保底的（要求、脾性、预期），再按原顺序填，事件限条数。 */
export function pickWithQuota(
  records = [],
  {
    limit = FLOATING_LIMIT,
    maxEvent = EVENT_CAP,
    minRequire = REQUIRE_MIN,
    minSelf = SELF_MIN,
    minWish = WISH_MIN,
  } = {},
) {
  const out = []
  const seen = new Set()
  const push = (r) => {
    if (!r) return false
    const key = r.id || r['名'] || r
    if (seen.has(key)) return false
    seen.add(key)
    out.push(r)
    return true
  }
  // 保底：要求、自己各先占几个（有货才占，没货不硬凑）
  const floor = (kind, min) => {
    let n = 0
    for (const r of records) {
      if (n >= min || out.length >= limit) break
      if (r['类型'] !== kind) continue
      if (push(r)) n += 1
    }
  }
  floor('要求', minRequire)
  floor('脾性', minSelf)
  floor('预期', minWish)
  // 其余：按原顺序填，事件限额
  let events = out.filter((r) => r['类型'] === '事件').length
  for (const r of records) {
    if (out.length >= limit) break
    if (r['类型'] === '事件') {
      if (events >= maxEvent) continue
      events += 1
    }
    push(r)
  }
  return out
}

/** 老名字保留：只限事件那一种的简化用法。 */
export function capKinds(records = [], limit = FLOATING_LIMIT, cap = EVENT_CAP) {
  return pickWithQuota(records, { limit, maxEvent: cap })
}

export function buildFloating(records = [], budget = BUDGET_FLOATING, limit = FLOATING_LIMIT, extra = {}) {
  return packFloating(rankFloating(records, limit), budget, extra)
}

/** 已经排好序的（召回结果），不再重排——重排会把 rel 的功劳抹掉。 */
export function buildFloatingOrdered(records = [], budget = BUDGET_FLOATING, limit = FLOATING_LIMIT, extra = {}) {
  return packFloating(capKinds(records.slice(0, limit), limit), budget, extra)
}

/**
 * 安静时的挑法：先挑没浮过的，轮转着来。
 * cooldown 里的（刚浮过）排后面，只有新鲜的不够 limit 时才补上，
 * 补的时候按「上次浮得更早」优先，这样轮换不会来回抖。
 */
export function pickFloating(records = [], { limit = FLOATING_LIMIT, cooldown = new Set(), lastSeq = null } = {}) {
  const ranked = rankFloating(records, records.length)
  const fresh = ranked.filter((r) => !cooldown.has(String(r.id)))
  const stale = ranked
    .filter((r) => cooldown.has(String(r.id)))
    .sort((a, b) => {
      const sa = lastSeq ? (lastSeq.get(String(a.id)) ?? 0) : 0
      const sb = lastSeq ? (lastSeq.get(String(b.id)) ?? 0) : 0
      return sa - sb
    })
  return fresh.concat(stale).slice(0, limit)
}

/** 类型 + 月.日。这是「这条什么时候的、属于哪一类」，两样都不占几个字。 */
function stampOf(record) {
  const kind = String((record && record['类型']) || '').trim()
  const day = String((record && record['首次']) || '').slice(0, 10)
  const md = /^\d{4}-\d{2}-\d{2}$/.test(day) ? day.slice(5).replace('-', '.') : ''
  return [kind, md].filter(Boolean).join(' · ')
}

/** 从正文里抠一句「当时看见了什么」。去掉 markdown 标记和「看见了什么：」这层壳。 */
function digestOf(record) {
  const body = String((record && record.body) || '')
  const detail = body.split('为什么值得记')[0] || body
  const first =
    detail
      .split(/\r?\n/)
      .map((line) => line.replace(/^[#>\-*\s]+/, '').trim())
      .filter(Boolean)[0] || ''
  return first.replace(/^看见了什么[：:]\s*/, '').trim()
}

/** 摘要跟「已经写出来的那行」重复时别再写一遍——省地方，也不让读的人犯迷糊。 */
function digestIsRedundant(digest, head) {
  if (!digest) return true
  /**
   * 比的对象必须是真正显示出来的那行（phraseFor 的产物），不是「名」。
   *
   * 以前比的是「名」。可那行渲染的是正文首行（清晰档），名和正文首行本来就不是一回事——
   * 名字一重起（2026-11-09 自查那批），摘要立刻变成正文首行的复读，一行写两遍。
   */
  const shown = String(head || '').replace(/…$/, '').trim()
  if (!shown) return false
  return digest === shown || digest.startsWith(shown) || shown.startsWith(digest)
}

/**
 * 打包浮上来的记忆。每条：
 *   - 短名 · 类型 · 月.日
 *     （头两条）一句摘要
 */
/**
 * 打包浮上来的记忆。每条：
 *   - 短名 · 类型 · 月.日
 *     （头两条）一句摘要
 *
 * skipDigest（B3）：带过 ≥2 次的那批只给标题行，不给摘要。
 * 摘要的价钱只值「这条淡了、需要补一句上下文」的时候——
 * 同一批隔一轮又整段上来、每次都带摘要，那是白烧预算。
 * 有问句的召回**不进这个名单**：真问到了就该给全。
 */
function packFloating(picks = [], budget = BUDGET_FLOATING, { digestTop = DIGEST_TOP, skipDigest = new Set() } = {}) {
  const kept = []
  const ids = []
  for (let index = 0; index < picks.length; index += 1) {
    const record = picks[index]
    const head = phraseFor(record)
    if (!head) continue
    const stamp = stampOf(record)
    /**
     * 标题行按 HEAD_MAX 掐（2026-11-12）。
     *
     * 以前这里写的是 `clipped(head, budget - 2)`——等于「几乎不截」，
     * 一条长名字能占 100 多字，8 条名额被几条长名吃光，其余全丢。
     * 这就是「名义 8 条」的真正根子：不是预算小，是没截。
     */
    /**
     * 模糊记忆（2026-12-03，0.4 第 4 步）：强度掉到 25 以下的，自己标一句「记不清了」。
     * 不是删，是让它别装成记得很清——人想起很久以前的事，也是先记得个大概。
     */
    const fuzzy = (Number(record['强度']) || 0) < 25 ? ' · 记不清了' : ''
    const line1 = `- ${clipped(head, HEAD_MAX)}${stamp ? ' · ' + stamp : ''}${needsTag(record) ? ' · ' + sourceKindOf(record) : ''}${fuzzy}`
    let block = line1
    const tired = record && record.id != null && skipDigest.has(String(record.id))
    if (index < digestTop && !tired) {
      const digest = digestOf(record)
      if (!digestIsRedundant(digest, head)) block = line1 + '\n  ' + clipped(digest, DIGEST_MAX)
    }
    const joined = kept.concat(block).join('\n')
    if (charCount(joined) > budget) break
    kept.push(block)
    if (record && record.id != null) ids.push(String(record.id))
  }
  return { lines: kept, ids, dropped: picks.length - kept.length }
}

/**
 * 拼成一段。总的超了就继续丢：先丢浮上来的尾巴，再丢今天的尾巴。
 * 返回 { text, dropped } —— dropped 告诉调用方「还有几条这轮没放下」。
 */
/**
 * 工坊段单独拼。
 *
 * 为什么单独：工坊是「怎么干活」，一天里基本不变——
 * 该放进可缓存的 system section，而不是每轮都变的运行期尾部。
 * 放尾部的话，每轮都要按原价重算一遍全文，一分钱都省不下来。
 */
export function buildWorkshop(pinnedFull = []) {
  const lines = []
  let used = 0
  let dropped = 0
  for (const item of Array.isArray(pinnedFull) ? pinnedFull : []) {
    const name = String((item && item.name) || '').trim()
    const body = String((item && item.body) || '').trim()
    if (!name || !body) continue
    const text = `- 常驻：${name}\n${body}`
    if (used + charCount(text) > BUDGET_PINNED) {
      dropped += 1
      continue
    }
    lines.push(text)
    used += charCount(text)
  }
  if (lines.length === 0) return { text: '', chars: 0, dropped: 0 }
  let text = HEAD_PINNED + '\n' + lines.join('\n\n')
  if (dropped > 0) text += `\n（还有 ${dropped} 条常驻全文太长没放下——先取消常驻，或者拆短一点）`
  return { text, chars: charCount(text), dropped }
}

export function buildMemoryBlock({ today = [], records = [], now = new Date(), preRanked = false, experience = '', pinned = [], pinnedFull = [], owner = '', hint = '', status = '', caution = '', reason = '', knowledge = [], last = null, plans = [], skipDigest = new Set() } = {}) {
  const t = buildToday(today)
  const f = preRanked ? buildFloatingOrdered(records, BUDGET_FLOATING, FLOATING_LIMIT, { skipDigest }) : buildFloating(records, BUDGET_FLOATING, FLOATING_LIMIT, { skipDigest })
  const k = buildKnowledge(knowledge)
  const l = buildLast(last)
  let knowledgeLines = k.lines
  let lastLines = l.lines
  let todayLines = t.lines
  let floatLines = []
  /**
   * 常驻经验：两种形态。
   * pinned       —— 只露名字（省，正文要用时再 read）
   * pinnedFull   —— 名字 + 正文全带上（贵，但不用再翻）
   * 全文总体有个硬闸，超了按调用方给的顺序截，并且报一句，不悄悄丢。
   */
  let pinnedLines = []
  let pinnedDropped = 0
  let pinnedUsed = 0
  if (Array.isArray(pinnedFull) && pinnedFull.length > 0) {
    let used = 0
    for (const item of pinnedFull) {
      const name = String((item && item.name) || '').trim()
      const body = String((item && item.body) || '').trim()
      if (!name || !body) continue
      const text = `- 常驻：${name}\n${body}`
      if (used + charCount(text) > BUDGET_PINNED) {
        pinnedDropped += 1
        continue
      }
      pinnedLines.push(text)
      used += charCount(text)
    }
    pinnedUsed = used
  } else {
    pinnedLines = pinned.slice(0, 5).map((name) => `- 常驻：${clipped(String(name), 40)}`)
  }
  floatLines = floatLines.concat(f.lines)
  // 经验只在同类活出现时露一行名字；正文要查，别占预算。
  const expLines = experience ? [`- 有关经验：${clipped(String(experience), 40)}`] : []
  floatLines = floatLines.concat(expLines)
  let dropped = t.dropped + f.dropped + k.dropped
  /** 真进了注入的那几条记忆（预算裁掉的算没浮）。 */
  const floatedIds = () => f.ids.slice(0, Math.max(0, floatLines.length - expLines.length))

  // 主人档案：问到才给，一次带全，不常驻。
  let ownerLine = String(owner || '').trim()
  if (ownerLine) ownerLine = clipped(ownerLine, BUDGET_OWNER)
  // 这轮的提醒（例如主人道晚安、该写自述了）。一句话，不占多少。
  const hintLine = String(hint || '').trim()
  // 会变的状态：记录力度、自己长到哪一步。以前它在人格段里，会把缓存前缀打掉。
  const statusLine = String(status || '').trim()
  // 「上面这几条咱没十足把握」——弱召回时必须说出来，不许冒充命中。
  const cautionLine = String(caution || '').trim()
  // 「凭什么挑的这几条」——一句话，省得她（和咱）看个黑盒。
  const reasonLine = String(reason || '').trim()

  /**
   * 计划只带最近的一条。它很小、带日期，单独一行最醒目，不会被裁剪顺序丢掉。
   *
   * 「预期 / 未来想做」2026-11-22 起不再单独成段——主人说它本来就是相关记忆里的东西。
   * 现在它在【相关记忆】里占一个保底名额（WISH_MIN），跟着同一套预算走。
   */
  const planLines = (Array.isArray(plans) ? plans : [])
    .map((r) => String((r && r['名']) || '').trim())
    .filter(Boolean)
    .slice(0, 1)
    .map((name) => '- ' + clipped(name, HEAD_MAX))

  /**
   * 每段的原文，按段头存一份（2026-12-03）。
   * 用来回答「这一轮的注入为什么变了」——只记段头和段文，不改注入内容。
   */
  let sectionMap = {}
  const assemble = () => {
    /**
     * 顺序按「变的频率」排（2026-11-20）。
     *
     * 缓存按 token 前缀命中：前面不变就能一直命中，一变后面全断。
     * 所以稳定段全往前提——认识、工坊、用户印象、状态、上次、计划；
     * 每轮真会变的放后面——今天（6 小时窗口在滑）、相关记忆、提示。
     * 以前用户印象和状态排在相关记忆后面，等于每轮白算一遍。
     */
    const parts = []
    sectionMap = {}
    const put = (head, body) => {
      const text = head + '\n' + body
      parts.push(text)
      sectionMap[head] = text
    }
    /**
     * 第一行先报「今天是哪天」（2026-12-03，同一天按阿渝的话收短）。
     *
     * 时间感是记忆的骨架：没有这一行，模型会拿「上次」的日期当今天，
     * 把 12-02 说成 11-26。只写日期，不写星期、不写几点几分——
     * 那些字段每轮都变，会让注入文本每轮都变，宿主就一条条追加旧注入。
     * 精确到分钟的时间由 DSH 自己的 time-context 提供。
     */
    // 「时间」这一段没有段头：它本身就是一行，加了段头反而多一层。
    const stamp = stampLine(now)
    parts.push(stamp)
    sectionMap['时间'] = stamp
    // 自我认识排最前：它回答「咱是谁」，比「今天发生了什么」更先该被看到。
    if (knowledgeLines.length > 0) put(HEAD_KNOWLEDGE, knowledgeLines.join('\n'))
    // 工坊单独一段：它是「怎么干活」，不是「发生过什么」，别和记忆混着。
    if (pinnedLines.length > 0) put(HEAD_PINNED, pinnedLines.join('\n\n'))
    // 用户印象和状态都是慢变量，压在前面才吃得到缓存。
    if (ownerLine) put(HEAD_OWNER, ownerLine)
    if (statusLine) put(HEAD_STATUS, clipped(statusLine, BUDGET_STATUS))
    if (lastLines.length > 0) put(HEAD_LAST, lastLines.join('\n'))
    if (planLines.length > 0) put(HEAD_DOING, planLines.join('\n'))
    // 从这儿往下每轮都可能变。
    if (todayLines.length > 0) put(HEAD_TODAY, todayLines.join('\n'))
    if (floatLines.length > 0) {
      const lines = floatLines.slice()
      // 凭什么挑的这几条（2026-11-20）：不是黑盒，说得出来。
      if (reasonLine) lines.push('（凭：' + clipped(reasonLine, 54) + '）')
      if (cautionLine) lines.push('（' + clipped(cautionLine, 70) + '）')
      put(HEAD_FLOATING, lines.join('\n'))
    } else if (cautionLine) {
      put(HEAD_FLOATING, '（' + clipped(cautionLine, 70) + '）')
    }
    if (hintLine) put(HEAD_HINT, clipped(hintLine, BUDGET_HINT))
    return parts.join('\n\n')
  }

  // 全文常驻要给自己腾地方：基础预算 + 实际带上的那些字。
  const totalBudget = BUDGET_TOTAL + pinnedUsed

  let text = assemble()
  while (charCount(text) > totalBudget && floatLines.length > 0) {
    floatLines = floatLines.slice(0, -1)
    dropped += 1
    text = assemble()
  }
  while (charCount(text) > totalBudget && todayLines.length > 0) {
    todayLines = todayLines.slice(0, -1)
    dropped += 1
    text = assemble()
  }
  // 「上次」比今天旧一点，但比主人档案和认识轻——预算紧时先让出它。
  while (charCount(text) > totalBudget && lastLines.length > 0) {
    lastLines = lastLines.slice(0, -1)
    dropped += 1
    text = assemble()
  }
  // 主人档案排最后裁：问到的东西，宁可少浮一条记忆也留给它。
  while (charCount(text) > totalBudget && ownerLine.length > 20) {
    ownerLine = clipped(ownerLine, ownerLine.length - 20)
    text = assemble()
  }
  // 自我认识最后才裁：宁可不带某条记忆，也先保住「咱是这样的人」。
  while (charCount(text) > totalBudget && knowledgeLines.length > 0) {
    knowledgeLines = knowledgeLines.slice(0, -1)
    dropped += 1
    text = assemble()
  }

  // 2026-11-11 夜：这句动过一次，又原样恢复了。
  // 她的判断更稳——删它属于「优化」，不是必须；没完全确认之前，不拿已经跑通的行为冒险。
  if (dropped > 0 && text) {
    text += `\n（还有 ${dropped} 条这轮没放下）`
  }
  if (pinnedDropped > 0 && text) {
    text += `\n（还有 ${pinnedDropped} 条常驻全文太长没放下——先取消常驻，或者拆短一点）`
  }
  return { text, dropped, chars: charCount(text), floated: floatedIds(), pinnedChars: pinnedUsed, sections: sectionMap }
}
