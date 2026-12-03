/**
 * チャットモデルを使わないファイル整理。
 * Embedding の近さでまとめ (平均連結の階層クラスタリング)、
 * フォルダ名は名前の共通部分か、まとまりに特徴的な言葉から付ける
 */
import { extname } from 'path'
import type { AiOrganizeGranularity, AiOrganizeGroup } from '../shared/ai'

/** まとめる強さ: 全体の近さの平均 + σ × この値 より近いものだけまとめる */
const SIGMA: Record<AiOrganizeGranularity, number> = { coarse: 0, normal: 0.6, fine: 1.2 }

/** 近いもの同士をまとめる。2 件以上のまとまりだけを、大きい順に返す (中身は番号) */
export function clusterVectors(
  vecs: Float32Array[],
  granularity: AiOrganizeGranularity
): number[][] {
  const n = vecs.length
  if (n < 2) return []
  const C = new Float64Array(n * n)
  let sum = 0
  let sq = 0
  let pairs = 0
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      let d = 0
      const a = vecs[i]
      const b = vecs[j]
      for (let k = 0; k < a.length; k++) d += a[k] * b[k]
      C[i * n + j] = C[j * n + i] = d
      sum += d
      sq += d * d
      pairs++
    }
  const mean = sum / pairs
  const sd = Math.sqrt(Math.max(0, sq / pairs - mean * mean))
  const threshold = mean + SIGMA[granularity] * sd
  // 1 つのまとまりに全部が入ると整理にならないので大きさを抑える
  const cap = n >= 6 ? Math.max(2, Math.floor(n * 0.6)) : n - 1
  const members: number[][] = Array.from({ length: n }, (_, i) => [i])
  const alive = new Array<boolean>(n).fill(true)

  for (;;) {
    let best = -Infinity
    let ba = -1
    let bb = -1
    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue
      for (let j = i + 1; j < n; j++) {
        if (!alive[j]) continue
        const v = C[i * n + j]
        if (v > best && members[i].length + members[j].length <= cap) {
          best = v
          ba = i
          bb = j
        }
      }
    }
    if (ba < 0 || best < threshold) break
    const na = members[ba].length
    const nb = members[bb].length
    for (let k = 0; k < n; k++) {
      if (!alive[k] || k === ba || k === bb) continue
      const v = (na * C[ba * n + k] + nb * C[bb * n + k]) / (na + nb)
      C[ba * n + k] = C[k * n + ba] = v
    }
    members[ba] = members[ba].concat(members[bb])
    alive[bb] = false
  }
  return members.filter((m, i) => alive[i] && m.length >= 2).sort((a, b) => b.length - a.length)
}

/* ---------------- 名前を付ける ---------------- */

const STOP = new Set(
  (
    'the and for with from this that copy final new old file files data image img dsc scan ' +
    'untitled document doc docs ver version draft tmp temp test sample out output result results ' +
    'コピー ファイル 無題 新規 資料 最新 最終 修正 原本 写し データ 画像 その他 ドキュメント'
  ).split(' ')
)

const segmenter = new Intl.Segmenter('ja', { granularity: 'word' })

function goodWord(w: string): boolean {
  if (w.length < 2 || w.length > 30) return false
  if (STOP.has(w)) return false
  if (/^v?\d+([._-]\d+)*$/.test(w)) return false // 番号・日付・版
  if (/^[\p{Script=Hiragana}ー]+$/u.test(w)) return false // 助詞など
  if (/^[\p{P}\p{S}]+$/u.test(w)) return false
  return true
}

