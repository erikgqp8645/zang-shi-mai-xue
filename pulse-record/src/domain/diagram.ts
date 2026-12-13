import type { Depth, Hand, LayoutMode, Organ } from './types'
import { depthsOf } from './layout'

/**
 * 寸关尺图示的几何 —— 页面 SVG 与 PNG 导出共用同一套坐标，两边画出来必须一致。
 *
 * 模版图：用户提供的原图（已裁掉右侧边框），1070 × 876。
 * 左「左 阴（血）」、右「右 阳（气）」；左手腕 心—寸 / 肝—关 / 肾（阴）—尺，
 * 右手腕 肺—寸 / 脾—关 / 肾（阳）—尺。
 *
 * 坐标按原图像素量得（见仓库根 AGENTS.md「寸关尺图示（pulse-record）」），不得目测：
 * 左手「寸/关/尺」三字 x 268–294、左手圆点 x 245–255、右手圆点 x 823–835；
 * 三行纵坐标 723 / 767 / 810。
 */

/** 原图尺寸（裁掉右侧边框后的宽 × 高） */
export const IMG_W = 1070
export const IMG_H = 876

/**
 * 标记块高度（原图像素）
 *
 * 34 → **40**（2026-12-08）：块里要放两行「十三候」小字，34px 挤不下。
 * 行距是 44px（实测标记点 723/767/810），块高 40 之后块间只剩 4px ——
 * **不能再往上加**，否则相邻两行会连在一起。
 */
export const BADGE_H = 40
/** 左手侧标记块左缘：压在原图「寸/关/尺」三字上（原字实测 x 268–294），用自己的位置字替掉 */
export const LEFT_X = 266
/** 右手侧标记块左缘：原图右手侧没有「寸/关/尺」三字，自带一个位置字 */
export const RIGHT_X = 580
/** 右手侧引线终点（原图圆点实测 x 823–835） */
export const RIGHT_DOT_X = 823
/** 每个取法组（浮/中/沉）的横向步距 */
export const GROUP_STEP = 54

/**
 * 一列里符号可用的宽度（原图像素）。
 *
 * 列宽 `GROUP_STEP`，符号从「取法字」右边 17px 开始，右边留 3px：
 * 常规符号（`++`、`0`、`-`）绰绰有余；`|SXSH#+|` 这种长串就放不下了 ——
 * 用 `fitSymbol` 缩字号，实在不够再让 SVG 横向压一下（见 `symbolTextProps`）。
 */
export const SYMBOL_MAX_W = GROUP_STEP - 20

/** 单字宽度估算（em）：中文全宽，数字/字母/符号按半宽多一点 */
function charEm(ch: string): number {
  const c = ch.codePointAt(0) ?? 0
  if (c > 0x2e80) return 1 // 中日韩、全角标点
  if (/[0-9A-Za-z]/.test(ch)) return 0.55
  if (/[+\-±↑↓#|/]/.test(ch)) return 0.55
  return 0.6
}

/** 按字号估算一段文字的宽度（原图像素） */
export function estimateTextWidth(text: string, fontSize: number): number {
  let em = 0
  for (const ch of text) em += charEm(ch)
  return em * fontSize
}

/**
 * 让符号塞进一列：先缩字号（下限 9px），缩到下限还长就让调用方横向压一下。
 *
 * 返回 `{ fontSize, squeeze }`：`squeeze` 是还需要压缩的比例（<1 表示要压）。
 */
export function fitSymbol(text: string, baseSize: number, maxWidth = SYMBOL_MAX_W) {
  const w = estimateTextWidth(text, baseSize)
  if (w <= maxWidth) return { fontSize: baseSize, squeeze: 1 }
  const needed = (maxWidth / w) * baseSize
  const fontSize = Math.max(9, Math.min(baseSize, needed))
  const w2 = estimateTextWidth(text, fontSize)
  return { fontSize, squeeze: w2 > maxWidth ? maxWidth / w2 : 1 }
}

export interface Mark {
  hand: Hand
  organ: Organ
  /** 该位置的脏名（讲义 p30 脏位；肾分阴/阳） */
  organName: string
  /** 标记点在原图里的纵坐标（像素，实测：左字中心 725/768.5/812.5、右圆点 721/766/807） */
  y: number
}

/** 六个标记点 */
export const MARKS: Mark[] = [
  { hand: 'L', organ: '寸', organName: '心', y: 723 },
  { hand: 'L', organ: '关', organName: '肝', y: 767 },
  { hand: 'L', organ: '尺', organName: '肾（阴）', y: 810 },
  { hand: 'R', organ: '寸', organName: '肺', y: 723 },
  { hand: 'R', organ: '关', organName: '脾', y: 767 },
  { hand: 'R', organ: '尺', organName: '肾（阳）', y: 810 },
]

/** 该标记块左缘的横坐标 */
export function markX(hand: Hand): number {
  return hand === 'L' ? LEFT_X : RIGHT_X
}

/** 标记块宽度：按取法个数定，三档对齐 */
export function badgeWidth(depthCount: number): number {
  return 50 + (depthCount - 1) * GROUP_STEP + 42
}

/** 该标记位在当前布局下包含哪些取法 */
export function markDepths(layout: LayoutMode, organ: Organ): Depth[] {
  return depthsOf(layout, organ)
}

/** 该布局下图示要横排的取法（以寸为准：九行＝浮中沉，7 脉点＝只沉） */
export function layoutDepths(layout: LayoutMode): Depth[] {
  return depthsOf(layout, '寸')
}
