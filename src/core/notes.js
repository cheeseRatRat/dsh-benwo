/**
 * 「最近在想的事」（2026-12-03，0.4 第 4 步）。
 *
 * 不是记忆，也不是日记：是咱自己写的一张便条，最多三条、每条一句话。
 * 它进注入（很短），可以随手换——比十条随机记忆更像「一个人脑子里挂着的事」。
 *
 * 文件：`状态/在想.md`，一行一条。
 */
import fs from 'node:fs/promises'
import path from 'node:path'

export const NOTE_MAX = 3
export const NOTE_LEN = 40

const fileOf = (L) => path.join(L.status, '在想.md')

export async function readNotes(L) {
  const raw = await fs.readFile(fileOf(L), 'utf8').catch(() => '')
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-·]\s*/, '').trim())
    .filter(Boolean)
    .slice(0, NOTE_MAX)
}

/** 加一条；满了就把最旧的一条挤掉（头进尾出）。 */
export async function addNote(L, text) {
  const body = String(text || '').trim().slice(0, NOTE_LEN)
  if (!body) return { ok: false, reason: '没写内容。' }
  const notes = await readNotes(L)
  if (notes.includes(body)) return { ok: true, notes, unchanged: true }
  const next = notes.concat(body).slice(-NOTE_MAX)
  await fs.mkdir(path.dirname(fileOf(L)), { recursive: true })
  await fs.writeFile(fileOf(L), next.map((line) => '- ' + line).join('\n') + '\n', 'utf8')
  return { ok: true, notes: next }
}

export async function clearNotes(L) {
  await fs.rm(fileOf(L), { force: true }).catch(() => {})
  return { ok: true, notes: [] }
}

/** 注入里那一行；一条都没有就不出现。 */
export function notesLine(notes = []) {
  if (!Array.isArray(notes) || notes.length === 0) return ''
  return '最近在想：' + notes.map((note) => String(note).slice(0, NOTE_LEN)).join(' / ')
}
