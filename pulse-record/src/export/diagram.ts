import type { RecordSet, Session } from '../domain/types'
import { cellKey } from '../domain/types'
import { formatCodes } from '../domain/symbols'
import { tanOf, thirteenOf } from '../domain/thirteen'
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
import type { PainterCtx } from './canvas'

/**
 * 寸关尺图示（PNG 导出用）—— 与页面上的 SVG 覆盖层画同一张图，共用 domain/diagram.ts 的坐标。
 *
 * 页面用 SVG 叠在原图上；导出时把原图 drawImage 到 canvas，再用同样的坐标画标记块，
 * 两边画出来必须一致（坐标一律取自 domain/diagram.ts，不在导出里另写一套）。
 *
 * 这一份是网站与小程序**共用**的。底图对象的载入方式两端不同
 * （浏览器 `new Image()` ＋ URL；小程序 `canvas.createImage()` ＋ 本地路径），
 * 所以**载入不放在这里** —— 由调用方载入后传进来。
 */

/** 位置字与符号用宋体；取法字沿用页面无衬线 */
const FONT_POS = "'Songti SC','STSong',serif"
const FONT_UI = "'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif"

/**
 * 底图对象。
 *
 * 浏览器 `HTMLImageElement` 与小程序 `canvas.createImage()` 都满足：
 * 能当图片画进 ctx，且有宽高。
 */
export type DiagramImage = { width: number; height: number }

/** 图示在导出画布上的摆放 */
export interface DiagramPlan {
  image: DiagramImage
  /** 缩放比（相对原图像素） */
  scale: number
  /** 图示左上角在画布上的位置 */
  dx: number
  dy: number
  w: number
  h: number
}

/**
 * 算图示怎么摆：宽度跟表格走（表格越宽图示越大），但不放大超过原图尺寸；
 * 表格太窄时图示保底 0.5 倍，宁可画布比表格宽一点，也不把符号缩到看不清。
 */
export function planDiagram(image: DiagramImage, tableWidth: number): DiagramPlan {
  let scale = tableWidth / IMG_W
  if (scale < 0.5) scale = 0.5
  if (scale > 1) scale = 1
  const w = IMG_W * scale
  const h = IMG_H * scale
  const canvasW = Math.max(tableWidth, w)
  return {
    image,
    scale,
    dx: (canvasW - w) / 2,
    dy: 0,
    w,
    h,
  }
}

/**
 * 圆角矩形。
 *
 * ## 为什么不能直接 `ctx.roundRect(x, y, w, h, r)`
 *
 * 微信小程序的 canvas 2d 把第 5 个参数（圆角半径）按**序列**接收，
 * 传单个数字会抛：
 *
 *   Failed to execute 'roundRect' on 'CanvasRenderingContext2D':
 *   The provided value cannot be converted to a sequence.
 *
 * 浏览器（Chrome / Safari / Firefox）两种写法都收 —— 所以网站端一直没暴露这个问题，
 * 一到小程序就整个出图失败、只弹一个 toast。
 *
 * ## 这里的做法（两层保险）
 *
 * 1. **统一传数组** `[r]` —— 浏览器也认（`[3]` 与 `3` 画出来完全一样），微信这才不抛；
 * 2. **再兜一层手写路径** —— 万一某个基础库版本的 `roundRect` 仍不收数组，
 *    就自己用 `moveTo / lineTo / quadraticCurveTo` 拼出圆角。
 *    **不能让出图整个失败**：宁可少个圆角，也不能让用户点一下只弹一个 toast。
 */
function roundRect(ctx: PainterCtx, x: number, y: number, w: number, h: number, r: number) {
  // 半径不得超过边长的一半（与浏览器 roundRect 的钳制规则一致）
  const radius = Math.max(0, Math.min(r, w / 2, h / 2))

  const hasRoundRect = (ctx as unknown as { roundRect?: unknown }).roundRect
  if (typeof hasRoundRect === 'function') {
    const fn = hasRoundRect as (
      this: unknown,
      x: number,
      y: number,
      w: number,
      h: number,
      radii: number[],
    ) => void
    try {
      ctx.beginPath()
      // 半径传**数组**（微信要序列，浏览器两种都收）
      fn.call(ctx, x, y, w, h, [radius])
      return
    } catch {
      // 这个平台的 roundRect 不收数组 —— 落到下面的手写路径
    }
  }

  // 手写圆角路径：只用 moveTo / lineTo / quadraticCurveTo（浏览器与小程序都支持）
  try {
    ctx.beginPath()
    ctx.moveTo(x + radius, y)
    ctx.lineTo(x + w - radius, y)
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius)
    ctx.lineTo(x + w, y + h - radius)
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
    ctx.lineTo(x + radius, y + h)
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius)
    ctx.lineTo(x, y + radius)
    ctx.quadraticCurveTo(x, y, x + radius, y)
    ctx.closePath()
  } catch {
    // 连手写路径都不行（极老的基础库）—— 退回直角矩形，至少能把图出来
    ctx.beginPath()
    ctx.rect(x, y, w, h)
  }
}

