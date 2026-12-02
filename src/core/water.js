/**
 * 水位（0.4）：注入攒到一定量，就该自己折叠。
 *
 * 背景：DSH 只在渲染文本变化时追加一条注入；所以一天里每写一条记忆、
 * 每换一天，历史里就多一截。攒到后面，旧注入会把真正新的东西压住。
 *
 * 做法不是让别的模型总结，而是**提醒她自己折**：写一段经历
 * （`benwo_self` where 写「经历」），折完这一段就把计数清零。
 *
 * 这个模块只算数：不读盘、不写盘。
 */

/** 默认水位：一个会话累计带过这么多字的旧注入，就提醒折叠。 */
export const WATER_LEVEL = 9000

/** 现在攒了多少。 */
export function used(state) {
  const n = Number(state && state.chars)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** 到线了吗。 */
export function shouldFold(state, { level = WATER_LEVEL } = {}) {
  return used(state) >= Math.max(1, Number(level) || WATER_LEVEL)
}

/**
 * 记一次注入。
 * 文本没变（宿主不会追加）就不计数；变了才加——和宿主的去重口径对齐。
 */
export function noteInjected(state, { text = '', last = '' } = {}) {
  const body = String(text || '')
  const chars = used(state)
  if (!body || body === String(last || '')) return { chars, last: String(last || '') }
  return { chars: chars + [...body].length, last: body }
}

/** 折完了：计数清零，但记住上一份文本和折的是哪一天。 */
export function afterFold(state, day = '') {
  return { chars: 0, last: String((state && state.last) || ''), foldedDay: String(day || '') }
}
