import { draftDoseView, thDoseView, type DoseSourceView } from '../domain/dose-lookup'
import { resolveFormula } from '../domain/formula-db'
import { useLibrary } from '../state/library'

/**
 * 两套资料的组成 —— 并列显示，各自带出处与单位。
 *
 * - 同和堂版《方剂汇总统表》＝成方，**克**
 * - 讲稿 2010·第二讲 ＝组成用**比例制**
 *
 * 两套**不可互相换算、也不合并**。查得就列出来，查不到就明说「未载」，
 * 不拿名字相近的方顶替，也不替读者在同名不同号的几条里选。
 */

/** 要显示哪一套 */
export type DoseSource = 'th' | 'draft'

export function DoseLines({
  name,
  className,
  sources = ['th', 'draft'],
  skipWhenMissing = false,
  /** 紧凑模式：只列组成（＋科中），不显示出处／对照依据／「未载」—— 用药记录表里用 */
  compact = false,
  onEdit,
  canEdit = false,
}: {
  /** 方名（原文用字） */
  name: string
  className?: string
  /** 显示哪几套（默认两套都显示） */
  sources?: DoseSource[]
  /** 两套都没查到时整块不渲染（用于「方名只是方名」的场合，避免满屏「未载」） */
  skipWhenMissing?: boolean
  /** 紧凑模式：只列组成（＋科中），出处与对照依据一律不显示 */
  compact?: boolean
  /**
   * 管理员点「编辑」时回调 —— 参数是**具体那一条**的 kind 与 id。
   *
   * ⚠️ 只在能定位到条目时才给按钮（`entries[].id` 存在）：
   *    「未载」是查无此方，没有可编辑的对象。
   */
  onEdit?: (kind: string, id: string, name: string) => void
  /** 是否显示编辑入口（只有管理员看得到） */
  canEdit?: boolean
}) {
  const q = name.trim()
  if (!q) return null

  const th = thDoseView(q)
  const draft = draftDoseView(q)
  const wantTh = sources.includes('th')
  const wantDraft = sources.includes('draft')

  if (skipWhenMissing) {
    const anyHit = (wantTh && th.matched !== 'none') || (wantDraft && draft.matched !== 'none')
    if (!anyHit) return null
  }

  if (compact) {
    /*
     * 紧凑模式只显示**一条**剂量（用户 2026-11-25：用药记录「只显示剂量」就够）。
     *
     * 取法：先同和堂（克），没有再取讲稿（比例制）；
     * 每一侧只取第一条、且优先「完全同名／别名对照」的结果 ——
     * 「名称含此名」的候选（如查「加味理中」会撞到「理中汤」）不在这里展开。
     */
    const pickOne = (view: DoseSourceView, strict = false) => {
      if (view.matched === 'none') return undefined
      // 复方拆段时**不做模糊匹配**：「天王」不会被「天王芪」借走（2026-11-30）
      if (strict && view.matched === 'contains') return undefined
      const list = view.entries.filter((e) => e.visible !== false && e.composition)
      if (!list.length) return undefined
      const own = list.filter((e) => e.role !== 'parent')
      return (own.length ? own : list)[0]
    }
    /**
     * 复方（名字带「+」）：先按**整名**查，查不到再按「+」拆段。
     *
     * 为什么要拆：临床上常开「双关+参苏」「双关+天王+参苏」——
     * 整名在库里就能直接取它的组成；不在库里时，逐段查各自的剂量更好过「一片空白」。
     * 拆段**不做模糊匹配**：「天王」不会自动配成「天王芪」，查不到就写「未载」。
     */
    const parts = q.includes('+') || q.includes('＋') ? q.split(/\s*[+＋]\s*/).filter(Boolean) : []
    /**
     * 复方**不能**走「整名查剂量表」——
     * 剂量表有个兜底：名字里带「+」时会拿前半段去找（原文写法「天王芪（天王补心丹 + 黄芪）」那种），
     * 于是「补中益气汤+参苏饮」会被当成「补中益气汤」，只显示第一段的组成（2026-11-30 用户截图）。
     * 所以复方只认**规范名完全相等**的整方；否则一律拆段。
     */
    const exactCombo = parts.length > 1 ? resolveFormula(q) : undefined
    const comboIsWhole =
      !!exactCombo && exactCombo.name.trim() === q.trim() && !!(exactCombo.compositionTh || exactCombo.compositionDraft)
    const whole = parts.length > 1
      ? comboIsWhole
        ? {
            composition:
              (wantTh ? exactCombo!.compositionTh : '') || exactCombo!.compositionDraft || exactCombo!.compositionTh,
            science: wantTh ? exactCombo!.science : '',
          }
        : undefined
      : (wantTh ? pickOne(th) : undefined) ?? (wantDraft ? pickOne(draft) : undefined)

    if (whole || !parts.length) {
      if (!whole) return null
      return (
        <div className={`pr-dose-lines is-compact${className ? ` ${className}` : ''}`}>
          <p className="pr-dose-line is-compact">
            {whole.composition}
            {whole.science && <span className="pr-dose-science">　科中：{whole.science}</span>}
          </p>
        </div>
      )
    }

    const segs = parts.map((p) => {
      // 1) 方剂库快照（规范名／别名，精确；不做「包含」匹配）
      const f = resolveFormula(p)
      const fromLib = f
        ? { composition: wantTh ? f.compositionTh || f.compositionDraft : f.compositionDraft || f.compositionTh,
            science: wantTh ? f.science : '' }
        : undefined
      if (fromLib && fromLib.composition) return { name: p, hit: fromLib }
      // 2) 退回剂量表：exact／alias 直接用；「包含」只在**唯一候选**时才认
      //    （双关 → 双关同治（补中益气）✓；天王 → 0 个候选 ⇒ 未载，不会被天王芪借走）
      const pickUnique = (view: DoseSourceView) => {
        if (view.matched === 'none') return undefined
        if (view.matched !== 'contains') return pickOne(view)
        // 只认「以该段开头」的候选，且必须唯一：
        //   双关 → 「双关同治（补中益气）」✓ ；参苏 → 「参苏饮」✓ ；
        //   天王 → 没有以「天王」开头的单方 ⇒ 未载（不会被「左寸浮大·脉数（天王补心丹加芪）」借走）
        const cands = view.entries.filter(
          (e) =>
            e.role !== 'parent' &&
            e.composition &&
            !/[+＋]/.test(e.name) &&
            e.name.trim().startsWith(p),
        )
        return cands.length === 1 ? cands[0] : undefined
      }
      const t = wantTh ? pickUnique(thDoseView(p)) : undefined
      const d = wantDraft ? pickUnique(draftDoseView(p)) : undefined
      return { name: p, hit: t ?? d }
    })
    return (
      <div className={`pr-dose-lines is-compact is-combo${className ? ` ${className}` : ''}`}>
        {segs.map(({ name, hit }) => (
          <p key={name} className="pr-dose-line is-compact">
            <span className="pr-dose-seg">{name}：</span>
            {hit ? (
              <>
                {hit.composition}
                {hit.science && <span className="pr-dose-science">　科中：{hit.science}</span>}
              </>
            ) : (
              <span className="pr-dose-missing">未载</span>
            )}
          </p>
        ))}
      </div>
    )
  }

  return (
    <div className={`pr-dose-lines${className ? ` ${className}` : ''}`}>
      {wantTh && <DoseBlock label="同和堂版（克）" view={th} onEdit={onEdit} canEdit={canEdit} />}
      {wantDraft && <DoseBlock label="讲稿 2010（比例制）" view={draft} onEdit={onEdit} canEdit={canEdit} />}
    </div>
  )
}