/**
 * 在 ctx 上画图示（ctx 的坐标系已按 plan.scale 平移缩放过，即原图像素坐标系）
 */
export function drawDiagram(
  ctx: PainterCtx,
  plan: DiagramPlan,
  set: RecordSet,
  session: Session | null,
) {
  ctx.save()
  ctx.translate(plan.dx, plan.dy)
  ctx.scale(plan.scale, plan.scale)

  // 底图
  ctx.drawImage(plan.image, 0, 0, IMG_W, IMG_H)

  ctx.textBaseline = 'alphabetic'

  for (const m of MARKS) {
    const depths = markDepths(set.layout, m.organ)
    const x0 = markX(m.hand)
    const y0 = m.y - BADGE_H / 2
    const bw = badgeWidth(depths.length)

    // 右手侧：虚线引到腕上的圆点
    if (m.hand === 'R') {
      ctx.save()
      ctx.strokeStyle = '#2c2925'
      ctx.lineWidth = 1.4
      ctx.setLineDash([5, 4])
      ctx.beginPath()
      ctx.moveTo(x0 + bw, m.y)
      ctx.lineTo(RIGHT_DOT_X, m.y)
      ctx.stroke()
      ctx.restore()
    }

    // 标记块底
    ctx.save()
    ctx.fillStyle = 'rgba(255,255,255,0.96)'
    roundRect(ctx, x0, y0, bw, BADGE_H, 3)
    ctx.fill()
    ctx.strokeStyle = '#2c2925'
    ctx.lineWidth = 1.2
    ctx.stroke()
    ctx.restore()

    // 位置字（寸/关/尺）：放在标记块左端，紧挨原图的圆点
    ctx.save()
    ctx.font = `19px ${FONT_POS}`
    ctx.textAlign = 'center'
    ctx.fillStyle = '#2c2925'
    ctx.fillText(m.organ, x0 + 15, m.y - 3)
    ctx.restore()

    // 「左右弹者」（寸＝阳跷 / 关＝带脉 / 尺＝阴跷）
    ctx.save()
    ctx.font = `7.4px ${FONT_POS}`
    ctx.textAlign = 'center'
    ctx.fillStyle = '#8a8577'
    ctx.fillText(tanOf(m.organ), x0 + 15, m.y + 13)
    ctx.restore()

    // 位置字与取法之间的细分隔线
    ctx.save()
    ctx.strokeStyle = '#e6e2d6'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(x0 + 30, y0 + 6)
    ctx.lineTo(x0 + 30, y0 + BADGE_H - 6)
    ctx.stroke()
    ctx.restore()

    // 浮/中/沉 横排
    depths.forEach((d, i) => {
      const codes = session?.values[cellKey(m.hand, m.organ, d)] ?? []
      const text = formatCodes(codes)
      const gx = x0 + 36 + i * GROUP_STEP

      ctx.save()
      ctx.font = `12px ${FONT_UI}`
      ctx.textAlign = 'left'
      ctx.fillStyle = '#7c8974'
      ctx.fillText(d, gx, m.y - 4)
      ctx.restore()

      // 长符号缩字号，再交给 canvas 的 maxWidth 横向压（fillText 第 4 个参数两端都支持）
      const fit = fitSymbol(text || '—', 14.5)
      ctx.save()
      ctx.font = `bold ${fit.fontSize}px ${FONT_POS}`
      ctx.textAlign = 'left'
      ctx.fillStyle = text ? '#2c2925' : '#cfcabb'
      ctx.fillText(text || '—', gx + 17, m.y - 4, SYMBOL_MAX_W)
      ctx.restore()

      // 十三候：符号下面的小字（「中」多数两个候，拆两行）
      ctx.save()
      ctx.font = `7.6px ${FONT_POS}`
      ctx.textAlign = 'left'
      ctx.fillStyle = '#7c8974'
      thirteenOf(m.hand, m.organ, d).forEach((nm, k) => {
        ctx.fillText(nm, gx + 17, m.y + (k === 0 ? 8.6 : 18))
      })
      ctx.restore()
    })
  }

  ctx.restore()
}
