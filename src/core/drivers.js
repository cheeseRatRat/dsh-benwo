/**
 * 驱动（2026-12-03）：同一个核，被不同的入口叫醒。
 *
 * 三种驱动：
 *   chat   —— 有人说话（桌面 / QQ 私聊 / 群聊）
 *   wake   —— 没人说话，是她自己醒的（日程、定时器）
 *   system —— 面板、诊断、后台整理这类没有"这一轮"的调用
 *
 * 驱动只决定「这一轮带什么」，不决定「记到哪儿」——
 * 写回永远是同一个核、同一条时间线，这是防"鱼格分裂"的根本。
 *
 * 这个模块是纯函数：不读盘、不碰记录。
 */

export const CHANNELS = ['desktop', 'qq-dm', 'qq-group', 'bili', 'wake', 'system']
export const AUDIENCES = ['owner', 'guest', 'group', 'self']

/**
 * @param input - { channel, wake, audience, driver }
 * @returns 归一化后的驱动描述
 */
export function normalizeDriver(input = {}) {
  const raw = typeof input === 'string' ? { driver: input } : input || {}
  const channel = String(raw.channel || (raw.driver === 'wake' || raw.wake === true ? 'wake' : 'desktop'))
  const isWake = raw.wake === true || raw.driver === 'wake' || channel === 'wake'
  const kind = isWake ? 'wake' : raw.driver === 'system' || channel === 'system' ? 'system' : 'chat'

  // 谁在看：没人说话时是自己；桌面默认是主人；群聊是 group；来客私聊是 guest。
  let audience = String(raw.audience || '')
  if (!audience) {
    if (kind === 'wake') audience = 'self'
    else if (channel === 'qq-group') audience = 'group'
    else if (channel === 'qq-dm' || channel === 'bili') audience = 'guest'
    else audience = 'owner'
  }
  if (!AUDIENCES.includes(audience)) audience = 'owner'

  return {
    kind,
    channel: CHANNELS.includes(channel) ? channel : 'desktop',
    audience,
    /**
     * 只有「有人问」的轮才召回相关记忆。
     * 叫醒轮没有问句，带相关记忆等于拿噪音占位置（2026-12-03 定）。
     */
    includeRecall: kind === 'chat',
    /** 叫醒轮要带日程 / 便条 / 上次——这些还没有数据位，先留开关。 */
    includeSchedule: kind === 'wake',
    /** 谁能看私密内容：只有主人和自己。群、来客默认看不到。 */
    allowPrivate: audience === 'owner' || audience === 'self',
  }
}

/**
 * 这条记忆能不能给这个场合看。
 * 目前记录里还没有 `私密` 字段，先按「有就照它，没有就看场合」。
 *
 * @param record - 一条长期记忆
 * @param driver - normalizeDriver 的结果
 */
export function audienceAllows(record, driver) {
  if (!driver || driver.allowPrivate) return true
  if (!record) return false
  // 留一个显式字段：群聊/来客轮里，标了私密的记录一律不带。
  return record['私密'] !== true
}
