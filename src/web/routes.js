/**
 * 面板的写入口（2026-12-15 从 index.js 挪出来）。
 *
 * 面板点按钮 → 这两条路由 → 这里直接写盘。
 * 活状态走 getter/setter：当前核、在不在场、选中的是谁、隐私、工作区、缓存。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { layout, readAllRecords, writeRecord, readState, writeState, dayOf, initCore, ensureCore, pruneBackups } from '../core/store.js'
import { readPresence, writePresence, claim, release, registerPersona, normPath, presencePath } from '../core/presence.js'
import { settleAll } from '../core/decay.js'
import { verifyChain } from '../core/chain.js'
import { backupAll, moveAll, humanSize } from '../core/backup.js'
import { splitWhy } from '../core/judge.js'
import { readAllExperience, setPinned, saveExperience } from '../core/experience.js'
import { execFile } from 'node:child_process'

export function installPanelRoutes(ctx, deps) {
  const {
    sendJson,
    readJson,
    refresh,
    getLastQuery,
    stateOf,
    getL,
    getActive,
    getCurrentPersona,
    getCurrentCwd,
    setActive,
    setCurrentPersona,
    setPrivateNow,
    setGlobalView,
    clearCaches,
    clearPinned,
    dbg,
    baseDir,
    privacyFile,
    ownerFile,
  } = deps

  ctx.effect(() => {
    const disposers = []
    disposers.push(
      ctx.webServer.register({
        kind: 'exact',
        path: '/benwo/state',
        auth: 'required',
        handler: async (req, res) => {
          try {
            await refresh(getLastQuery())
            sendJson(res, 200, await stateOf())
          } catch (error) {
            dbg('state fail ' + String(error))
            sendJson(res, 500, { error: String(error && error.message ? error.message : error) })
          }
        },
      }),
    )
    disposers.push(
      ctx.webServer.register({
        kind: 'exact',
        path: '/benwo/action',
        auth: 'required',
        handler: async (req, res) => {
          try {
            const body = await readJson(req)
            const L = getL()
            let active = getActive()
            let currentPersona = getCurrentPersona()
            const currentCwd = getCurrentCwd()
            /**
             * 面板上的动作落在「你正在看的那个人」身上，不是「当前在场的那个」。
             * 看 Yuki 的记忆就该读 Yuki 的正文，别拿小蓝的糊弄。
             */
            const panelCore = async () => {
              try {
                const presence = await readPresence(baseDir)
                const who = String(body.persona || presence.selected || '').trim()
                const target = who ? presence.personas[who] : ''
                return target ? layout(target) : L
              } catch {
                return L
              }
            }
            if (body.action === 'settle') {
              const P = await panelCore()
              const { records } = await readAllRecords(P)
              const out = settleAll(records, new Date())
              for (const record of out.records) await writeRecord(P, record)
              // 面板上按的「结算一下」也得把 lastSettle 推进，不然那个字段还是假的。
              const prevState = await readState(P).catch(() => ({}))
              await writeState(P, { ...prevState, lastSettle: new Date().toISOString() })
              await refresh(getLastQuery())
              sendJson(res, 200, { ok: true, text: `结算了 ${out.records.length} 条，动了 ${out.touched} 条` })
              return
            }
            if (body.action === 'chain') {
              const out = await verifyChain(await panelCore())
              sendJson(res, 200, { ok: out.ok, text: out.ok ? '链是好的' : `断在第 ${out.brokenAt} 截：${out.reason}` })
              return
            }
            if (body.action === 'backup') {
              const coreBase = path.dirname(L.root)
              const out = await backupAll({
                coreBase,
                presenceFile: presencePath(baseDir),
                backupBase: path.join(path.dirname(coreBase), '备份'),
                homeFiles: [ownerFile],
              })
              sendJson(res, 200, {
                ok: true,
                text:
                  `备份好了：${out.target}（${out.files} 个文件，${humanSize(out.bytes)}）` +
                  (out.carried && out.carried.length ? ` 家那一层带了：${out.carried.join('、')}` : ''),
              })
              return
            }
            if (body.action === 'loadbackup') {
              const picked = String(body.backup || '').trim()
              if (!picked) {
                sendJson(res, 200, { ok: false, text: '先给咱一个备份目录' })
                return
              }
              const coreBase = path.dirname(L.root)
              // 备份结构是 <stamp>/核/<人格名>；也允许直接指到某一层核目录。
              const inner = path.join(picked, '核')
              const rootDir = (await fs.stat(inner).then((s) => s.isDirectory()).catch(() => false)) ? inner : picked
              const names = []
              try {
                for (const entry of await fs.readdir(rootDir, { withFileTypes: true })) {
                  if (!entry.isDirectory()) continue
                  const has = await fs
                    .stat(path.join(rootDir, entry.name, '人格', '底子.md'))
                    .then(() => true)
                    .catch(() => false)
                  if (has) names.push(entry.name)
                }
              } catch (error) {
                dbg('读备份内容失败 ' + error.message)
              }
              if (!names.length) {
                sendJson(res, 200, { ok: false, text: '这个目录里没找到人格核（要有 人格/底子.md）' })
                return
              }
              // 备份载入 = 还原：把备份内容覆盖到「这个人格现在住的地方」。
              // 不挪登记路径、不生「xxx-载入」分身（2026-11-11 夜，主人试出来的问题）。
              // 覆盖前先把当前核整份留一份，落在 备份/还原前-<时间>，出事能退。
              const stamp = dayOf(new Date()).replace(/-/g, '') + '-' + String(Date.now()).slice(-4)
              const safetyBase = path.join(path.dirname(coreBase), '备份', '还原前-' + stamp)
              let presence = await readPresence(baseDir)
              const done = []
              const failed = []
              for (const name of names) {
                const src = path.join(rootDir, name)
                const dest = presence.personas[name] || path.join(coreBase, name)
                try {
                  const destExists = await fs.stat(dest).then((s) => s.isDirectory()).catch(() => false)
                  if (destExists) {
                    await fs.cp(dest, path.join(safetyBase, name), { recursive: true })
                  }
                  await fs.mkdir(dest, { recursive: true })
                  await fs.cp(src, dest, { recursive: true, force: true })
                  if (!presence.personas[name]) {
                    const reg = registerPersona(presence, name, dest, false)
                    if (reg.ok) presence = reg.presence
                  }
                  done.push(name)
                } catch (error) {
                  failed.push(name + '（' + error.message + '）')
                }
              }
              await writePresence(baseDir, presence)
              await refresh(getLastQuery())
              const kept = await fs.stat(safetyBase).then(() => true).catch(() => false)
              sendJson(res, 200, {
                ok: failed.length === 0,
                text:
                  (done.length ? `覆盖还原好了：${done.join('、')}。` : '一个都没还原成。') +
                  (kept ? ` 还原前的核留在 ${safetyBase}。` : '') +
                  (failed.length ? ` 没成：${failed.join('；')}` : ''),
              })
              return
            }
            if (body.action === 'move') {
              const coreBase = path.dirname(L.root)
              const out = await moveAll({
                coreBase,
                presenceFile: presencePath(baseDir),
                destination: String(body.path || ''),
                readPresence: () => readPresence(baseDir),
                writePresence: (next) => writePresence(baseDir, next),
              })
              if (!out.ok) {
                sendJson(res, 200, { ok: false, text: out.reason })
                return
              }
              setGlobalView(layout(path.join(out.target, path.basename(L.root))))
              await refresh(getLastQuery())
              sendJson(res, 200, { ok: true, text: `搬到 ${out.target} 了（${out.files} 个文件）。在场登记已跟着改。` })
              return
            }
            if (body.action === 'open') {
              // 2026-11-11 夜：默认打开「核的上层」——放着所有人格的那个文件夹，
              // 一眼看得见 小蓝 / 雪奈 / 千奈 / Yuki。路径要转反斜杠，不然 explorer 会退回「文档」。
              const dir = String(body.path || path.dirname(L.root)).replace(/\//g, '\\')
              execFile('explorer.exe', [dir], () => {})
              sendJson(res, 200, { ok: true, text: '打开了：' + dir })
              return
            }
            if (body.action === 'self') {
              const name = String(body.file || '')
              const P = await panelCore()
              const dir = String(body.where || '') === '自述' ? P.self : P.diary
              const text = await fs.readFile(path.join(dir, name), 'utf8').catch(() => '')
              sendJson(res, 200, { ok: Boolean(text), text: text || '没有这一篇。' })
              return
            }
            if (body.action === 'record') {
              const P = await panelCore()
              const { records } = await readAllRecords(P)
              const hit = records.find((record) => record.id === body.id)
              if (!hit) {
                sendJson(res, 200, { ok: false, text: '没找到这条记忆。' })
                return
              }
              // 面板展示：detail 已经由 splitWhy 剥掉「看见了什么：」那层壳，
              // 只剩「为什么值得记：」这一个标签——两条分工的东西，加一次就够。
              const shown = splitWhy(hit.body)
              const text = shown.why ? `${shown.detail}\n\n为什么值得记：${shown.why}` : shown.detail
              sendJson(res, 200, { ok: true, text, name: hit['名'], kind: hit['类型'] })
              return
            }
            if (body.action === 'pin' || body.action === 'unpin') {
              const P = await panelCore()
              const { list } = await readAllExperience(P)
              const exp = list.find((item) => item['名'] === body.name)
              if (!exp) {
                sendJson(res, 200, { ok: false, text: '没找到这条经验。' })
                return
              }
              await setPinned(exp, body.action === 'pin')
              clearPinned()
              await refresh(getLastQuery())
              sendJson(res, 200, { ok: true, text: body.action === 'pin' ? `「${exp['名']}」改成常驻。` : `「${exp['名']}」取消常驻。` })
              return
            }
            if (body.action === 'register') {
              const name = String(body.persona || '').trim()
              const target = String(body.root || '').trim()
              if (!name || !target) {
                sendJson(res, 200, { ok: false, text: '名字和核路径都要填。' })
                return
              }
              const foundation = String(body.foundation || '').trim()
              const had = await fs
                .stat(layout(target).foundation)
                .then(() => true)
                .catch(() => false)
              // 新家先立起来。给了人设就照人设写底子，没给就用模板。
              await initCore(target, foundation ? { foundation: foundation + '\n' } : {})
              const presenceNow = await readPresence(baseDir)
              const out = registerPersona(presenceNow, name, target, true)
              if (!out.ok) {
                sendJson(res, 200, { ok: false, text: '没登记成：' + out.reason })
                return
              }
              await writePresence(baseDir, out.presence)
              await refresh(getLastQuery())
              dbg('register persona ' + name)
              sendJson(res, 200, {
                ok: true,
                text:
                  `建好了：${name} 住在 ${target}` +
                  (had
                    ? '。那个文件夹原来就有底子，没覆盖你写的。'
                    : foundation
                      ? '。人设照你写的存进底子了，下一轮就能用。'
                      : '。用的是模板底子，想改就点她然后「编辑底子」。'),
              })
              return
            }
            if (body.action === 'persona-delete') {
              // 「离别」。两道确认：先确认一次，再亲手打名字。
              // 默认先在 备份\离别\ 留一份后手；勾了「彻底删掉」才真的不留。
              const name = String(body.persona || '').trim()
              const typed = String(body.confirm || '').trim()
              const hard = Boolean(body.hard)
              const presenceNow = await readPresence(baseDir)
              const target = presenceNow.personas[name]
              if (!target) {
                sendJson(res, 200, { ok: false, text: `没有「${name}」这个人格。` })
                return
              }
              if (typed !== name) {
                sendJson(res, 200, { ok: false, text: '名字打得不一样，没动。' })
                return
              }
              if (Object.keys(presenceNow.personas).length <= 1) {
                sendJson(res, 200, { ok: false, text: '只剩她一个了。核里总得有人。' })
                return
              }
              if (active && normPath(currentPersona) === normPath(name)) {
                sendJson(res, 200, {
                  ok: false,
                  text: `「${name}」正在这个窗口里。先去人格页换成别人（或结束启用），再离别。`,
                })
                return
              }
              let kept = ''
              try {
                if (!hard) {
                  const farewellBase = path.join(path.dirname(path.dirname(L.root)), '备份', '离别')
                  await fs.mkdir(farewellBase, { recursive: true })
                  kept = path.join(farewellBase, `${name}-${Date.now()}`)
                  await fs.cp(target, kept, { recursive: true })
                }
                await fs.rm(target, { recursive: true, force: true })
              } catch (error) {
                sendJson(res, 200, { ok: false, text: '删的时候出错了：' + error.message })
                return
              }
              const personas = { ...presenceNow.personas }
              delete personas[name]
              const workspaces = {}
              for (const [ws, who] of Object.entries(presenceNow.workspaces || {})) {
                if (who !== name) workspaces[ws] = who
              }
              const remaining = Object.keys(personas)
              const selected = presenceNow.selected === name ? remaining[0] || '' : presenceNow.selected
              await writePresence(baseDir, { ...presenceNow, personas, workspaces, selected })
              clearPinned()
              await refresh(getLastQuery())
              dbg('persona-delete ' + name + (hard ? ' (彻底)' : ' (留了一份)'))
              sendJson(res, 200, {
                ok: true,
                text:
                  `离别了：${name}。文件夹已经删掉，登记也摘了。` +
                  (hard ? '没留后手——你选的。' : `后手留在 ${kept}，确认不要了就去删掉那个文件夹。`),
              })
              return
            }
            if (body.action === 'claim' || body.action === 'release') {
              const presence = await readPresence(baseDir)
              const cwd = String(body.path || currentCwd || '')
              if (!cwd) {
                sendJson(res, 200, { ok: false, text: '还不知道是哪个工作区——先在这里说一句话，再点一次。' })
                return
              }
              if (body.action === 'claim') {
                const out = claim(presence, cwd, String(body.persona || presence.selected || ''))
                if (!out.ok) {
                  sendJson(res, 200, { ok: false, text: out.reason })
                  return
                }
                try {
                  await ensureCore(out.root)
                } catch (error) {
                  sendJson(res, 200, { ok: false, text: '核读不了：' + error.message })
                  return
                }
                await writePresence(baseDir, out.presence)
                // 只有「就是这个窗口」才当场变成在场；别的工作区登记着，下次打开才生效。
                if (normPath(cwd) !== normPath(currentCwd)) {
                  sendJson(res, 200, {
                    ok: true,
                    text: `「${path.basename(cwd)}」登记好了：用「${out.persona}」。那个窗口下次打开时才生效。`,
                  })
                  return
                }
                setGlobalView(layout(out.root))
                { active = true; setActive(true) }
                { currentPersona = out.persona; setCurrentPersona(out.persona) }
                await refresh(getLastQuery())
                sendJson(res, 200, { ok: true, text: `「${path.basename(cwd)}」启用了「${out.persona}」。` })
                return
              }
              const out = release(presence, cwd)
              if (!out.ok) {
                sendJson(res, 200, { ok: false, text: '这个工作区本来就没启用。' })
                return
              }
              await writePresence(baseDir, out.presence)
              if (normPath(cwd) !== normPath(currentCwd)) {
                sendJson(res, 200, {
                  ok: true,
                  text: `「${path.basename(cwd)}」结束启用了。那个窗口下次打开就不带人格了。`,
                })
                return
              }
              { active = false; setActive(false) }
              { currentPersona = ''; setCurrentPersona('') }
              personaCache = ''
              memoryCache = ''
              sendJson(res, 200, { ok: true, text: `「${path.basename(cwd)}」结束启用了，现在是个普通窗口。` })
              return
            }
            if (body.action === 'privacy') {
              const cwd = String(body.path || currentCwd || '')
              if (!cwd) {
                sendJson(res, 200, { ok: false, text: '还不知道是哪个工作区。' })
                return
              }
              let flags = {}
              try {
                flags = JSON.parse(await fs.readFile(privacyFile, 'utf8')) || {}
              } catch {}
              const key = normPath(cwd)
              if (body.on) flags[key] = true
              else delete flags[key]
              await fs.mkdir(baseDir, { recursive: true })
              await fs.writeFile(privacyFile, JSON.stringify(flags, null, 2) + '\n', 'utf8')
              setPrivateNow(Boolean(flags[key]))
              sendJson(res, 200, {
                ok: true,
                text: body.on
                  ? `「${path.basename(cwd)}」开了隐私模式：这段日子只说给彼此听，不写记忆；想留痕就写自述。`
                  : `「${path.basename(cwd)}」隐私模式关了，记忆照常写。`,
              })
              return
            }
            if (body.action === 'select') {
              const presence = await readPresence(baseDir)
              const who = String(body.persona || '')
              if (!presence.personas[who]) {
                sendJson(res, 200, { ok: false, text: '没有这个人格。' })
                return
              }
              await writePresence(baseDir, { ...presence, selected: who })
              sendJson(res, 200, { ok: true, text: `全局选中人格：${who}` })
              return
            }
            if (body.action === 'owner') {
              const text = String(body.text || '')
              if (text.length > 4000) {
                sendJson(res, 200, { ok: false, text: '太长了，掐到 4000 字以内。' })
                return
              }
              await fs.mkdir(baseDir, { recursive: true })
              await fs.writeFile(ownerFile, text.trim() ? text.trim() + '\n' : '', 'utf8')
              await refresh(getLastQuery())
              sendJson(res, 200, { ok: true, text: text.trim() ? '用户档案存好了，下一轮就带上。' : '清空了。' })
              return
            }
            if (body.action === 'persona-write') {
              // 主人改底子用的。小蓝自己改不了底子（工具只给可改层），但造她的人可以。
              const text = String(body.text || '')
              if (!text.trim()) {
                sendJson(res, 200, { ok: false, text: '空的就别存了——底子是她的骨头。' })
                return
              }
              if (text.length > 200000) {
                sendJson(res, 200, { ok: false, text: '太长了，掐到 20 万字以内。' })
                return
              }
              const P = await panelCore()
              const backup = P.foundation + '.bak-' + Date.now()
              await fs.copyFile(P.foundation, backup).catch(() => {})
              // 只留最新一份（2026-11-20）。
              await pruneBackups(P.persona, /^底子\.md\.bak-\d+$/, path.basename(backup))
              await fs.writeFile(P.foundation, text, 'utf8')
              await refresh()
              dbg('persona-write 底子 ' + String(body.persona || ''))
              sendJson(res, 200, {
                ok: true,
                text: `底子保存好了（${text.length} 字）。旧版收在 ${path.basename(backup)}，下一轮注入就用新的。`,
              })
              return
            }
            if (body.action === 'skill-save') {
              const name = String(body.name || '').trim()
              if (!name) {
                sendJson(res, 200, { ok: false, text: '技能总得有个名字。' })
                return
              }
              const bodyText = String(body.body || '').trim()
              if (!bodyText) {
                sendJson(res, 200, { ok: false, text: '正文还空着。' })
                return
              }
              const category = String(body.category || '未分类').trim() || '未分类'
              const triggers = String(body.triggers || '')
                .split(/[,，、\s]+/)
                .map((item) => item.trim())
                .filter(Boolean)
              const P = await panelCore()
              const original = String(body.originalName || '').trim()
              const saved = await saveExperience(P, {
                '名': name,
                '分类': category,
                '触发': triggers,
                body: bodyText,
                '来源': ['面板:' + dayOf(new Date())],
              })
              // 改过名字或换过分类：旧文件要挪走，不然工坊里会出现两条同名。
              if (original) {
                const { list } = await readAllExperience(P)
                const old = list.filter((exp) => exp['名'] === original)
                for (const exp of old) {
                  if (exp.file && saved && exp.file !== saved.file) {
                    await fs.rm(exp.file, { force: true })
                  }
                }
              }
              await refresh(getLastQuery())
              sendJson(res, 200, { ok: true, text: `「${name}」存进工坊了（分类：${category}）。` })
              return
            }
            if (body.action === 'skill-read') {
              const P = await panelCore()
              const { list } = await readAllExperience(P)
              const hit = list.filter((exp) => exp['名'] === String(body.name || ''))[0]
              if (!hit) {
                sendJson(res, 200, { ok: false, text: '没找到这条技能。' })
                return
              }
              sendJson(res, 200, {
                ok: true,
                text: String(hit.body || ''),
                name: hit['名'],
                category: hit['分类'],
                triggers: hit['触发'] || [],
              })
              return
            }
            if (body.action === 'skill-delete') {
              const P = await panelCore()
              const { list } = await readAllExperience(P)
              const hit = list.filter((exp) => exp['名'] === String(body.name || ''))[0]
              if (!hit || !hit.file) {
                sendJson(res, 200, { ok: false, text: '没找到这条技能。' })
                return
              }
              await fs.rm(hit.file, { force: true })
              await refresh(getLastQuery())
              sendJson(res, 200, { ok: true, text: `「${hit['名']}」删掉了。` })
              return
            }
            if (body.action === 'mkdir') {              const name = String(body.name || '').trim()
              if (!name) {
                sendJson(res, 200, { ok: false, text: '分类要有个名字。' })
                return
              }
              if (/[\\/:*?"<>|]/.test(name) || name.startsWith('.')) {
                sendJson(res, 200, { ok: false, text: '名字里别带 \\ / : * ? " < > | 和开头的点。' })
                return
              }
              const dir = path.join((await panelCore()).exp, name)
              if (await fs.stat(dir).then(() => true).catch(() => false)) {
                sendJson(res, 200, { ok: false, text: `分类「${name}」已经有了。` })
                return
              }
              await fs.mkdir(dir, { recursive: true })
              await refresh(getLastQuery())
              sendJson(res, 200, { ok: true, text: `建好分类「${name}」。` })
              return
            }
            sendJson(res, 400, { ok: false, text: '不认识的 action' })
          } catch (error) {
            dbg('action fail ' + String(error))
            sendJson(res, 500, { ok: false, text: String(error && error.message ? error.message : error) })
          }
        },
      }),
    )
    return () => {
      for (const dispose of disposers) {
        try {
          if (typeof dispose === 'function') dispose()
        } catch {}
      }
    }
  })
}
