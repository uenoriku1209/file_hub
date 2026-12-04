/**
 * ターミナルに貼り付ける文字。クリップボードに文字があればそれを、
 * ファイル (File Hub・エクスプローラーでコピーしたもの) だけならそのパスを返す
 */
export async function readPasteText(): Promise<string> {
  let text = ''
  try {
    text = await navigator.clipboard.readText()
  } catch {
    /* 読めなければファイルを見る */
  }
  if (text) return text
  try {
    const { paths } = await window.api.readClipboardFiles()
    return paths.map((p) => (/[\s'"&()]/.test(p) ? `"${p}"` : p)).join(' ')
  } catch {
    return ''
  }
}
