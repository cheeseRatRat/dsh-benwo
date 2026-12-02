/**
 * benwo_status：看一眼核现在什么状态（2026-12-03 从 index.js 拆出来）。
 *
 * 所有会变的量都走 getter——panel 和工具看到的永远是这一刻的值。
 */
export function statusTool({
  refresh,
  getL,
  readToday,
  dayOf,
  verifyChain,
  getRecordCount,
  getMemoryDropped,
  getLastPicked,
  organizeWeight,
  readAllRecords,
  TODAY_LIMIT,
  TEXT_OUTPUT,
}) {
  return {
    name: 'benwo_status',
    description: '看一眼核现在什么状态：长期多少条、今天流水几条、记忆段超没超预算、本轮召回几条、未巩固权重够不够整理、链通不通。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: TEXT_OUTPUT,
    async execute() {
      await refresh()
      const L = getL()
      const today = await readToday(L, dayOf(new Date()))
      const chain = await verifyChain(L)
      const dropped = getMemoryDropped()
      return {
        text: [
          `核：${L.root}`,
          `长期 ${getRecordCount()} 条，今天 ${today.length} 条（上限 ${TODAY_LIMIT}）`,
          `记忆段 ${dropped > 0 ? '超了预算，' + dropped + ' 条没放下' : '没超预算'}`,
          `本轮召回 ${getLastPicked()} 条`,
          `未巩固权重 ${organizeWeight((await readAllRecords(L)).records)} / 25，够 25 才整理`,
          `链：${chain.ok ? '通' : '断在第 ' + chain.brokenAt + ' 截 ' + chain.reason}`,
        ].join('\n'),
      }
    },
  }
}
