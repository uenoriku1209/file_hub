/**
 * ブラウザが表示できない画像形式の読み込み。
 * C++ などの研究用プログラムがよく書き出す形式に対応する:
 *   - Netpbm: PBM / PGM / PPM / PNM (P1〜P6)、PAM (P7)。16 bit (maxval > 255) も可
 *   - PFM (浮動小数点の PGM / PPM)
 *   - TGA (無圧縮・RLE、トゥルーカラー・グレー・カラーマップ)
 *   - Radiance HDR (.hdr / .pic、RGBE)
 *   - TIFF (utif2)
 *
 * 表示用の 8 bit RGBA と、マウスを置いた画素の「元の値」を返す関数を作る。
 */
import * as UTIF from 'utif2'
export { DECODED_IMAGE_EXTS } from './fileTypes'

export interface Raster {
  width: number
  height: number
  /** 表示用 (8 bit RGBA) */
  rgba: Uint8ClampedArray
  /** 形式の説明 (例: "PPM (P6・バイナリ)") */
  format: string
  /** 1 画素あたりの値の数 (グレー = 1, RGB = 3, RGBA = 4) */
  channels: number
  /** 値の種類 (例: "8 bit", "16 bit", "32 bit float") */
  depth: string
  /** 元の値の範囲 (浮動小数点や 16 bit のとき) */
  range?: [number, number]
  /** 表示のために明るさを合わせたか */
  normalized?: boolean
  /** valueAt が元の値ではなく、表示用に 8 bit にした値のとき */
  displayValues?: boolean
  /** (x, y) の元の値 */
  valueAt: (x: number, y: number) => number[]
}

class Reader {
  pos = 0
  constructor(readonly b: Uint8Array) {}
  /** 空白とコメント (# から行末) を飛ばして、次の語を読む */
  token(): string {
    const b = this.b
    for (;;) {
      while (this.pos < b.length && isSpace(b[this.pos])) this.pos++
      if (b[this.pos] === 0x23) {
        while (this.pos < b.length && b[this.pos] !== 0x0a && b[this.pos] !== 0x0d) this.pos++
        continue
      }
      break
    }
    const start = this.pos
    while (this.pos < b.length && !isSpace(b[this.pos]) && b[this.pos] !== 0x23) this.pos++
    if (start === this.pos) throw new Error('ファイルが途中で終わっています')
    return String.fromCharCode(...b.subarray(start, this.pos))
  }
  int(): number {
    const t = this.token()
    const n = Number(t)
    if (!Number.isFinite(n)) throw new Error(`数値ではありません: ${t}`)
    return n
  }
  line(): string {
    const b = this.b
    const start = this.pos
    while (this.pos < b.length && b[this.pos] !== 0x0a) this.pos++
    const s = new TextDecoder('latin1').decode(b.subarray(start, this.pos))
    this.pos++
    return s.replace(/\r$/, '')
  }
}

function isSpace(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0b || c === 0x0c
}

function checkSize(w: number, h: number): void {
  if (!(w > 0 && h > 0) || !Number.isInteger(w) || !Number.isInteger(h))
    throw new Error(`画像の大きさが正しくありません (${w} × ${h})`)
  if (w * h > 100_000_000) throw new Error(`画像が大きすぎます (${w} × ${h})`)
}

/** 値の配列 (チャンネル数 ch) から表示用 RGBA を作る。lo〜hi を 0〜255 に対応させる */
function toRgba(
  data: ArrayLike<number>,
  w: number,
  h: number,
  ch: number,
  lo: number,
  hi: number,
  hasAlpha = false
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4)
  const scale = hi > lo ? 255 / (hi - lo) : 0
  const n = w * h
  for (let i = 0; i < n; i++) {
    const s = i * ch
    const d = i * 4
    if (ch >= 3) {
      out[d] = (data[s] - lo) * scale
      out[d + 1] = (data[s + 1] - lo) * scale
      out[d + 2] = (data[s + 2] - lo) * scale
    } else {
      const v = (data[s] - lo) * scale
      out[d] = out[d + 1] = out[d + 2] = v
    }
    out[d + 3] = hasAlpha ? (data[s + ch - 1] - lo) * scale : 255
  }
  return out
}

