import { useState } from 'react'
import type { Constitution, Depth, Hand, Organ, RecordSet } from '../domain/types'
import type { CustomSymbol } from '../domain/symbols'
import { cellKey } from '../domain/types'
import { groupRows } from '../domain/layout'
import { formatCodes } from '../domain/symbols'
import { codeLabels } from '../domain/medication'
import { CONSTITUTION_OPTIONS } from '../domain/triad'

export interface CellRef {
  sessionId: string
  hand: Hand
  organ: Organ
  depth: Depth
}

interface Props {
  set: RecordSet
  selected: CellRef | null
  onSelect: (ref: CellRef) => void
  highlight: Set<string>
  /** 当前选中的日期（记录列）：该列高亮 */
  activeSessionId: string | null
  /** 点表头日期 → 切换当前日期 */
  onSelectSession: (id: string) => void
  /** 选体质（该次就诊自判；工具不代判） */
  onPickConstitution: (sessionId: string, c: Constitution) => void
  /** 清除该次就诊的体质（连同随体质带出的疗法） */
  onClearConstitution: (sessionId: string) => void
  /** 整体脉象（自由文本，每次就诊各记一份） */
  onOverall: (sessionId: string, value: string) => void
  /** 单手脉象 · 左（自由文本） */
  onSingleLeft: (sessionId: string, value: string) => void
  /** 单手脉象 · 右（自由文本） */
  onSingleRight: (sessionId: string, value: string) => void
  /**
   * 格子里显示什么：
   * · `symbol`（默认）＝符号（`++`、`-X`、`|SXSH+`）
   * · `text`＝符号对应的文字（`有力`、`弱·细`、`弦·细·涩·有`）
   *
   * 只影响**这张表怎么显示**，存的数据、导出的图与文件一律仍是符号。
   */
  cellMode: 'symbol' | 'text'
  /**
   * 自定义符号（如 涩＝S）—— 文字模式要把它们也翻成中文。
   * 不传的话 `codeLabels` 只能认出讲义里那 14 个固定符号，自定义的会显示成代码本身
   * （「有·SH」这种看着像没翻译）。
   */
  customSymbols?: CustomSymbol[]
}

