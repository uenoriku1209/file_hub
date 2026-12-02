/** 画面の色 (RGB) の設定。ライト / ダークごとに、変えた色だけを保存する */

export type Theme = 'light' | 'dark'
export type ColorKey = 'bg' | 'card' | 'text' | 'accent' | 'accent2'
export type Rgb = [number, number, number]
/** 変えた色だけ (変えていない色は標準のまま) */
export type ColorOverrides = Record<Theme, Partial<Record<ColorKey, Rgb>>>

export const COLOR_KEYS: { key: ColorKey; label: string; hint: string }[] = [
  { key: 'bg', label: '背景', hint: '画面全体の地の色' },
  { key: 'card', label: 'カード', hint: '一覧・プレビューなどの欄の色' },
  { key: 'text', label: '文字', hint: '本文の文字の色 (薄い文字もここから作ります)' },
  { key: 'accent', label: 'アクセント', hint: 'ボタン・選択中の項目・リンクの色' },
  { key: 'accent2', label: 'アクセント 2', hint: 'グラデーションの終わりの色' }
]

/** app.css に書いてある標準の色 */
export const DEFAULT_COLORS: Record<Theme, Record<ColorKey, Rgb>> = {
  light: {
    bg: [0xf4, 0xf4, 0xf5],
    card: [0xff, 0xff, 0xff],
    text: [0x18, 0x18, 0x1b],
    accent: [0x18, 0x18, 0x1b],
    accent2: [0x52, 0x52, 0x5b]
  },
  dark: {
    bg: [0x0e, 0x0e, 0x10],
    card: [0x18, 0x18, 0x1b],
    text: [0xf4, 0xf4, 0xf5],
    accent: [0xf4, 0xf4, 0xf5],
    accent2: [0xa1, 0xa1, 0xaa]
  }
}

/** すぐに選べる色の組み合わせ (アクセントだけ) */
export const ACCENT_PRESETS: { name: string; accent: Rgb; accent2: Rgb }[] = [
  { name: 'ブラック', accent: [0x18, 0x18, 0x1b], accent2: [0x52, 0x52, 0x5b] },
  { name: 'ホワイト', accent: [0xf4, 0xf4, 0xf5], accent2: [0xa1, 0xa1, 0xaa] },
  { name: 'ティール', accent: [0x16, 0xa3, 0x9e], accent2: [0x3f, 0xcf, 0x8e] },
  { name: 'ブルー', accent: [0x2f, 0x6f, 0xe4], accent2: [0x4f, 0xb3, 0xf6] },
  { name: 'パープル', accent: [0x7c, 0x4d, 0xe0], accent2: [0xc0, 0x6c, 0xf0] },
  { name: 'ピンク', accent: [0xe0, 0x4a, 0x8a], accent2: [0xf5, 0x8f, 0x7c] },
  { name: 'オレンジ', accent: [0xe0, 0x7a, 0x1f], accent2: [0xf2, 0xc1, 0x4e] }
]

export function emptyOverrides(): ColorOverrides {
  return { light: {}, dark: {} }
}

const clamp = (n: number): number => Math.max(0, Math.min(255, Math.round(n)))

function isRgb(v: unknown): v is Rgb {
  return Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n))
}

/** 保存されていた値を読み込む (壊れていたら空) */
export function parseOverrides(text: string | null): ColorOverrides {
  const out = emptyOverrides()
  try {
    const v = JSON.parse(text ?? '') as Record<string, Record<string, unknown>>
    for (const theme of ['light', 'dark'] as const) {
      for (const { key } of COLOR_KEYS) {
        const c = v?.[theme]?.[key]
        if (isRgb(c)) out[theme][key] = [clamp(c[0]), clamp(c[1]), clamp(c[2])]
      }
    }
  } catch {
    /* noop */
  }
  return out
}

export function toHex([r, g, b]: Rgb): string {
  return '#' + [r, g, b].map((n) => clamp(n).toString(16).padStart(2, '0')).join('')
}

export function fromHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim())
  if (!m) return null
  let h = m[1]
  if (h.length === 3) h = h.replace(/./g, (c) => c + c)
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}

const css = ([r, g, b]: Rgb): string => `rgb(${r} ${g} ${b})`
/** a を w (0〜1) の割合で b に混ぜる */
function mix(a: Rgb, b: Rgb, w: number): Rgb {
  return [0, 1, 2].map((i) => clamp(a[i] * w + b[i] * (1 - w))) as Rgb
}
const rgba = ([r, g, b]: Rgb, a: number): string => `rgb(${r} ${g} ${b} / ${a})`

/** 書き換える CSS 変数 (標準に戻すときに消すもの) */
const MANAGED_VARS = [
  '--bg',
  '--panel',
  '--card',
  '--card-2',
  '--paper',
  '--code-bg',
  '--line',
  '--scroll',
  '--text',
  '--text-2',
  '--muted',
  '--accent',
  '--accent-2',
  '--accent-text',
  '--accent-soft',
  '--accent-glow',
  '--on-accent',
  '--grad'
]

/** 明るさ (0〜1) */
function luminance([r, g, b]: Rgb): number {
  const f = (c: number): number => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

/** 変えた色と、そこから作る色の CSS 変数 */
export function themeVars(theme: Theme, o: ColorOverrides): Record<string, string> {
  const set = o[theme]
  const c = { ...DEFAULT_COLORS[theme], ...set }
  const dark = theme === 'dark'
  const vars: Record<string, string> = {}
  if (set.bg) {
    vars['--bg'] = css(c.bg)
    vars['--panel'] = css(mix(c.bg, c.card, 0.6))
  }
  if (set.card) {
    vars['--card'] = css(c.card)
    vars['--paper'] = dark ? css(mix(c.card, c.text, 0.95)) : css(c.card)
  }
  if (set.bg || set.card || set.text) {
    vars['--card-2'] = css(mix(c.card, c.bg, dark ? 0.85 : 0.55))
    vars['--code-bg'] = css(mix(c.card, c.bg, 0.7))
    vars['--line'] = css(mix(c.card, c.text, dark ? 0.88 : 0.9))
    vars['--scroll'] = css(mix(c.card, c.text, 0.8))
  }
  if (set.text || set.card) {
    vars['--text'] = css(c.text)
    vars['--text-2'] = css(mix(c.text, c.card, 0.78))
    vars['--muted'] = css(mix(c.text, c.card, 0.55))
  }
  if (set.accent) {
    vars['--accent'] = css(c.accent)
    // 文字として読みやすいよう、ライトでは少し濃く・ダークでは少し明るく
    vars['--accent-text'] = css(mix(c.accent, dark ? [255, 255, 255] : [0, 0, 0], 0.88))
    vars['--accent-soft'] = rgba(c.accent, dark ? 0.12 : 0.08)
    vars['--accent-glow'] = rgba(c.accent, 0.25)
    // アクセントの上に載せる文字の色 (明るいアクセントなら黒)
    vars['--on-accent'] = luminance(c.accent) > 0.45 ? '#18181b' : '#ffffff'
  }
  if (set.accent2) vars['--accent-2'] = css(c.accent2)
  if (set.accent || set.accent2)
    vars['--grad'] = `linear-gradient(135deg, ${css(c.accent)} 0%, ${css(c.accent2)} 100%)`
  return vars
}

/** <html> に色を反映する */
export function applyColors(theme: Theme, o: ColorOverrides): void {
  const style = document.documentElement.style
  for (const v of MANAGED_VARS) style.removeProperty(v)
  for (const [k, v] of Object.entries(themeVars(theme, o))) style.setProperty(k, v)
}
