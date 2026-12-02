/**
 * 文档一致性（2026-11-12）。
 *
 * 病：代码连改三轮，文档停在定稿那天——版本号、包名、测试数、工具数、预算全对不上。
 * 不是忘了写，是**没有任何东西在改代码时提醒「文档也该改」**。
 *
 * 这份测试只盯「可以机械核对」的数字：版本、工具数、测试文件数、注入预算、类型数。
 * 描述性内容靠人看，数字靠测试。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BUDGET_TOTAL,
  BUDGET_TODAY,
  BUDGET_FLOATING,
  BUDGET_LAST,
  BUDGET_STATUS,
  FLOATING_LIMIT,
} from '../src/core/inject.js'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const read = (p) => fs.readFile(path.join(root, p), 'utf8')

let passed = 0
let failed = 0
const check = async (name, fn) => {
  try {
    await fn()
    passed += 1
  } catch (error) {
    failed += 1
    console.error('FAIL', name, '—', error.message)
  }
}

const pkg = JSON.parse(await read('package.json'))
const index = await read('index.js')
const install = await read('docs/安装到新机器.md')
const memory = await read('docs/记忆是怎么运转的.md')
const archive = await read('docs/工程档案.md')

// 工具定义可能拆在 src/tools/ 里了（2026-12-03），两处一起数
const toolDir = path.join(root, 'src', 'tools')
const toolSrc = [index]
for (const name of await fs.readdir(toolDir).catch(() => [])) {
  if (name.endsWith('.js')) toolSrc.push(await fs.readFile(path.join(toolDir, name), 'utf8'))
}
const toolNames = new Set(toolSrc.flatMap((text) => [...text.matchAll(/name: '(benwo_[a-z]+)'/g)].map((m) => m[1])))
const testFiles = new Set(pkg.scripts.test.match(/node test\/[a-z0-9-]+\.test\.mjs/g) || [])

await check('版本号：安装文档跟 package.json 一致', () => {
  assert.ok(
    install.includes(`插件 ${pkg.version}`),
    `安装文档里找不到「插件 ${pkg.version}」——改版本号时记得一起改文档`,
  )
})

await check('工具数：代码、文档、安装步骤三处一致', () => {
  assert.equal(toolNames.size, 10, `代码里已经是 ${toolNames.size} 个工具：${[...toolNames].join('、')}`)
  assert.ok(install.includes('工具十个'), '安装文档没写「工具十个」')
})

await check('测试文件数：安装文档跟 scripts.test 一致', () => {
  const n = testFiles.size
  assert.ok(install.includes(`${n} 个测试文件`), `安装文档没写「${n} 个测试文件」`)
  assert.ok(install.includes(`${n} 个文件全绿`), `安装文档没写「${n} 个文件全绿」`)
  assert.ok(archive.includes(`测试 ${n} 文件`), `工程档案没写「测试 ${n} 文件」`)
})

await check('注入预算：记忆文档跟 BUDGET_* 常量一致', () => {
  assert.ok(memory.includes(`${BUDGET_TOTAL} 个字`), `记忆文档没写「${BUDGET_TOTAL} 个字」`)
  assert.ok(
    memory.includes(`| 【上次】（有经历就放经历） | ${BUDGET_LAST} |`),
    `【上次】预算对不上（代码 ${BUDGET_LAST}）`,
  )
  assert.ok(
    memory.includes(`| 【今天记录】 | ${BUDGET_TODAY} |`),
    `【今天记录】预算对不上（代码 ${BUDGET_TODAY}）`,
  )
  assert.ok(
    memory.includes(`| 【相关记忆】（最像的 ${FLOATING_LIMIT} 条） | ${BUDGET_FLOATING} |`),
    `【相关记忆】行对不上（代码 ${BUDGET_FLOATING} 字 / ${FLOATING_LIMIT} 条）`,
  )
  assert.ok(
    memory.includes(`| 【状态】 | ${BUDGET_STATUS} |`),
    `【状态】预算对不上（代码 ${BUDGET_STATUS}）`,
  )
})

await check('类型数：记忆文档写的是八种', () => {
  assert.ok(memory.includes('八种'), '记忆文档没写「八种」类型')
})

await check('文档没有乱码（UTF-8 被当 ANSI 读写过的痕迹）', async () => {
  /**
   * 2026-12-03 踩过：用 PowerShell 的 Get-Content -Raw（默认 ANSI）读、再 Set-Content 写回，
   * 中文文档会变成「鎼埌鏂版満鍣?」这种双编码乱码。这里盯住几个最常见的前缀字。
   */
  const names = (await fs.readdir(path.join(root, 'docs'))).filter((name) => name.endsWith('.md'))
  for (const name of names) {
    const text = await read(path.join('docs', name))
    for (const bad of ['锛', '銆', '鈥', '鎼', '鏂']) {
      assert.ok(!text.includes(bad), `${name} 里有乱码「${bad}」——多半是被 PowerShell 用 ANSI 读过又写回去了`)
    }
  }
})

console.log(`文档一致性 ${passed} 通过 / ${failed} 失败`)
if (failed > 0) process.exit(1)
