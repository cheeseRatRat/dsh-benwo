/**
 * benwo_organize：整理一次（2026-12-03 从 index.js 拆出来）。
 */
export function organizeTool({
  isReady,
  notReady,
  getL,
  readState,
  writeState,
  readAllRecords,
  writeRecord,
  dayOf,
  shouldOrganize,
  mergeDuplicates,
  applyMerges,
  buildReflection,
  markOrganized,
  refresh,
  fs,
  path,
  TEXT_OUTPUT,
}) {
  return {
    name: 'benwo_organize',
    description:
      '整理一次：合并几乎重复的条目、写一条带证据编号的反思。攒够分量才建议动（未巩固重要度累计 ≥25），一天最多两次。',
    parameters: {
      type: 'object',
      properties: {
        force: { type: 'boolean', description: '不够也硬整理一次（不建议，留着手动兜底）。' },
      },
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      if (!isReady()) return notReady()
      const L = getL()
      const state = await readState(L).catch(() => ({ schema: 1, lastSettle: '', pending: false, degraded: false }))
      const today = dayOf(new Date())
      const doneToday = state.organize && state.organize.day === today ? state.organize.count : 0
      const { records } = await readAllRecords(L)
      const plan = shouldOrganize(records, doneToday)
      if (!plan.ok && !(args && args.force)) return { text: `先不整理：${plan.reason}（现在攒了 ${plan.weight} 分）` }

      const { survivorOf, replaced } = mergeDuplicates(records)
      const merged = applyMerges(records, survivorOf)
      const reflection = buildReflection(merged, new Date())
      let reflectionFile = ''
      if (reflection.text) {
        const dir = await fs.mkdir(L.organize, { recursive: true }).then(() => L.organize)
        reflectionFile = path.join(dir, `${today}.md`)
        await fs.appendFile(reflectionFile, reflection.text + '\n', 'utf8')
      }
      const after = reflection.evidence.length ? markOrganized(merged, reflection.evidence) : merged

      let written = 0
      for (const record of after) {
        const before = records.find((r) => r.id === record.id)
        if (!before) continue
        if (
          before['状态'] !== record['状态'] ||
          before['被取代'] !== record['被取代'] ||
          before['整理'] !== record['整理']
        ) {
          await writeRecord(L, record)
          written += 1
        }
      }

      await writeState(L, { ...state, schema: 1, organize: { day: today, count: doneToday + 1 } })
      await refresh()
      const parts = [`整理完了：合并 ${replaced.length} 条，写了 ${reflection.evidence.length} 条反思。`]
      if (reflectionFile) parts.push('反思落在 ' + reflectionFile)
      parts.push(`今天第 ${doneToday + 1} 次整理。`)
      return { text: parts.join('\n') }
    },
  }
}
