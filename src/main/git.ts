// Git の操作 (git コマンドを引数の配列で実行するので、ファイル名などがシェルに解釈されることはない)
import { execFile } from 'child_process'
import { promises as fs, existsSync } from 'fs'
import { join } from 'path'
import type {
  GitBranches,
  GitFile,
  GitGraph,
  GitRestoreMode,
  GitSetupOptions,
  GitStatus,
  GitStepLog,
  GraphCommit,
  GraphRef
} from '../shared/git'
import { explainGitError, isStagedFile } from '../shared/git'

export { explainGitError }

const LOCAL_TIMEOUT = 30_000
const NETWORK_TIMEOUT = 5 * 60_000

interface RunResult {
  code: number
  stdout: string
  stderr: string
}

function run(
  cmd: string,
  args: string[],
  cwd: string,
  timeout = LOCAL_TIMEOUT
): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        cwd,
        timeout,
        windowsHide: true,
        maxBuffer: 20 * 1024 * 1024,
        // ターミナルでのパスワード入力待ちで止まらないようにする
        // (Windows では Git Credential Manager のログイン画面が別に開く)
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'auto' }
      },
      (err, stdout, stderr) => {
        const e = err as
          (NodeJS.ErrnoException & { code?: number | string; killed?: boolean }) | null
        let code = 0
        if (e) code = typeof e.code === 'number' ? e.code : 1
        if (e?.killed) stderr = `${stderr}\n時間内に終わらなかったため中止しました`
        if (e && e.code === 'ENOENT') stderr = 'NOT_INSTALLED'
        resolve({ code, stdout: String(stdout), stderr: String(stderr) })
      }
    )
  })
}

const git = (args: string[], cwd: string, timeout?: number): Promise<RunResult> =>
  run('git', args, cwd, timeout)

/** git の英語のエラーを、わかりやすい日本語に */

async function must(args: string[], cwd: string, timeout?: number): Promise<string> {
  const r = await git(args, cwd, timeout)
  if (r.code !== 0) throw new Error(explainGitError(`${r.stderr}\n${r.stdout}`))
  return r.stdout
}

/* ---------------- 状態の取得 ---------------- */

function statusLabel(x: string, y: string): GitFile['label'] {
  if (x === '?' && y === '?') return '新規'
  if (x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D')) return '競合'
  const c = x !== ' ' ? x : y
  if (c === 'A') return '追加'
  if (c === 'D') return '削除'
  if (c === 'R') return '名前変更'
  return '変更'
}

export async function gitStatus(dir: string): Promise<GitStatus> {
  const ver = await git(['--version'], dir)
  if (ver.code !== 0) return { installed: false, isRepo: false, dir }
  const status: GitStatus = { installed: true, isRepo: false, dir, version: ver.stdout.trim() }

  const [name, email] = await Promise.all([
    git(['config', 'user.name'], dir),
    git(['config', 'user.email'], dir)
  ])
  status.user = { name: name.stdout.trim(), email: email.stdout.trim() }

  const top = await git(['rev-parse', '--show-toplevel'], dir)
  if (top.code !== 0) {
    status.gh = await ghAvailable(dir)
    return status
  }
  status.isRepo = true
  status.root = top.stdout.trim()
  const root = status.root

  // ブランチと変更ファイル (-z: 日本語やスペースを含むファイル名もそのまま扱う)
  const st = await git(['status', '--porcelain=v1', '-b', '-z', '--untracked-files=all'], root)
  const parts = st.stdout.split('\0')
  const files: GitFile[] = []
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]
    if (!entry) continue
    if (entry.startsWith('## ')) {
      const head = entry.slice(3)
      const noCommit =
        head.match(/^No commits yet on (.+)$/) ?? head.match(/^Initial commit on (.+)$/)
      if (noCommit) {
        status.branch = noCommit[1]
        status.hasCommits = false
        continue
      }
      status.hasCommits = true
      if (head.startsWith('HEAD (no branch)')) {
        status.detached = true
        continue
      }
      const m = head.match(/^(.+?)(?:\.\.\.(\S+))?(?: \[(.+)\])?$/)
      if (m) {
        status.branch = m[1]
        status.upstream = m[2]
        status.ahead = Number(m[3]?.match(/ahead (\d+)/)?.[1] ?? 0)
        status.behind = Number(m[3]?.match(/behind (\d+)/)?.[1] ?? 0)
        if (m[3]?.includes('gone')) status.upstreamGone = true
      }
      continue
    }
    const x = entry[0]
    const y = entry[1]
    const path = entry.slice(3)
    const file: GitFile = { path, x, y, label: statusLabel(x, y) }
    if (x === 'R' || x === 'C') file.from = parts[++i]
    files.push(file)
  }
  status.files = files

  const remotes = await git(['remote', '-v'], root)
  const seen = new Map<string, string>()
  for (const line of remotes.stdout.split('\n')) {
    const m = line.match(/^(\S+)\s+(\S+)\s+\(fetch\)/)
    if (m) seen.set(m[1], m[2])
  }
  status.remotes = [...seen].map(([name, url]) => ({ name, url }))

  if (status.hasCommits) {
    const log = await git(
      ['log', '-n', '12', '--date=format:%Y/%m/%d %H:%M', '--pretty=format:%h%x1f%an%x1f%ad%x1f%s'],
      root
    )
    status.log = log.stdout
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [hash, author, date, subject] = l.split('\x1f')
        return { hash, author, date, subject }
      })
  }
  return status
}

