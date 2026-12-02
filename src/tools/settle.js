/**
 * benwo_settle：手动结算（2026-12-03 从 index.js 拆出来）。
 */
export function settleTool({
  isReady,
  notReady,
  getL,
  readAllRecords,
  writeRecord,
  settleAll,
  daysBetween,
  dayOf,
  readState,
  writeState,
  refresh,
  findConflicts,
  fs,
  TEXT_OUTPUT,
}) {
  return {
    name: 'benwo_settle',
    description:
      '手动结算一次：按「上次」到现在的天数，把每条记忆的强度重新算出来并写回；顺带清掉「计划已完成满 30 天」「已内化满 30 天」的，并报出可能打架的要求（只报嫌疑，不自动改）。幂等，重复调不会算错。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: TEXT_OUTPUT,
    async execute() {
      if (!isReady()) return notReady()
      const L = getL()
      const now = new Date()
      const { records } = await readAllRecords(L)
      const out = settleAll(records, now)
      for (const record of out.records) {
        await writeRecord(L, record)
      }
      // 只清计划：它是任务，做完了该收拾。事件 / 事实 / 约定 / 愿望 / 脾性永不删——删了就是撒谎。
      let purged = 0
      for (const record of out.records) {
        const st = String(record['状态'] || '')
        const purgeable = (record['类型'] === '计划' && st === '已完成') || st === '已内化'
        if (!purgeable) continue
        const doneDay = String(record['完成'] || '').slice(0, 10)
        if (!/^\d{4}-\d{2}-\d{2}$/.test(doneDay)) continue
        if (daysBetween(doneDay, dayOf(now)) < 30) continue
        await fs.unlink(record.file).catch(() => {})
        purged += 1
      }
      const prev = await readState(L).catch(() => ({}))
      await writeState(L, { ...prev, lastSettle: now.toISOString() })
      await refresh()
      const clashes = findConflicts(out.records)
      const clashTip = clashes.length
        ? '\n\n⚠ 有 ' + clashes.length + ' 对可能打架的要求：\n' +
          clashes.map((c) => `- 「${c.a['名']}」 与 「${c.b['名']}」（共同词：${c.shared.join('/')}）`).join('\n') +
          '\n（只报嫌疑，不自动改。看是不是真矛盾——真打架就 supersede 掉旧的。）'
        : ''
      return {
        text:
          `结算了 ${out.records.length} 条，动了 ${out.touched} 条，睡着 ${out.dormant} 条（没删）` +
          (purged > 0 ? `，清掉 ${purged} 条到期该清的。` : '。') +
          clashTip,
      }
    },
  }
}
