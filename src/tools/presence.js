/**
 * benwo_presence：在场登记（2026-12-03 从 index.js 拆出来）。
 *
 * 这把是「开门的钥匙」：不在场也看得见、能用。
 * 认领/解除会改宿主进程里的 active / currentPersona，所以那两个用 setter 传进来。
 */
export function presenceTool({
  baseDir,
  readPresence,
  writePresence,
  claim,
  release,
  registerPersona,
  listWorkspaces,
  initCore,
  layout,
  fs,
  dbg,
  getCurrentCwd,
  getActive,
  setActive,
  getPersona,
  setPersona,
  TEXT_OUTPUT,
}) {
  return {
    name: 'benwo_presence',
    description:
      '在场登记。默认哪个工作区都不在场，认领之后才注入人格和记忆。list 看登记表和各工作区认领状态；claim 认领当前（或 path 指定）工作区；release 解除认领；register 登记一个人格的住处（root 必填，foundation 可选）；select 切换全局选中的人格。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'claim', 'release', 'register', 'select'] },
        path: { type: 'string', description: '工作区路径；不传就用当前这个工作区。' },
        persona: { type: 'string', description: '哪个人格；不传就用全局选中的那个。' },
        root: { type: 'string', description: 'register 时：这个人格的核在哪个目录。' },
        foundation: {
          type: 'string',
          description: 'register 时：新人格的人设（直接写进新核的 人格/底子.md）。不填就用模板。',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      const action = args && args.action
      const presence = await readPresence(baseDir)
      const currentCwd = getCurrentCwd()
      const target = String(args.path || currentCwd || '')

      if (action === 'list') {
        const lines = []
        lines.push(`登记表：${baseDir}`)
        lines.push(`全局选中的人格：${presence.selected || '（还没选）'}`)
        lines.push('')
        lines.push('人格住处：')
        const personas = Object.entries(presence.personas)
        if (personas.length === 0) lines.push('  （还没有）')
        for (const [name, where] of personas) lines.push(`  ${name} → ${where}`)
        lines.push('')
        lines.push('已认领的工作区：')
        const workspaces = listWorkspaces(presence)
        if (workspaces.length === 0) lines.push('  （一个都没有——默认不在场）')
        for (const item of workspaces) lines.push(`  ${item.workspace} → ${item.persona}`)
        lines.push('')
        lines.push(`当前工作区：${currentCwd || '（还不知道）'}`)
        lines.push(`当前状态：${getActive() ? '在场（' + getPersona() + '）' : '不在场'}`)
        return { text: lines.join('\n') }
      }

      if (action === 'claim') {
        const out = claim(presence, target, args.persona)
        if (!out.ok) return { text: '没认领成：' + out.reason }
        await writePresence(baseDir, out.presence)
        setActive(true)
        setPersona(out.persona)
        dbg('认领工作区 ' + target + ' → ' + out.persona)
        return { text: `认领好了：${target} → ${out.persona}。下一轮开始，咱就在这个工作区里了。` }
      }

      if (action === 'release') {
        const out = release(presence, target)
        if (!out.ok) return { text: '这个工作区本来就没认领。' }
        await writePresence(baseDir, out.presence)
        setActive(false)
        dbg('解除认领 ' + out.removed)
        return { text: `解除了：${out.removed}。下一轮起，咱就不在这个工作区里了，也不花上下文。` }
      }

      if (action === 'register') {
        const coreRoot = String(args.root || '').trim()
        if (!coreRoot) return { text: '没给核路径。新人格要有个自己的家。' }
        if (!String(args.persona || '').trim()) return { text: '没给名字。' }
        const hadFoundation = await fs
          .stat(layout(coreRoot).foundation)
          .then(() => true)
          .catch(() => false)
        const foundationText = String(args.foundation || '').trim()
        await initCore(coreRoot, foundationText ? { foundation: foundationText + '\n' } : {})
        const out = registerPersona(presence, args.persona, coreRoot, true)
        if (!out.ok) return { text: '没登记成：' + out.reason }
        await writePresence(baseDir, out.presence)
        return {
          text:
            `登记好了：${args.persona} 住在 ${coreRoot}` +
            (hadFoundation
              ? '。那个文件夹原来就有底子，没覆盖。'
              : foundationText
                ? '。人设照你写的存进底子了，下一轮就能用。'
                : '。刚给它建了一份模板底子（人格\\底子.md），去改成你想要的样子；默认不在任何工作区在场，要用就去人格页启用。'),
        }
      }

      if (action === 'select') {
        const who = String(args.persona || '').trim()
        if (!who || !presence.personas[who]) {
          return { text: `没有人格「${who}」。现有的：${Object.keys(presence.personas).join(' / ') || '（空）'}` }
        }
        await writePresence(baseDir, { ...presence, selected: who })
        return { text: `全局选中人格改成：${who}。以后新认领的工作区默认用它。` }
      }

      return { text: 'action 只能是 list / claim / release / register / select。' }
    },
  }
}
