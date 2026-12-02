import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Download, Maximize, Minus, Plus } from 'lucide-react'
import { decodeRaster, type Raster } from '../lib/raster'
import { DECODED_IMAGE_EXTS } from '../lib/fileTypes'
import { errorMessage } from '../lib/format'
import { useToast } from '../lib/toast'

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  svg: 'image/svg+xml'
}

/** ブラウザが読める画像を、画素の値も見られる形にする */
async function loadNative(bytes: Uint8Array, ext: string): Promise<Raster> {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: MIME[ext] ?? '' }))
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const w = img.naturalWidth
    const h = img.naturalHeight
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const ctx = c.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('画像を描けませんでした')
    ctx.drawImage(img, 0, 0)
    const rgba = ctx.getImageData(0, 0, w, h).data
    return {
      width: w,
      height: h,
      rgba,
      format: ext.toUpperCase(),
      channels: 4,
      depth: '8 bit',
      valueAt: (x, y) => Array.from(rgba.subarray((y * w + x) * 4, (y * w + x) * 4 + 4))
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}

function fmt(v: number): string {
  if (Number.isInteger(v)) return String(v)
  const a = Math.abs(v)
  return a !== 0 && (a < 1e-3 || a >= 1e6) ? v.toExponential(4) : String(+v.toPrecision(6))
}

const CH_NAMES: Record<number, string[]> = {
  1: ['値'],
  2: ['値', 'A'],
  3: ['R', 'G', 'B'],
  4: ['R', 'G', 'B', 'A']
}

/**
 * 画像のプレビュー。PNG・JPEG などに加え、C++ などが書き出す
 * PPM / PGM / PBM / PAM / PFM / TGA / HDR / TIFF も表示する。
 * 拡大すると画素がそのまま見え、マウスを置いた画素の元の値を表示する。
 */
