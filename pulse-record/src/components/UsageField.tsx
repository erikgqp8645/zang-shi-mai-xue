import { useState } from 'react'

/**
 * 「服药方法／服药时间」的输入格：**默认为空、可以直接打，也可以下拉选，还能多选**。
 *
 * 为什么不是原生 `<select>`：这两格是使用者自己的记录，经常要写原文没有的说法
 * （「晨起泡水喝一天」「饭后隔一会儿」），只能打不能选或者只能选不能打都不行。
 *
 * 为什么下拉是**就地展开**而不是浮层：用药记录表在窄屏是横向滚动的容器
 * （`.pr-med-scroll` 有 overflow），浮层会被裁掉。
 *
 * ⚠️ 多选的分隔符是「、」；再次点同一项＝取消。
 */
interface Props {
  value: string
  /** 预设选项 —— 取自讲稿的用字（温服／冷服／二餐间／睡前…），不是自造术语 */
  options: string[]
  placeholder: string
  onChange: (v: string) => void
  onFocus?: () => void
}

export function UsageField({ value, options, placeholder, onChange, onFocus }: Props) {
  const [open, setOpen] = useState(false)
  const [multi, setMulti] = useState(false)

  const parts = value
    .split(/[、,，]/)
    .map((s) => s.trim())
    .filter(Boolean)

  const pick = (opt: string) => {
    if (!multi) {
      onChange(opt)
      setOpen(false)
      return
    }
    const next = parts.includes(opt) ? parts.filter((p) => p !== opt) : [...parts, opt]
    onChange(next.join('、'))
  }

  return (
    <div className="pr-usage-field">
      <input
        type="text"
        value={value}
        placeholder={placeholder}
        onFocus={onFocus}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="pr-usage-toggle"
        aria-expanded={open}
        title={open ? '收起选项' : '从预设里选'}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? '▴' : '▾'}
      </button>
      {open && (
        <div className="pr-usage-menu">
          <label className="pr-usage-multi">
            <input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} />
            多选
          </label>
          <div className="pr-usage-chips">
            {options.map((opt) => {
              const on = multi ? parts.includes(opt) : value.trim() === opt
              return (
                <button
                  key={opt}
                  type="button"
                  className={`pr-usage-chip${on ? ' is-on' : ''}`}
                  onClick={() => pick(opt)}
                >
                  {opt}
                </button>
              )
            })}
          </div>
          <button type="button" className="pr-link pr-usage-close" onClick={() => setOpen(false)}>
            收起
          </button>
        </div>
      )}
    </div>
  )
}

/** 服药方法：讲稿里出现过的用字 */
export const USAGE_METHOD_OPTIONS = [
  '温服',
  '冷服',
  '热服',
  '当茶时时饮',
  '频服',
  '取汗',
  '肉桂后下',
  '另包后入',
  '炖服',
  '外敷',
  '泡水喝一天',
]

/** 服药时间：讲稿里出现过的时段 */
export const USAGE_TIME_OPTIONS = [
  '晨起',
  '空腹',
  '早晚空腹',
  '二餐间',
  '餐前',
  '餐后半小时',
  '午晚餐后半小时',
  '睡前',
]
