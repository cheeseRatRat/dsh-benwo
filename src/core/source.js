/**
 * 来源标签（2026-12-03，阿渝提的）。
 *
 * 记忆不只分「真的假的」，还分「我是怎么知道的」：
 *   亲见 —— 主人当面 / 这个窗口里说的，我在场
 *   转述 —— 从群里、别人嘴里、旧聊天记录里听来的
 *   我推的 —— 我自己想明白、归纳出来的
 *   自记 —— 从日记、自述、沉淀里留下的
 *   未验 —— 没写来源，或者来源丢了
 *
 * 标签只用来「心里有数」，不改存储、不打分。
 */
export const SOURCE_KINDS = ['亲见', '转述', '我推的', '自记', '未验']

/** 一条记忆的来源类型。先看有没有显式写，再按来源字段猜。 */
export function sourceKindOf(record = {}) {
  const explicit = String(record['来源类型'] || '').trim()
  if (SOURCE_KINDS.includes(explicit)) return explicit

  const raw = Array.isArray(record['来源']) ? record['来源'].join(' ') : String(record['来源'] || '')
  const text = raw.toLowerCase()
  if (!text.trim() || /未知|undefined|null/.test(text)) return '未验'
  if (/自己|我推|推断|归纳|整理|判断/.test(text)) return '我推的'
  if (/日记|自述|沉淀/.test(text)) return '自记'
  if (/qq|群|转述|听说|别人|旧聊天/.test(text)) return '转述'
  return '亲见'
}

/** 要不要在注入里写出来：只有「不是亲眼见的」才写，省字。 */
export function needsTag(record = {}) {
  return sourceKindOf(record) !== '亲见'
}
