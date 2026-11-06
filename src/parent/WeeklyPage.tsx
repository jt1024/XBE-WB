import { AppState } from '../types'
import { useNotes, visibleNotes } from '../notes'
import { weeklySummary } from '../growth'
import { today, fmtDate } from '../store'
import { textbookById } from '../textbook'

/** 家长「每周一页」：纯规则生成，不调 AI；近 7 天口径，可打印 */
export default function WeeklyPage({ s, textbookId }: { s: AppState; textbookId?: string }) {
  const notes = visibleNotes(useNotes())
  const rows = s.kids.map((k) => weeklySummary(s, k, notes, textbookId))
  const from = fmtDate(new Date(Date.now() - 6 * 864e5))
  const to = today()
  const scope = textbookId ? (textbookById(textbookId)?.name ?? textbookId) : '全部教材'

  return (
    <div className="card weekly-page">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>📄 每周一页</h2>
        <button className="ghost no-print" onClick={() => window.print()}>🖨️ 打印这一页</button>
      </div>
      <p className="muted">
        {from} ~ {to} · 统计口径：{scope} · 规则生成，不使用 AI · 连续打卡仍是全局口径
      </p>
      {rows.length === 0 && <div className="empty-note">先在「家庭设置」里添加孩子。</div>}
      {rows.map((r) => (
        <div className="weekly-kid" key={r.kidId}>
          <h3>{r.avatar} {r.name}</h3>
          <div className="kpi">
            <div className="kpi-cell">
              <div className="num">{r.newWords}</div>
              <div className="muted">本周新学词</div>
            </div>
            <div className="kpi-cell">
              <div className="num">{r.bestScore === null ? '—' : r.bestScore}</div>
              <div className="muted">最高跟读分（{r.followCount} 次）</div>
            </div>
            <div className="kpi-cell">
              <div className="num">{r.noteCount}</div>
              <div className="muted">学习笔记</div>
            </div>
            <div className="kpi-cell">
              <div className="num">{r.streak}</div>
              <div className="muted">连续打卡（天）</div>
            </div>
          </div>
          <div className="weekly-lines">
            <div><b>听写正确率</b>：{r.accuracy === null ? '本周暂无听写' : `${r.accuracy}%`}</div>
            <div>
              <b>最需要补的 3 个词</b>：{r.weakTop.length
                ? r.weakTop.map((w) => `${w.en}（错 ${w.wrong} 次）`).join('、')
                : '暂无错词记录'}
            </div>
            <div>
              <b>本周提示</b>：{r.newWords === 0
                ? '这周还没开始学新词，先挑一个单元翻几张卡。'
                : r.accuracy !== null && r.accuracy < 60
                  ? '听写正确率偏低，建议只考当天新词，先把熟词稳住。'
                  : r.noteCount === 0
                    ? '学得不错，可以让孩子在「我的笔记」里写一句今天学会了什么。'
                    : '节奏稳定，保持就好。'}
            </div>
          </div>
        </div>
      ))}
      <p className="muted weekly-sign">家长签字：____________________　日期：____________</p>
    </div>
  )
}
