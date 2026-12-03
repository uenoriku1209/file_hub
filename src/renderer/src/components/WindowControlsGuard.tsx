/**
 * 右上の「最小化・最大化・閉じる」ボタンの台。
 * ボタンの場所を画面の中身から切り離し、確認画面などで背景がぼけても、
 * ボタンだけは独立した台の上に見えるようにする (Windows / Linux のみ)
 */
import { useEffect, useState } from 'react'

interface WCO extends EventTarget {
  visible: boolean
}

export function WindowControlsGuard(): React.JSX.Element | null {
  const wco = (navigator as Navigator & { windowControlsOverlay?: WCO }).windowControlsOverlay
  const [visible, setVisible] = useState(() => !!wco?.visible)
  useEffect(() => {
    if (!wco) return
    const on = (): void => setVisible(wco.visible)
    wco.addEventListener('geometrychange', on)
    return () => wco.removeEventListener('geometrychange', on)
  }, [wco])
  useEffect(() => {
    document.documentElement.classList.toggle('has-wco', visible)
  }, [visible])
  return visible ? <div className="wco-guard" aria-hidden /> : null
}
