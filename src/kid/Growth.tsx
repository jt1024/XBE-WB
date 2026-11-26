import { AppState, Kid } from '../types'
import { TEXTBOOK_DEFS, textbookById } from '../textbook'
import { familyBoard, bestCurve, unitStages, activeTextbookId, parentChallengeRows } from '../growth'
import { badgesOf, abilityByUnit, familyGoalProgress, GOAL_KIND_LABEL } from '../creditsView'
import { creditBreakdown, update, requestBadge } from '../store'

/** P2 低成本四项里的三项：家庭内榜 / 个人最佳曲线 / 单元闯关地图（全部纯本机数据） */
export default function GrowthTab({ s, kid }: { s: AppState; kid: Kid }) {
  const def = textbookById(activeTextbookId(kid)) ?? TEXTBOOK_DEFS[0]
  const board = familyBoard(s)
  const challenges = parentChallengeRows(s, kid.id)
  const curve = bestCurve(s, kid.id)
  const stages = unitStages(s, kid.id, def.id)
  const cleared = stages.filter((x) => x.cleared).length
  const peak = curve.length ? curve[curve.length - 1].peak : null
  // C3：徽章 / 能力星明细 / 家庭共同目标全部只读派生，不新增同步字段
  const badges = badgesOf(s, kid.id)
  const stars = creditBreakdown(s, kid.id).ability
  const unitStars = abilityByUnit(s, kid.id)
  const goal = s.settings.familyGoal
  const goalProgress = goal ? familyGoalProgress(s, goal) : null

  return (
    <div>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>🏅 我的徽章墙</h2>
          <span className="chip amber">只记录做到的事</span>
        </div>
        <p className="muted">都是真实做到才亮起来的徽章，不加分、不排名，也不逼你集齐。</p>
        {badges.length === 0 ? (
          <div className="empty-note">再来几次学习 / 复习 / 跟读，第一枚徽章就会亮起来。</div>
        ) : (
          <div className="badge-wall">
            {badges.map((b) => (
              <div key={b.id} className="badge-item" title={b.desc}>
                <div className="badge-icon">{b.status === 'earned' ? b.icon : '🔒'}</div>
                <b>{b.title}</b>
                <span className="muted">{b.desc}</span>
                {b.kind === 'habit' && b.status !== 'earned' && (
                  b.status === 'pending'
                    ? <span className="chip amber" style={{ fontSize: 11 }}>等家长确认</span>
                    : <button className="ghost" style={{ fontSize: 11 }} onClick={() => update((d) => requestBadge(d, kid.id, b.id))}>我做到了 · 请确认</button>
                )}
                {b.kind === 'challenge' && b.status === 'available' && <span className="chip amber" style={{ fontSize: 11 }}>重新挑战中</span>}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>🤝 本周全家目标</h2>
          {goalProgress?.done && <span className="chip teal">已达成 🎉</span>}
        </div>
        {!goal || !goalProgress ? (
          <div className="empty-note">还没设全家目标。请家长在「学分商店 → 家庭共同目标」里定一个，大家一起完成。</div>
        ) : (
          <>
            <p className="muted">
              本周全家{GOAL_KIND_LABEL[goal.kind]} <b>{goalProgress.current}/{goalProgress.target}</b>
              {goal.reward ? ` · 达成后：${goal.reward}` : ''}
            </p>
            <div className="goal-track"><div className={goalProgress.done ? 'done' : ''} style={{ width: `${goalProgress.pct}%` }} /></div>
            <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
              这是全家一起做的事，不是排行榜；达成后由家长兑现约定，不扣学分。
            </p>
          </>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>⭐ 能力星明细</h2>
          <span className="chip teal">{Math.max(0, stars)} 星 · 不能花</span>
        </div>
        <p className="muted">能力星只在「真学会了」的时候发：复习掌握、跟读达标、单元满分。这里按单元看它们从哪来。</p>
        {unitStars.length === 0 ? (
          <div className="empty-note">还没有能力星。完成一次复习或跟读就有机会拿到。</div>
        ) : (
          <div className="star-list">
            {unitStars.map((u) => (
              <div key={u.unit} className="star-row">
                <b>{u.unit}</b>
                <span className="muted">{u.count} 次</span>
                <span className={u.stars < 0 ? 'star-val minus' : 'star-val'}>{u.stars > 0 ? '+' : ''}{u.stars} ⭐</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>👨‍👩‍👧 亲子同词挑战</h2>
          <span className="chip">只对比，不排名</span>
        </div>
        <p className="muted">家长和孩子线下各读同一个词，家长在「学习报告」里登记自己的分数。这里只把两人的成绩并排放在一起，不进家庭榜、不发学分。</p>
        {challenges.length === 0 ? (
          <div className="empty-note">还没有挑战记录。请家长在学习报告里选一个学过的词登记分数。</div>
        ) : (
          <div className="pk-list">
            {challenges.map((c) => (
              <div className="pk-row" key={c.itemId}>
                <div className="pk-word"><b>{c.en}</b></div>
                <div className="pk-scores">
                  <span className="pk-score">你 <b>{c.kidBest ?? '—'}</b>{c.kidBest == null && <span className="muted"> · 还没读过</span>}</span>
                  <span className="pk-score">家长 <b>{c.parentBest}</b></span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>🏆 家庭内榜</h2>
          <span className="chip teal">只在自己家里比</span>
        </div>
        <p className="muted">
          两个孩子跟读过同一个词，这里就会出现一场 PK。分数只存在本机 / 本家庭账号，不会传给别人；
          没配讯飞评测时按自评「再练练 / 还行 / 很好」折算成 30 / 60 / 90 分。
        </p>
        {board.length === 0 ? (
          <div className="empty-note">
            还没有同词 PK。两个孩子各跟读一次同一个单词或句子，这里就会亮起来。
          </div>
        ) : (
          <div className="pk-list">
            {board.map((b) => (
              <div className="pk-row" key={b.itemId}>
                <div className="pk-word"><b>{b.en}</b></div>
                <div className="pk-scores">
                  {b.rows.map((r) => (
                    <span key={r.kidId} className={'pk-score' + (r.kidId === b.winnerId ? ' win' : '')}>
                      {r.name} <b>{r.best}</b>
                      <span className="muted"> · {r.tries} 次{r.system ? '' : ' · 自评'}</span>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>📈 我的最佳曲线</h2>
          {peak !== null && <span className="chip amber">历史最高 {peak} 分</span>}
        </div>
        <p className="muted">每根柱子是「到那天为止的历史最高分」，只看自己的进步，不和别人比。</p>
        {curve.length === 0 ? (
          <div className="empty-note">还没有跟读成绩。完成一次「跟读」任务后，这里会出现第一条曲线。</div>
        ) : (
          <>
            <div className="bars" style={{ marginTop: 12 }}>
              {curve.map((c) => (
                <div className="bar-col" key={c.date} title={`${c.date} · 当天最高 ${c.best} 分 · 平均 ${c.avg} 分 · ${c.count} 次`}>
                  <div className="bar-val">{c.peak}</div>
                  <div className="bar-track">
                    <div className="bar-fill good" style={{ height: `${Math.max(6, c.peak)}%` }} />
                  </div>
                  <div className="bar-x">{c.date}</div>
                </div>
              ))}
            </div>
            <div className="legend">
              <span>最近一次当天最高 {curve[curve.length - 1].best} 分 · 平均 {curve[curve.length - 1].avg} 分</span>
              <span>共 {curve.reduce((n, c) => n + c.count, 0)} 次跟读</span>
            </div>
          </>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>🗺️ 单元闯关地图</h2>
          <span className="chip">{def.name} · 已通关 {cleared}/{stages.length}</span>
        </div>
        <p className="muted">
          每关按这本教材自己的单元数生成（{def.name} 共 {stages.length} 关）。
          一个单元里 80% 的词练到「已掌握」就算通关；复习单元是 Boss 关。
        </p>
        <div className="stage-grid">
          {stages.map((st) => (
            <div
              key={st.label}
              className={'stage' + (st.cleared ? ' cleared' : '') + (st.current ? ' current' : '') + (st.boss ? ' boss' : '')}
            >
              <div className="stage-head">
                <b>{st.boss ? '👑 ' : ''}{st.label}</b>
                <span className="muted">{st.total} 词</span>
              </div>
              {st.title && <div className="muted stage-title">{st.title}</div>}
              <div className="stage-bar"><div style={{ width: `${st.pct}%` }} /></div>
              <div className="stage-foot">
                <span className="muted">{st.mastered}/{st.total} 掌握</span>
                <span className={'stage-state' + (st.cleared ? ' ok' : '')}>
                  {st.cleared ? '✓ 已通关' : st.current ? '进行中' : st.total ? `${st.pct}%` : '未导入'}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
