/**
 * benwo_self：日记 / 自述 / 经历（2026-12-03 从 index.js 拆出来）。
 */
export function selfTool({
  isActive,
  getL,
  storyDays,
  readStoryDay,
  writeStory,
  getListPages,
  dayOf,
  deriveTitle,
  fs,
  path,
  TEXT_OUTPUT,
}) {
  return {
    name: 'benwo_self',
    description:
      '日记、自述和经历。日记＝按天记的档案：收工时写，先翻当天流水和记忆，把没进日记的重要事补上（只加不改），要有发生了什么、和主人说了什么、心里怎么想；**给一个标题**（写那天的主线，别用日期，文件名已经是日期了）；不进检索。自述＝自由页：想写才写，标题自己起；不进检索、不进注入。经历＝第一人称的过往叙事（200~400 字，一天最多一两段），进检索，会替掉注入里的【上次】。自述满七篇沉淀一页（where 写「自述」，title 写「沉淀-日期」），存进 自述\\沉淀\\。action：list / read / write；where 选 日记 / 自述 / 经历（默认日记）。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'read', 'write'] },
        where: { type: 'string', enum: ['日记', '自述', '经历'], description: '默认「日记」。' },
        file: { type: 'string', description: 'read：哪一篇（文件名，例如 2026-11-07.md）。' },
        title: { type: 'string', description: 'write 到「自述」时：这一页叫什么名字。不给就用日期。' },
        text: { type: 'string', description: 'write：写什么。经历要 80~800 字，写第一人称。' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      if (!isActive()) return { text: '这个工作区还没认领——咱不在场，没有日记也没有自述可看。' }
      const L = getL()
      const action = args && args.action
      const where = args && args.where === '自述' ? '自述' : args && args.where === '经历' ? '经历' : '日记'
      const dir = where === '自述' ? L.self : where === '经历' ? L.story : L.diary
      if (action === 'list') {
        if (where === '经历') {
          const days = await storyDays(L)
          if (days.length === 0) return { text: '还没写过经历。' }
          const lines = []
          for (const day of days.slice(0, 10)) {
            const sections = await readStoryDay(L, day)
            const tail = sections[sections.length - 1]
            if (tail) lines.push(`- ${day} ${tail.hhmm}：${tail.text.slice(0, 40)}`)
          }
          return { text: lines.join('\n') }
        }
        const items = await getListPages()(where)
        if (items.length === 0) return { text: where === '自述' ? '自述还空着。' : '日记还没写过。' }
        return { text: items.map((item) => `- ${item.file}：${item.preview}`).join('\n') }
      }
      if (action === 'read') {
        const name = String(args.file || '').trim()
        if (!name) return { text: '要给个文件名。' }
        const safe = name.replace(/\.\./g, '').replace(/^[\\/]+/, '')
        if (!safe) return { text: '文件名不对。' }
        const text = await fs.readFile(path.join(dir, safe), 'utf8').catch(() => '')
        if (!text) return { text: `没有「${name}」这一篇。` }
        return { text }
      }
      if (action === 'write') {
        const body = String(args.text || '').trim()
        if (!body) return { text: '没写东西。' }
        if (where === '经历') {
          const result = await writeStory(L, body)
          if (!result.ok) return { text: result.reason }
          return { text: `写进经历了：${result.day} ${result.hhmm}。` }
        }
        const day = dayOf(new Date())
        const title = String(args.title || '').trim().replace(/[\\/:*?"<>|]/g, '')
        const isSettle = where === '自述' && /^沉淀/.test(title)
        const targetDir = isSettle ? path.join(dir, '沉淀') : dir
        // 日记标题写成那天的主线，不写日期；没给就从正文头一句截。
        const heading = where === '日记' ? (title || deriveTitle(body) || day) : (title || day)
        const file = path.join(targetDir, where === '自述' && title ? `${title}.md` : `${day}.md`)
        await fs.mkdir(targetDir, { recursive: true })
        const line = `- ${new Date().toTimeString().slice(0, 5)} ${body}\n`
        const exists = await fs.access(file).then(() => true).catch(() => false)
        if (exists) await fs.appendFile(file, line, 'utf8')
        else await fs.writeFile(file, `# ${heading}\n\n${line}`, 'utf8')
        return { text: `写进${where}${isSettle ? '（沉淀）' : ''}了：${path.basename(file)}。` }
      }
      return { text: 'action 只能是 list / read / write。' }
    },
  }
}
