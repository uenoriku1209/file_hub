/**
 * ファイルの種類に合わせたプレビュー。
 * 鍵・証明書 (.asc / .pem …)、SSH の config / known_hosts、.env、JSON、Jupyter Notebook、
 * 音声・動画、フォント、ログ、そのほかのファイル (文字なら本文、バイナリなら 16 進ダンプ)
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import {
  AlertTriangle,
  ChevronRight,
  Code2,
  Eye,
  EyeOff,
  KeyRound,
  ListTree,
  Lock,
  Server,
  ShieldCheck
} from 'lucide-react'
import type { FsEntry, KeyFileInfo } from '../../../shared/types'
import { decodeText, errorMessage } from '../lib/format'
import { AUDIO_EXTS, FONT_EXTS, KEY_EXTS, VIDEO_EXTS, languageFor } from '../lib/fileTypes'
import { CodePreview } from './CodePreview'
import { ErrorState, Loading } from './PreviewShell'

function useAsync<T>(key: string, fn: () => Promise<T>): { data: T | null; error: string } {
  const [state, setState] = useState<{ key: string; data: T | null; error: string }>({
    key: '',
    data: null,
    error: ''
  })
  useEffect(() => {
    let alive = true
    fn()
      .then((data) => alive && setState({ key, data, error: '' }))
      .catch((e) => alive && setState({ key, data: null, error: errorMessage(e) }))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return state.key === key ? state : { data: null, error: '' }
}

const readText = async (p: string, limit = 2 * 1024 * 1024): Promise<string> =>
  decodeText(await window.api.readBytes(p, limit))

/* ---------------- 種類の判定 ---------------- */

export type SpecialKind =
  | 'keys'
  | 'ssh-config'
  | 'known-hosts'
  | 'env'
  | 'json'
  | 'notebook'
  | 'audio'
  | 'video'
  | 'font'
  | 'log'

export function specialKind(e: FsEntry): SpecialKind | null {
  const n = e.name.toLowerCase()
  const inSsh = /[\\/]\.ssh[\\/]/i.test(e.path)
  if (KEY_EXTS.includes(e.ext) || n === 'authorized_keys' || /^id_(rsa|ed25519|ecdsa|dsa)$/.test(n))
    return 'keys'
  if (n === 'ssh_config' || n === 'sshd_config' || (n === 'config' && inSsh)) return 'ssh-config'
  if (n === 'known_hosts' || n === 'known_hosts.old') return 'known-hosts'
  if (n === '.env' || n.startsWith('.env.') || e.ext === 'env') return 'env'
  if (e.ext === 'json' || e.ext === 'jsonc' || e.ext === 'geojson') return 'json'
  if (e.ext === 'ipynb') return 'notebook'
  if (AUDIO_EXTS.includes(e.ext)) return 'audio'
  if (VIDEO_EXTS.includes(e.ext)) return 'video'
  if (FONT_EXTS.includes(e.ext)) return 'font'
  if (['log', 'out', 'err'].includes(e.ext)) return 'log'
  return null
}

/** 種類に合わせたプレビュー (対応していなければ null) */
export function specialPreview(e: FsEntry): ReactNode | null {
  switch (specialKind(e)) {
    case 'keys':
      return <KeyPreview path={e.path} />
    case 'ssh-config':
      return <SshConfigPreview entry={e} />
    case 'known-hosts':
      return <KnownHostsPreview path={e.path} />
    case 'env':
      return <EnvPreview entry={e} />
    case 'json':
      return <JsonPreview entry={e} />
    case 'notebook':
      return <NotebookPreview path={e.path} />
    case 'audio':
    case 'video':
      return <MediaPreview entry={e} />
    case 'font':
      return <FontPreview entry={e} />
    case 'log':
      return <LogPreview path={e.path} />
    default:
      return null
  }
}