export function RasterPreview({ path, ext }: { path: string; ext: string }): React.JSX.Element {
  const toast = useToast()
  const [raster, setRaster] = useState<Raster | null>(null)
  const [svgUrl, setSvgUrl] = useState('')
  const [error, setError] = useState('')
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [fitScale, setFitScale] = useState(1)
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    let url = ''
    setRaster(null)
    setSvgUrl('')
    setError('')
    setZoom('fit')
    setHover(null)
    window.api
      .readBytes(path)
      .then(async (bytes) => {
        if (ext === 'svg') {
          url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: MIME.svg }))
          if (alive) setSvgUrl(url)
          return
        }
        const r = DECODED_IMAGE_EXTS.includes(ext)
          ? decodeRaster(bytes, ext)
          : await loadNative(bytes, ext)
        if (alive) setRaster(r)
      })
      .catch((e) => alive && setError(errorMessage(e)))
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [path, ext])

  // 画素を描く
  useEffect(() => {
    const c = canvasRef.current
    if (!c || !raster) return
    c.width = raster.width
    c.height = raster.height
    const ctx = c.getContext('2d')
    ctx?.putImageData(
      new ImageData(new Uint8ClampedArray(raster.rgba), raster.width, raster.height),
      0,
      0
    )
  }, [raster])

  // 「合わせる」の倍率 (小さい画像は拡大する)
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box || !raster) return
    const update = (): void => {
      const s = Math.min(
        (box.clientWidth - 32) / raster.width,
        (box.clientHeight - 32) / raster.height
      )
      setFitScale(Math.max(0.01, Math.min(s, 64)))
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(box)
    return () => ro.disconnect()
  }, [raster])

  const scale = zoom === 'fit' ? fitScale : zoom
  const step = useCallback(
    (dir: 1 | -1) => {
      const levels = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64]
      const next =
        dir > 0
          ? (levels.find((l) => l > scale * 1.001) ?? 64)
          : ([...levels].reverse().find((l) => l < scale * 0.999) ?? 0.05)
      setZoom(next)
    },
    [scale]
  )

  // ⌘ / Ctrl + ホイールで拡大縮小 (passive: false でないと止められないので直接付ける)
  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const onWheel = (e: WheelEvent): void => {
      if (!(e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      step(e.deltaY < 0 ? 1 : -1)
    }
    box.addEventListener('wheel', onWheel, { passive: false })
    return () => box.removeEventListener('wheel', onWheel)
  }, [step, raster])

  const savePng = async (): Promise<void> => {
    const c = canvasRef.current
    if (!c) return
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'))
    if (!blob) return
    try {
      const out = await window.api.savePngCopy(path, new Uint8Array(await blob.arrayBuffer()))
      toast('success', `PNG で保存しました: ${out.split(/[\\/]/).pop()}`)
    } catch (e) {
      toast('error', errorMessage(e))
    }
  }

  if (error)
    return (
      <div className="state">
        <p className="form-error">画像を読み込めませんでした: {error}</p>
      </div>
    )
  if (svgUrl)
    return (
      <div className="image-view">
        <img src={svgUrl} alt="" />
      </div>
    )
  if (!raster) return <div className="state">読み込み中…</div>

  const values = hover ? raster.valueAt(hover.x, hover.y) : null
  const names = CH_NAMES[values?.length ?? 1] ?? []
  const decoded = DECODED_IMAGE_EXTS.includes(ext)

  return (
    <div className="raster-view">
      <div className="raster-bar">
        <span className="raster-info">
          <b>{raster.format}</b>
          <span>
            {raster.width} × {raster.height}
          </span>
          <span>{raster.depth}</span>
          {raster.range && (
            <span title="画像全体の最小値〜最大値">
              範囲 {fmt(raster.range[0])} 〜 {fmt(raster.range[1])}
            </span>
          )}
          {raster.normalized && (
            <span className="raster-note">表示は範囲に合わせて明るさを調整</span>
          )}
        </span>
        <span className="raster-tools">
          <button className="btn-icon small" title="縮小" onClick={() => step(-1)}>
            <Minus size={14} />
          </button>
          <button
            className={`btn small ${zoom === 'fit' ? 'active' : ''}`}
            title="欄に合わせる"
            onClick={() => setZoom('fit')}
          >
            <Maximize size={13} /> 合わせる
          </button>
          <button className={`btn small ${zoom === 1 ? 'active' : ''}`} onClick={() => setZoom(1)}>
            100%
          </button>
          <button className="btn-icon small" title="拡大" onClick={() => step(1)}>
            <Plus size={14} />
          </button>
          <span className="raster-zoom">{Math.round(scale * 100)}%</span>
          {decoded && (
            <button
              className="btn small"
              title="同じフォルダに PNG で保存（Word や PowerPoint に貼る用）"
              onClick={savePng}
            >
              <Download size={13} /> PNG で保存
            </button>
          )}
        </span>
      </div>
      <div className="raster-canvas-box" ref={boxRef}>
        <canvas
          ref={canvasRef}
          className={scale >= 1 ? 'pixelated' : ''}
          style={{ width: raster.width * scale, height: raster.height * scale }}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            const x = Math.floor(((e.clientX - rect.left) / rect.width) * raster.width)
            const y = Math.floor(((e.clientY - rect.top) / rect.height) * raster.height)
            if (x >= 0 && y >= 0 && x < raster.width && y < raster.height) setHover({ x, y })
          }}
          onMouseLeave={() => setHover(null)}
        />
      </div>
      <div className="raster-status">
        {hover && values ? (
          <>
            <span className="raster-pos">
              x {hover.x}, y {hover.y}
            </span>
            {values.map((v, i) => (
              <span key={i}>
                {names[i] ?? `c${i}`} <b>{fmt(v)}</b>
              </span>
            ))}
            {raster.displayValues && <span className="muted">（表示用の 8 bit 値）</span>}
          </>
        ) : (
          <span className="muted">
            画像の上にマウスを置くと、その画素の値を表示します（⌘ / Ctrl + ホイールで拡大縮小）
          </span>
        )}
      </div>
    </div>
  )
}
