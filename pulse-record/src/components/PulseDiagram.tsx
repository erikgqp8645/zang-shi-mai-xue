import { useEffect, useState } from 'react'
import handsUrl from '../assets/hands-pulse.png'
import { cellKey, type Depth, type RecordSet } from '../domain/types'
import { formatCodes } from '../domain/symbols'
import {
  BADGE_H,
  GROUP_STEP,
  IMG_H,
  IMG_W,
  MARKS,
  RIGHT_DOT_X,
  SYMBOL_MAX_W,
  badgeWidth,
  fitSymbol,
  markDepths,
  markX,
} from '../domain/diagram'
import { tanOf, thirteenOf } from '../domain/thirteen'
import { content } from '../domain/content-runtime'
import type { CellRef } from './PulseTable'

/**
 * 寸关尺图示 —— 以「双手掌面 + 寸关尺标记」为模版，把当前日期的脉象符号标到对应位置上
 *
 * 模版图：原图 1070 × 876（已裁掉右侧边框），左「左 阴（血）」、右「右 阳（气）」，
 * 左手腕 心—寸 / 肝—关 / 肾（阴）—尺，右手腕 肺—寸 / 脾—关 / 肾（阳）—尺。
 * 标记坐标按原图像素量得（见 domain/diagram.ts，与 PNG 导出共用），覆盖层与原图同一坐标系，缩放不跑位。
 *
 * 交互：
 * - 图上方一排日期 chip，点一下切换「当前日期」，图上符号随之变化（与主表同一份状态）
 * - 点图上某个「取法」行 → 选中主表对应格子（可接着用符号面板录入）
 */

interface Props {
  set: RecordSet
  /** 当前选中的日期（记录列）；null 表示没有 */
  activeSessionId: string | null
  /** 主表当前选中的格子 */
  selected: CellRef | null
  onSelect: (ref: CellRef) => void
  onSelectSession: (id: string) => void
}