/** 言葉に分ける (英数字は区切り文字と大文字で、日本語は Intl.Segmenter で) */
function words(text: string, display?: Map<string, string>): string[] {
  const out: string[] = []
  const parts = text.split(
    /[\s_\-.,()[\]{}（）「」『』【】、。・/\\:;'"!?！？＋+=#&@~]+|(?<=[a-z])(?=[A-Z])/
  )
  for (const p of parts) {
    if (!p) continue
    const segs = /^[\x20-\x7e]+$/.test(p)
      ? [p]
      : [...segmenter.segment(p)].filter((g) => g.isWordLike).map((g) => g.segment)
    for (const raw of segs) {
      const w = raw.toLowerCase()
      if (!goodWord(w)) continue
      out.push(w)
      if (display && !display.has(w)) display.set(w, raw)
    }
    if (out.length > 400) break
  }
  return out
}

const stemOf = (name: string): string => name.slice(0, name.length - extname(name).length)

/** まとまりの名前に共通する始まり (例: 「議事録0412」「議事録0419」→「議事録」) */
function commonPrefix(names: string[]): string {
  const stems = names.map(stemOf)
  let p = stems[0]
  for (const s of stems.slice(1)) {
    let i = 0
    while (i < p.length && i < s.length && p[i] === s[i]) i++
    p = p.slice(0, i)
  }
  if (!p) return ''
  // 言葉や数字の途中で切れていたら、その切れ端を落とす
  const last = p[p.length - 1]
  const cls = (c: string): string => (/\d/.test(c) ? 'd' : /[A-Za-z]/.test(c) ? 'a' : 'o')
  if (cls(last) !== 'o' && stems.some((s) => s.length > p.length && cls(s[p.length]) === cls(last)))
    p = p.replace(cls(last) === 'd' ? /\d+$/ : /[A-Za-z]+$/, '')
  p = p.replace(/[\s_\-.(（[【]+$/, '').trim()
  if (p.replace(/[\d\s_\-.]/g, '').length < 2) return ''
  if (words(p).length === 0) return ''
  return p
}

function safeFolder(name: string): string {
  return name
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()
    .slice(0, 40)
}

/** まとまりごとにフォルダ名と理由を付ける */
export function nameClusters(
  clusters: number[][],
  docs: { name: string; text: string }[]
): AiOrganizeGroup[] {
  const display = new Map<string, string>()
  const N = docs.length
  // 各ファイルの言葉 (名前にある言葉は強め)
  const weight = docs.map((d) => {
    const m = new Map<string, number>()
    for (const w of words(d.text.slice(0, 1500), display)) m.set(w, 0.6)
    for (const w of words(stemOf(d.name), display)) m.set(w, 1)
    return m
  })
  const df = new Map<string, number>()
  for (const m of weight) for (const w of m.keys()) df.set(w, (df.get(w) ?? 0) + 1)

  const used = new Set<string>()
  const groups: AiOrganizeGroup[] = []
  clusters.forEach((c, gi) => {
    const names = c.map((i) => docs[i].name)
    // まとまりに特徴的な言葉 (まとまりの半分以上にあって、ほかには少ないもの)
    const tally = new Map<string, { w: number; n: number }>()
    for (const i of c)
      for (const [w, v] of weight[i]) {
        const t = tally.get(w) ?? { w: 0, n: 0 }
        t.w += v
        t.n++
        tally.set(w, t)
      }
    const ranked = [...tally]
      .filter(([, t]) => t.n / c.length >= 0.5 && (c.length > 2 || t.n === c.length))
      .map(([w, t]) => ({
        w,
        score: (t.w / c.length) * Math.log((N + 1) / ((df.get(w) ?? 0) + 0.5))
      }))
      .filter((x) => x.score > 0.05)
      .sort((a, b) => b.score - a.score)
    const keywords: string[] = []
    for (const r of ranked) {
      if (keywords.some((k) => k.includes(r.w) || r.w.includes(k))) continue
      keywords.push(r.w)
      if (keywords.length >= 4) break
    }
    const show = (w: string): string => display.get(w) ?? w

    let folder: string
    let reason = ''
    const prefix = commonPrefix(names)
    if (prefix) {
      folder = prefix
      reason = `名前が「${prefix}」で始まり、内容も近いファイル`
    } else if (keywords.length) {
      const top = ranked.find((r) => r.w === keywords[0])!.score
      const second = keywords[1] && ranked.find((r) => r.w === keywords[1])!.score >= top * 0.5
      folder = second ? `${show(keywords[0])}・${show(keywords[1])}` : show(keywords[0])
    } else {
      const exts = names.map((n) => extname(n).slice(1).toLowerCase())
      const top = exts.sort(
        (a, b) => exts.filter((x) => x === b).length - exts.filter((x) => x === a).length
      )[0]
      if (top && exts.filter((x) => x === top).length / exts.length >= 0.6) {
        folder = `${top.toUpperCase()} ファイル`
        reason = `同じ種類 (.${top}) で内容が近いファイル`
      } else folder = `グループ ${gi + 1}`
    }
    if (!reason)
      reason = keywords.length
        ? `共通する言葉: ${keywords.map(show).join('・')}`
        : '内容が近いファイル'
    let base = safeFolder(folder) || `グループ ${gi + 1}`
    let name = base
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base} ${k}`
    base = name
    used.add(base.toLowerCase())
    groups.push({ folder: base, reason, files: names })
  })
  return groups
}