/** 表の形の共通部品 */
function Fields({ fields }: { fields: Record<string, string> }): React.JSX.Element {
  return (
    <dl className="kv">
      {Object.entries(fields).map(([k, v]) => (
        <div key={k} className="kv-row">
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

/** 表示を「整形 / 元の文字」で切り替える */
function ViewSwitch({
  raw,
  onRaw,
  labels = ['整形', 'テキスト']
}: {
  raw: boolean
  onRaw: (v: boolean) => void
  labels?: [string, string]
}): React.JSX.Element {
  return (
    <div className="seg">
      <button className={!raw ? 'on' : ''} onClick={() => onRaw(false)}>
        <ListTree size={13} /> {labels[0]}
      </button>
      <button className={raw ? 'on' : ''} onClick={() => onRaw(true)}>
        <Code2 size={13} /> {labels[1]}
      </button>
    </div>
  )
}

/* ---------------- 鍵・証明書・署名 ---------------- */

function KeyPreview({ path }: { path: string }): React.JSX.Element {
  const { data, error } = useAsync<KeyFileInfo>(path, () => window.api.keyInfo(path))
  const [raw, setRaw] = useState(false)
  if (error) return <ErrorState text={error} />
  if (!data) return <Loading />
  if (raw && !data.hasSecret)
    return <TextBody path={path} toolbar={<ViewSwitch raw onRaw={setRaw} />} />
  return (
    <div className="smart">
      <div className="smart-bar">{!data.hasSecret && <ViewSwitch raw={raw} onRaw={setRaw} />}</div>
      {data.hasSecret && (
        <div className="callout danger">
          <Lock size={15} />
          <span>
            秘密鍵が含まれています。中身は表示しません。他の人に渡したり、クラウドに置いたりしないでください。
          </span>
        </div>
      )}
      {data.blocks.length === 0 && (
        <div className="callout">
          <AlertTriangle size={15} />
          <span>
            鍵・証明書の形式として読み取れませんでした。「テキスト」で中身を確認できます。
          </span>
        </div>
      )}
      {data.blocks.map((b, i) => (
        <section key={i} className="smart-card">
          <header>
            {b.secret ? (
              <Lock size={15} />
            ) : b.kind.includes('証明書') ? (
              <ShieldCheck size={15} />
            ) : (
              <KeyRound size={15} />
            )}
            <strong>{b.kind}</strong>
            {b.expired && <span className="badge danger">期限切れ</span>}
          </header>
          {Object.keys(b.fields).length > 0 && <Fields fields={b.fields} />}
          {b.sub.map((s, k) => (
            <div key={k} className="smart-sub">
              <Fields fields={s} />
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}

/* ---------------- SSH config ---------------- */

interface SshHost {
  pattern: string
  opts: [string, string][]
}

function parseSshConfig(text: string): { global: [string, string][]; hosts: SshHost[] } {
  const global: [string, string][] = []
  const hosts: SshHost[] = []
  let cur: SshHost | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(\S+)\s*=?\s*(.*)$/.exec(line)
    if (!m) continue
    const [, k, v] = m
    if (/^(host|match)$/i.test(k)) {
      cur = { pattern: `${/^match$/i.test(k) ? 'Match ' : ''}${v}`, opts: [] }
      hosts.push(cur)
    } else (cur ? cur.opts : global).push([k, v])
  }
  return { global, hosts }
}

const SSH_MAIN = ['hostname', 'user', 'port', 'identityfile', 'proxyjump']

function SshConfigPreview({ entry }: { entry: FsEntry }): React.JSX.Element {
  const { data, error } = useAsync(entry.path, () => readText(entry.path))
  const [raw, setRaw] = useState(false)
  const parsed = useMemo(() => (data ? parseSshConfig(data) : null), [data])
  if (error) return <ErrorState text={error} />
  if (!parsed) return <Loading />
  if (raw)
    return <TextBody path={entry.path} lang="ini" toolbar={<ViewSwitch raw onRaw={setRaw} />} />
  return (
    <div className="smart">
      <div className="smart-bar">
        <ViewSwitch raw={raw} onRaw={setRaw} />
        <span className="muted">{parsed.hosts.length} 件の接続先</span>
      </div>
      <div className="host-grid">
        {parsed.hosts.map((h, i) => {
          const get = (k: string): string | undefined =>
            h.opts.find(([x]) => x.toLowerCase() === k)?.[1]
          const rest = h.opts.filter(([k]) => !SSH_MAIN.includes(k.toLowerCase()))
          const user = get('user')
          const host = get('hostname') ?? h.pattern
          const port = get('port')
          return (
            <section key={i} className="smart-card host">
              <header>
                <Server size={15} />
                <strong>{h.pattern}</strong>
              </header>
              <code className="host-line">
                ssh {user ? `${user}@` : ''}
                {host}
                {port ? ` -p ${port}` : ''}
              </code>
              <Fields
                fields={Object.fromEntries(
                  [
                    ['IdentityFile', get('identityfile')],
                    ['ProxyJump', get('proxyjump')],
                    ...rest
                  ].filter((x): x is [string, string] => !!x[1])
                )}
              />
            </section>
          )
        })}
      </div>
      {parsed.global.length > 0 && (
        <section className="smart-card">
          <header>
            <strong>全体の設定</strong>
          </header>
          <Fields fields={Object.fromEntries(parsed.global)} />
        </section>
      )}
    </div>
  )
}

/* ---------------- known_hosts ---------------- */

function KnownHostsPreview({ path }: { path: string }): React.JSX.Element {
  const { data, error } = useAsync(path, () => readText(path))
  if (error) return <ErrorState text={error} />
  if (data === null) return <Loading />
  const rows = data
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.startsWith('#'))
    .map((l) => {
      const parts = l.trim().split(/\s+/)
      const marker = parts[0].startsWith('@') ? parts.shift() : ''
      return { marker, hosts: parts[0], type: parts[1] ?? '', key: parts[2] ?? '' }
    })
  return (
    <div className="smart">
      <div className="smart-bar">
        <span className="muted">{rows.length} 件のホスト鍵</span>
      </div>
      <table className="smart-table">
        <thead>
          <tr>
            <th>ホスト</th>
            <th>鍵の種類</th>
            <th>鍵</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>
                {r.hosts.startsWith('|1|') ? <span className="muted">(ハッシュ化)</span> : r.hosts}
                {r.marker && <span className="badge">{r.marker}</span>}
              </td>
              <td>{r.type}</td>
              <td className="mono ellipsis">{r.key.slice(0, 24)}…</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/* ---------------- .env ---------------- */

function EnvPreview({ entry }: { entry: FsEntry }): React.JSX.Element {
  const { data, error } = useAsync(entry.path, () => readText(entry.path))
  const [shown, setShown] = useState<Set<string>>(new Set())
  const [all, setAll] = useState(false)
  if (error) return <ErrorState text={error} />
  if (data === null) return <Loading />
  const rows = data
    .split(/\r?\n/)
    .map((l) => /^\s*(?:export\s+)?([\w.-]+)\s*=\s*(.*)$/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ key: m[1], value: m[2].replace(/^(['"])(.*)\1$/, '$2') }))
  const secret = (k: string): boolean =>
    /key|secret|token|pass|pwd|auth|private|credential/i.test(k)
  return (
    <div className="smart">
      <div className="smart-bar">
        <span className="muted">{rows.length} 個の変数</span>
        <button className="btn small" onClick={() => setAll((a) => !a)}>
          {all ? <EyeOff size={13} /> : <Eye size={13} />} {all ? 'すべて隠す' : 'すべて表示'}
        </button>
      </div>
      <table className="smart-table">
        <tbody>
          {rows.map((r) => {
            const visible = all || shown.has(r.key)
            return (
              <tr key={r.key}>
                <td className="mono strong">
                  {r.key}
                  {secret(r.key) && <Lock size={11} className="muted" />}
                </td>
                <td className="mono ellipsis">
                  {visible ? r.value : '•'.repeat(Math.min(16, r.value.length || 3))}
                </td>
                <td className="narrow">
                  <button
                    className="btn-icon small ghost"
                    title={visible ? '隠す' : '表示'}
                    onClick={() =>
                      setShown((s) => {
                        const n = new Set(s)
                        if (n.has(r.key)) n.delete(r.key)
                        else n.add(r.key)
                        return n
                      })
                    }
                  >
                    {visible ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/* ---------------- JSON (折りたためるツリー) ---------------- */

function JsonNode({
  k,
  v,
  depth
}: {
  k: string | null
  v: unknown
  depth: number
}): React.JSX.Element {
  const [open, setOpen] = useState(depth < 2)
  const isObj = v !== null && typeof v === 'object'
  const keyEl = k !== null && <span className="j-key">{k}: </span>
  if (!isObj) {
    const cls =
      typeof v === 'string'
        ? 'j-str'
        : typeof v === 'number'
          ? 'j-num'
          : v === null
            ? 'j-null'
            : 'j-bool'
    return (
      <div className="j-row" style={{ paddingLeft: depth * 14 + 16 }}>
        {keyEl}
        <span className={cls}>{typeof v === 'string' ? `"${v}"` : String(v)}</span>
      </div>
    )
  }
  const entries = Array.isArray(v) ? v.map((x, i) => [String(i), x] as const) : Object.entries(v)
  return (
    <>
      <div
        className="j-row j-branch"
        style={{ paddingLeft: depth * 14 }}
        onClick={() => setOpen((o) => !o)}
      >
        <ChevronRight size={12} className={`j-caret ${open ? 'open' : ''}`} />
        {keyEl}
        <span className="muted">
          {Array.isArray(v) ? `[${entries.length}]` : `{${entries.length}}`}
        </span>
      </div>
      {open &&
        entries
          .slice(0, 500)
          .map(([ck, cv]) => <JsonNode key={ck} k={ck} v={cv} depth={depth + 1} />)}
      {open && entries.length > 500 && (
        <div className="j-row muted" style={{ paddingLeft: (depth + 1) * 14 + 16 }}>
          … ほか {entries.length - 500} 件
        </div>
      )}
    </>
  )
}

function JsonPreview({ entry }: { entry: FsEntry }): React.JSX.Element {
  const { data, error } = useAsync(entry.path, () => readText(entry.path, 5 * 1024 * 1024))
  const [raw, setRaw] = useState(false)
  const parsed = useMemo(() => {
    if (data === null) return null
    try {
      // JSONC のコメントと末尾のカンマを取り除いて読む
      const clean = data
        .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_m, s) => s ?? '')
        .replace(/,(\s*[}\]])/g, '$1')
      return { ok: true as const, value: JSON.parse(clean) as unknown }
    } catch (e) {
      return { ok: false as const, error: errorMessage(e) }
    }
  }, [data])
  if (error) return <ErrorState text={error} />
  if (!parsed) return <Loading />
  if (raw || !parsed.ok)
    return (
      <TextBody
        path={entry.path}
        lang="json"
        toolbar={
          <>
            <ViewSwitch raw onRaw={setRaw} labels={['ツリー', 'テキスト']} />
            {!parsed.ok && <span className="badge danger">JSON の形が正しくありません</span>}
          </>
        }
      />
    )
  return (
    <div className="smart">
      <div className="smart-bar">
        <ViewSwitch raw={raw} onRaw={setRaw} labels={['ツリー', 'テキスト']} />
      </div>
      <div className="json-tree">
        <JsonNode k={null} v={parsed.value} depth={0} />
      </div>
    </div>
  )
}

/* ---------------- Jupyter Notebook ---------------- */

interface NbCell {
  cell_type: 'markdown' | 'code' | 'raw'
  source: string | string[]
  execution_count?: number | null
  outputs?: {
    output_type: string
    text?: string | string[]
    data?: Record<string, string | string[]>
    ename?: string
    evalue?: string
  }[]
}

const join = (s: string | string[] | undefined): string =>
  Array.isArray(s) ? s.join('') : (s ?? '')

function NotebookPreview({ path }: { path: string }): React.JSX.Element {
  const { data, error } = useAsync(path, async () => {
    const nb = JSON.parse(await readText(path, 30 * 1024 * 1024)) as {
      cells: NbCell[]
      metadata?: { kernelspec?: { language?: string; display_name?: string } }
    }
    return nb
  })
  if (error) return <ErrorState text={error} />
  if (!data) return <Loading />
  const lang = data.metadata?.kernelspec?.language ?? 'python'
  return (
    <div className="smart notebook">
      <div className="smart-bar">
        <span className="muted">
          {data.metadata?.kernelspec?.display_name ?? lang} ・ {data.cells.length} セル
        </span>
      </div>
      {data.cells.slice(0, 400).map((c, i) => (
        <div key={i} className={`nb-cell ${c.cell_type}`}>
          {c.cell_type === 'code' && <div className="nb-prompt">[{c.execution_count ?? ' '}]</div>}
          <div className="nb-body">
            <div className={`markdown ${c.cell_type === 'markdown' ? 'doc' : 'source'}`}>
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                rehypePlugins={[[rehypeHighlight, { detect: false, ignoreMissing: true }]]}
              >
                {c.cell_type === 'markdown'
                  ? join(c.source)
                  : '```' + lang + '\n' + join(c.source) + '\n```'}
              </ReactMarkdown>
            </div>
            {c.outputs?.map((o, k) => {
              const img = o.data?.['image/png']
              if (img)
                return (
                  <img
                    key={k}
                    className="nb-img"
                    src={`data:image/png;base64,${join(img).trim()}`}
                  />
                )
              const text =
                o.output_type === 'error'
                  ? `${o.ename}: ${o.evalue}`
                  : join(o.text ?? o.data?.['text/plain'])
              return text ? (
                <pre key={k} className={`nb-out ${o.output_type === 'error' ? 'err' : ''}`}>
                  {text.slice(0, 20000)}
                </pre>
              ) : null
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

/* ---------------- 音声・動画 ---------------- */

function mediaUrl(p: string): string {
  return `filehub-media://local/${encodeURIComponent(p)}`
}

function MediaPreview({ entry }: { entry: FsEntry }): React.JSX.Element {
  const isVideo = VIDEO_EXTS.includes(entry.ext)
  const [err, setErr] = useState('')
  if (err) return <ErrorState text={err} />
  return (
    <div className="media-view">
      {isVideo ? (
        <video
          controls
          src={mediaUrl(entry.path)}
          onError={() => setErr('この動画は再生できない形式です')}
        />
      ) : (
        <audio
          controls
          src={mediaUrl(entry.path)}
          onError={() => setErr('この音声は再生できない形式です')}
        />
      )}
    </div>
  )
}

/* ---------------- フォント ---------------- */

function FontPreview({ entry }: { entry: FsEntry }): React.JSX.Element {
  const [family, setFamily] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [text, setText] = useState(
    'あのイーハトーヴォのすきとおった風 The quick brown fox 0123456789'
  )
  useEffect(() => {
    let alive = true
    const name = `preview-${Math.random().toString(36).slice(2)}`
    window.api
      .readBytes(entry.path)
      .then(async (b) => {
        const face = new FontFace(name, b.slice().buffer)
        await face.load()
        document.fonts.add(face)
        if (alive) setFamily(name)
      })
      .catch((e) => alive && setError(errorMessage(e)))
    return () => {
      alive = false
    }
  }, [entry.path])
  if (error) return <ErrorState text={`フォントを読み込めません: ${error}`} />
  if (!family) return <Loading />
  return (
    <div className="smart font-view">
      <input className="input" value={text} onChange={(e) => setText(e.target.value)} />
      {[48, 32, 22, 16, 12].map((s) => (
        <div key={s} className="font-line" style={{ fontFamily: family, fontSize: s }}>
          <span className="font-size">{s}px</span>
          {text}
        </div>
      ))}
      <div className="font-line" style={{ fontFamily: family, fontSize: 20 }}>
        ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz !?&amp;@#%
      </div>
    </div>
  )
}

/* ---------------- ログ ---------------- */

function LogPreview({ path }: { path: string }): React.JSX.Element {
  const { data, error } = useAsync(path, async () => {
    // 大きなログは末尾を表示する
    const b = await window.api.readBytes(path, 4 * 1024 * 1024)
    return decodeText(b)
  })
  const [filter, setFilter] = useState<'all' | 'warn' | 'error'>('all')
  const [q, setQ] = useState('')
  const lines = useMemo(() => (data ?? '').split(/\r?\n/), [data])
  if (error) return <ErrorState text={error} />
  if (data === null) return <Loading />
  const levelOf = (l: string): string =>
    /\b(error|err|fatal|critical|exception|traceback)\b/i.test(l)
      ? 'error'
      : /\b(warn|warning)\b/i.test(l)
        ? 'warn'
        : /\b(debug|trace)\b/i.test(l)
          ? 'debug'
          : ''
  const shown = lines
    .map((l, i) => ({ l, i, lv: levelOf(l) }))
    .filter(
      (x) =>
        (filter === 'all' ||
          (filter === 'error' ? x.lv === 'error' : x.lv === 'error' || x.lv === 'warn')) &&
        (!q || x.l.toLowerCase().includes(q.toLowerCase()))
    )
  const errors = lines.filter((l) => levelOf(l) === 'error').length
  const warns = lines.filter((l) => levelOf(l) === 'warn').length
  return (
    <div className="smart log-view">
      <div className="smart-bar">
        <div className="seg">
          <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
            すべて {lines.length}
          </button>
          <button className={filter === 'warn' ? 'on' : ''} onClick={() => setFilter('warn')}>
            警告以上 {warns + errors}
          </button>
          <button className={filter === 'error' ? 'on' : ''} onClick={() => setFilter('error')}>
            エラー {errors}
          </button>
        </div>
        <input
          className="input small"
          placeholder="絞り込み"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="log-lines">
        {shown.slice(-5000).map((x) => (
          <div key={x.i} className={`log-line ${x.lv}`}>
            <span className="ln">{x.i + 1}</span>
            <span>{x.l || ' '}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

/* ---------------- そのほか (文字ならコード表示、バイナリなら 16 進) ---------------- */

function TextBody({
  path,
  lang,
  toolbar
}: {
  path: string
  lang?: string
  toolbar?: ReactNode
}): React.JSX.Element {
  return (
    <div className="smart-text">
      {toolbar && <div className="smart-bar">{toolbar}</div>}
      <CodePreview path={path} ext="" size={0} lang={lang} />
    </div>
  )
}

function HexPreview({ bytes, total }: { bytes: Uint8Array; total: number }): React.JSX.Element {
  const rows: string[] = []
  for (let i = 0; i < Math.min(bytes.length, 4096); i += 16) {
    const chunk = bytes.subarray(i, i + 16)
    const hex = Array.from(chunk, (b) => b.toString(16).padStart(2, '0')).join(' ')
    const ascii = Array.from(chunk, (b) =>
      b >= 32 && b < 127 ? String.fromCharCode(b) : '.'
    ).join('')
    rows.push(`${i.toString(16).padStart(8, '0')}  ${hex.padEnd(47)}  ${ascii}`)
  }
  return (
    <div className="smart">
      <div className="smart-bar">
        <span className="muted">
          バイナリファイル ・ 先頭 {Math.min(4096, total).toLocaleString()} バイトを 16 進数で表示
        </span>
      </div>
      <pre className="hex">{rows.join('\n')}</pre>
    </div>
  )
}

/** 種類が分からないファイル: 中身を見て文字かバイナリかを判断する */
export function GenericPreview({ entry }: { entry: FsEntry }): React.JSX.Element {
  const { data, error } = useAsync(entry.path, () => window.api.readBytes(entry.path, 8192))
  if (error) return <ErrorState text={error} />
  if (!data) return <Loading />
  const binary = data.includes(0)
  if (binary) return <HexPreview bytes={data} total={entry.size} />
  return (
    <CodePreview
      path={entry.path}
      ext={entry.ext}
      size={entry.size}
      lang={languageFor(entry.name, entry.ext)}
    />
  )
}
