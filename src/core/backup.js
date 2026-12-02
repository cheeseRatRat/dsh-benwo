/**
 * 家务：备份与换位置。
 *
 * 这两件事**不碰任何记忆内容**，只搬文件夹、改在场登记。
 * 所以它们可以走面板的按钮（跟「写记忆」不是一回事）。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'

const copyTree = async (from, to) => {
  await fs.mkdir(to, { recursive: true })
  for (const entry of await fs.readdir(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name)
    const dst = path.join(to, entry.name)
    if (entry.isDirectory()) await copyTree(src, dst)
    else await fs.copyFile(src, dst)
  }
}

const sizeOf = async (dir) => {
  let bytes = 0
  let files = 0
  const walk = async (current) => {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(full)
      else {
        const stat = await fs.stat(full)
        bytes += stat.size
        files += 1
      }
    }
  }
  await walk(dir)
  return { bytes, files }
}

/**
 * 备份：整栋楼 + 门禁表 + 家那一层该带走的东西。
 *
 * 家那一层不是全都带：在场.json / 隐私.json 里存的是绝对路径，
 * 换台机器、换个盘符就失效了，硬带过去只会指错路。
 * 但主人档案和记录力度是「人的偏好」，不属于哪台机器，必须跟着走。
 */
export async function backupAll({ coreBase, presenceFile, backupBase, homeFiles = [], now = new Date() }) {
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-')
  const target = path.join(backupBase, stamp)
  await copyTree(coreBase, path.join(target, '核'))
  try {
    await fs.copyFile(presenceFile, path.join(target, '在场.json'))
  } catch {}
  const carried = []
  for (const file of homeFiles) {
    if (!file) continue
    try {
      await fs.mkdir(path.join(target, '家'), { recursive: true })
      await fs.copyFile(file, path.join(target, '家', path.basename(file)))
      carried.push(path.basename(file))
    } catch {}
  }
  const { bytes, files } = await sizeOf(target)
  /**
   * 写完清单再报成功（2026-12-03）。
   * 清单在 copy 之后、sizeOf 之前写，所以它自己也在统计里——
   * 但 manifestOf 会跳过自己，verify 也不会把自指算进去。
   */
  const manifest = await writeManifest(target)
  return { ok: true, target, files, bytes, carried, manifest: manifest.file, manifestCount: manifest.manifest.count }
}

/**
 * 换位置：把整栋楼搬到新地方，再改门禁表里的路径。
 * 先复制、核对、再删旧的——宁可多占一会儿盘，也不冒险先删。
 */
export async function moveAll({ coreBase, presenceFile, destination, readPresence, writePresence }) {
  const source = path.resolve(coreBase)
  const target = path.resolve(destination)
  if (source === target) return { ok: false, reason: '新位置和旧位置一样' }
  try {
    await fs.access(target)
    const entries = await fs.readdir(target)
    if (entries.length > 0) return { ok: false, reason: '新位置不是空目录：' + target }
  } catch {}

  await copyTree(source, target)
  const before = await sizeOf(source)
  const after = await sizeOf(target)
  if (before.files !== after.files) {
    return { ok: false, reason: `复制不完整：旧 ${before.files} 个文件，新 ${after.files} 个` }
  }

  const presence = await readPresence()
  const personas = {}
  for (const [name, root] of Object.entries(presence.personas || {})) {
    const normalized = String(root).replace(/\\/g, '/')
    personas[name] = normalized.startsWith(source.replace(/\\/g, '/'))
      ? normalized.replace(source.replace(/\\/g, '/'), target.replace(/\\/g, '/'))
      : root
  }
  await writePresence({ ...presence, personas })

  // 核对完才删旧的
  await fs.rm(source, { recursive: true, force: true })
  return { ok: true, target, files: after.files, bytes: after.bytes, personas }
}

/**
 * 备份清单（2026-12-03）：每个文件的相对路径 + 字节数 + sha256。
 *
 * 为什么要有：核要能丢到网盘、丢到另一台机器。只拷文件夹，到了那边
 * 少一个文件、坏一个字节，没人知道。有了 manifest，解包后能当场验。
 * 路径一律用「/」分隔、相对备份根，不带盘符——换台机器也认。
 */
export async function manifestOf(root) {
  const files = []
  const walk = async (current) => {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(full)
      else {
        const stat = await fs.stat(full)
        const hash = crypto.createHash('sha256').update(await fs.readFile(full)).digest('hex')
        files.push({
          path: path.relative(root, full).replace(/\\/g, '/'),
          bytes: stat.size,
          sha256: hash,
        })
      }
    }
  }
  await walk(root)
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return {
    format: 'benwo-backup/1',
    createdAt: new Date().toISOString(),
    count: files.length,
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    files,
  }
}

/** 把清单写进备份根：manifest.json。它自己不进清单，免得自指。 */
export async function writeManifest(root, data = null) {
  const manifest = data || (await manifestOf(root))
  const file = path.join(root, 'manifest.json')
  await fs.writeFile(file, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  return { file, manifest }
}

/**
 * 验一遍：拿 manifest.json 跟磁盘上的实际文件比。
 * 返回 missing / changed / extra 三类，空就是好的。
 */
export async function verifyManifest(root) {
  const raw = await fs.readFile(path.join(root, 'manifest.json'), 'utf8').catch(() => '')
  if (!raw) return { ok: false, reason: '没有 manifest.json', missing: [], changed: [], extra: [] }
  let saved
  try {
    saved = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'manifest.json 不是合法 JSON', missing: [], changed: [], extra: [] }
  }
  const actual = await manifestOf(root)
  const savedMap = new Map((Array.isArray(saved.files) ? saved.files : []).map((file) => [file.path, file]))
  const missing = []
  const changed = []
  const extra = []
  for (const file of actual.files) {
    if (file.path === 'manifest.json') continue
    const before = savedMap.get(file.path)
    if (!before) extra.push(file.path)
    else if (before.sha256 !== file.sha256 || before.bytes !== file.bytes) changed.push(file.path)
    savedMap.delete(file.path)
  }
  for (const key of savedMap.keys()) if (key !== 'manifest.json') missing.push(key)
  return { ok: missing.length === 0 && changed.length === 0, missing, changed, extra }
}

export async function dirStats(dir) {
  try {
    return await sizeOf(dir)
  } catch {
    return { bytes: 0, files: 0 }
  }
}

export function humanSize(bytes) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}