export function PulseTable({
  set,
  selected,
  onSelect,
  highlight,
  activeSessionId,
  onSelectSession,
  onPickConstitution,
  onClearConstitution,
  onOverall,
  onSingleLeft,
  onSingleRight,
  cellMode,
  customSymbols = [],
}: Props) {
  const groups = groupRows(set.layout)
  /** 正在选体质的那个记录列 */
  const [editing, setEditing] = useState<string | null>(null)

  if (set.sessions.length === 0) {
    return <p className="pr-empty">还没有记录。先在工具条添加一次记录（日期），再在格子里选脉象。</p>
  }

  return (
    <div className="pr-table-wrap">
      <table className={`pr-table${cellMode === 'text' ? ' is-textmode' : ''}`}>
        <thead>
          {/* 表头第一行：标签区留白（照讲义原表，姓名框上方不画线），日期横跨左右两列 */}
          <tr>
            <th className="pr-lead" colSpan={2} />
            {set.sessions.map((s, i) => (
              <th
                key={s.id}
                className={`pr-date${i === set.sessions.length - 1 ? ' pr-group-end' : ''}${s.id === activeSessionId ? ' is-active' : ''}`}
                colSpan={2}
                onClick={() => onSelectSession(s.id)}
                title="点一下把这一列设为当前日期（寸关尺图示随之变化）"
              >
                {s.label}
              </th>
            ))}
          </tr>
          {/* 表头第二行：姓名框横跨「部位 + 取法」两列 */}
          <tr>
            <th className="pr-name" colSpan={2}>{set.name || '姓名'}</th>
            {set.sessions.flatMap((s, i) => [
              <th key={`${s.id}-L`}>左</th>,
              <th
                key={`${s.id}-R`}
                className={i === set.sessions.length - 1 ? 'pr-group-end' : ''}
              >
                右
              </th>,
            ])}
          </tr>
        </thead>
        <tbody>
          {groups.map((g, gi) =>
            g.rows.map((row, ri) => (
              <tr key={`${g.organ}-${row.depth}`}>
                {ri === 0 && (
                  <th
                    className={`pr-organ${gi > 0 ? ' pr-group-start' : ''}`}
                    rowSpan={g.rows.length}
                  >
                    {g.organ}
                  </th>
                )}
                <th className="pr-depth">{row.depth}</th>
                {set.sessions.flatMap((s) =>
                  (['L', 'R'] as const).map((hand) => {
                    const key = cellKey(hand, row.organ, row.depth)
                    const codes = s.values[key] ?? []
                    const isSel =
                      selected?.sessionId === s.id &&
                      selected.hand === hand &&
                      selected.organ === row.organ &&
                      selected.depth === row.depth
                    const isHit = highlight.has(`${s.id}::${key}`)
                    const isActive = s.id === activeSessionId
                    const shown =
                      // 文字模式：讲义 p33 的说明（「有力」「弱·细」「弦·细·涩」）
                      cellMode === 'text'
                        ? codeLabels(codes, customSymbols).replace(/、/g, '·')
                        : formatCodes(codes)
                    return (
                      <td
                        key={`${s.id}-${hand}`}
                        className={`pr-cell${isSel ? ' is-selected' : ''}${isHit ? ' is-hit' : ''}${isActive ? ' is-active' : ''}${cellMode === 'text' ? ' is-text' : ''}`}
                        onClick={() => onSelect({ sessionId: s.id, hand, organ: row.organ, depth: row.depth })}
                        title={isSel ? '已选中，点击下方符号面板录入' : '点击录入脉象'}
                      >
                        {shown}
                      </td>
                    )
                  }),
                )}
              </tr>
            )),
          )}
        </tbody>
        {/*
          表下「体质」行：体质随治疗推进会变，所以每个记录日期各记各的。
          这一行是工具自己加的（讲义 p34 原表没有），**不进导出**。
        */}
        <tfoot>
          {/* 「单手脉象」行（2026-12-13 用户加）：分**左／右两列**，与上方每列的「左｜右」对齐 */}
          <tr className="pr-tfoot pr-tfoot-overall pr-tfoot-single">
            <th className="pr-tfoot-label" colSpan={2}>
              单手脉象
            </th>
            {set.sessions.flatMap((s, i) =>
              (['singleLeft', 'singleRight'] as const).map((field) => (
                <td
                  key={`${s.id}-${field}`}
                  className={`pr-tfoot-cell pr-tfoot-overall-cell${s.id === activeSessionId ? ' is-active' : ''}${
                    i === set.sessions.length - 1 && field === 'singleRight' ? ' pr-group-end' : ''
                  }`}
                >
                  <input
                    type="text"
                    className="pr-tfoot-overall-input"
                    value={(s[field] ?? '') as string}
                    placeholder={field === 'singleLeft' ? '左' : '右'}
                    onFocus={() => onSelectSession(s.id)}
                    onChange={(e) =>
                      field === 'singleLeft' ? onSingleLeft(s.id, e.target.value) : onSingleRight(s.id, e.target.value)
                    }
                    title={field === 'singleLeft' ? '单手脉象 · 左手' : '单手脉象 · 右手'}
                  />
                </td>
              )),
            )}
          </tr>

          {/* 「整体脉象」行：每次就诊各记一份自由文本（讲义原表没有，工具自己加的；不进导出） */}
          <tr className="pr-tfoot pr-tfoot-overall">
            <th className="pr-tfoot-label" colSpan={2}>
              整体脉象
            </th>
            {set.sessions.map((s, i) => (
              <td
                key={s.id}
                colSpan={2}
                className={`pr-tfoot-cell pr-tfoot-overall-cell${s.id === activeSessionId ? ' is-active' : ''}${
                  i === set.sessions.length - 1 ? ' pr-group-end' : ''
                }`}
              >
                <input
                  type="text"
                  className="pr-tfoot-overall-input"
                  value={s.overall ?? ''}
                  placeholder="如 六脉浮大"
                  onFocus={() => onSelectSession(s.id)}
                  onChange={(e) => onOverall(s.id, e.target.value)}
                  title="整体脉象（这次就诊的一句话概括）"
                />
              </td>
            ))}
          </tr>
          <tr className="pr-tfoot">
            <th className="pr-tfoot-label" colSpan={2}>
              体质
            </th>
            {set.sessions.map((s, i) => (
              <td
                key={s.id}
                colSpan={2}
                className={`pr-tfoot-cell${s.id === activeSessionId ? ' is-active' : ''}${
                  i === set.sessions.length - 1 ? ' pr-group-end' : ''
                }`}
              >
                {editing === s.id ? (
                  <div className="pr-tfoot-pick">
                    {CONSTITUTION_OPTIONS.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        className={`pr-tfoot-opt${s.constitution === o.id ? ' is-on' : ''}`}
                        onClick={() => {
                          onPickConstitution(s.id, o.id)
                          setEditing(null)
                        }}
                        title={o.path}
                      >
                        <b>{o.id}</b>
                        <em>{o.therapy}</em>
                      </button>
                    ))}
                    {s.constitution && (
                      <button
                        type="button"
                        className="pr-tfoot-clear"
                        onClick={() => {
                          onClearConstitution(s.id)
                          setEditing(null)
                        }}
                      >
                        清除
                      </button>
                    )}
                    <span className="pr-tfoot-pick-note">
                      选后按图带出疗法，可在 ② 改
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="pr-tfoot-val"
                    onClick={() => {
                      // 与点表头日期一致：把这一列设为当前日期，
                      // 这样 ① 框里的体质、② 框里的疗法都对得上这一列
                      onSelectSession(s.id)
                      setEditing(s.id)
                    }}
                    title="点一下选这次的体质（同时把这一列设为当前日期）"
                  >
                    {s.constitution ? (
                      <>
                        <b>{s.constitution}体质</b>
                        {s.therapy && <em>{s.therapy}</em>}
                      </>
                    ) : (
                      <span className="pr-muted">（未判）</span>
                    )}
                  </button>
                )}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
