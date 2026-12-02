/**
 * 「忽然想起」（2026-12-03，0.4 第 4 步）。
 *
 * 每天最多浮一条：强度不高、但重要度高的旧记忆。
 * 不按关键词——就是随机想起来的。浮过的记下来，别天天同一条。
 *
 * 文件：`状态/忽然想起.json`，只记 { day, id }。
 */
import fs from 'node:fs/promises'
import path from 'node:path'

const fileOf = (L) => path.join(L.status, '忽然想起.json')

export async function readSudden(L) {
  const raw = await fs.readFile(fileOf(L), 'utf8').catch(() => '')
  if (!raw.trim()) return { day: '', id: '' }
  try {
    const data = JSON.parse(raw.replace(/^\uFEFF/, ''))
    return { day: String((data && data.day) || ''), id: String((data && data.id) || '') }
  } catch {
    return { day: '', id: '' }
  }
}

/**
 * 挑一条。条件：活着、浮得起来、重要度过线、强度别太高（太高的已经在常驻里了）。
 * @param rng - 测试时可注入固定随机
 */
export function pickSudden(records = [], { excludeId = '', minImportance = 4, maxStrength = 45, rng = Math.random } = {}) {
  const pool = records.filter((record) => {
    if (!record || !record.id || record.id === excludeId) return false
    const status = String(record['状态'] || '')
    if (status === '被取代' || status === '已完成' || status === '作罢' || status === '已内化') return false
    const importance = Number(record['重要度']) || 0
    const strength = Number(record['强度']) || 0
    return importance >= minImportance && strength <= maxStrength && !!(record['名'] || record.body)
  })
  if (pool.length === 0) return null
  return pool[Math.floor(rng() * pool.length) % pool.length]
}

export async function writeSudden(L, { day = '', id = '' } = {}) {
  await fs.mkdir(path.dirname(fileOf(L)), { recursive: true })
  await fs.writeFile(fileOf(L), JSON.stringify({ version: 1, day, id }, null, 2) + '\n', 'utf8')
  return { ok: true }
}

/** 注入里那一行：很短，一条记忆，带日期。 */
export function suddenLine(record, dayOf) {
  if (!record) return ''
  const name = String(record['名'] || record.body || '').slice(0, 24)
  const day = String(record['首次'] || '').slice(0, 10)
  return `忽然想起：${name}${day ? `（${day}）` : ''}`
}
