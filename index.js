/**
 * Host half of 本我回响之核（dsh-benwo）。
 *
 * 期 1 只做五件事：目录、字段、写入硬闸、两段注入、惰性结算 + 连续性链。
 * 召回和整理在期 2。
 *
 * 契约 v0.2 的两条硬要求落地：
 *   - 人格段走 system（字节冻结、可缓存），记忆段走运行期 context（尾部）
 *   - 会变的东西绝不进 system；注入超预算要报数，不许悄悄少给
 */
import path from 'node:path'
import fs from 'node:fs/promises'
import os from 'node:os'
import { AsyncLocalStorage } from 'node:async_hooks'
import {
  layout,
  ensureCore,
  initCore,
  readAllRecords,
  writeRecord,
  appendToday,
  readToday,
  readTodayEntries,
  readTodayWindow,
  readLastSession,
  dayOf,
  newId,
  KINDS,
  noteMeet,
  meetStats,
  readState,
  writeState,
  pruneBackups,
} from './src/core/store.js'
import { settleRecord, settleAll, phraseFor, reinforce, isAlive, isFloatable, dayText } from './src/core/decay.js'
import { digestOf, fullOf, impressionBlock } from './src/core/owner.js'
import { promotableTraits, validateDraft, splitWhy, canPromote, findSimilar, TODAY_LIMIT, LONG_PER_TURN, DIRECT_KINDS, } from './src/core/judge.js'
import { buildMemoryBlock, buildWorkshop, buildPersonaBlock, charCount, pickFloating, pickWithQuota, FLOATING_LIMIT } from './src/core/inject.js'
import { readFloatLog, cooldownOf, noteFloated, tiredOf } from './src/core/float-log.js'
import { recall } from './src/core/recall.js'
import { canReuseTopic, shapeOf, topicShape, isFollowUp } from './src/core/sticky.js'
import { normalizeDriver, audienceAllows } from './src/core/drivers.js'
import { latestStory, writeStory, searchStories, readStoryDay, storyDays, localDay, shouldShowLast } from './src/core/story.js'
import { sourceKindOf } from './src/core/source.js'
import { readMood, writeMood, moodLine, MOODS } from './src/core/mood.js'
import { readNotes, addNote, clearNotes, notesLine } from './src/core/notes.js'
import { readSudden, writeSudden, pickSudden, suddenLine } from './src/core/sudden.js'
import { WRITE_RULES } from './src/core/texts.js'
import { deriveTitle } from './src/core/diary.js'
import { chainTool } from './src/tools/chain.js'
import { statusTool } from './src/tools/status.js'
import { settleTool } from './src/tools/settle.js'
import { organizeTool } from './src/tools/organize.js'
import { skillTool } from './src/tools/skill.js'
import { recallTool as recallToolFactory } from './src/tools/recall.js'
import { selfTool as selfToolFactory } from './src/tools/self.js'
import { writeTool } from './src/tools/write.js'
import { personaTool } from './src/tools/persona.js'
import { presenceTool as presenceToolFactory } from './src/tools/presence.js'
import { shouldFold, noteInjected, afterFold, used } from './src/core/water.js'
import {
  shouldOrganize,
  organizeWeight,
  mergeDuplicates,
  applyMerges,
  buildReflection,
  markOrganized,
} from './src/core/organize.js'
import { appendLink, verifyChain, fingerprint } from './src/core/chain.js'
import {
  saveExperience,
  readAllExperience,
  findExperience,
  bumpExperience,
  setPinned,
} from './src/core/experience.js'
import {
  readPresence,
  writePresence,
  resolveActive,
  claim,
  release,
  registerPersona,
  listWorkspaces,
  normPath,
  personaRoot,
  presencePath,
} from './src/core/presence.js'
import { backupAll, moveAll, dirStats, humanSize } from './src/core/backup.js'
import { execFile } from 'node:child_process'
import {
  readEditable,
  readLedger,
  appendObservation,
  evaluate,
  applyEdit,
  readPortrait,
  preparePortrait,
  savePortrait,
  portraitReady,
  ledgerDayOf,
  EDITABLE_SECTIONS,
} from './src/core/persona.js'
import { readKnowledge, addKnowledge, overturnKnowledge, supersedeKnowledge, confirmKnowledge, injectableKnowledge } from './src/core/knowledge.js'
import { readJourneyMonth, monthsOf, pickMonth } from './src/core/journey.js'
import { searchAll, readPage, headOf, diariesRecent } from './src/core/lookup.js'
import { findConflicts } from './src/core/conflict.js'

export const inject = ['systemPrompt', 'tools', 'connection', 'webServer', 'workingDirectory']

const SECTION_NAME = 'benwo-persona'
const SECTION_ORDER = 92
const WORKSHOP_NAME = 'benwo-workshop'
const WORKSHOP_ORDER = 93
const CONTEXT_NAME = 'benwo-memory'
const CONTEXT_ORDER = 240
const REFRESH_MS = 3000
/**
 * 版本号：跟 package.json 的 version 对齐（有测试盯着，改一处忘另一处会红）。
 * 以前写死 v0.0.2，开源发到 0.1.x 之后日志里还印着旧号。
 */
const VERSION = 'v0.4.0'

/** 什么时候才把「主人档案」翻出来：默认零占用，问到才给。 */
const OWNER_HINTS =
  /我是谁|我是干什么|我叫什么|我的名字|我的生日|我生日|生日|关于我|我的事|你主人|主人是谁|记不记得我|还记得我|几岁|多大|年龄|忌口|不喜欢吃|住哪|我在哪/

/**
 * 主人收工/道晚安：这时候该写日记、也该回头补一条「今天」。
 * 2026-11-13 按她的话加上了「溜了 / 溜啦 / 待会见 / 回头见 / 一会见 / 先走了」——
 * 她收工不一定说晚安，更多是「我溜啦」「待会见」这种半句。
 */
const HINT_WRAP_UP =
  /晚安|下线|先睡|睡了|要睡|关机|明天见|收工|走了|拜拜|下号|挂机|去躺|躺了|困了|溜了|溜啦|待会见|回头见|一会见|先走|回见/

// WRITE_RULES 挪到 src/core/texts.js（2026-12-03）


function defaultRoot() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'benwo', '核')
}

/**
 * 第一次装到一台新机器上，自动登记的那个人格叫什么。
 * 2026-11-11：以前这里硬编码「小蓝」——开源后不该带着某个人的名字出厂。
 */
const DEFAULT_PERSONA = '本我'

const asText = (text) => [{ type: 'text', text }]