function rangeOf(data: ArrayLike<number>): [number, number] {
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < data.length; i++) {
    const v = data[i]
    if (!Number.isFinite(v)) continue
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return lo === Infinity ? [0, 0] : [lo, hi]
}

/* ---------------- Netpbm (P1〜P7) ---------------- */

function decodeNetpbm(b: Uint8Array): Raster {
  const r = new Reader(b)
  const magic = r.token()
  if (!/^P[1-7]$/.test(magic)) throw new Error('Netpbm (P1〜P7) の形式ではありません')

  let w: number
  let h: number
  let ch: number
  let maxval: number
  let tupl = ''
  if (magic === 'P7') {
    w = h = ch = maxval = 0
    for (;;) {
      const key = r.token()
      if (key === 'ENDHDR') break
      if (key === 'WIDTH') w = r.int()
      else if (key === 'HEIGHT') h = r.int()
      else if (key === 'DEPTH') ch = r.int()
      else if (key === 'MAXVAL') maxval = r.int()
      else if (key === 'TUPLTYPE') tupl = r.token()
    }
  } else {
    w = r.int()
    h = r.int()
    ch = magic === 'P3' || magic === 'P6' ? 3 : 1
    maxval = magic === 'P1' || magic === 'P4' ? 1 : r.int()
  }
  checkSize(w, h)
  if (!(maxval >= 1 && maxval <= 65535)) throw new Error(`maxval が正しくありません (${maxval})`)
  if (!(ch >= 1 && ch <= 4)) throw new Error(`チャンネル数に対応していません (${ch})`)

  const n = w * h * ch
  const data = maxval > 255 ? new Uint16Array(n) : new Uint8Array(n)
  const ascii = magic === 'P1' || magic === 'P2' || magic === 'P3'

  if (magic === 'P1') {
    // 0 / 1 の文字 (区切りがないこともある)
    let i = 0
    while (i < n && r.pos < b.length) {
      const c = b[r.pos++]
      if (c === 0x30 || c === 0x31)
        data[i++] = c === 0x31 ? 1 : 0 // ファイルの値のまま (1 = 黒)
      else if (c === 0x23) while (r.pos < b.length && b[r.pos] !== 0x0a) r.pos++
    }
    if (i < n) throw new Error('ファイルが途中で終わっています')
  } else if (ascii) {
    for (let i = 0; i < n; i++) data[i] = r.int()
  } else {
    r.pos++ // ヘッダーの後の空白 1 文字
    if (magic === 'P4') {
      const rowBytes = Math.ceil(w / 8)
      if (r.pos + rowBytes * h > b.length) throw new Error('ファイルが途中で終わっています')
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const bit = (b[r.pos + y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1
          data[y * w + x] = bit
        }
    } else if (maxval > 255) {
      if (r.pos + n * 2 > b.length) throw new Error('ファイルが途中で終わっています')
      for (let i = 0; i < n; i++) data[i] = (b[r.pos + i * 2] << 8) | b[r.pos + i * 2 + 1]
    } else {
      if (r.pos + n > b.length) throw new Error('ファイルが途中で終わっています')
      data.set(b.subarray(r.pos, r.pos + n))
    }
  }

  // PBM は 1 = 黒 (PAM の BLACKANDWHITE は 1 = 白なので普通に扱う)
  const bitmap = magic === 'P1' || magic === 'P4'
  const name =
    magic === 'P7'
      ? `PAM (P7${tupl ? `・${tupl}` : ''})`
      : `${['PBM', 'PGM', 'PPM'][(Number(magic[1]) - 1) % 3]} (${magic}・${ascii ? 'テキスト' : 'バイナリ'})`
  const hasAlpha = ch === 2 || ch === 4
  // グレー + アルファ (2 チャンネル) は、グレーとして扱いアルファを別に
  const rgba =
    ch === 2
      ? (() => {
          const out = new Uint8ClampedArray(w * h * 4)
          for (let i = 0; i < w * h; i++) {
            const v = (data[i * 2] / maxval) * 255
            out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v
            out[i * 4 + 3] = (data[i * 2 + 1] / maxval) * 255
          }
          return out
        })()
      : bitmap
        ? toRgba(
            data.map((v) => 1 - v),
            w,
            h,
            ch,
            0,
            1
          )
        : toRgba(data, w, h, ch, 0, maxval, hasAlpha)
  return {
    width: w,
    height: h,
    rgba,
    format: name,
    channels: ch,
    depth: bitmap
      ? '1 bit'
      : maxval > 255
        ? `16 bit (maxval ${maxval})`
        : `8 bit (maxval ${maxval})`,
    valueAt: (x, y) => Array.from(data.subarray((y * w + x) * ch, (y * w + x + 1) * ch))
  }
}

/* ---------------- PFM ---------------- */

function decodePfm(b: Uint8Array): Raster {
  const r = new Reader(b)
  const magic = r.token()
  if (magic !== 'PF' && magic !== 'Pf' && magic !== 'PF4')
    throw new Error('PFM (PF / Pf) の形式ではありません')
  const ch = magic === 'Pf' ? 1 : magic === 'PF4' ? 4 : 3
  const w = r.int()
  const h = r.int()
  const scale = Number(r.token())
  r.pos++
  checkSize(w, h)
  const little = scale < 0
  const n = w * h * ch
  if (r.pos + n * 4 > b.length) throw new Error('ファイルが途中で終わっています')
  const view = new DataView(b.buffer, b.byteOffset + r.pos, n * 4)
  const data = new Float32Array(n)
  // PFM は下の行から順に並んでいるので、上下を入れ替える
  for (let y = 0; y < h; y++) {
    const src = (h - 1 - y) * w * ch
    const dst = y * w * ch
    for (let i = 0; i < w * ch; i++) data[dst + i] = view.getFloat32((src + i) * 4, little)
  }
  const [lo, hi] = rangeOf(data)
  const inUnit = lo >= 0 && hi <= 1
  return {
    width: w,
    height: h,
    rgba: inUnit
      ? toRgba(data, w, h, ch, 0, 1, ch === 4)
      : toRgba(data, w, h, ch, lo, hi, ch === 4),
    format: `PFM (${magic}・${little ? 'リトルエンディアン' : 'ビッグエンディアン'})`,
    channels: ch,
    depth: '32 bit float',
    range: [lo, hi],
    normalized: !inUnit,
    valueAt: (x, y) => Array.from(data.subarray((y * w + x) * ch, (y * w + x + 1) * ch))
  }
}

/* ---------------- TGA ---------------- */

function decodeTga(b: Uint8Array): Raster {
  if (b.length < 18) throw new Error('TGA のヘッダーが短すぎます')
  const idLen = b[0]
  const cmapType = b[1]
  const type = b[2]
  const cmapFirst = b[3] | (b[4] << 8)
  const cmapLen = b[5] | (b[6] << 8)
  const cmapBits = b[7]
  const w = b[12] | (b[13] << 8)
  const h = b[14] | (b[15] << 8)
  const bpp = b[16]
  const desc = b[17]
  checkSize(w, h)
  if (![1, 2, 3, 9, 10, 11].includes(type))
    throw new Error(`この TGA の種類 (${type}) には対応していません`)
  const rle = type >= 9
  const gray = type === 3 || type === 11
  const mapped = type === 1 || type === 9

  let pos = 18 + idLen
  let cmap: Uint8Array | null = null
  const cmapBytes = Math.ceil(cmapBits / 8)
  if (cmapType === 1) {
    cmap = b.subarray(pos, pos + cmapLen * cmapBytes)
    pos += cmapLen * cmapBytes
  }

  const bytes = Math.ceil(bpp / 8)
  const n = w * h
  const px = new Uint8Array(n * bytes)
  if (rle) {
    let i = 0
    while (i < n && pos < b.length) {
      const head = b[pos++]
      const count = (head & 0x7f) + 1
      if (head & 0x80) {
        const v = b.subarray(pos, pos + bytes)
        pos += bytes
        for (let k = 0; k < count && i < n; k++, i++) px.set(v, i * bytes)
      } else {
        px.set(b.subarray(pos, pos + count * bytes), i * bytes)
        pos += count * bytes
        i += count
      }
    }
  } else px.set(b.subarray(pos, pos + n * bytes))

  const color = (
    p: Uint8Array,
    o: number,
    nb: number,
    bits: number
  ): [number, number, number, number] => {
    if (nb === 1) return [p[o], p[o], p[o], 255]
    if (nb === 2) {
      const v = p[o] | (p[o + 1] << 8)
      if (bits === 16 && gray) return [p[o], p[o], p[o], p[o + 1]]
      return [((v >> 10) & 31) * 8.226, ((v >> 5) & 31) * 8.226, (v & 31) * 8.226, 255]
    }
    return [p[o + 2], p[o + 1], p[o], nb === 4 ? p[o + 3] : 255]
  }

  const topDown = (desc & 0x20) !== 0
  const rightToLeft = (desc & 0x10) !== 0
  const rgba = new Uint8ClampedArray(n * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sy = topDown ? y : h - 1 - y
      const sx = rightToLeft ? w - 1 - x : x
      const s = (sy * w + sx) * bytes
      let c: [number, number, number, number]
      if (mapped && cmap) {
        const idx = (bytes === 1 ? px[s] : px[s] | (px[s + 1] << 8)) - cmapFirst
        c = color(cmap, idx * cmapBytes, cmapBytes, cmapBits)
      } else c = color(px, s, bytes, bpp)
      rgba.set(c, (y * w + x) * 4)
    }
  const ch = gray ? 1 : bytes === 4 ? 4 : 3
  return {
    width: w,
    height: h,
    rgba,
    format: `TGA (${mapped ? 'カラーマップ' : gray ? 'グレー' : 'トゥルーカラー'}${rle ? '・RLE' : ''})`,
    channels: ch,
    depth: `${bpp} bit`,
    valueAt: (x, y) => {
      const o = (y * w + x) * 4
      return ch === 1 ? [rgba[o]] : Array.from(rgba.subarray(o, o + ch))
    }
  }
}

/* ---------------- Radiance HDR ---------------- */

function decodeHdr(b: Uint8Array): Raster {
  const r = new Reader(b)
  const first = r.line()
  if (!first.startsWith('#?')) throw new Error('Radiance HDR の形式ではありません')
  let exposure = 1
  for (;;) {
    if (r.pos >= b.length) throw new Error('ヘッダーが途中で終わっています')
    const l = r.line()
    if (l === '') break
    const m = /^EXPOSURE=\s*([\d.eE+-]+)/.exec(l)
    if (m) exposure *= Number(m[1])
    if (/^FORMAT=/.test(l) && !l.includes('32-bit_rle_rgbe'))
      throw new Error('RGBE 以外の HDR (XYZE など) には対応していません')
  }
  const res = /^([-+])Y\s+(\d+)\s+([-+])X\s+(\d+)/.exec(r.line())
  if (!res) throw new Error('解像度の行が読めません')
  const h = Number(res[2])
  const w = Number(res[4])
  const flipY = res[1] === '+'
  checkSize(w, h)

  const rgbe = new Uint8Array(w * h * 4)
  let pos = r.pos
  const scan = new Uint8Array(w * 4)
  for (let y = 0; y < h; y++) {
    if (w >= 8 && w < 32768 && b[pos] === 2 && b[pos + 1] === 2 && !(b[pos + 2] & 0x80)) {
      // 新しい RLE: チャンネルごとに並ぶ
      pos += 4
      for (let c = 0; c < 4; c++) {
        let x = 0
        while (x < w) {
          let count = b[pos++]
          if (count > 128) {
            count -= 128
            const v = b[pos++]
            for (let k = 0; k < count; k++) scan[x++ * 4 + c] = v
          } else for (let k = 0; k < count; k++) scan[x++ * 4 + c] = b[pos++]
        }
      }
    } else {
      scan.set(b.subarray(pos, pos + w * 4))
      pos += w * 4
    }
    rgbe.set(scan, (flipY ? h - 1 - y : y) * w * 4)
  }

  const f = new Float32Array(w * h * 3)
  for (let i = 0; i < w * h; i++) {
    const e = rgbe[i * 4 + 3]
    const k = e ? Math.pow(2, e - 136) / exposure : 0
    f[i * 3] = rgbe[i * 4] * k
    f[i * 3 + 1] = rgbe[i * 4 + 1] * k
    f[i * 3 + 2] = rgbe[i * 4 + 2] * k
  }
  // 表示: Reinhard のトーンマッピング + ガンマ 2.2
  const out = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) {
      const v = f[i * 3 + c]
      out[i * 4 + c] = Math.pow(v / (1 + v), 1 / 2.2) * 255
    }
    out[i * 4 + 3] = 255
  }
  return {
    width: w,
    height: h,
    rgba: out,
    format: 'Radiance HDR (RGBE)',
    channels: 3,
    depth: '浮動小数点 (RGBE)',
    range: rangeOf(f),
    normalized: true,
    valueAt: (x, y) => Array.from(f.subarray((y * w + x) * 3, (y * w + x) * 3 + 3))
  }
}

