/**
 * benwo_persona：人格与自我认识（2026-12-03 从 index.js 拆出来）。
 *
 * 活状态（准备好没有 / 当前核 / 第几轮）全走 getter。
 */
import { fingerprint } from '../core/chain.js'

export function personaTool(deps) {
  const {
    isReady,
    notReady,
    getL,
    getCurrentTurn,
    getLastQuery,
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
  } = deps

  return     {
      name: 'benwo_persona',
      description:
        '人格与自我认识。status 看可改层/证据/认识条数；observe 记一条观察；know 写一条认识（必须带依据，至少一条记忆 id）；know-list 列认识；know-overturn 推翻一条；journey 按月看一起做过什么（不进注入）；journey-list 看有哪些月；revise 改可改层一句；portrait 备料；portrait-save 存画像。底子永远改不了。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['status', 'observe', 'know', 'know-list', 'know-overturn', 'journey', 'journey-list', 'revise', 'portrait', 'portrait-save', 'mood', 'note'],
          },
          mood: { type: 'string', description: 'mood：不传就回报现在心情；传了就记一次（可选值见 MOODS）。' },
          why: { type: 'string', description: 'mood：为什么是这个心情，一句话（会进注入，≤60 字）。' },
          intensity: { type: 'number', description: 'mood：强度 0～1，默认 0.6。' },
          direction: { type: 'string', enum: ['up', 'down'], description: 'observe：往这个方向长（up）还是收回来（down）。' },
          scene: { type: 'string', description: 'observe：什么场景，如 聊天 / 干活 / 深夜。' },
          note: { type: 'string', description: 'observe：发生了什么，一句话。' },
          mine: { type: 'boolean', description: 'observe：是不是主人当场明说的（按两条证据算）。' },
          section: { type: 'string', enum: EDITABLE_SECTIONS, description: 'revise：改哪一段。' },
          value: { type: 'string', description: 'revise / portrait-save：改成什么。一次一句，幅度不超过 20%。' },
          statement: { type: 'string', description: 'know：具体行为倾向，≤90 字，不写「更温柔了」这种空话。' },
          evidence: {
            type: 'array',
            items: { type: 'string' },
            description: 'know：依据，必须给。观察写 o:日期:场景，记忆写 id。没依据的认识不收。',
          },
          confidence: { type: 'number', description: 'know：置信 0～1，默认 0.6。半成品写低一点。' },
          id: { type: 'string', description: 'know-overturn：推翻哪一条（认识的 id）。' },
          month: { type: 'string', description: 'journey：哪个月 YYYY-MM，不传给最近的。' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: TEXT_OUTPUT,
      async execute(args) {
        if (!isReady()) return notReady()
        const L = getL()
        const action = args && args.action

        if (action === 'note') {
          const value = String(args.value || '').trim()
          if (value === '-') {
            await clearNotes(L)
            await refresh()
            return { text: '「最近在想的事」清空了。' }
          }
          if (!value) {
            const notes = await readNotes(L)
            return { text: notes.length ? notes.map((n) => '- ' + n).join('\n') : '还没写。' }
          }
          const out = await addNote(L, value)
          if (!out.ok) return { text: out.reason }
          await refresh()
          return { text: out.unchanged ? '这条已经在上面了。' : '记下了，最近在想：' + out.notes.join(' / ') }
        }

        if (action === 'mood') {
          const value = String(args.mood || '').trim()
          if (!value) {
            const current = await readMood(L)
            return {
              text: current.now
                ? `现在心情：${current.now.mood}（强度 ${Math.round((current.now.intensity || 0) * 100)}%，从 ${current.now.since}${current.now.why ? '，因为' + current.now.why : ''}）\n可选：${MOODS.join(' / ')}`
                : `还没记过心情。可选：${MOODS.join(' / ')}`,
            }
          }
          const out = await writeMood(L, { mood: value, intensity: args.intensity, why: args.why })
          if (!out.ok) return { text: out.reason }
          await refresh()
          return {
            text: out.unchanged
              ? `心情没变，还是「${out.mood.mood}」。`
              : `记下了：现在${out.mood.mood}${out.mood.why ? '，因为' + out.mood.why : ''}。`,
          }
        }

        if (action === 'status') {
          const values = await readEditable(L)
          const entries = await readLedger(L)
          const verdict = evaluate(entries, new Date(), { currentTurn: getCurrentTurn() })
          const { items: knows } = await readKnowledge(L)
          const lines = ['可改层：']
          for (const name of EDITABLE_SECTIONS) {
            lines.push(`- ${name}：${values[name] || '（空着）'}`)
          }
          lines.push(
            '',
            `独立证据：${verdict.stats.upDays.size} 天 / ${verdict.stats.upScenes.size} 个场景 / 共 ${verdict.stats.up.length} 条（权重 ${verdict.stats.up.reduce((s, e) => s + (Number(e.weight) === 2 ? 2 : 1), 0)}）`,
            `后验均值 ${verdict.stats.mean.toFixed(2)}，95% 下界 ${verdict.stats.lower95.toFixed(2)}`,
            `认识：${knows.filter((x) => x['状态'] === 'active').length} 条能用的 / 共 ${knows.length} 条`,
            verdict.ok ? '够格改了。' : '还不能改：' + verdict.reasons.join('；'),
          )
          return { text: lines.join('\n') }
        }

        if (action === 'observe') {
          const hash = fingerprint(getLastQuery() || '没有问句')
          await appendObservation(L, {
            // 夜猫子的「一天」从凌晨 4 点算：跨午夜的一次见面不许算成两天。
            day: ledgerDayOf(new Date()),
            scene: args.scene || '默认',
            hash,
            direction: args.direction || 'up',
            note: args.note || '',
            weight: args.mine ? 2 : 1,
            turn: getCurrentTurn(),
          })
          const verdict = evaluate(await readLedger(L), new Date(), { currentTurn: getCurrentTurn() })
          return {
            text: `记下一条观察（${args.direction || 'up'}，${args.scene || '默认'}，第 ${getCurrentTurn()} 轮）。现在 ${verdict.stats.up.length} 条独立证据，${verdict.ok ? '够格改了。' : '还不能改：' + verdict.reasons.join('；')}`,
          }
        }

        if (action === 'revise') {
          const entries = await readLedger(L)
          const verdict = evaluate(entries, new Date(), { currentTurn: getCurrentTurn() })
          if (!verdict.ok) {
            return { text: '还不能改：' + verdict.reasons.join('；') }
          }
          const out = await applyEdit(L, {
            section: args.section,
            value: args.value,
            evidence: [...verdict.stats.upDays].sort(),
          })
          if (!out.ok) return { text: '没改成：' + (out.reasons || []).join('；') }
          await refresh()
          return { text: `改好了：「${args.section}」动了一句。备份在 ${out.backup}，自述里留了一行痕。` }
        }

        if (action === 'portrait') {
          const foundation = await fs.readFile(L.foundation, 'utf8').catch(() => '')
          const values = await readEditable(L)
          const { records } = await readAllRecords(L)
          const { items: knows } = await readKnowledge(L)
          const material = preparePortrait({ foundation, editable: values, records, knowledge: knows, now: new Date() })
          const gate = await portraitReady(L, { knowledge: knows, now: new Date() })
          const gateLine = gate.ok
            ? `门过了（带依据的认识 ${gate.usable} 条）。`
            : `门还没过：${gate.reasons.join('；')}`
          const file = path.join(L.memory, `画像备料-${dayOf(new Date())}.md`)
          await fs.mkdir(L.memory, { recursive: true })
          await fs.writeFile(file, material, 'utf8')
          return { text: `备好了，在 ${file}\n${gateLine}\n\n${material}` }
        }

        if (action === 'portrait-save') {
          const entries = await readLedger(L)
          const { items: knows } = await readKnowledge(L)
          const out = await savePortrait(L, {
            text: args.value,
            entries,
            knowledge: knows,
            now: new Date(),
            currentTurn,
          })
          if (!out.ok) return { text: '没存进去：' + out.reasons.join('；') }
          await refresh()
          return { text: `画像存好了（${out.chars} 字）。${out.backup ? '旧版收在 ' + out.backup : ''}` }
        }

        if (action === 'know') {
          const out = await addKnowledge(L, {
            statement: args.statement,
            evidence: args.evidence,
            confidence: args.confidence,
            now: new Date(),
          })
          if (!out.ok) return { text: '没收：' + out.reasons.join('；') }
          await refresh()
          const warn = (out.warnings || []).length ? '\n（提醒：' + out.warnings.join('；') + '）' : ''
          return {
            text: `记下一条认识（${out.item.id}）：${out.item['陈述']}\n置信 ${out.item['置信']}，依据 ${out.item['依据'].join('、')}${warn}`,
          }
        }

        if (action === 'know-list') {
          const { items, broken } = await readKnowledge(L)
          if (!items.length) return { text: '认识层还空着。写一条要带依据：benwo_persona know。' }
          const lines = items.map(
            (x) =>
              `- [${x['状态']}] ${x['陈述']}\n  置信 ${x['置信']} · 依据 ${x['依据'].join('、') || '无'} · 上次确认 ${x['上次确认'] || '?'} · 被推翻 ${x['推翻']} 次${x['被取代'] ? ' → ' + x['被取代'] : ''}`,
          )
          if (broken.length) lines.push(`（坏文件 ${broken.length} 个）`)
          return { text: lines.join('\n') }
        }

        if (action === 'know-overturn') {
          const out = await overturnKnowledge(L, args.id, { note: args.note, now: new Date() })
          if (!out.ok) return { text: out.reasons.join('；') }
          await refresh()
          return {
            text: `推翻了一条：${out.item['陈述']}\n置信降到 ${out.item['置信']}，状态 ${out.item['状态']}（第 ${out.item['推翻']} 次被推翻）。降到 0.3 以下就不进注入了，但文件还留着。`,
          }
        }

        if (action === 'journey-list') {
          const { records } = await readAllRecords(L)
          const months = monthsOf(records)
          if (!months.length) return { text: '还没有「事件」类记忆，攒起来再说。' }
          return { text: months.map((m) => `- ${m}：${pickMonth(records, m).length} 件`).join('\n') }
        }

        if (action === 'journey') {
          const { records } = await readAllRecords(L)
          const months = monthsOf(records)
          const month = String(args.month || '').trim() || months[months.length - 1] || dayOf(new Date()).slice(0, 7)
          if (!/^\d{4}-\d{2}$/.test(month)) return { text: `月份要写成 YYYY-MM，收到的是「${month}」` }
          const out = await readJourneyMonth(L, month, records)
          return {
            text: out.text + (out.generated ? `\n（刚生成，落在 认识/经历/${month}.md；不进注入，问起来才查）` : ''),
          }
        }

        return { text: 'action 只能是 status / observe / know / know-list / know-overturn / journey / journey-list / revise / portrait / portrait-save。' }
      },
    }
}
