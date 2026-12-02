/**
 * benwo_recall：查记忆（2026-12-03 从 index.js 拆出来）。
 *
 * 记忆当索引、日记当正文：先按字面召回长期/认识/经历，再用命中记忆的日期去点那几天的日记。
 */
export function recallTool({
  isReady,
  notReady,
  getL,
  searchAll,
  sourceKindOf,
  searchStories,
  readPage,
  headOf,
  diariesRecent,
  readToday,
  dayOf,
  fs,
  TEXT_OUTPUT,
}) {
  return {
    name: 'benwo_recall',
    description:
      '查记忆，翻五样：长期、认识、日记、经历、今天流水。给词先按字面召回长期、认识和经历；再用命中记忆的日期去点那几天的日记；全没对上就给保底——最近两天日记首行 + 今天流水最后几条。query 带时间词（今天 / 上午 / 刚才 / 晚上）时顺手列出今天的流水。要更早的今天或昨天，传 recent=2。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要查什么。一句话或几个词都行，例如「十月份做不忘」「跑图全白那事」、或「今天上午干了什么」。' },
        limit: { type: 'number', description: '最多给几条记忆，默认 6。' },
        diary: { type: 'boolean', description: '要不要顺手圈出那几天的日记，默认 true。' },
        full: { type: 'boolean', description: '日记要不要给全文（默认只给首行）。' },
        recent: {
          type: 'number',
          description:
            '只看最近几天的日记（1-7）。问「昨天/今天」的细节时用，例如 recent=2。不传就按记忆里的日期去圈。',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      if (!isReady()) return notReady()
      const L = getL()
      const query = String((args && args.query) || '').trim()
      if (!query) return { text: '要给一句话或几个词才能查。' }
      const recent = Math.max(0, Math.min(7, Number(args.recent) || 0))
      const out = await searchAll(L, {
        query,
        limit: Math.max(1, Math.min(20, Number(args.limit) || 6)),
        withDiary: args.diary !== false,
      })
      const lines = [`查「${query}」`]
      if (out.hits.length === 0) {
        lines.push('记忆里没找到对得上的。')
      } else {
        lines.push('', '相关记忆：')
        for (const hit of out.hits) {
          const day = String(hit.record['首次'] || '').slice(0, 10)
          const why = Array.isArray(hit.why) && hit.why.length ? ` · 对上：${hit.why.join('、')}` : ''
          lines.push(`- ${day}  ${hit.record['名']}（${hit.record['类型']} · ${sourceKindOf(hit.record)}${hit.record['关于'] ? ' · 关于' + hit.record['关于'] : ''}${hit.weak ? ' · 不太确定' : ''}${why}）`)
        }
      }
      if (out.knowHits.length) {
        lines.push('', '认识：')
        for (const k of out.knowHits.slice(0, 3)) lines.push(`- ${k['陈述']}（置信 ${k['置信']}）`)
      }
      // 经历：第一人称的过往，进检索。
      const stories = await searchStories(L, query, { limit: 2 }).catch(() => [])
      if (stories.length) {
        lines.push('', '经历：')
        for (const section of stories) {
          const peek = section.text.slice(0, 80)
          lines.push(`- ${section.day} ${section.hhmm}：${peek}${section.text.length > 80 ? '…' : ''}`)
        }
      }
      if (out.diaries.length) {
        const diaryTotal = (await fs.readdir(L.diary).catch(() => [])).filter((n) => n.endsWith('.md')).length
        lines.push('', `那几天的日记（共 ${out.diaries.length} 篇，全库 ${diaryTotal} 篇）：`)
        for (const page of out.diaries) {
          if (args.full) {
            lines.push('', `【${page.day}】`, (await readPage(page.file)).trim())
          } else {
            lines.push(`- ${page.day}  ${headOf(await readPage(page.file))}`)
          }
        }
        if (!args.full) lines.push('', '（要看全文，把 full 设成 true 再来一次。）')
      } else if (args.diary !== false) {
        lines.push('', '没有圈到对应日期的日记。')
      }

      // 今天流水也进召回：带时间词就直接列出来。
      if (/今天|刚才|刚刚|上午|下午|晚上|今早|这会儿|今日/.test(query)) {
        const rows = await readToday(L, dayOf(new Date())).catch(() => [])
        if (rows.length) {
          lines.push('', `今天的流水（共 ${rows.length} 条）：`)
          for (const row of rows.slice(-8)) lines.push('· ' + row)
        } else {
          lines.push('', '今天还没有流水。')
        }
      }

      // 最近几天（或 recent 天）的日记；上面什么都没对上时兜底。
      const empty = out.hits.length === 0 && out.knowHits.length === 0
      if (recent > 0 || empty) {
        const days = recent > 0 ? recent : 2
        const shown = new Set(out.diaries.map((page) => page.day))
        const pages = (await diariesRecent(L, new Date(), days)).filter((page) => !shown.has(page.day))
        const why = empty ? '没对上关键词，这是最近的记录' : `你要的最近 ${days} 天`
        if (pages.length) {
          lines.push('', `最近 ${days} 天的日记（${why}）：`)
          for (const page of pages) {
            lines.push(`- ${page.day}  ${headOf(await readPage(page.file))}`)
          }
        } else if (empty) {
          lines.push('', `最近 ${days} 天没有日记。`)
        }
        if (empty) {
          const today = await readToday(L, dayOf(new Date())).catch(() => [])
          const tail = today.slice(-3)
          if (tail.length) {
            lines.push('', '今天流水最后几条：')
            for (const row of tail) lines.push('· ' + row)
          }
        }
      }
      return { text: lines.join('\n') }
    },
  }
}
