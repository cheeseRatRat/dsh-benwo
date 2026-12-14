/**
 * benwo_write：写记忆（2026-12-03 从 index.js 拆出来）。
 *
 * 活状态（准备好没有 / 当前核）全用 getter 传进来，
 * 免得模块里读到开机那一刻的旧值。
 */
export function writeTool(deps) {
  const {
    isReady,
    notReady,
    getL,
    getCurrentTurn,
    getCurrentCwd,
    getTurnLongWrites,
    bumpTurnLongWrites,
    refresh,
    markStale,
    guessSource,
    sourceKindOf,
    dayOf,
    resetTurns,
    newId,
    readAllRecords,
    readTodayEntries,
    readToday,
    readState,
    writeState,
    appendObservation,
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
  } = deps

  return     {
      name: 'benwo_write',
      description:
        '写一条记忆。三样必写：名（≤20 字，要写成注入里一眼认得出的标题，别用日期或「关于…」开头）、当时看见了什么、为什么值得记（单起一行）。正文直接写事，别加「看见了什么：」前缀，第一行也不要拿日期开头（日期行尾会印）。事件/事实/约定/愿望/要求/计划/预期：重要度 ≥3 直接进长期；脾性要独立提到 ≥2 次、跨 ≥2 天才升；不够就先落「今天」。写完回一份「最像的几条」——同一件事别铺第二条，换就填 supersede。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '短名，≤20 字。' },
          kind: { type: 'string', enum: KINDS, description: '类型。' },
          body: { type: 'string', description: '正文：先直接写事，空一行，再写「为什么值得记：…」。' },
          source: { type: 'string', description: '来源，例如「网页」「QQ」。' },
          sourceKind: {
            type: 'string',
            enum: ['亲见', '转述', '我推的', '自记', '未验'],
            description: '怎么知道的：亲见 / 转述 / 我推的 / 自记 / 未验。不传就按来源猜。',
          },
          mood: { type: 'string', enum: MOODS, description: '顺手记一笔心情（可不填）。' },
          moodWhy: { type: 'string', description: '为什么是这个心情，一句话。' },
          importance: { type: 'integer', description: '重要度 1-5，不传按内容算。' },
          longTerm: { type: 'boolean', description: 'true 进长期（要过门槛）；省略只落今天。' },
          evidence: { type: 'integer', description: '写长期时：被独立提过几次。' },
          firstDay: { type: 'string', description: '写长期时：第一次听到的日期 YYYY-MM-DD。' },
          corrected: { type: 'boolean', description: '是不是在纠正之前说错的。' },
          aliases: {
            type: 'array',
            items: { type: 'string' },
            description: '同义说法的别名（可选）。只参与检索，写「同义」别写「相关」。',
          },
          validUntil: {
            type: 'string',
            description: '有效到 YYYY-MM-DD（可选）：到期不再主动浮上来，但不删、能召回。',
          },
          area: {
            type: 'string',
            enum: ['核', '绘图', 'QQ', '桌面', '生活'],
            description: '领域：属于哪一摊事。',
          },
          about: {
            type: 'string',
            enum: ['对方', '自己', '我们'],
            description: '关于谁。事实类建议填。',
          },
          id: { type: 'string', description: '只改状态时填这条的 id。' },
          state: { type: 'string', description: '改状态：已完成 / 作罢 / 做了。配 id 用。' },
          done: { type: 'string', description: '完成日期 YYYY-MM-DD，配 id 和 state。' },
          doneNote: { type: 'string', description: '完成内容一句话。' },
          supersede: {
            type: 'string',
            description: '取代哪条（填 id）：旧的标「被取代」，不再进召回，但不删。',
          },
        },
        required: [],
        additionalProperties: false,
      },
      output: TEXT_OUTPUT,
      async execute(args) {
        if (!isReady()) return notReady()
        const L = getL()
        const now = new Date()
        const day = dayOf(now)
        /**
         * 心情顺带记（2026-12-03）：QQ 上聊得密，不可能每句都单独调一次 mood。
         * 写记忆的时候捎上一个 mood，就当记了——不额外花一次模型调用。
         */
        if (args.mood) {
          try {
            await writeMood(L, { mood: args.mood, why: args.moodWhy || '', at: now })
          } catch (error) {
            dbg('顺带记心情失败 ' + error.message)
          }
        }
        // 2026-11-10 夜：只改状态（计划做完了 / 不做了 / 预期做了），不新建记录。
        if (args.id) {
          const { records: allNow } = await readAllRecords(L)
          const target = allNow.find((r) => r.id === String(args.id))
          if (!target) return { text: `没找到 id 为 ${args.id} 的记录。` }
          const next = { ...target }
          if (args.state) next['状态'] = String(args.state)
          // 已内化的脾性/要求：自动记下完成日，30 天后结算时清（跟计划同一套）
          if (String(args.state || '') === '已内化' && !next['完成']) {
            next['完成'] = dayOf(new Date()) + ' · 内化成了认识'
          }
          if (args.done) next['完成'] = String(args.done) + (args.doneNote ? ' · ' + String(args.doneNote) : '')
          await writeRecord(L, next)
          markStale()
          const bits = [`${next['名']} → ${next['状态']}`]
          if (next['完成']) bits.push('完成 ' + next['完成'])
          const tail =
            next['状态'] === '已完成' && next['类型'] === '计划'
              ? '（计划完成后满 30 天，结算时会自动清掉）'
              : ''
          return { text: '改了：' + bits.join('，') + tail }
        }

        /**
         * 被纠正的时刻，自动落一条观察（2026-11-10 夜，主人点的选项①）。
         *
         * 以前只有咱主动调 observe 才有账——想不起来就等于没长。
         * 现在只要写记忆时标了 corrected，就自动记一笔「往下」。
         * weight 给 2：被当面指出的，按「主人明说」算双倍。
         */
        if (args.corrected) {
          try {
            await appendObservation(L, {
              day,
              scene: '干活',
              hash: 'corrected:' + day + ':' + String(args.name || '').slice(0, 12),
              direction: 'down',
              note: '被纠正：' + String(args.name || '').slice(0, 40),
              turn: getCurrentTurn(),
              weight: 2,
            })
          } catch (error) {
            dbg('落观察失败 ' + error.message)
          }
        }

        const todayLines = await readToday(L, day)
        const dailyLimit = TODAY_LIMIT
        if (todayLines.length >= dailyLimit) {
          return { text: `今天已经写了 ${todayLines.length} 条，到上限了（一天 ${dailyLimit} 条）。记太多等于没记，明天再说。` }
        }

        const source = guessSource(args.source)
        /**
         * 情绪索引（2026-12-03）：写的时候顺手记下「当时什么心情」，
         * 以后情绪对得上的旧记忆更容易被想起来。
         */
        const moodNow = await readMood(L).catch(() => ({ now: null }))
        const draft = {
          '名': args.name,
          '别名': args.aliases,
          '类型': args.kind,
          '来源': [source + ':' + day + '#' + now.toTimeString().slice(0, 5)],
          ...(args.sourceKind ? { '来源类型': String(args.sourceKind) } : {}),
          ...(moodNow.now && moodNow.now.mood !== '平静' ? { '情绪': moodNow.now.mood } : {}),
          body: args.body,
          '重要度': args.importance,
          '有效到': args.validUntil,
          '关于': args.about,
          '领域': args.area,
          corrected: Boolean(args.corrected),
        }
        const checked = validateDraft(draft, now)
        if (!checked.ok) {
          return { text: '没写进去：\n- ' + checked.errors.join('\n- ') }
        }

        /**
         * 写前复查（A3，2026-11-09）。
         * 以前这里什么都没有，于是同一条约定能写两遍。
         *
         * 实测结论：字面相似度判不了重（真重复 0.196，不相干 0.659）。
         * 所以**不设自动判重阈值**——只对几乎逐字相同的硬拦，
         * 其余情况排一份「最像的几条」回去，让咱自己判。
         */
        const { records: existingRecords } = await readAllRecords(L)
        const similar = findSimilar(existingRecords, `${args.name} ${args.body}`)
        const same = similar.filter((hit) => hit.same)
        if (same.length > 0) {
          return {
            text:
              '没写：这条跟已有的几乎逐字相同——' +
              same.map((hit) => `${hit.record.id}「${hit.record['名']}」`).join('、') +
              '。\n要补就补原来那条；要换就填 supersede 顶掉它。',
          }
        }
        const nearTip =
          similar.length > 0
            ? '\n最像的几条：' +
              similar.map((hit) => `${Math.round(hit.score * 100)}% ${hit.record.id}「${hit.record['名']}」`).join(' / ') +
              '\n（同一件事就别铺第二条：要换就填 supersede 顶掉旧的。）'
            : ''

        const wantLong = Boolean(args.longTerm)
        if (wantLong) {
          if (getTurnLongWrites() >= LONG_PER_TURN) {
            return { text: `这一轮已经写过一条长期了（每轮最多 ${LONG_PER_TURN} 条）。这条可以落「今天」。` }
          }
          const evidence = Number(args.evidence) || 0
          const firstDay = String(args.firstDay || day)
          /**
           * 复用「今天」里当时打的分（A4）。
           * 同一件事不该评两次、评出两个值——以前升长期是重写，判断白打。
           * 现在先去那天的结构化旁路里找同名条目，有就用它的重要度。
           */
          let reuseImportance = Number(args.importance) || 0
          if (!reuseImportance) {
            for (const dayKey of [firstDay, day]) {
              if (!dayKey || dayKey > day) continue
              const entries = await readTodayEntries(L, dayKey).catch(() => [])
              const hit = entries.find((entry) => entry['名'] === String(args.name || '').trim())
              if (hit && Number(hit['重要度'])) {
                reuseImportance = Number(hit['重要度'])
                break
              }
            }
          }
          const gate = canPromote({
            evidence,
            firstDay,
            today: day,
            kind: String(args.kind || ''),
            importance: reuseImportance || Number(checked.record['重要度']) || 0,
          })
          if (!gate.ok) return { text: `还不能升长期：${gate.reason}` }

          const record = {
            ...checked.record,
            id: newId(now),
            '证据': evidence,
            '首次': firstDay,
            '重要度': reuseImportance || checked.record['重要度'],
          }
          const file = await writeRecord(L, record)
          bumpTurnLongWrites()

          // 显式取代：把旧那条标掉，正文不改、文件不删，历史仍可查。
          let supersededTip = ''
          const oldId = String(args.supersede || '').trim()
          if (oldId) {
            const old = existingRecords.find((r) => r.id === oldId)
            if (old) {
              /**
               * 写时合并（0.4 第 3 步，2026-12-03）：
               * 新事实顶掉旧的时，顺手给旧条填「有效到」——它从今天起不再为真。
               * 只填空着的，不覆盖她手写过的日期。
               */
              const validTo = String(old['有效到'] || '').trim() || dayOf(new Date())
              await writeRecord(L, { ...old, '状态': '被取代', '被取代': record.id, '有效到': validTo })
              supersededTip = `\n取代了 ${oldId}「${old['名']}」——它不再进召回，但文件还在（有效到 ${validTo}）。`
            } else {
              supersededTip = `\n（说取代 ${oldId}，但没找到这一条，没动。）`
            }
          }

          await refresh()
          dbg('write long ' + file)
          return {
            text:
              `记进长期了：${record['名']}（重要度 ${record['重要度']}，强度 40）` +
              supersededTip +
              nearTip,
          }
        }

        await appendToday(
          L,
          {
            id: newId(now),
            name: String(args.name || '').trim(),
            kind: String(args.kind || ''),
            importance: checked.record['重要度'],
            text: splitWhy(args.body).detail,
            source,
          },
          now,
        )
        resetTurns()
        try {
          const st = await readState(L).catch(() => ({}))
          const day = dayOf(now)
          const tt = st.todayTurns && st.todayTurns.day === day ? st.todayTurns : { day, byWorkspace: {} }
          tt.byWorkspace[String(getCurrentCwd() || '').toLowerCase() || '默认'] = 0
          await writeState(L, { ...st, todayTurns: tt })
        } catch {
          // 清零失败不影响记忆写入
        }
        await refresh()
        dbg('write today ' + draft['名'])
        const directKind = DIRECT_KINDS.includes(String(args.kind || ''))
        return {
          text:
            `落进今天了：${draft['名']}。` +
            (directKind
              ? '这件事要是够分量，重新写一次并把重要度标到 3 以上，就能直接进长期。'
              : '再独立提到一次（跨天）就能升长期。') +
            nearTip,
        }
      },
    }
}
