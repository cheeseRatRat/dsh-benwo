/**
 * benwo_skill：经验层（2026-12-03 从 index.js 拆出来）。
 * 「记忆绑人，经验不绑人」——所以它只碰工坊，不碰核里的记忆。
 */
export function skillTool({
  getL,
  readAllExperience,
  saveExperience,
  findExperience,
  bumpExperience,
  setPinned,
  clearPinned,
  getLastQuery,
  dayOf,
  dbg,
  KINDS,
  TEXT_OUTPUT,
}) {
  return {
    name: 'benwo_skill',
    description:
      '经验层（怎么干活）。list 按分类列；read 翻正文；find 按当前问题找（不传 query 用这轮主人说的话）；save 存一条（同分类同名覆盖，保留用到次数与常驻）；use 记一次用上；pin / unpin 设常驻（常驻＝正文每轮进注入，占上下文）。记忆绑人，经验不绑人。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'read', 'find', 'save', 'use', 'pin', 'unpin'] },
        category: { type: 'string', description: 'list：只看这个分类。' },
        name: { type: 'string', description: 'save / read / use：技能名。' },
        kind: { type: 'string', enum: KINDS },
        triggers: {
          type: 'array',
          items: { type: 'string' },
          description: 'save：触发词。下次问句里出现这些词，它才会浮上来。',
        },
        body: { type: 'string', description: 'save：正文。写成下次照着能做对的样子。' },
        query: { type: 'string', description: 'find：要查的问题。不传就用这一轮主人说的话。' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      const action = args && args.action
      const L = getL()

      if (action === 'list') {
        const { list } = await readAllExperience(L)
        const wanted = String(args.category || '').trim()
        const rows = list.filter((exp) => !wanted || exp['分类'] === wanted)
        if (rows.length === 0) {
          return { text: wanted ? `分类「${wanted}」里还没有经验。` : '工坊还空着。' }
        }
        const byCategory = new Map()
        for (const exp of rows) {
          const key = exp['分类'] || '未分类'
          if (!byCategory.has(key)) byCategory.set(key, [])
          byCategory.get(key).push(exp)
        }
        const lines = []
        for (const [category, items] of [...byCategory.entries()].sort()) {
          lines.push(`【${category}】${items.length} 条`)
          for (const exp of items) {
            lines.push(`  - ${exp['名']}（用到 ${exp['用到']}）`)
          }
        }
        return { text: lines.join('\n') }
      }

      if (action === 'read') {
        const { list } = await readAllExperience(L)
        const target = String(args.name || '').trim()
        const hits = list.filter((exp) => exp['名'] === target)
        if (hits.length === 0) return { text: `工坊里没有叫「${target}」的经验。` }
        if (hits.length > 1) {
          return { text: `有 ${hits.length} 条同名，先看候选：\n` + hits.map((e) => `  - 【${e['分类']}】${e['名']} (${e.file})`).join('\n') }
        }
        const exp = hits[0]
        return {
          text: `【${exp['分类']}】${exp['名']}\n触发词：${(exp['触发'] || []).join('、') || '（无）'}\n用到：${exp['用到']}\n\n${exp.body}`,
        }
      }

      if (action === 'save') {
        const out = await saveExperience(L, {
          '名': args.name,
          '分类': args.category || '未分类',
          '触发': args.triggers || [],
          body: args.body,
          '来源': ['网页:' + dayOf(new Date())],
        })
        if (!out.ok) return { text: '没存进去：' + out.reasons.join('；') }
        return { text: `${out.fresh ? '新存' : '更新'}了一条经验：${out.exp['名']}（${out.exp['分类']}，触发词 ${out.exp['触发'].length} 个）` }
      }

      if (action === 'find') {
        const { list } = await readAllExperience(L)
        const hits = findExperience(list, args.query || getLastQuery())
        if (hits.length === 0) return { text: '这一类还没攒下经验。' }
        // find 命中就算「用上了」：只记第一条，那是真拿来用的。
        let counted = ''
        try {
          const top = hits[0].exp
          const next = await bumpExperience(top)
          counted = `（这条算用上了：${next['用到']} 次）`
        } catch (error) {
          dbg('经验记账失败 ' + error.message)
        }
        return {
          text:
            hits
              .map((hit) => `【${hit.exp['分类']}】${hit.exp['名']}（用到 ${hit.exp['用到']} 次，相关度 ${hit.score.toFixed(2)}）\n${hit.exp.body}`)
              .join('\n\n') + (counted ? '\n' + counted : ''),
        }
      }

      if (action === 'use') {
        const { list } = await readAllExperience(L)
        const target = list.find((e) => e['名'] === args.name)
        if (!target) return { text: `没找到叫「${args.name}」的经验。` }
        const next = await bumpExperience(target)
        return { text: `给「${next['名']}」记了一笔：用到 ${next['用到']} 次。` }
      }

      if (action === 'pin' || action === 'unpin') {
        const { list } = await readAllExperience(L)
        const target = String(args.name || '').trim()
        const exp = list.find((item) => item['名'] === target)
        if (!exp) return { text: `工坊里没有叫「${target}」的经验。` }
        const next = await setPinned(exp, action === 'pin')
        clearPinned()
        return {
          text: action === 'pin'
            ? `「${next['名']}」改成常驻了：以后每轮带全文（太长会占上下文，超总预算会在注入里报数）。`
            : `「${next['名']}」取消常驻了：以后只在同类活出现时才浮上来。`,
        }
      }

      return { text: 'action 只能是 list / read / save / find / use / pin / unpin。' }
    },
  }
}
