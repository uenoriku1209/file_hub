import { useEffect, useState } from 'react'

interface Props {
  /** 入力された値。空のときは null (fallback が使われる) */
  value: number | null
  onChange: (v: number | null) => void
  /** 空のときに使う値。薄い文字で表示する */
  fallback: number
  min: number
  max: number
  className?: string
}

/**
 * 数字の入力欄。
 * 最初は空で、使われる値 (fallback) を薄い文字で見せる。全部消しても 0 にならず、
 * 半角・全角の数字だけを受け付ける。範囲外は欄から離れたときに直す。
 */
export function NumberField({
  value,
  onChange,
  fallback,
  min,
  max,
  className
}: Props): React.JSX.Element {
  const [text, setText] = useState(value === null ? '' : String(value))
  useEffect(() => {
    setText((t) => (value === null ? (t === '' ? t : '') : Number(t) === value ? t : String(value)))
  }, [value])

  return (
    <input
      className={`input ${className ?? ''}`}
      type="text"
      inputMode="numeric"
      placeholder={String(fallback)}
      value={text}
      onChange={(e) => {
        const digits = e.target.value
          .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
          .replace(/\D/g, '')
          .slice(0, 6)
        setText(digits)
        if (digits === '') onChange(null)
        else onChange(Math.min(max, Number(digits)))
      }}
      onBlur={() => {
        if (text === '') return
        const n = Math.max(min, Math.min(max, Number(text)))
        setText(String(n))
        onChange(n)
      }}
    />
  )
}
