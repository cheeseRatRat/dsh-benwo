import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { initCore, layout } from '../src/core/store.js'
import { backupAll, manifestOf, verifyManifest, writeManifest } from '../src/core/backup.js'
import { appendLink } from '../src/core/chain.js'
import { verifyCore } from '../tools/verify-core.mjs'

let passed = 0
let failed = 0
const check = async (name, fn) => {
  try {
    await fn()
    passed += 1
    console.log('ok  ' + name)
  } catch (error) {
    failed += 1
    console.log('FAIL ' + name + '\n     ' + error.message)
  }
}

const base = path.join(os.tmpdir(), 'benwo-backup-' + process.pid + '-' + Date.now())
const core = path.join(base, '核')
const backups = path.join(base, '备份')
const presence = path.join(base, '在场.json')
const homeFile = path.join(base, '主人.md')
await fs.mkdir(base, { recursive: true })
await initCore(core)
await fs.writeFile(path.join(core, '人格', '底子.md'), '# 底子\n\n测试用。\n', 'utf8')
await fs.mkdir(path.join(core, '记忆', '长期', '事实'), { recursive: true })
await fs.writeFile(path.join(core, '记忆', '长期', '事实', 'm-1.md'), '一条事实。\n', 'utf8')
await fs.writeFile(presence, JSON.stringify({ personas: { 试: core } }), 'utf8')
await fs.writeFile(homeFile, '主人档案。\n', 'utf8')

let out
await check('备份带清单：路径是相对的、带 sha256', async () => {
  out = await backupAll({
    coreBase: core,
    presenceFile: presence,
    backupBase: backups,
    homeFiles: [homeFile],
  })
  assert.equal(out.ok, true, out.reason)
  assert.ok(out.manifest, ' backupAll 没返回清单路径')
  const manifest = JSON.parse(await fs.readFile(out.manifest, 'utf8'))
  assert.equal(manifest.format, 'benwo-backup/1')
  assert.ok(manifest.files.length >= 3, '清单里的文件太少：' + manifest.files.length)
  for (const file of manifest.files) {
    assert.ok(!file.path.includes('\\'), '路径里不该有反斜杠：' + file.path)
    assert.ok(!/^[A-Za-z]:/.test(file.path), '路径里不该有盘符：' + file.path)
    assert.match(file.sha256, /^[0-9a-f]{64}$/)
  }
  const paths = manifest.files.map((f) => f.path)
  assert.ok(paths.includes('核/人格/底子.md'), '核里的文件没进清单：' + paths.join(','))
  assert.ok(paths.includes('在场.json'), '门禁表没进清单')
  assert.ok(paths.includes('家/主人.md'), '家那一层没进清单')
})

await check('照清单验：是好的', async () => {
  const result = await verifyManifest(out.target)
  assert.equal(result.ok, true, JSON.stringify(result))
})

await check('改了一个字节，验得出来', async () => {
  await fs.writeFile(path.join(out.target, '核', '人格', '底子.md'), '# 底子\n\n改过了。\n', 'utf8')
  const result = await verifyManifest(out.target)
  assert.equal(result.ok, false)
  assert.ok(result.changed.includes('核/人格/底子.md'), JSON.stringify(result.changed))
})

await check('少了一个文件，验得出来', async () => {
  await fs.rm(path.join(out.target, '核', '记忆', '长期', '事实', 'm-1.md'))
  const result = await verifyManifest(out.target)
  assert.equal(result.ok, false)
  assert.ok(result.missing.includes('核/记忆/长期/事实/m-1.md'), JSON.stringify(result.missing))
})

await check('没有清单就明说', async () => {
  const bare = path.join(base, '裸目录')
  await fs.mkdir(bare, { recursive: true })
  const result = await verifyManifest(bare)
  assert.equal(result.ok, false)
  assert.match(result.reason, /manifest/)
})

await check('清单能单独重写一份', async () => {
  const target = path.join(base, '单独')
  await fs.mkdir(path.join(target, '核'), { recursive: true })
  await fs.writeFile(path.join(target, '核', 'a.md'), 'a\n', 'utf8')
  const { file, manifest } = await writeManifest(target)
  assert.equal(manifest.count, 1)
  const parsed = JSON.parse(await fs.readFile(file, 'utf8'))
  assert.equal(parsed.files[0].path, '核/a.md')
  const again = await manifestOf(target)
  assert.equal(again.count, 2, '重算时 manifest.json 自己也算一个文件')
})

await check('核体检：新核（没写过记忆）也算好', async () => {
  const fresh = path.join(base, '新核')
  await initCore(fresh)
  const result = await verifyCore(fresh)
  assert.equal(result.ok, true, JSON.stringify(result.issues))
  assert.equal(result.info.foundation, true)
  assert.equal(result.info.chain, 0)
})

await check('核体检：链通就报好，链被改就报断', async () => {
  const target = path.join(base, '体检核')
  const L = await initCore(target)
  await appendLink(L, { 底子: 'aaa', 库: 'bbb', 条数: 0 })
  await appendLink(L, { 底子: 'aaa', 库: 'ccc', 条数: 1 })
  const good = await verifyCore(target)
  assert.equal(good.ok, true, JSON.stringify(good.issues))
  assert.equal(good.info.chain, 2)

  const raw = await fs.readFile(path.join(target, '状态', 'chain.jsonl'), 'utf8')
  await fs.writeFile(path.join(target, '状态', 'chain.jsonl'), raw.replace('"ccc"', '"ddd"'), 'utf8')
  const bad = await verifyCore(target)
  assert.equal(bad.ok, false)
  assert.ok(bad.issues.some((line) => line.includes('被改过') || line.includes('hash')), bad.issues.join(' / '))
})

await check('核体检：一窝人格（备份包那种放法）能逐个查', async () => {
  const home = path.join(base, '一窝')
  const a = path.join(home, '甲')
  const b = path.join(home, '乙')
  await initCore(a)
  await initCore(b)
  await fs.writeFile(path.join(a, '人格', '底子.md'), '# 甲\n', 'utf8')
  await fs.writeFile(path.join(b, '人格', '底子.md'), '# 乙\n', 'utf8')
  const result = await verifyCore(home)
  assert.equal(result.ok, true, JSON.stringify(result.issues))
  assert.equal(result.info.personas.length, 2)
})

console.log('\n备份清单：' + passed + ' 通过 / ' + failed + ' 失败')
if (failed > 0) process.exit(1)