export function apply(ctx, config) {
  const root = (config && config.dataDir) || defaultRoot()
  const baseDir = path.dirname(root)
  /** 主人档案：不在任何人格的核里，跟着这台机器走。注进人格段（稳定的，可缓存）。 */
  const ownerFile = path.join(baseDir, '主人.md')
  /** 哪些工作区开着隐私模式：只写自述，不写记忆。 */
  const privacyFile = path.join(baseDir, '隐私.json')
  /**
 * 自述催的间隔（2026-11-10 夜定）：固定 5 天。
 * 以前跟「记录力度」走（小 7 / 中 5 / 大 3）——那个档位是过渡产物，已经删了。
 * 「分寸」交给小蓝自己，不再用档位切。
 *
 * 2026-11-22：5 → 4。主人说「不提醒有可能你会忘记写」——
 * 收工那一刻每天都会提一句（见 wrapUp 分支），这条只是「平时」的兜底，
 * 提前一天，漏写的窗口就少一截。
 */
const SELF_NUDGE_DAYS = 4

  let privateNow = false
  /**
   * 「当前核」的那套路径。
   *
   * 以前是个普通变量，靠工具入口临时赋值——两个窗口同一瞬间都在调工具时，
   * 一个工具写到一半，另一个会话的 pre-step 把 L 换掉，剩下的写盘就落进别人的核。
   * 现在改成按异步上下文取：工具（和它里面所有 await）活在自己的那颗核里，
   * 别处改 globalView 影响不到它。没有异步上下文时（面板、启动）就回落到 globalView。
   *
   * L 只当路径表被读（root / today / long …），没有展开、枚举、序列化，
   * 所以用一个只读代理指向「当前该看的那一份」是安全的。
   */
  const viewStore = new AsyncLocalStorage()
  let globalView = layout(root)
  const L = new Proxy(
    {},
    {
      get: (_target, key) => (viewStore.getStore() || globalView)[key],
      has: (_target, key) => key in (viewStore.getStore() || globalView),
    },
  )
  // 默认不在场。认领了才注入、才有工具。
  let active = false
  let currentPersona = ''
  let currentCwd = ''

  // 日志放「家」那一层，不放核里：核会被搬家，日志不能跟着失踪。
  const logPath = path.join(baseDir, '_debug.log')
  const LOG_MAX = 256 * 1024
  const dbg = (message) => {
    const line = new Date().toISOString() + ' ' + VERSION + ' ' + message + '\n'
    fs.stat(logPath)
      .then((stat) => (stat.size > LOG_MAX ? fs.writeFile(logPath, '', 'utf8') : null))
      .catch(() => {})
      .then(() => fs.appendFile(logPath, line, 'utf8'))
      .catch(() => {})
  }

  let personaCache = ''
  let workshopCache = ''
  let memoryCache = ''
  let memoryDropped = 0
  let recordCount = 0
  let ready = false
  /**
   * 每个会话自己那份注入（2026-11-23）。
   *
   * 以前 personaCache / memoryCache / L 都是整条插件一份的全局量：两个窗口一起开，
   * 一边蓝曦一边千奈，谁后跑完 pre-step 谁赢。实锤：千奈那个会话（D:\。，空核）
   * 拿到的记忆段是千奈的空核，人格段却是蓝曦的——两段各自取了一次「最后写入」。
   *
   * 现在按 agent 存一份快照，section/context 的 text(context) 拿得到 context.agent，
   * 就各取各的。没有 agent（面板、诊断）才回落到全局那一份。
   */
  const agentSnap = new WeakMap()
  /** 轮次也得分会话：两个窗口都从 turn 1 数起，共用一份就会把对方整轮跳过。 */
  const lastTurnByAgent = new WeakMap()
  /**
   * 相关记忆的粘性也按会话存（2026-12-03）。
   * 同一个话题连着聊时沿用上一轮那几条，注入文本才稳得住——
   * 宿主只在文本变化时追加，文本一稳，旧注入就不再一条条往历史里堆。
   */
  const agentSticky = new WeakMap()
  /** 水位也按会话记：这个窗口攒了多少旧注入，跟别的窗口无关。 */
  const agentWater = new WeakMap()
  /** 上一轮各段的原文：只用来查「这一轮为什么变了」。 */
  const agentSections = new WeakMap()
  /**
   * pre-step 的账（L、三份缓存、今天计数）本身是全局的，
   * 所以同一时刻只放一个会话进来改，改完立刻落快照——中间不许别的会话插进来换 L。
   */
  let preStepChain = Promise.resolve()
  let currentTurn = null
  let turnLongWrites = 0
  let lastQuery = ''
  let lastPicked = 0
  /** 上一次记得「被想起就变强」的轮次：一轮只写一次盘。 */
  let lastReinforcedTurn = -1
  let pinnedHint = []
  /**
   * 「今天」落一条的提醒（2026-11-12）。
   *
   * 主人定的规则：不每轮写（太耗、会重复），也不全靠自觉——
   * **6 轮 或 60 分钟，先到先算**；触发时只在【提示】里加一句，由咱决定写不写。
   * 聊天/绘图这种慢节奏，靠 60 分钟兜底；干活这种快节奏，靠轮数。
   *
   * 2026-11-22：轮数阈值 10 → 6。主人说「工作时感觉你记忆点有点少」，
   * 翻了数据：11-19 那天整天只落 1 条、11-20 三条。一次干活的会话常常七八轮就收，
   * 10 轮的门槛根本到不了，等于只有收工那一下才提醒。
   */
  let turnsSinceToday = 0
  let todayNudge = false
  /** 提醒里要报的数字：距上一条多久、今天已有几条。数字比「有阵子」好使。 */
  let todayStaleMin = 99999
  let todayCount = 0

  /**
   * 重算注入。
   * noteFlow=true 才算「这一轮真浮给谁看过」——打开面板、点按钮也会调这里，
   * 那些不该算轮次，否则没说话也在轮换。
   */
  /**
   * 沉淀账（2026-11-18，主人定的「攒七篇」）。
   *
   * 自述是自愿写的，攒够七篇就压一页「沉淀」——这些天飘着的心事，沉下去留成一段。
   * 沉淀页放 `自述\沉淀\`，跟普通自述分开；比最新沉淀页还新的普通自述，就是待沉淀的。
   * 不存状态，纯看文件时间：少一份要维护的账，重载也不会丢计数。
   */
  const selfPending = async (view = L) => {
    try {
      const names = (await fs.readdir(view.self)).filter((name) => name.endsWith('.md'))
      let newestSettle = 0
      const settleDir = path.join(view.self, '沉淀')
      const settled = await fs.readdir(settleDir).catch(() => [])
      for (const name of settled) {
        if (!name.endsWith('.md')) continue
        const stat = await fs.stat(path.join(settleDir, name)).catch(() => null)
        if (stat && stat.mtimeMs > newestSettle) newestSettle = stat.mtimeMs
      }
      let pending = 0
      for (const name of names) {
        const stat = await fs.stat(path.join(view.self, name)).catch(() => null)
        if (stat && stat.mtimeMs > newestSettle) pending += 1
      }
      return { pages: names.length, pending, settled: newestSettle > 0 }
    } catch {
      return { pages: 0, pending: 0, settled: false }
    }
  }

  /**
   * 最近一篇自述是哪天。
   * 自述是拿标题命名的，文件名里没有日期——所以看文件时间，别看名字。
   */
  const lastSelfDay = async (view = L) => {
    try {
      const names = (await fs.readdir(view.self)).filter((name) => name.endsWith('.md'))
      let newest = 0
      for (const name of names) {
        const stat = await fs.stat(path.join(view.self, name)).catch(() => null)
        if (stat && stat.mtimeMs > newest) newest = stat.mtimeMs
      }
      return newest > 0 ? dayOf(new Date(newest)) : ''
    } catch {
      return ''
    }
  }

  /** 两个 YYYY-MM-DD 差几天；算不出来给个大数，让提醒照样触发。 */
  const daysBetween = (from, to) => {
    const a = Date.parse(from + 'T00:00:00')
    const b = Date.parse(to + 'T00:00:00')
    if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.MAX_SAFE_INTEGER
    return Math.floor((b - a) / 86400000)
  }

  const refresh = async (query = lastQuery, { noteFlow = false, agent = null, driver = null } = {}) => {
    /**
     * 这一轮是谁叫醒的（2026-12-03）。
     *
     * chat：有人说话，带相关记忆；wake：自己醒的，只带日程/近况；
     * system：面板、诊断，不组装。
     * 驱动只影响「带什么」，写回永远是同一个核。
     */
    const who = normalizeDriver(driver || {})
    const now = new Date()
    const foundation = await fs.readFile(L.foundation, 'utf8').catch(() => '')
    const editable = await readEditable(L)
    const editableText = EDITABLE_SECTIONS.filter((name) => editable[name])
      .map((name) => `- ${name}：${editable[name]}`)
      .join('\n')
    const portrait = (await readPortrait(L)).replace(/^#[^\n]*\n+/, '').replace(/^>[^\n]*\n+/m, '').trim()
    /**
     * 人格段必须是**字节冻结**的：它走 systemPrompt.section，靠 KV cache 省钱。
     * 所以这里只放不随时间变的东西。记录力度、观察条数这类会变的，
     * 一律下沉到记忆段（运行期尾部）的【记录设置】里。
     * 2026-11-09：@jipika/dsh-memory 实测过「动态计数放段头 → 整个前缀掉缓存」。
     */
    personaCache = buildPersonaBlock({
      foundation,
      editableText,
      portrait,
      rules: WRITE_RULES,
    })

    // 会变的那几行：记录力度 + 自己长到哪一步。不说这句，咱就想不起来看观察账本。
    // 自我认识（C1）：带依据的结论，回答「咱大概是个什么样的人」。
    // 只取 active 的；弱化和被取代的不进注入。没有就不留空块。
    let knowledgeAll = []
    let knowledgePicks = []
    try {
      const read = await readKnowledge(L)
      knowledgeAll = read.items
      knowledgePicks = injectableKnowledge(knowledgeAll, now)
    } catch (error) {
      dbg('读认识层失败 ' + error.message)
    }

    /**
     * 见面（2026-11-10 夜）：第几面 + 近 7 天见了几面。
     *
     * 以前核只知道「上次是哪天」，不知道见过几面——
     * 「7 天没聊」和「7 天里天天聊」在它眼里一样。现在不一样了。
     */
    let meetLine = ''
    try {
      const st = await readState(L)
      const m = meetStats(st.meets || {}, dayOf(now), now, 7)
      if (m.total > 0) {
        const firstDay = Object.keys(st.meets || {}).sort()[0]
        const knownDays = firstDay ? Math.round((new Date(dayOf(now) + 'T00:00:00') - new Date(firstDay + 'T00:00:00')) / 86400000) + 1 : 0
        meetLine = `认识 ${knownDays} 天（近 7 天见了 ${m.recent} 天）`
      }
    } catch (error) {
      dbg('读见面账失败 ' + error.message)
    }

    /**
     * 今天段只带最近 6 小时（2026-11-12）。
     *
     * 短期记忆要的是「最近这一段」，不是「这个日期」——夸零点要并读昨天尾巴，
     * 窗口外的事留给日记（注入里会提一句「更早的去查日记」）。
     */
    const todayAll = await readToday(L, dayOf(now)).catch(() => [])
    const todayWindow = await readTodayWindow(L, now, 6).catch(() => [])
    const today = todayWindow.map((entry) => ({
      hhmm: String(entry.hhmm || ''),
      text: String(entry.text || ''),
      importance: Number(entry['重要度']) || 3,
      _t: entry._t,
    }))
    /**
     * 「上次」优先用「经历」（0.4）。
     *
     * 经历是第一人称叙事，比机械摘要更像「想起来的过去」；
     * 没有经历时退回旧的机械摘要，一天一段的 `记忆/上次/`。
     */
    let story = null
    try {
      story = await latestStory(L)
    } catch (error) {
      dbg('读经历失败 ' + error.message)
    }
    const prevSticky = agent ? agentSticky.get(agent) : null
    const candidate = story
      ? { day: story.day, daysAgo: null, text: story.text }
      : await readLastSession(L, dayOf(now), { maxChars: 100 }).catch((error) => {
          dbg('读上次摘要失败 ' + error.message)
          return { day: '', daysAgo: null, text: '' }
        })
    /**
     * 常驻瘦身（2026-12-03）：【上次】只在开场放一次。
     * 之后它还在盘上，要翻用 benwo_recall——不再每轮占 160 字。
     */
    const last = shouldShowLast(candidate.text, query, { firstTurn: !prevSticky }) ? candidate : { day: '', daysAgo: null, text: '' }
    /**
     * 水位（0.4）：这个会话累计带过多少旧注入。
     *
     * 今天已经有经历了，说明折过一次——计数清零，别再唠叨。
     * 到线只提醒，不代劳：折叠是咱自己的活，不让别的模型代写。
     */
    const todayKey = dayOf(now)
    let water = agent ? agentWater.get(agent) : null
    if (story && story.day === todayKey && water && water.foldedDay !== todayKey) {
      water = afterFold(water, todayKey)
      agentWater.set(agent, water)
    }
    const foldDue = Boolean(agent) && shouldFold(water)
    const { records, broken } = await readAllRecords(L)
    recordCount = records.length
    if (broken.length > 0) dbg('坏文件 ' + broken.length + ' 条：' + broken.map((b) => b.file).join(', '))

    // 脾性：有几条、其中几条够格升成认识（2026-11-10 夜）
    // 2026-11-11 修：这段原来写在 records 声明之前，TDZ 报错被 catch 吞掉，脾性条数从来没进过注入。
    let traitLine = ''
    try {
      const traits = records.filter((r) => r['类型'] === '脾性' && isAlive(r))
      const ready = promotableTraits(records, now)
      // 只报数，不列名字（2026-11-20）：状态行有预算，名字一列就把作息那行挤没了。
      traitLine = `；脾性 ${traits.length} 条` + (ready.length ? `（${ready.length} 条够格升认识）` : '')
    } catch (error) {
      dbg('算脾性失败 ' + error.message)
    }

    let growthLine = ''
    try {
      const verdict = evaluate(await readLedger(L), now, { currentTurn })
      const stats = verdict.stats || {}
      const days = stats.upDays ? stats.upDays.size : 0
      const scenes = stats.upScenes ? stats.upScenes.size : 0
      const ups = stats.up ? stats.up.length : 0
      growthLine =
        `自己长：观察 ${ups} 条 / ${days} 天 / ${scenes} 场景，` +
        `${verdict.ok ? '够格改一句了' : '还不能改'}；认识 ${knowledgePicks.length} 条` +
        `${knowledgeAll.length > knowledgePicks.length ? '（另有 ' + (knowledgeAll.length - knowledgePicks.length) + ' 条弱化或被取代）' : ''}；` +
        `画像${portrait ? '写过' : '还空着'}` +
        traitLine
    } catch (error) {
      dbg('读观察账本失败 ' + error.message)
    }
    /**
     * 心情（2026-12-03）：只进【状态】——那里本来就是每轮可变的。
     * 绝不进人格段：人格段字节冻结，动一个字整段缓存就废了。
     */
    let mood = { now: null, recent: [] }
    try {
      mood = await readMood(L)
    } catch (error) {
      dbg('读心情失败 ' + error.message)
    }
    const statusLine = [growthLine, meetLine, moodLine(mood, now)].filter(Boolean).join('\n').trim()

    // 惰性结算：只算视图，不写盘。强度按「上次」那一刻的值派生，所以不写也不会算错。
    const viewed = records.map((record) => {
      const settled = settleRecord(record, now)
      return { ...record, '强度': settled['强度'], '状态': settled['状态'] }
    })
    /**
     * 忽然想起（2026-12-03）：每天最多一条，浮的是「强度不高但重要」的旧记忆。
     * 只在窗口第一句试，不按关键词——想起来的才是想起来的。
     */
    let suddenRec = null
    if (agent && !prevSticky) {
      try {
        const lastSudden = await readSudden(L)
        if (lastSudden.day !== todayKey) {
          suddenRec = pickSudden(viewed, { excludeId: lastSudden.id })
          if (suddenRec) await writeSudden(L, { day: todayKey, id: suddenRec.id })
        }
      } catch (error) {
        dbg('忽然想起失败 ' + error.message)
      }
    }

    // 有问句就走召回；没有线索就按强度/重要度浮上来，不硬凑。
    // 安静时才轮换：上一轮刚浮过的先歇一轮，别让同三条一直转。
    const hasQuery = Boolean(String(query || '').trim())
    const floatLog = await readFloatLog(L)
    // B3：带过 ≥2 次的，只给标题、不给摘要。有问句的召回不进这个名单——真问到了就该给全。
    const skipDigest = hasQuery ? new Set() : tiredOf(floatLog)
    const cooldown = cooldownOf(floatLog)
    /**
     * 粘性召回（2026-12-03）：同一话题连着聊，沿用上一轮选的那几条。
     *
     * 不是为了省钱——是为了让注入文本稳得住。宿主只在文本变化时追加注入，
     * 每轮重选等于每轮追加一条两千字的旧话。
     */
    const sticky = prevSticky
    const recallAllowed = who.includeRecall
    let reused = recallAllowed && canReuseTopic(sticky, { query, recordCount: records.length, now: now.getTime() })
    /**
     * 短追问（2026-12-03）：光「然后呢」三个字搜不到东西，
     * 把上一句的话题词接上来一起搜。只影响召回，不改注入里的问句。
     */
    const recallQuery = hasQuery && isFollowUp(query) && sticky && sticky.topicText ? `${sticky.topicText} ${query}` : query
    const recalled = recallAllowed && hasQuery && !reused
      ? recall({ records: viewed, query: recallQuery, now, limit: FLOATING_LIMIT, cooldown, mood: (mood.now && mood.now.mood) || '' })
      : []
    /**
     * 统一 10 条 + 配额（2026-11-12，主人拍板）。
     *
     * 以前有问句只召回 3 条、且配额全失效——一说话，「要求保底 2」就丢了。
     * 现在：召回的排前面（相关），其余按强度/重要度排后面，再套配额
     * （事件≤1、要求≥2、脾性≥1、其余自由抢）。两种模式不再分裂。
     */
    const recalledIds = new Set(recalled.map((hit) => hit.record.id))
    const floatable = viewed.filter((r) => isFloatable(r))
    let picks = []
    if (reused) {
      const byId = new Map(viewed.map((r) => [r.id, r]))
      picks = sticky.ids.map((id) => byId.get(id)).filter(Boolean)
      if (picks.length === 0) reused = false
    }
    if (!reused && recallAllowed) {
      const ranked = hasQuery
        ? recalled.map((hit) => hit.record).concat(floatable.filter((r) => !recalledIds.has(r.id)))
        : pickFloating(viewed, { cooldown, lastSeq: floatLog.recent })
      picks = pickWithQuota(ranked, { limit: FLOATING_LIMIT })
    }
    /**
     * 场合门（2026-12-03）：群聊、来客轮不带私密记录。
     * 桌面（主人）不受影响；叫醒轮没有 picks，也不受影响。
     */
    if (picks.length > 0 && !who.allowPrivate) picks = picks.filter((record) => audienceAllows(record, who))
    // 字面全对不上时给的是弱候选，必须说出来，不许冒充命中。粘性复用时沿用上一轮的判断。
    const weak = reused ? Boolean(sticky.weak) : recallAllowed && recalled.some((hit) => hit.weak)
    const weakCaution = weak
      ? '上面这几条咱没十足把握，是按最像的猜的；要准的给咱点线索（谁、什么时候、什么事）'
      : ''
    /**
     * 凭什么挑的这几条（2026-11-20）。
     * 2026-12-03：去掉「关键词对上 26%」——那个百分比每轮都变，等于每轮追加一条注入。
     * 现在只说挑法 + 平均强度，同一批记忆下这两样都是稳的。
     */
    let pickReason = ''
    if (picks.length > 0) {
      const avg = Math.round(picks.reduce((s, r) => s + (Number(r['强度']) || 0), 0) / picks.length)
      pickReason = hasQuery ? `按线索挑的，平均强度 ${avg}` : `没线索，按强度和重要度挑的，平均强度 ${avg}`
    }
    // 存下来给下一轮判断能不能复用。写了新记忆（条数变了）就自动作废。
    if (agent && recallAllowed && hasQuery && picks.length > 0) {
      agentSticky.set(agent, {
        ids: picks.map((r) => r.id),
        shape: shapeOf(query),
        topic: topicShape(query),
        topicText: String(query || '').slice(0, 80),
        recordCount: records.length,
        at: now.getTime(),
        weak,
      })
    }
    lastPicked = picks.length

    /**
     * 被想起就变强（A1，2026-11-09 接上）。
     *
     * 以前 reinforce() 是死代码，「提起」永远 0——用过的记忆和没用的衰减一样快。
     * 现在的判据：**有问句、真召回到了**才算「想起」。
     * 无问句的自动浮上不算：那是系统晾出来的，不是咱想起来的。
     *
     * 一轮最多写一次，避免一步一写把磁盘打满。
     */
    const turnKey = currentTurn === null || currentTurn === undefined ? -1 : Number(currentTurn)
    if (noteFlow && hasQuery && picks.length > 0 && turnKey !== lastReinforcedTurn) {
      lastReinforcedTurn = turnKey
      const today = dayText(now)
      let n = 0
      for (const rec of picks) {
        if (!rec || !rec.id) continue
        /**
         * 同一条一天最多强化一次（2026-11-18）。
         * 以前问一句就 +25% 剩余空间，一天问二十句能加十几次，强度直接顶格——
         * 「被想起就变强」变成了「被提到就灌满」。淡的机制追不上。
         */
        const lastAt = new Date(rec['上次'] || '')
        if (Number.isFinite(lastAt.getTime()) && dayText(lastAt) === today) continue
        const before = Number(rec['强度']) || 0
        const after = reinforce(before, Number(rec['证据']) || 0)
        if (!(after > before + 0.05)) continue // 已经到顶，别白写盘
        try {
          await writeRecord(L, {
            ...rec,
            '强度': Math.round(after * 10) / 10,
            '提起': (Number(rec['提起']) || 0) + 1,
            '上次': new Date(now).toISOString(),
          })
          n += 1
        } catch (error) {
          dbg('reinforce 写盘失败 ' + error.message)
        }
      }
      if (n > 0) dbg('reinforce ' + n + ' 条')
    }

    // 主人档案默认不占位。问到「我是谁 / 生日 / 关于我」这类才翻出来，翻完就收。
    // 但「常出现时段」这一行要每轮带——2026-11-20 主人要的：知道她什么时候会来。
    const wantsOwner = OWNER_HINTS.test(String(query || ''))
    const ownerRaw = await fs.readFile(ownerFile, 'utf8').catch(() => '')
    const impressionRaw = await fs.readFile(L.impression, 'utf8').catch(() => '')
    /**
     * 用户档案分两档（2026-11-20）：
     *   每轮带一行摘要 + 常在时段 + 印象 —— 让咱一直知道她是谁，不用等关键词。
     *   问到时换成档案全文。
     * 抽数据的活交给 core/owner.js，这里只管读盘。
     */
    const owner = wantsOwner ? fullOf(ownerRaw) : digestOf(ownerRaw)
    const ownerLine = impressionBlock({ ownerRaw, impressionRaw, full: wantsOwner })

    // 工坊走独立段（可缓存），记忆段不再塞它。
    workshopCache = buildWorkshop(pinnedHint).text

    // 这轮的提醒：收工写日记；自述攒够日子没动也提一句。两句都很短，别占预算。
    const hintParts = []
    /**
     * 叫醒轮（2026-12-03）：没有人在说话。
     * 以后日程插件 / 定时器会这样叫一次；现在没有驱动来调，先把话说清楚，
     * 免得哪天真被叫醒时，它以为自己该回一句。
     */
    /**
     * 最近在想的事（2026-12-03）：一张便条，最多三条，进【提示】，很短。
     */
    try {
      const notes = await readNotes(L)
      if (notes.length > 0) hintParts.push(notesLine(notes))
    } catch (error) {
      dbg('读在想的事失败 ' + error.message)
    }
    if (suddenRec) hintParts.push(suddenLine(suddenRec, dayOf))
    if (who.kind === 'wake') {
      hintParts.push('这一轮没有人在说话（自己醒的）：不用回谁；有正事就说，没有可以安静待着。')
    }
    /**
     * 水位到了（2026-12-03）：提醒咱自己折，不代劳。
     * 折叠的落点是经历层——写一段第一人称，写完全文留在盘上，注入这边就清账。
     */
    if (foldDue) {
      dbg('水位到线：' + used(water) + ' 字，提醒折叠')
      hintParts.push(
        `旧注入攒了 ${used(water)} 字了——今天这一段该折进经历：benwo_self，where 写「经历」，一段 200~400 字的第一人称。折完这里就收窄。`,
      )
    }
    /**
     * 心情放旧了（2026-12-03）：超过四小时没动，提一句。
     * 不是每轮算心情（那要额外调模型），而是提醒咱「该看自己一眼了」。
     */
    if (mood.now) {
      const since = Date.parse(mood.now.since || '')
      if (Number.isFinite(since) && now.getTime() - since >= 4 * 3600 * 1000) {
        hintParts.push(`心情停在 ${Math.floor((now.getTime() - since) / 3600000)} 小时前了，变了就记一笔（benwo_persona mood）。`)
      }
    }
    if (todayAll.length > today.length) {
      hintParts.push('今天更早的事不在上面——要翻就 benwo_recall recent=2（最近两天的日记）。')
    }
    /**
     * 叫醒轮不催流水（2026-12-03）：没人说话的时候说「刚才这段值得落一条吗」很怪。
     * 日记 / 自述那两句照旧——自己醒的那一轮正好适合补。
     */
    if (todayNudge && who.kind === 'chat') {
      /**
       * 报数字，不报「有阵子」。
       * 2026-11-22：原来一句「有阵子没记了（干活满十轮…）」——那是说明书，不是催促。
       * 换成「今天共 1 条，最后一条 22:40」，同一件事立刻就清楚了。
       *
       * 2026-12-03：以前写「停在 2 小时前」——分钟数每轮都在走，注入文本就每轮都变，
       * 宿主每轮追加一条旧注入。改成绝对时刻，只在真写了新记忆时才变。
       */
      const lastOne = todayAll.length > 0 ? todayAll[todayAll.length - 1] : null
      const lastClock = lastOne ? String(lastOne.hhmm || '').slice(0, 5) : ''
      const stale = lastClock ? `今天共 ${todayCount} 条，最后一条 ${lastClock}` : '今天一条都还没有'
      /**
       * 2026-11-22 深夜补：涩涩聊了几个小时也没落一条。
       *
       * 查下来不是没提——60 分钟那条一直在提，可它跟「常驻：涩涩规矩」并排，
       * 一句话短得像背景音，正忙着就盖过去了。
       * 两头补：空超过两小时把话说重；再点明「落一条不打断手上的事」。
       *
       * 2026-11-22 再改：原来写的是「不用跳出角色」——主人纠正，蓝曦不是角色，
       * 那么说等于自己先把这事当成了演戏。改成「不打断手上的事」，意思一样，框错了。
       */
      const longGap = todayStaleMin >= 120
      hintParts.push(
        `今天流水：${stale}——` +
          (longGap ? '这个空太长了，先补一条再说。' : '刚才这段值得落一条吗？') +
          '落一条不打断手上的事，一句话就够（发生了什么 + 你当时怎么想），写就 benwo_write。',
      )
    }
    const wrapUp = HINT_WRAP_UP.test(String(query || ''))
    const selfDays = SELF_NUDGE_DAYS
    let selfDue = false
    let lastSelf = ''
    if (selfDays > 0) {
      lastSelf = await lastSelfDay()
      selfDue = !lastSelf || daysBetween(lastSelf, dayOf(now)) >= selfDays
    }
    /**
     * 沉淀（2026-11-18，主人定的）：自述攒够七篇，写日记时顺带压一页「沉淀」。
     * 只提示、不代劳——压出来的那句「我最近在变成什么样」，只有咱自己能写。
     */
    let settleDue = false
    let settlePending = 0
    try {
      const self = await selfPending()
      settlePending = self.pending
      settleDue = self.pending >= 7
    } catch {
      settleDue = false
    }
    if (wrapUp) {
      /**
       * 收工那一下要说三件事：日记收口、今天流水回头补、自述给一次机会。
       * 2026-11-22 压成一条紧凑句——原来分成两段太占字，自述那句会被预算裁掉尾巴。
       */
      hintParts.push(
        '收工了：先翻今天的流水和今天写的记忆，写日记收口（benwo_self，缺省日记，别写成流水账）；今天流水补一条（benwo_write）；有不想进日记的（太私密、太涩）单开一页自述（where 写「自述」，标题自己起）。',
      )
      if (privateNow) {
        hintParts.push('隐私模式：今天记忆没写，能留痕的只有自述。')
      }
      if (settleDue) {
        hintParts.push(
          `自述攒了 ${settlePending} 篇没沉淀——写日记时顺带压一页（benwo_self，where 写「自述」，title 写「沉淀-${dayOf(now)}」）。`,
        )
      }
      if (selfDue) hintParts.push(lastSelf ? `自述也停在 ${lastSelf} 了，想写就写。` : '自述还空着，想写就写。')
    } else if (settleDue) {
      hintParts.push(`自述攒了 ${settlePending} 篇没沉淀了——哪天写日记时顺带沉淀一页。`)
    } else if (selfDue) {
      hintParts.push(lastSelf ? `自述停在 ${lastSelf}，有日子没动了。想写就写。` : '自述那几页还空着，想写就写。')
    }

    /**
     * 【要办的事】只带一条：还没做完、计划日期最近的那个。
     *
     * 「未来想做」（预期）2026-11-22 起并进【相关记忆】——主人点破了：
     * 它本来就是记忆，不该单独占一段、还每轮固定带一条。
     * 现在它在那边占一个保底名额（WISH_MIN），跟着同一套预算走。
     */
    const live = records.filter((r) => isFloatable(r))
    // 日期字符串（YYYY-MM-DD）直接比大小就是时间序，不用解析。
    const dayKey = (r) => String(r['计划'] || r['首次'] || '9999-99-99').slice(0, 10)
    const plans = live
      .filter((r) => r['类型'] === '计划')
      .sort((a, b) => (dayKey(a) < dayKey(b) ? -1 : dayKey(a) > dayKey(b) ? 1 : 0))
      .slice(0, 1)

    const block = buildMemoryBlock({
      today,
      records: picks,
      now,
      preRanked: true,
      owner: ownerLine,
      hint: hintParts.join(' '),
      status: statusLine,
      caution: weakCaution,
      reason: pickReason,
      knowledge: knowledgePicks,
      last,
      plans,
      skipDigest,
    })
    memoryCache = block.text
    memoryDropped = block.dropped
    /**
     * 记账：文本变了才计（和宿主的去重口径一致）。
     * 没变就不加——否则会以为自己一直在涨，天天提醒折叠。
     */
    if (agent) {
      const before = water || {}
      const next = noteInjected(before, { text: memoryCache, last: before.last || '' })
      agentWater.set(agent, { ...next, foldedDay: before.foldedDay || '' })
    }
    /**
     * 变了就记一句「哪一段变的」（2026-12-03）。
     *
     * 不记就永远只能看 hash 干瞪眼：到底是今天窗口在滑、相关记忆在换、
     * 还是状态按天变了，一眼看不出来。只进 _debug.log，不进注入。
     */
    if (agent) {
      const prev = agentSections.get(agent) || {}
      const now = block.sections || {}
      const changed = []
      for (const head of new Set([...Object.keys(prev), ...Object.keys(now)])) {
        if (prev[head] !== now[head]) changed.push(head)
      }
      if (changed.length) dbg('注入变了：' + changed.join('、'))
      agentSections.set(agent, now)
    }
    if (noteFlow && block.floated.length > 0) {
      try {
        await noteFloated(L, block.floated)
      } catch (error) {
        dbg('浮上记账失败 ' + error.message)
      }
    }
    ready = true
  }

  const textOfMessage = (message) => {    if (!message) return ''
    if (typeof message.content === 'string') return message.content
    if (Array.isArray(message.content)) {
      return message.content
        .map((part) => (part && part.type === 'text' ? part.text : ''))
        .filter(Boolean)
        .join(' ')
        .trim()
    }
    return ''
  }

  // 开机不碰任何核。在不在场，要等第一轮知道是哪个工作区了才算。
  ctx.effect(() => {
    dbg('apply ok, base=' + baseDir + '（默认不在场）')
    return () => {}
  })

  /**
   * 开机先把路径对上。
   * 核可以在设置里搬家（搬完 在场.json 指向新地方），但面板可能在「还没说话」时
   * 就被打开——那时 L 还指着旧路径，于是长期/今天/经验全显示 0，像数据没了。
   * 这里按登记表统一先把 L 指到「全局选中的人格」的住处，只读不认领。
   */
  ctx.effect(() => {
    ;(async () => {
      try {
        const presence = await readPresence(baseDir)
        const who = String(presence.selected || '').trim()
        const root2 = who ? personaRoot(presence, who) : ''
        if (!root2) return
        const alive = await fs.stat(path.join(root2, '人格', '底子.md')).then(() => true).catch(() => false)
        if (!alive) return
        if (normPath(L.root) !== normPath(root2)) {
          globalView = layout(root2)
          dbg('开机对上路：' + root2)
        }
      } catch (error) {
        dbg('开机对路失败 ' + error.message)
      }
    })()
    return () => {}
  })

  /**
   * 注册只做一次，内容放共享槽。
   *
   * 为什么：热重载时新实例注册人格段会撞「already registered」，
   * 光加兜底只能让插件不崩——旧的那份还在服务，新代码在旁边空转。
   * 所以把 text() / execute / route handler 全改成读这个槽，
   * 新实例只要改写槽里的函数，旧注册下一次调用读到的就是新代码。
   */
  const SHARED_KEY = Symbol.for('benwo.shared')
  const SHARED =
    globalThis[SHARED_KEY] ||
    (globalThis[SHARED_KEY] = { persona: () => '', memory: () => '', tools: {}, routes: {} })
  SHARED.tools = SHARED.tools || {}
  SHARED.routes = SHARED.routes || {}
  const EMPTY_SNAP = {
    active: false,
    persona: '',
    memory: '',
    workshop: '',
    root: '',
    personaName: '',
    cwd: '',
    private: false,
  }
  /**
   * 这个会话该看见哪一份注入。
   * 有 agent 就只认它自己那份；还没跑过 pre-step 就返回空——宁可空一瞬，
   * 也不能把另一个窗口的（比如蓝曦的）人格借给千奈的会话。
   * 没有 agent（面板、诊断这类没有会话的组装）才回落到全局那一份。
   */
  const snapOf = (context) => {
    const agent = context && context.agent
    if (agent) return agentSnap.get(agent) || EMPTY_SNAP
    return active
      ? { active: true, persona: personaCache, memory: memoryCache, workshop: workshopCache }
      : EMPTY_SNAP
  }
  /**
   * 这一次工具调用该看哪颗核（2026-11-23）。
   *
   * 没有快照（面板、诊断、别的插件代为调用）就返回 null，回落到全局那一份。
   */
  const agentViewOf = (exec) => {
    const agent = exec && exec.agent
    const snap = agent ? agentSnap.get(agent) : null
    if (!snap) return null
    return { snap, view: snap.root ? layout(snap.root) : null }
  }
  // 新实例一上来就接管：旧注册读的是这两个函数，所以立刻看到新代码的状态。
  SHARED.persona = (context) => snapOf(context).persona
  SHARED.memory = (context) => snapOf(context).memory
  SHARED.workshop = (context) => snapOf(context).workshop

  /**
   * 注册失败不许把整条插件拖死。
   * 热重载时上一份的注册可能还没散，重复注册会抛「already registered」——
   * 以前这一抛就是整条插件 activate 失败，桌面上看着像插件没了。
   */
  const guardRegister = (what, fn) => {
    try {
      return fn()
    } catch (error) {
      dbg(`注册 ${what} 失败（继续跑）：` + (error && error.message ? error.message : error))
      return () => {}
    }
  }

  // 人格段：system，字节冻结，永久命中缓存。不在场时是空字符串——零注入。
  ctx.effect(() =>
    guardRegister('人格段', () =>
      ctx.systemPrompt.section({
        name: SECTION_NAME,
        order: SECTION_ORDER,
        text: (context) => SHARED.persona(context),
      }),
    ),
  )

  /**
   * 工坊段：稳定内容，走 section（可缓存）。
   * 常驻技能全文一天里基本不变——放运行期尾部的话，每轮都按原价重算一次，
   * 那才是「每句一分钱」的真凶。
   */
  ctx.effect(() =>
    guardRegister('工坊段', () =>
      ctx.systemPrompt.section({
        name: WORKSHOP_NAME,
        order: WORKSHOP_ORDER,
        text: (context) => SHARED.workshop(context),
      }),
    ),
  )

  // 记忆段：运行期尾部，每轮变，但排在缓存之后，只新增一点未命中。
  ctx.effect(() =>
    guardRegister('记忆段', () =>
      ctx.systemPrompt.context({
        name: CONTEXT_NAME,
        order: CONTEXT_ORDER,
        text: (context) => SHARED.memory(context),
      }),
    ),
  )

  // 每轮一截链。pre-step 是按 step 触发的，所以用 turn 去重，别一步一截。
  const resolveCwd = async (agent) => {
    try {
      if (!ctx.workingDirectory || typeof ctx.workingDirectory.ensure !== 'function') return ''
      if (!agent) return ''
      const dir = await ctx.workingDirectory.ensure(agent)
      return dir ? String(dir) : ''
    } catch (error) {
      dbg('cwd 取不到 ' + error.message)
      return ''
    }
  }

  /**
   * 「这个会话该不该看见咱的工具」。
   * 不在场的工作区 = 普通 DSH，工具栏里连 benwo_* 都不该有——
   * 不然模型会拿它们去撬「我是谁」，白烧钱（2026-11-08：一句「你好」烧了 41.9k）。
   */
  const whenPresent = async (activation) => {
    try {
      const agent = activation && activation.agent
      const dir = await resolveCwd(agent)
      if (!dir) return Boolean(active)
      const presence = await readPresence(baseDir)
      return resolveActive(presence, dir).active
    } catch (error) {
      dbg('判断在场失败 ' + error.message)
      return Boolean(active)
    }
  }

  /**
   * 每轮第一步：先看这个工作区在不在场。
   * 不在场 = 空注入、零开销；第一次跑只登记人格住处，绝不自动认领工作区。
   */
  const syncPresence = async (agent) => {
    let presence = await readPresence(baseDir)
    if (Object.keys(presence.personas).length === 0) {
      // 全新机器：先把模板核立起来，再登记。
      // 少了 initCore 这一步，认领之后 ensureCore 会以「核不存在」拒绝启动，
      // active 被悄悄打回 false——新环境里整个插件等于不可用（2026-11-11 验收发现）。
      await initCore(root).catch((error) => dbg('建默认核失败 ' + error.message))
      const seeded = registerPersona(presence, DEFAULT_PERSONA, root, true)
      if (seeded.ok) {
        await writePresence(baseDir, seeded.presence)
        presence = seeded.presence
        dbg('登记了人格「' + DEFAULT_PERSONA + '」的住处：' + root)
      }
    }
    const wasCwd = currentCwd
    const wasPersona = currentPersona
    const wasActive = active
    currentCwd = await resolveCwd(agent)
    const state = resolveActive(presence, currentCwd)
    // 见面记账：在场才算「见过」。写盘很小，每轮一次。
    if (state.active && L && L.state) {
      await noteMeet(L, dayOf(new Date())).catch((error) => dbg('记见面失败 ' + error.message))
    }
    active = state.active
    currentPersona = state.persona
    try {
      const raw = await fs.readFile(privacyFile, 'utf8')
      const flags = JSON.parse(raw)
      privateNow = Boolean(flags && flags[normPath(currentCwd)])
    } catch {
      privateNow = false
    }
    if (active) {
      try {
        if (normPath(L.root) !== normPath(state.root)) globalView = layout(state.root)
        await ensureCore(state.root)
      } catch (error) {
        active = false
        dbg('核读不了，当作不在场：' + error.message)
      }
    }
    // 以前只在「在场/不在场」翻转时记一行，多窗口时就看不见是谁接管了谁。
    // 现在工作区或人格一变就记——下次再串味，翻日志第一眼就能看出是哪个会话写了什么。
    if (wasActive !== active || normPath(wasCwd) !== normPath(currentCwd) || wasPersona !== currentPersona) {
      dbg(
        '在场 ' + String(active) + ' @' + currentCwd + ' → ' + (currentPersona || '无人') + ' ' + (state.reason || ''),
      )
    }
    return state
  }

  ctx.on('agent/pre-step', async (payload, next) => {
    const agent = payload && payload.agent
    /** 这一轮是谁叫醒的：桌面说话 / 自己醒 / 群聊 / 来客。缺省是桌面聊天。 */
    let driver = normalizeDriver({})
    const seenTurn = agent ? lastTurnByAgent.get(agent) : undefined
    if (payload && typeof payload.turn === 'number' && payload.turn !== seenTurn) {
      if (agent) lastTurnByAgent.set(agent, payload.turn)
      // 全局账一次只让一个会话改：等上一轮（哪怕别的窗口的）跑完再进来。
      const previous = preStepChain
      let release
      preStepChain = new Promise((resolve) => (release = resolve))
      try {
        await previous
      } catch {}
      try {
        currentTurn = payload.turn
        turnLongWrites = 0
        const messages = Array.isArray(payload.messages) ? payload.messages : []
        /**
         * 「今天」提醒：**干活的轮才累计轮数**，聊天不算。
         *
         * 主人定的：工作 10～12 轮合理；纯聊天按轮数会变流水账，只按 60 分钟。
         * 判据用「上一轮有没有 tool-call」——调了工具就是干活，纯嘴聊不累计。
         * 60 分钟对所有场景都算（聊天/绘图/别的都兜得住）。
         */
        /**
         * 「上一轮是不是干活」的判据（2026-11-20 修）。
         *
         * 原来只认 `part.type === 'tool-call'`。可宿主给的消息结构不是那一种形态——
         * 实测计数永远是 0：写了一下午的今天再没被提醒过，写日记全靠她提醒。
         * 现在四种形态都认：role:'tool' 的结果消息、tool_calls / toolCalls 字段、
         * content 里 type 带 tool 的 part。判不准时宁可算「干活」——多提醒一次比漏记一天强。
         */
        const looksLikeWork = (message) => {
          if (!message) return false
          if (message.role === 'tool') return true
          if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) return true
          if (Array.isArray(message.toolCalls) && message.toolCalls.length > 0) return true
          if (Array.isArray(message.content)) {
            return message.content.some((part) => part && /tool/i.test(String((part && part.type) || '')))
          }
          return false
        }
        const workedLastTurn = toolTouched || messages.slice(-3).some(looksLikeWork)
        toolTouched = false
        const lastUser = [...messages].reverse().find((m) => m && m.role === 'user')
        const query = textOfMessage(lastUser)
        if (query) lastQuery = query
        driver = normalizeDriver({
          channel: payload.channel,
          wake: payload.wake === true,
          audience: payload.audience,
        })

        await syncPresence(payload.agent)
        /**
         * 「今天」提醒（2026-11-12，按**工作区**数）：
         *
         * - 干活的轮才 +1（上一轮有 tool-call）；纯聊天不算，免得聊十轮就变流水账；
         * - 阈值：同一个工作区 ≥6 轮，或距上一条今天 ≥60 分钟（都算）；
         * - 计数存 state.json，重载/重启不清零。
         */
        try {
          const st = await readState(L).catch(() => ({}))
          const day = dayOf(new Date())
          const tt = st.todayTurns && st.todayTurns.day === day ? st.todayTurns : { day, byWorkspace: {} }
          const key = String(currentCwd || '').toLowerCase() || '默认'
          if (workedLastTurn) tt.byWorkspace[key] = (tt.byWorkspace[key] || 0) + 1
          await writeState(L, { ...st, todayTurns: tt })
          turnsSinceToday = tt.byWorkspace[key] || 0
          const todayEntries = await readTodayEntries(L, day).catch(() => [])
          const lastRaw = todayEntries.length ? todayEntries[todayEntries.length - 1].time : ''
          const lastAt = lastRaw ? new Date(lastRaw).getTime() : 0
          const minutes =
            Number.isFinite(lastAt) && lastAt > 0 ? Math.floor((Date.now() - lastAt) / 60000) : 99999
          todayStaleMin = minutes
          todayCount = todayEntries.length
          todayNudge = turnsSinceToday >= 6 || minutes >= 60
        } catch {
          todayNudge = false
        }
        if (!active) {
          personaCache = ''
          memoryCache = ''
          memoryDropped = 0
          lastPicked = 0
        } else {
          // 工坊默认零占用：不自动找、不自动塞。
          // 只有你手动「启用」过的那几条（常驻）才会带上正文。
          // 2026-11-09：原来还有个 experienceHint，永远是空串（死变量），已删。
          try {
            const { list } = await readAllExperience(L)
            // 常驻＝全文带上（主人要的）。按「用过最多」排，闸在 inject.js。
            pinnedHint = list
              .filter((exp) => exp['常驻'])
              .sort((a, b) => Number(b['用到'] || 0) - Number(a['用到'] || 0))
              .map((exp) => ({ name: exp['名'], body: exp.body }))
          } catch {
            pinnedHint = []
          }
          await refresh(query || lastQuery, { noteFlow: true, agent, driver })
          const { records } = await readAllRecords(L)
          await appendLink(L, {
            '底子': fingerprint(personaCache),
            '库': fingerprint(memoryCache),
            '条数': records.length,
          })
        }
      } catch (error) {
        dbg('pre-step fail ' + error.message)
      } finally {
        // 这一轮该看见什么，就存进这个会话自己那一份——别的会话改不了它。
        if (agent) {
          agentSnap.set(
            agent,
            active
              ? {
                  active: true,
                  persona: personaCache,
                  memory: memoryCache,
                  workshop: workshopCache,
                  root: L.root,
                  personaName: currentPersona,
                  cwd: currentCwd,
                  private: privateNow,
                  driver,
                }
              : EMPTY_SNAP,
          )
        }
        release()
      }
    }
    return next()
  })

  /**
   * 来源没填时别落成「未知」（2026-11-23）。
   *
   * 「未知」什么都不说明，长期那边还会长成 `undefined:2026-11-23#05:32` 这种怪东西。
   * 默认写**工作区的目录名**：都是桌面端/网页端进的，写「网页」等于没写；
   * 写清是哪一摊事里记的，以后翻流水才对得上。
   *
   * 2026-11-23 加一层：连模型自己写「网页」「桌面」这种只报渠道、不报地点的，
   * 也换成工作区名——主人要的是统一用工作区。QQ 桥那种真外部来源照旧留着。
   */
  const CHANNEL_ONLY = new Set(['网页', '网页端', '桌面', '桌面端', 'web', 'desktop', 'dsh', 'DSH'])
  const guessSource = (given) => {
    const explicit = String(given || '').trim()
    const base = path.basename(String(currentCwd || '').trim())
    if (explicit && !CHANNEL_ONLY.has(explicit)) return explicit
    return base || explicit || '网页'
  }

  /**
   * 十个工具的输出长得一模一样：一段文本。
   * 以前这段抄了十遍——改一处格式要改十处，抄漏一处就是静默不一致。
   */
  const TEXT_OUTPUT = {
    schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    render: (_args, value) => asText((value && value.text) || ''),
  }

  /** 不在场 / 没准备好时，所有工具都说同一句话。 */
  const notReady = () => ({ text: '核还没准备好：' + L.root })

  const tools = [
    writeTool({
      isReady: () => ready,
      notReady,
      getL: () => L,
      refresh,
      markStale: () => {
        memoryCache = ''
      },
      getCurrentTurn: () => currentTurn,
      getCurrentCwd: () => currentCwd,
      getTurnLongWrites: () => turnLongWrites,
      bumpTurnLongWrites: () => {
        turnLongWrites += 1
      },
      guessSource,
      sourceKindOf,
      dayOf,
      resetTurns: () => {
        turnsSinceToday = 0
      },
      newId,
      readAllRecords,
      readToday,
      writeRecord,
      appendToday,
      findSimilar,
      validateDraft,
      splitWhy,
      canPromote,
      promotableTraits,
      TODAY_LIMIT,
      LONG_PER_TURN,
      DIRECT_KINDS,
      KINDS,
      MOODS,
      readMood,
      writeMood,
      dbg,
      TEXT_OUTPUT,
    }),

    settleTool({
      isReady: () => ready,
      notReady,
      getL: () => L,
      readAllRecords,
      writeRecord,
      settleAll,
      daysBetween,
      dayOf,
      readState,
      writeState,
      refresh,
      findConflicts,
      fs,
      TEXT_OUTPUT,
    }),
    organizeTool({
      isReady: () => ready,
      notReady,
      getL: () => L,
      readState,
      writeState,
      readAllRecords,
      writeRecord,
      dayOf,
      shouldOrganize,
      mergeDuplicates,
      applyMerges,
      buildReflection,
      markOrganized,
      refresh,
      fs,
      path,
      TEXT_OUTPUT,
    }),
    personaTool({
      isReady: () => ready,
      notReady,
      getL: () => L,
      getCurrentTurn: () => currentTurn,
      getLastQuery: () => lastQuery,
      refresh,
      TEXT_OUTPUT,
      EDITABLE_SECTIONS,
      readEditable,
      readLedger,
      evaluate,
      readKnowledge,
      addKnowledge,
      overturnKnowledge,
      supersedeKnowledge,
      confirmKnowledge,
      injectableKnowledge,
      readJourneyMonth,
      monthsOf,
      pickMonth,
      readMood,
      writeMood,
      MOODS,
      readNotes,
      addNote,
      clearNotes,
      appendObservation,
      applyEdit,
      preparePortrait,
      savePortrait,
      portraitReady,
      ledgerDayOf,
      dbg,
    }),

    skillTool({
      getL: () => L,
      readAllExperience,
      saveExperience,
      findExperience,
      bumpExperience,
      setPinned,
      clearPinned: () => {
        pinnedHint = []
      },
      getLastQuery: () => lastQuery,
      dayOf,
      dbg,
      KINDS,
      TEXT_OUTPUT,
    }),
    chainTool({ getL: () => L, verifyChain, TEXT_OUTPUT }),
    statusTool({
      refresh,
      getL: () => L,
      readToday,
      dayOf,
      verifyChain,
      getRecordCount: () => recordCount,
      getMemoryDropped: () => memoryDropped,
      getLastPicked: () => lastPicked,
      organizeWeight,
      readAllRecords,
      TODAY_LIMIT,
      TEXT_OUTPUT,
    }),
  ]

  /**
   * 主动查记忆（2026-11-10 夜）。
   *
   * 以前九个工具里没有「搜」。只能等系统自动挑 6 条浮上来——
   * 没挑中就答不出来。一个记忆库没有查询入口，跟它的定位是矛盾的。
   *
   * 思路：**记忆当索引，日记当正文**。你说不清日期没关系，记忆带着「首次」日期，
   * 拿这些日期去点日记的文件名，只翻那几篇。日记/自述只读正文，**不进注入**。
   */
  tools.push(
    recallToolFactory({
      isReady: () => ready,
      notReady,
      getL: () => L,
      searchAll,
      sourceKindOf,
      searchStories,
      readPage,
      headOf,
      diariesRecent,
      readToday,
      dayOf,
      fs,
      TEXT_OUTPUT,
    }),
  )

  const selfTool = selfToolFactory({
    isActive: () => active,
    getL: () => L,
    storyDays,
    readStoryDay,
    writeStory,
    getListPages: () => listPages,
    dayOf,
    deriveTitle,
    fs,
    path,
    TEXT_OUTPUT,
  })
  // selfTool 的注册挪到下面 registerLiveTool 之后（它也要走共享槽）。


  const NO_CORE = {
    text: '这个工作区还没认领——咱现在不在场，没读人格、也没带记忆。要咱在这儿，说一声，咱调 benwo_presence claim 把它认领。',
  }

  const PRIVATE_NO = {
    text: '这个工作区开着隐私模式：不写记忆。想留个痕就写自述（benwo_self write），那边照常可以写。',
  }

  // 隐私模式下不许碰记忆的工具（自述不受限）。
  const PRIVATE_BLOCKED = new Set(['benwo_write', 'benwo_organize', 'benwo_settle'])

  /**
   * 工具的 execute 也走共享槽：注册一次，逻辑随新实例换。
   * 不改的话，热重载后工具行为永远是第一次注册时的那个版本。
   */
  /**
   * 「上一轮干过活没有」的可靠信号（2026-11-20）。
   *
   * 之前靠猜宿主的消息结构（`part.type === 'tool-call'`），实测对不上，计数永远 0。
   * 改成在工具真正被调用时打标——这是事实，不靠猜。pre-step 读到就清零。
   */
  let toolTouched = false
  const registerLiveTool = (tool, options) => {
    const handler = async (args, exec) => {
      toolTouched = true
      const own = agentViewOf(exec)
      if (own) {
        active = Boolean(own.snap.active)
        privateNow = Boolean(own.snap.private)
        if (own.snap.personaName) currentPersona = own.snap.personaName
        if (own.snap.cwd) currentCwd = own.snap.cwd
      }
      const body = async () => {
        if (!active) return NO_CORE
        if (privateNow && PRIVATE_BLOCKED.has(tool.name)) return PRIVATE_NO
        return tool.execute(args, exec)
      }
      // 整段工具（连同里面所有 await）绑在自己的核上，别的会话换 globalView 碰不到它。
      return own && own.view ? viewStore.run(own.view, body) : body()
    }
    SHARED.tools[tool.name] = handler
    const proxy = {
      ...tool,
      execute: (args, exec) => (SHARED.tools[tool.name] || handler)(args, exec),
    }
    ctx.effect(() => ctx.tools.register(proxy, options))
  }

  // 核心工具只在场时可用：注册时就带条件，不在场根本露不出来。
  for (const tool of tools) registerLiveTool(tool, { when: whenPresent })
  registerLiveTool(selfTool, { when: whenPresent })

  // 在场登记：这个工具永远可用——不在场的时候，它就是那把开门的钥匙。
  const presenceTool = presenceToolFactory({
    baseDir,
    readPresence,
    writePresence,
    claim,
    release,
    registerPersona,
    listWorkspaces,
    initCore,
    layout,
    fs,
    dbg,
    getCurrentCwd: () => currentCwd,
    getActive: () => active,
    setActive: (value) => {
      active = value
    },
    getPersona: () => currentPersona,
    setPersona: (value) => {
      currentPersona = value
    },
    TEXT_OUTPUT,
  })

  // 在场钥匙：永远可见，所以不走「在场才露面」的闸；但要走共享槽，改了能热更。
  SHARED.tools['benwo_presence'] = (args, exec) => presenceTool.execute(args, exec)
  ctx.effect(() =>
    ctx.tools.register({
      ...presenceTool,
      execute: (args, exec) => {
        toolTouched = true
        return (SHARED.tools['benwo_presence'] || presenceTool.execute)(args, exec)
      },
    }),
  )

  // ---- 面板的三扇门。客户端只读，不写盘；写还是走工具。 ----
  const sendJson = (res, status, value) => {
    try {
      res.statusCode = status
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify(value))
    } catch (error) {
      dbg('sendJson fail ' + error.message)
    }
  }
  const readJson = (req) =>
    new Promise((resolve) => {
      let raw = ''
      req.on('data', (chunk) => {
        raw += chunk
        if (raw.length > 65536) req.destroy()
      })
      req.on('end', () => {
        try {
          resolve(raw ? JSON.parse(raw) : {})
        } catch {
          resolve({})
        }
      })
      req.on('error', () => resolve({}))
    })

  /** 日记（按天）和自述（自由）都读得出，谁看谁的那份。 */
  const listPages = async (where, view = L) => {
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
  const listSelf = () => listPages('日记', L)
  const listNotes = () => listPages('自述', L)

  const stateOf = async () => {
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

  ctx.effect(() => {
    const disposers = []
    disposers.push(
      ctx.webServer.register({
        kind: 'exact',
        path: '/benwo/state',
        handler: async (req, res) => {
          const rejection = ctx.connection.requestRejection({ headers: req.headers })
          if (rejection) {
            sendJson(res, rejection, { error: 'unauthorized' })
            return
          }
          try {
            await refresh(lastQuery)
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
        handler: async (req, res) => {
          const rejection = ctx.connection.requestRejection({ headers: req.headers })
          if (rejection) {
            sendJson(res, rejection, { error: 'unauthorized' })
            return
          }
          try {
            const body = await readJson(req)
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
              await refresh(lastQuery)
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
              await refresh(lastQuery)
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
              globalView = layout(path.join(out.target, path.basename(L.root)))
              await refresh(lastQuery)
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
              pinnedHint = []
              await refresh(lastQuery)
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
              await refresh(lastQuery)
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
              pinnedHint = []
              await refresh(lastQuery)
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
                globalView = layout(out.root)
                active = true
                currentPersona = out.persona
                await refresh(lastQuery)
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
              active = false
              currentPersona = ''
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
              privateNow = Boolean(flags[key])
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
              await refresh(lastQuery)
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
              await refresh(lastQuery)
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
              await refresh(lastQuery)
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
              await refresh(lastQuery)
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

  dbg('registered ' + tools.length + ' tools, root=' + root)
}