export async function gitBranches(dir: string): Promise<GitBranches> {
  const local = await git(['branch', '--format=%(refname:short)'], dir)
  const remote = await git(['branch', '-r', '--format=%(refname:short)'], dir)
  return {
    local: local.stdout
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
    remote: remote.stdout
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s && !s.endsWith('/HEAD') && s.includes('/'))
  }
}

async function checkBranchName(name: string, dir: string): Promise<void> {
  const r = await git(['check-ref-format', '--branch', name], dir)
  if (r.code !== 0 || !name.trim())
    throw new Error(
      'ブランチ名に使えない文字が含まれています（空白や ~ ^ : ? * [ \\ などは使えません）'
    )
}

/* ---------------- 操作 ---------------- */

export async function gitSwitch(dir: string, name: string, create: boolean): Promise<string> {
  await checkBranchName(name.replace(/^[^/]+\//, ''), dir)
  // origin/xxx を選んだ場合は、ローカルの xxx を作って追跡する (git switch の自動推測)
  const target = !create && /^[^/]+\//.test(name) ? name.replace(/^[^/]+\//, '') : name
  return must(create ? ['switch', '-c', target] : ['switch', target], dir)
}

/** 「追加 (add)」: 選んだファイルだけがステージされた状態にする (選ばれなかったものは取り消す) */
export async function gitStage(dir: string, files: string[]): Promise<string> {
  const st = await gitStatus(dir)
  const want = new Set(files)
  const all = st.files ?? []
  const unstage = all
    .filter((f) => !want.has(f.path) && isStagedFile(f))
    .flatMap((f) => (f.from ? [f.path, f.from] : [f.path]))
  if (unstage.length) {
    if (st.hasCommits) await must(['reset', '-q', '--', ...unstage], dir)
    else await must(['rm', '--cached', '-r', '-q', '--ignore-unmatch', '--', ...unstage], dir)
  }
  const add = all
    .filter((f) => want.has(f.path))
    .flatMap((f) => (f.from ? [f.path, f.from] : [f.path]))
  if (add.length) await must(['add', '-A', '--', ...add], dir)
  return `${files.length} 件を追加しました`
}

export async function gitCommit(
  dir: string,
  message: string,
  files: string[] | 'all' | 'staged'
): Promise<string> {
  if (!message.trim()) throw new Error('コミットメッセージを入力してください')
  if (files === 'staged') return must(['commit', '-m', message], dir)
  if (files === 'all') {
    await must(['add', '-A'], dir)
    return must(['commit', '-m', message], dir)
  }
  if (files.length === 0) throw new Error('コミットするファイルを選んでください')
  // 選んだファイルだけをコミットする (削除されたファイルも含めて記録)
  await must(['add', '-A', '--', ...files], dir)
  return must(['commit', '-m', message, '--', ...files], dir)
}

export async function gitPush(dir: string): Promise<string> {
  const st = await gitStatus(dir)
  if (!st.isRepo || !st.branch) throw new Error('リポジトリではありません')
  if (!st.remotes?.length)
    throw new Error('リモートが設定されていません。先にリモートの URL を登録してください')
  if (st.upstream && !st.upstreamGone)
    return must(['push'], dir, NETWORK_TIMEOUT).then(() => 'プッシュしました')
  const remote = st.remotes.find((r) => r.name === 'origin')?.name ?? st.remotes[0].name
  await must(['push', '-u', remote, st.branch], dir, NETWORK_TIMEOUT)
  return `プッシュしました（${remote}/${st.branch} を追跡するよう設定しました）`
}

export async function gitPull(dir: string): Promise<string> {
  await must(['pull', '--ff-only'], dir, NETWORK_TIMEOUT)
  return 'プルしました'
}

export async function gitAddRemote(dir: string, url: string, name = 'origin'): Promise<void> {
  if (!url.trim()) throw new Error('リモートの URL を入力してください')
  const exists = await git(['remote', 'get-url', name], dir)
  await must(
    exists.code === 0
      ? ['remote', 'set-url', name, url.trim()]
      : ['remote', 'add', name, url.trim()],
    dir
  )
}

export async function gitRemoveRemote(dir: string, name: string): Promise<void> {
  await must(['remote', 'remove', name], dir)
}

export async function gitSetIdentity(dir: string, name: string, email: string): Promise<void> {
  if (!name.trim() || !email.trim()) throw new Error('名前とメールアドレスを入力してください')
  await must(['config', '--global', 'user.name', name.trim()], dir)
  await must(['config', '--global', 'user.email', email.trim()], dir)
}

/* ---------------- 樹形図・前の状態に戻す ---------------- */

const SEP = String.fromCharCode(31)

/** すべてのブランチの履歴 (新しい順)。limit 件まで */
export async function gitGraph(dir: string, limit = 150): Promise<GitGraph> {
  const head = await git(['rev-parse', 'HEAD'], dir)
  const br = await git(['symbolic-ref', '-q', '--short', 'HEAD'], dir)
  const branch = br.code === 0 ? br.stdout.trim() : null
  const dirty = (await git(['status', '--porcelain'], dir)).stdout.trim() !== ''
  if (head.code !== 0)
    return { head: null, branch, detached: false, commits: [], more: false, dirty }
  const fmt = ['%H', '%h', '%P', '%an', '%ar', '%aI', '%s', '%D'].join('%x1f')
  // --decorate=full で refs/heads/… の形にして、ローカル・リモート・タグを見分ける
  const r = await must(
    ['log', '--all', '--date-order', '--decorate=full', `--format=${fmt}`, '-n', String(limit + 1)],
    dir
  )
  const lines = r.split(/\r?\n/).filter((l) => l.includes(SEP))
  const commits: GraphCommit[] = lines.slice(0, limit).map((l) => {
    const [hash, short, parents, author, when, date, subject, deco] = l.split(SEP)
    const refs: GraphRef[] = []
    for (const part of (deco ?? '').split(',')) {
      let raw = part.trim()
      let current = false
      if (raw.startsWith('HEAD -> ')) {
        raw = raw.slice(8)
        current = true
      }
      if (raw.startsWith('tag: ')) raw = raw.slice(5)
      if (raw.startsWith('refs/heads/'))
        refs.push({ kind: 'local', name: raw.slice(11), ...(current ? { current } : {}) })
      else if (raw.startsWith('refs/remotes/') && !raw.endsWith('/HEAD'))
        refs.push({ kind: 'remote', name: raw.slice(13) })
      else if (raw.startsWith('refs/tags/')) refs.push({ kind: 'tag', name: raw.slice(10) })
    }
    // いまのブランチを先頭に
    refs.sort((a, b) => Number(!!b.current) - Number(!!a.current))
    return {
      hash,
      short,
      parents: parents ? parents.split(' ').filter(Boolean) : [],
      author,
      when,
      date,
      subject,
      refs
    }
  })
  return {
    head: head.stdout.trim(),
    branch,
    detached: !branch,
    commits,
    more: lines.length > limit,
    dirty
  }
}

async function commitExists(dir: string, hash: string): Promise<string> {
  if (!/^[0-9a-f]{4,64}$/i.test(hash)) throw new Error('コミットの指定が正しくありません')
  const r = await git(['rev-parse', '--verify', '--quiet', `${hash}^{commit}`], dir)
  if (r.code !== 0) throw new Error('そのコミットが見つかりません')
  return r.stdout.trim()
}

async function mustBeClean(dir: string, what: string): Promise<void> {
  const st = await git(['status', '--porcelain'], dir)
  if (st.stdout.trim())
    throw new Error(
      `コミットしていない変更があるため、${what}できません。先にコミットするか、変更を取り消してください`
    )
}

/** 指定したコミットから、新しいブランチを作って切り替える */
export async function gitBranchAt(dir: string, name: string, hash: string): Promise<string> {
  await checkBranchName(name, dir)
  const h = await commitExists(dir, hash)
  await must(['switch', '-c', name.trim(), h], dir)
  return `「${name.trim()}」を作って切り替えました`
}

/** その時点の中身を見る (ブランチから外れた状態にする) */
export async function gitViewAt(dir: string, hash: string): Promise<string> {
  const h = await commitExists(dir, hash)
  await mustBeClean(dir, 'その時点を見ることが')
  await must(['switch', '--detach', h], dir)
  return 'その時点の中身にしました（ブランチから外れています。元のブランチに戻れます）'
}

/** ブランチを消す (まだ取り込まれていない記録があるときは消さない) */
export async function gitDeleteBranch(dir: string, name: string): Promise<string> {
  await checkBranchName(name, dir)
  const r = await git(['branch', '-d', name], dir)
  if (r.code !== 0) {
    if (/not fully merged/i.test(r.stderr))
      throw new Error(
        `「${name}」には、ほかのブランチに取り込まれていない記録があるため消しませんでした`
      )
    throw new Error(explainGitError(r.stderr || r.stdout))
  }
  return `「${name}」を消しました`
}

/**
 * 前の状態に戻す。
 * restore: その時点の中身に戻す新しいコミットを作る (履歴は残る・いちばん安全)
 * revert: そのコミットの変更だけを打ち消すコミットを作る
 * reset: その時点より後の記録を消す (消す前に、今の位置を backup/ ブランチに残す)
 */
export async function gitRestore(dir: string, hash: string, mode: GitRestoreMode): Promise<string> {
  const h = await commitExists(dir, hash)
  await mustBeClean(dir, '戻すことが')
  const subject = (await must(['log', '-1', '--format=%s', h], dir)).trim()
  const short = h.slice(0, 7)
  if (mode === 'revert') {
    const parents = (await must(['log', '-1', '--format=%P', h], dir)).trim().split(' ')
    const r = await git(['revert', '--no-edit', ...(parents.length > 1 ? ['-m', '1'] : []), h], dir)
    if (r.code !== 0) {
      await git(['revert', '--abort'], dir)
      throw new Error(
        'ほかの変更とぶつかったため、打ち消せませんでした（何も変えていません）。詳細: ' +
          (r.stderr || r.stdout).slice(0, 300)
      )
    }
    return `「${subject}」の変更を打ち消すコミットを作りました`
  }
  if (mode === 'restore') {
    await must(['restore', '--source', h, '--staged', '--worktree', ':/'], dir)
    const st = await git(['status', '--porcelain'], dir)
    if (!st.stdout.trim()) return 'すでにその時点と同じ中身です'
    await must(['commit', '-m', `「${subject}」(${short}) の時点に戻す`], dir)
    return `「${subject}」の時点の中身に戻すコミットを作りました`
  }
  // reset: 先に今の位置を残す
  const br = await git(['symbolic-ref', '-q', '--short', 'HEAD'], dir)
  if (br.code !== 0) throw new Error('ブランチから外れているときは、この戻し方はできません')
  const name = br.stdout.trim()
  const d = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  const backup = `backup/${name}-${stamp}`
  await must(['branch', backup], dir)
  await must(['reset', '--hard', h], dir)
  return `「${subject}」の時点まで戻しました。消した記録は「${backup}」に残してあります`
}

/* ---------------- 初期設定 (リポジトリ作成 → 初回コミット → プッシュ) ---------------- */

export const DEFAULT_GITIGNORE = `# 依存パッケージ・ビルド結果
node_modules/
dist/
out/
build/
.venv/
__pycache__/

# 秘密情報 (API キーなど) は登録しない
.env
.env.*

# ログ・OS や Office の一時ファイル
*.log
.DS_Store
Thumbs.db
desktop.ini
~$*
`

async function ghAvailable(dir: string): Promise<boolean> {
  const r = await run('gh', ['auth', 'status'], dir, 15_000)
  return r.code === 0
}

export async function gitSetup(
  dir: string,
  o: GitSetupOptions,
  onStep: (log: GitStepLog) => void
): Promise<void> {
  const step = async (label: string, fn: () => Promise<string | void>): Promise<void> => {
    onStep({ label, state: 'running' })
    try {
      const out = await fn()
      onStep({
        label,
        state: 'done',
        detail: typeof out === 'string' ? out.trim().slice(0, 300) : undefined
      })
    } catch (e) {
      onStep({ label, state: 'error', detail: e instanceof Error ? e.message : String(e) })
      throw e
    }
  }
  await checkBranchName(o.branch, dir)

  if (o.name.trim() || o.email.trim())
    await step('名前とメールアドレスを登録', () => gitSetIdentity(dir, o.name, o.email))

  await step(`リポジトリを作成（ブランチ ${o.branch}）`, async () => {
    const r = await git(['init', '-b', o.branch], dir)
    if (r.code !== 0) {
      // 古い Git (2.28 未満) は -b に未対応
      await must(['init'], dir)
      await must(['symbolic-ref', 'HEAD', `refs/heads/${o.branch}`], dir)
    }
  })

  if (o.gitignore && !existsSync(join(dir, '.gitignore'))) {
    await step('.gitignore を作成', () =>
      fs.writeFile(join(dir, '.gitignore'), DEFAULT_GITIGNORE, 'utf8')
    )
  }

  await step('初回コミット', async () => {
    await must(['add', '-A'], dir)
    const r = await git(['commit', '-m', o.message || '初回コミット'], dir)
    if (r.code !== 0) {
      // 空のフォルダでも先に進めるよう、空のコミットを作る
      if (/nothing to commit/i.test(r.stdout + r.stderr)) {
        return must(['commit', '--allow-empty', '-m', o.message || '初回コミット'], dir)
      }
      throw new Error(explainGitError(`${r.stderr}\n${r.stdout}`))
    }
    return r.stdout
  })

  if (o.remoteMode === 'gh') {
    await step(`GitHub にリポジトリを作成してプッシュ（${o.ghName}）`, async () => {
      const r = await run(
        'gh',
        [
          'repo',
          'create',
          o.ghName,
          o.ghPrivate ? '--private' : '--public',
          '--source',
          dir,
          '--remote',
          'origin',
          '--push'
        ],
        dir,
        NETWORK_TIMEOUT
      )
      if (r.code !== 0) throw new Error(explainGitError(r.stderr || r.stdout))
      return r.stdout
    })
  } else if (o.remoteMode === 'url' && o.remoteUrl.trim()) {
    await step('リモートを登録（origin）', () => gitAddRemote(dir, o.remoteUrl))
    if (o.push !== false)
      await step(`プッシュ（origin/${o.branch} を追跡）`, () =>
        must(['push', '-u', 'origin', o.branch], dir, NETWORK_TIMEOUT)
      )
  }
}