/* ---------------- TIFF ---------------- */

function decodeTiff(b: Uint8Array): Raster {
  const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
  const ifds = UTIF.decode(buf)
  if (!ifds.length) throw new Error('TIFF に画像が見つかりません')
  const ifd = ifds[0]
  UTIF.decodeImage(buf, ifd)
  const w = ifd.width
  const h = ifd.height
  checkSize(w, h)
  const rgba = new Uint8ClampedArray(UTIF.toRGBA8(ifd))
  const bits = (ifd['t258'] as number[] | undefined)?.[0] ?? 8
  const spp = (ifd['t277'] as number[] | undefined)?.[0] ?? 1
  const fmt = (ifd['t339'] as number[] | undefined)?.[0] ?? 1
  const ch = Math.min(4, spp)
  return {
    width: w,
    height: h,
    rgba,
    format: `TIFF${ifds.length > 1 ? `（${ifds.length} ページ中 1 ページ目）` : ''}`,
    channels: ch,
    depth: `${bits} bit${fmt === 3 ? ' float' : ''}`,
    displayValues: bits !== 8 || fmt === 3,
    valueAt: (x, y) => {
      const o = (y * w + x) * 4
      return ch === 1 ? [rgba[o]] : Array.from(rgba.subarray(o, o + Math.max(3, ch)))
    }
  }
}

/** ext の形式として読み込む (ブラウザが表示できない形式用) */
export function decodeRaster(bytes: Uint8Array, ext: string): Raster {
  switch (ext) {
    case 'ppm':
    case 'pgm':
    case 'pbm':
    case 'pnm':
    case 'pam':
      return decodeNetpbm(bytes)
    case 'pfm':
      return decodePfm(bytes)
    case 'tga':
      return decodeTga(bytes)
    case 'hdr':
    case 'pic':
      return decodeHdr(bytes)
    case 'tif':
    case 'tiff':
      return decodeTiff(bytes)
    default:
      throw new Error(`.${ext} には対応していません`)
  }
}