export function PulseDiagram({ set, activeSessionId, selected, onSelect, onSelectSession }: Props) {
  const active = set.sessions.find((s) => s.id === activeSessionId) ?? null
  /**
   * 图上是否画「十三候」小字。
   *
   * 原图 1070px 宽、块高只有 34px；手机上图被缩到 ~360px，8px 的小字只剩 2–3px，
   * 糊成一片 —— 所以窄屏只画符号，候名去图下的对照表看。
   */
  /** 内容层开关（共享层，后台改一次全站一致）：true＝不画小字 */
  const hidden = content()['library-settings'].library.hideThirteenLabels === true
  const [wide, setWide] = useState(() => typeof window === 'undefined' || window.innerWidth >= 700)
  useEffect(() => {
    const onResize = () => setWide(window.innerWidth >= 700)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const showThirteen = wide && !hidden

  if (set.sessions.length === 0) {
    return (
      <section className="pr-diagram">
        <header className="pr-diagram-head">
          <h2>寸关尺图示</h2>
          <span className="pr-muted">还没有记录。先在工具条添加一次记录（日期），图上就会标出该日期的寸关尺脉象。</span>
        </header>
      </section>
    )
  }

  return (
    <section className="pr-diagram">
      <header className="pr-diagram-head">
        <h2>寸关尺图示</h2>
        <div className="pr-diagram-dates">
          {set.sessions.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`pr-diagram-date${s.id === activeSessionId ? ' is-active' : ''}`}
              onClick={() => onSelectSession(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <span className="pr-muted">
          {active ? `当前日期：${active.label}` : '未选日期'}
          {'　（点图上「浮/中/沉」可选中主表对应格子）'}
        </span>
      </header>

      <div className="pr-diagram-canvas">
        <img className="pr-diagram-img" src={handsUrl} alt="寸关尺位置示意：左手心肝肾、右手肺脾肾" />
        <svg
          className="pr-diagram-svg"
          viewBox={`0 0 ${IMG_W} ${IMG_H}`}
          preserveAspectRatio="xMidYMid meet"
        >
          {MARKS.map((m) => {
            const depths = markDepths(set.layout, m.organ)
            const x0 = markX(m.hand)
            const y0 = m.y - BADGE_H / 2
            /** 标记块宽度按取法个数定，三档对齐 */
            const bw = badgeWidth(depths.length)
            const isSel = (d: Depth) =>
              selected?.sessionId === activeSessionId &&
              selected.hand === m.hand &&
              selected.organ === m.organ &&
              selected.depth === d
            return (
              <g key={`${m.hand}-${m.organ}`}>
                {m.hand === 'R' && (
                  <line
                    x1={x0 + bw}
                    y1={m.y}
                    x2={RIGHT_DOT_X}
                    y2={m.y}
                    stroke="#2c2925"
                    strokeWidth={1.4}
                    strokeDasharray="5 4"
                  />
                )}
                <rect
                  x={x0}
                  y={y0}
                  width={bw}
                  height={BADGE_H}
                  rx={3}
                  fill="#ffffff"
                  fillOpacity={0.96}
                  stroke="#2c2925"
                  strokeWidth={1.2}
                />
                {/* 位置字：放在标记块左端，紧挨原图的圆点 */}
                <text
                  x={x0 + 15}
                  y={showThirteen ? m.y - 3 : m.y + 8}
                  textAnchor="middle"
                  fontFamily="'Songti SC','STSong',serif"
                  fontSize={showThirteen ? 19 : 22}
                  fill="#2c2925"
                >
                  {m.organ}
                </text>
                {/* 「左右弹者」：原图三行下面各写一句（寸＝阳跷、关＝带脉、尺＝阴跷） */}
                {showThirteen && (
                  <text
                    x={x0 + 15}
                    y={m.y + 13}
                    textAnchor="middle"
                    fontFamily="'Songti SC','STSong',serif"
                    fontSize={7.4}
                    fill="#8a8577"
                  >
                    {tanOf(m.organ)}
                  </text>
                )}
                <line
                  x1={x0 + 30}
                  y1={y0 + 6}
                  x2={x0 + 30}
                  y2={y0 + BADGE_H - 6}
                  stroke="#e6e2d6"
                  strokeWidth={1}
                />
                {/* 浮/中/沉 横排 */}
                {depths.map((d, i) => {
                  const codes = active?.values[cellKey(m.hand, m.organ, d)] ?? []
                  const text = formatCodes(codes)
                  const gx = x0 + 36 + i * GROUP_STEP
                  const sel = isSel(d)
                  /**
                   * 符号可能很长（`|SXSH#+|`）—— 一列只有 ~34px。
                   * 先缩字号（下限 9px），还不够就让 SVG 横向压字形（`textLength`）。
                   */
                  const fit = fitSymbol(text || '—', showThirteen ? 14.5 : 17)
                  return (
                    <g
                      key={d}
                      className="pr-diagram-row"
                      onClick={() =>
                        active && onSelect({ sessionId: active.id, hand: m.hand, organ: m.organ, depth: d })
                      }
                    >
                      <title>
                        {m.hand === 'L' ? '左' : '右'}
                        {m.organ} · {m.organName} · {d}取：{text || '（无）'}
                        {thirteenOf(m.hand, m.organ, d).length
                          ? `　十三候：${thirteenOf(m.hand, m.organ, d).join('、')}`
                          : ''}
                      </title>
                      <rect
                        x={gx - 4}
                        y={y0 + 3}
                        width={GROUP_STEP - 6}
                        height={BADGE_H - 6}
                        rx={2}
                        fill={sel ? '#2c2925' : 'transparent'}
                      />
                      <text
                        x={gx}
                        y={showThirteen ? m.y - 4 : m.y + 7}
                        fontSize={showThirteen ? 12 : 13.5}
                        fill={sel ? '#cfcabb' : '#7c8974'}
                      >
                        {d}
                      </text>
                      <text
                        x={gx + 17}
                        y={showThirteen ? m.y - 4 : m.y + 8}
                        fontFamily="'Songti SC','STSong',serif"
                        fontSize={fit.fontSize}
                        fontWeight={700}
                        fill={sel ? '#fdfbf7' : text ? '#2c2925' : '#cfcabb'}
                        {...(fit.squeeze < 1
                          ? { textLength: SYMBOL_MAX_W, lengthAdjust: 'spacingAndGlyphs' as const }
                          : {})}
                      >
                        {text || '—'}
                      </text>
                      {/* 十三候：符号下面的小字（「中」多数是两个候，拆两行） */}
                      {showThirteen &&
                        thirteenOf(m.hand, m.organ, d).map((nm, k) => (
                          <text
                            key={nm}
                            x={gx + 17}
                            y={m.y + (k === 0 ? 8.6 : 18)}
                            fontFamily="'Songti SC','STSong',serif"
                            fontSize={7.6}
                            fill={sel ? '#cfcabb' : '#7c8974'}
                          >
                            {nm}
                          </text>
                        ))}
                    </g>
                  )
                })}
              </g>
            )
          })}
        </svg>
      </div>

      <details className="pr-thirteen">
        <summary>十三候对照（诊左手／右手十三候图）</summary>
        <p className="pr-muted pr-thirteen-note">
          同一个寸关尺浮中沉，脏位（图上主字）之外还对应这些候；「中」列原文是「中央直者」，
          多数为两个候。点格子＝选中主表对应位置。
        </p>
        <div className="pr-thirteen-grid">
          {(['L', 'R'] as const).map((h) => (
            <table className="pr-thirteen-table" key={h}>
              <caption>{h === 'L' ? '左手' : '右手'}</caption>
              <thead>
                <tr>
                  <th>部</th>
                  <th>浮</th>
                  <th>中</th>
                  <th>沉</th>
                  <th>左右弹者</th>
                </tr>
              </thead>
              <tbody>
                {(['寸', '关', '尺'] as const).map((o) => (
                  <tr key={o}>
                    <th scope="row">{o}</th>
                    {(['浮', '中', '沉'] as const).map((d) => (
                      <td key={d}>
                        <button
                          type="button"
                          className="pr-thirteen-cell"
                          disabled={!active}
                          title={`${h === 'L' ? '左' : '右'}${o}${d}：${thirteenOf(h, o, d).join('／')}`}
                          onClick={() => active && onSelect({ sessionId: active.id, hand: h, organ: o, depth: d })}
                        >
                          {thirteenOf(h, o, d).join('／')}
                        </button>
                      </td>
                    ))}
                    <td className="pr-thirteen-tan">{tanOf(o)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
        </div>
      </details>

      <p className="pr-muted pr-diagram-note">
        图为示意，位置按原图标注（左手 心·寸 / 肝·关 / 肾（阴）·尺；右手 肺·寸 / 脾·关 / 肾（阳）·尺）；
        标记块内按「浮／中／沉」横排该位置的符号，取自讲义 p33–34 符号集。点日期切换当前日期，点取法选中主表格子。
      </p>
    </section>
  )
}
