/**
 * 面板状态（2026-12-15 从 index.js 挪出来）。
 *
 * 只读：把「你正在看的那个人」的全套状态拼给面板。
 * 活状态（当前核 / 在场 / 选中的是谁 / 隐私 / 第几轮 / 记忆缓存）走 getter，
 * 免得模块抓到启动那一刻的旧值。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { layout, dayOf, readToday, readAllRecords } from '../core/store.js'
import { readPresence } from '../core/presence.js'
import { readEditable, readPortrait, readLedger, evaluate, portraitReady } from '../core/persona.js'
import { readKnowledge } from '../core/knowledge.js'
import { verifyChain } from '../core/chain.js'
import { readAllExperience } from '../core/experience.js'
import { dirStats, humanSize } from '../core/backup.js'
import { settleRecord, phraseFor } from '../core/decay.js'
import { charCount } from '../core/inject.js'

export function createPanelState({
  baseDir,
  ownerFile,
  privacyFile,
  getL,
  getActive,
  getCurrentPersona,
  getCurrentTurn,
  getCurrentCwd,
  getPrivateNow,
  getMemoryCache,
  dbg,
}) {
  /** 日记（按天）和自述（自由）都读得出，谁看谁的那份。 */
  const listPages = async (where, view = getL()) => {
    const dir = where === '自述' ? view.self : view.diary
    const names = []
    const mtime = new Map()
    /**
     * 递归进去（2026-11-18）。沉淀页在 `自述\沉淀\` 子目录里，
     * 原来只读顶层，结果面板上根本看不见它——自己写的沉淀，自己都找不到。
     * 子目录的条目带前缀显示（`沉淀\沉淀-2026-11-18.md`）。
     */
    const walk = async (base, prefix = '') => {
      const entries = await fs.readdir(base, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        const full = path.join(base, entry.name)
        if (entry.isDirectory()) {
          await walk(full, prefix + entry.name + '\\')
          continue
        }
        if (!entry.name.endsWith('.md')) continue
        const rel = prefix + entry.name
        names.push(rel)
        const stat = await fs.stat(full).catch(() => null)
        if (stat) mtime.set(rel, stat.mtimeMs)
      }
    }
    await walk(dir)
    /**
     * 按修改时间排，新的在前（2026-11-18）。
     *
     * 以前按文件名字典序排：日记是 `2026-11-18.md`，正好；自述是拿标题命名的
     * （「壳子和本体」「今晚，只写给自己」），按字排出来是乱的，看不出先后。
     * 顺手把日期一起给出去，面板能显示「哪天 · 标题」。
     */
    names.sort((a, b) => (mtime.get(b) || 0) - (mtime.get(a) || 0))
    const items = []
    for (const name of names) {
      const text = await fs.readFile(path.join(dir, name), 'utf8').catch(() => '')
      const preview = text
        .split(/\r?\n/)
        .map((line) => line.replace(/^[#>\-\s]+/, '').trim())
        .filter(Boolean)
        .slice(0, 2)
        .join(' / ')
        .slice(0, 60)
      const at = mtime.get(name)
      items.push({ file: name, preview, day: at ? dayOf(new Date(at)) : '' })
    }
    return items
  }

  const stateOf = async () => {
    const L = getL()
    const active = getActive()
    const currentPersona = getCurrentPersona()
    const privateNow = getPrivateNow()
    const currentCwd = getCurrentCwd()
    const currentTurn = getCurrentTurn()
    const memoryCache = getMemoryCache()
    const now = new Date()
    const presence = await readPresence(baseDir)
    // 面板可能在任何一轮之前被打开：这时按登记表找「该看哪一份」，别拿旧路径读空气。
    const picked = String(presence.selected || '').trim()
    const pickedRoot = picked ? presence.personas[picked] : ''
    const pickedAlive = pickedRoot
      ? await fs.stat(path.join(pickedRoot, '人格', '底子.md')).then(() => true).catch(() => false)
      : false
    // 面板跟着「你看的那个人」走：点谁就看谁的全套，不是只看当前在场的那个。
    const view = pickedAlive ? layout(pickedRoot) : L
    const coreBase = path.dirname(view.root)
    const backupBase = path.join(path.dirname(coreBase), '备份')
    const sizes = await dirStats(view.root)
    const today = await readToday(view, dayOf(now))
    // 过去的「今天」文件：不注入、不进召回，但也不该凭空消失。
    // 没有这个入口，昨天的流水就等于扔了——面板只认今天。
    const pastDays = []
    try {
      const names = (await fs.readdir(view.today)).filter((name) => /^\d{4}-\d{2}-\d{2}\.md$/.test(name))
      names.sort().reverse()
      for (const name of names.slice(0, 60)) {
        const date = name.replace(/\.md$/, '')
        if (date === dayOf(now)) continue
        const lines = await readToday(view, date)
        if (lines.length > 0) pastDays.push({ date, lines })
      }
    } catch (error) {
      dbg('往日读不出来 ' + error.message)
    }
    const { records } = await readAllRecords(view)
    const { list: experiences } = await readAllExperience(view)
    const chain = await verifyChain(view)
    const foundation = await fs.readFile(view.foundation, 'utf8').catch(() => '')
    const editable = await readEditable(view)
    const portrait = await readPortrait(view)
    // 人格页要看得到全家人格，不只是当前这个。
    const selName = String(presence.selected || currentPersona || '').trim()
    const roster = []
    for (const [name, personaDir] of Object.entries(presence.personas)) {
      const lay = layout(personaDir)
      let records = 0
      let has = false
      try {
        has = (await fs.stat(lay.foundation)).isFile()
        if (has) records = (await readAllRecords(lay)).records.length
      } catch {}
      roster.push({
        name,
        root: personaDir,
        records,
        has,
        selected: name === selName,
        inPlace: active && name === currentPersona,
      })
    }
    roster.sort((a, b) => (a.name === selName ? -1 : b.name === selName ? 1 : a.name.localeCompare(b.name)))
    // 选中的那个人的底子/可改层/画像：不在场也看得见（只读，不注入）。
    const selL = layout(presence.personas[selName] || L.root)
    const selFoundation = await fs.readFile(selL.foundation, 'utf8').catch(() => '')
    const selEditable = await readEditable(selL).catch(() => ({}))
    const selPortrait = await readPortrait(selL).catch(() => '')
    // 认识层（C1）：面板也要看得见，不然写进去了像没写。
    const selKnowledge = (await readKnowledge(selL).catch(() => ({ items: [] }))).items.map((x) => ({
      id: x.id,
      陈述: x['陈述'],
      置信: x['置信'],
      依据: x['依据'],
      状态: x['状态'],
      上次确认: x['上次确认'],
      推翻: x['推翻'],
    }))
    let selPortraitGate = null
    try {
      selPortraitGate = await portraitReady(selL, { knowledge: selKnowledge, now })
    } catch {
      selPortraitGate = null
    }
    // 面板也要看得见「自己长到哪一步」——不然观察攒了也像没攒，人格页永远像没动静。
    let growth = null
    try {
      const verdict = evaluate(await readLedger(selL), now, { currentTurn })
      const stats = verdict.stats || {}
      growth = {
        ups: stats.up ? stats.up.length : 0,
        days: stats.upDays ? stats.upDays.size : 0,
        scenes: stats.upScenes ? stats.upScenes.size : 0,
        ok: Boolean(verdict.ok),
        reasons: verdict.reasons || [],
      }
    } catch (error) {
      dbg('面板读观察账本失败 ' + error.message)
    }
    const owner = await fs.readFile(ownerFile, 'utf8').catch(() => '')
    // 备份列表：面板上直接列最近几份，点一下就「人格备份载入」（2026-11-11）。
    let backups = []
    try {
      const entries = await fs.readdir(backupBase, { withFileTypes: true })
      const dirs = entries
        .filter((entry) => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}T/.test(entry.name))
        .sort((a, b) => b.name.localeCompare(a.name))
        .slice(0, 6)
      for (const entry of dirs) {
        const full = path.join(backupBase, entry.name)
        const stats = await dirStats(full)
        backups.push({ name: entry.name, path: full, files: stats.files, bytes: stats.bytes })
      }
    } catch (error) {
      dbg('读备份列表失败 ' + error.message)
    }
    // DSH 自己的家谱：主人开了哪些工作区。别只看咱的登记表。
    let dshWorkspaces = []
    try {
      const raw = await fs.readFile(path.join(path.dirname(baseDir), 'storages', 'workspace.json'), 'utf8')
      const parsed = JSON.parse(raw)
      const table = (parsed && parsed.tables && parsed.tables.workspaces) || {}
      dshWorkspaces = Object.entries(table)
        .map(([id, item]) => ({ id, path: String(item.path || ''), title: String(item.title || '') }))
        .filter((item) => item.path)
        .sort((a, b) => (a.title || a.path).localeCompare(b.title || b.path))
    } catch (error) {
      dbg('工作区清单读不到 ' + error.message)
    }
    return {
      root: view.root,
      // 面板/侧边栏写「谁在场」用这个：跟「选中看谁」不是一回事。
      activePersona: active ? currentPersona : '',
      today,
      todayDate: dayOf(now),
      pastDays,
      chain,
      dshWorkspaces,
      persona: {
        name: selName,
        foundation: selFoundation,
        editable: selEditable,
        portrait: selPortrait,
        knowledge: selKnowledge,
        portraitGate: selPortraitGate,
        growth,
        inPlace: active && selName === currentPersona,
        activeFoundation: foundation,
        activeEditable: editable,
        activePortrait: portrait,
      },
      roster,
      backups,
      owner,
      self: await listPages('日记', view),
      notes: await listPages('自述', view),
      settings: {
        coreBase,
        backupBase,
        current: view.root,
        sizeText: humanSize(sizes.bytes),
        files: sizes.files,
        active,
        privacy: privateNow,
        /**
         * 每个工作区各自的隐私开关（2026-11-23）。
         *
         * 以前面板只有一个勾选框，目标取的是 `currentCwd`——插件最后一次跑过 pre-step 的工作区，
         * 不是你正看着的那个窗口。于是「勾上了却没生效」：开在了别的目录上。
         * 现在把整张表交给面板，每个工作区一行一个开关，点哪个开哪个。
         */
        privacyFlags: await fs
          .readFile(privacyFile, 'utf8')
          .then((raw) => JSON.parse(raw) || {})
          .catch(() => ({})),
        persona: currentPersona,
        activePersona: currentPersona,
        here: active && picked === currentPersona,
        cwd: currentCwd,
        personas: presence.personas,
        workspaces: presence.workspaces,
      },
      stats: {
        records: records.length,
        today: today.length,
        experiences: experiences.length,
        blockChars: active && picked === currentPersona ? charCount(memoryCache) : 0,
      },
      records: records
        .map((record) => {
          const settled = settleRecord(record, now)
          return {
            id: record.id,
            '名': record['名'],
            '类型': record['类型'],
            '强度': settled['强度'],
            '重要度': record['重要度'],
            '状态': settled['状态'],
            '证据': record['证据'],
            '首次': record['首次'],
            '用作': phraseFor({ ...record, '强度': settled['强度'] }),
          }
        })
        .sort((a, b) => b['强度'] - a['强度'])
        .slice(0, 300),
      experiences: experiences
        .slice()
        // 启用（常驻）的排最前面；取消启用就自动掉回原队伍。
        .sort(
          (a, b) =>
            (b['常驻'] ? 1 : 0) - (a['常驻'] ? 1 : 0) ||
            Number(b['用到'] || 0) - Number(a['用到'] || 0) ||
            String(a['名']).localeCompare(String(b['名'])),
        )
        .map((exp) => ({
          '名': exp['名'],
          '分类': exp['分类'],
          '常驻': exp['常驻'],
          '用到': exp['用到'],
          '最后用': exp['最后用'],
          '触发': exp['触发'],
        })),
    }
  }


  return { listPages, stateOf }
}