/** kind → 人话（按钮的 title 与提示用） */
function kindLabel(kind: string): string {
  return kind === 'dose' ? '同和堂版成方' : kind === 'drug' ? '讲稿方剂' : kind
}

/** 一套资料的组成 */
function DoseBlock({
  label,
  view,
  onEdit,
  canEdit,
}: {
  label: string
  view: DoseSourceView
  onEdit?: (kind: string, id: string, name: string) => void
  canEdit?: boolean
}) {
  /** 覆盖层 —— 判断这一条是不是被删了（墓碑） */
  const { overrides } = useLibrary()
  if (view.matched === 'none') {
    return (
      <p className="pr-dose-line is-missing">
        <span className="pr-dose-block-label">{label}</span>
        未载
      </p>
    )
  }
  /*
   * 两种条目都不列：
   *   · 使用者自己关掉的（`visible === false`）
   *   · 覆盖层里是墓碑的（被删了 —— 删除比隐藏彻底，删了就不该再露头）
   *
   * ⚠️ 墓碑判断直接读图层，不依赖查询结果带 `deleted` 字段：
   *    剂量查询有几条不同的组装路径，漏一条就又会冒出来（2026-11-15 用户截图）。
   * 全被过滤掉时整块不渲染 —— 留个空标题只会让人以为加载失败。
   */
  const shown = view.entries.filter(
    (e) => e.visible !== false && !(e.kind && e.id && overrides?.[e.kind]?.[e.id]?.deleted),
  )
  if (shown.length === 0) return null

  /** 候选（不含母方）—— 母方是**另一个方**，不算「同名不同号」 */
  const cands = shown.filter((e) => e.role !== 'parent')
  /** 名称里含查询词的候选：多条时不替读者选，只有一条时说清是「含」不是「同」 */
  const note =
    cands.length > 1
      ? `　同名不同号 ${cands.length} 条（原方名各不相同，工具不替你选）`
      : '　名称含此名的一条（原方名见后）'
  return (
    <div className="pr-dose-block">
      <span className="pr-dose-block-label">
        {label}
        {view.matched === 'contains' && note}
        {view.matched === 'alias' && '　别名对照（有明确对照依据）'}
      </span>
      {shown.map((e) => {
        /** 别名对照：用名不同，但有明确对照依据；母方是另一个方，名字一定要露出来 */
        const showName =
          view.matched === 'contains' || view.matched === 'alias' || e.role === 'parent'
        return (
          <p key={`${label}-${e.name}`} className="pr-dose-line">
            {e.role === 'parent' && <span className="pr-dose-role">母方</span>}
            {showName && <span className="pr-dose-name">{e.name}：</span>}
          {e.composition}
          {e.science && <span className="pr-dose-science">　科中：{e.science}</span>}
          {e.usage && <span className="pr-dose-usage">　服法：{e.usage}</span>}
          <span className="pr-dose-src">〔{e.source}〕</span>
            {e.basis && <span className="pr-dose-ref">　对照：{e.basis}</span>}
            {/*
              「编辑」贴着这一条自己的出处 —— 它改的是**这一条**（同和堂版成方 或 讲稿方剂），
              不是上面那个方名。查无此方（未载）时没有 id，不显示按钮。
            */}
            {canEdit && onEdit && e.id && e.kind ? (
              <button
                type="button"
                className="pr-led-btn pr-dose-edit"
                title={`编辑这一条：${e.name}（${kindLabel(e.kind)}）`}
                onClick={(ev) => {
                  ev.stopPropagation()
                  onEdit(e.kind as string, e.id as string, e.name)
                }}
              >
                编辑
              </button>
            ) : null}
          </p>
        )
      })}
    </div>
  )
}
