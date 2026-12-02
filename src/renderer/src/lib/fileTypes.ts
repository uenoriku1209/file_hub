export interface Category {
  id: string
  label: string
  exts: string[]
  color: string
  /** 拡張子のないファイルなど、名前で判定するもの (小文字) */
  names?: string[]
  /** どれにも当てはまらないファイルの受け皿 */
  fallback?: boolean
  /** 受け皿に入れないもの (もう一方の画面で表示するファイル) */
  others?: () => Category[]
}

/** 音声・動画 */
export const AUDIO_EXTS = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus', 'weba']
export const VIDEO_EXTS = ['mp4', 'm4v', 'webm', 'mov', 'mkv', 'ogv']
export const FONT_EXTS = ['ttf', 'otf', 'woff', 'woff2']
/** 鍵・証明書・署名 */
export const KEY_EXTS = [
  'asc',
  'gpg',
  'pgp',
  'sig',
  'pem',
  'crt',
  'cer',
  'der',
  'key',
  'pub',
  'csr',
  'p7b'
]
/** 名前で判定する設定ファイル */
export const CONFIG_NAMES = [
  'config',
  'ssh_config',
  'sshd_config',
  'known_hosts',
  'authorized_keys',
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  'id_dsa',
  '.env',
  '.gitignore',
  '.gitattributes',
  '.gitconfig',
  '.gitmodules',
  '.editorconfig',
  '.npmrc',
  '.nvmrc',
  '.prettierrc',
  '.eslintrc',
  '.bashrc',
  '.zshrc',
  '.profile',
  '.bash_profile',
  'hosts'
]
export const CODE_NAMES = [
  'dockerfile',
  'makefile',
  'gnumakefile',
  'procfile',
  'vagrantfile',
  'gemfile',
  'jenkinsfile'
]

const AUDIO: Category = { id: 'audio', label: '音声', exts: AUDIO_EXTS, color: '#c2577a' }
const VIDEO: Category = { id: 'video', label: '動画', exts: VIDEO_EXTS, color: '#7a5ac2' }
const otherOf = (others: () => Category[]): Category => ({
  id: 'other',
  label: 'その他',
  exts: [],
  color: '#8a8f98',
  fallback: true,
  others
})

/** 圧縮ファイル (Office・Code どちらの画面にも表示して、展開できるようにする) */
export const ARCHIVE_EXTS = ['zip', '7z', 'rar', 'tar', 'gz', 'tgz', 'bz2', 'xz']
const ARCHIVE: Category = { id: 'archive', label: 'ZIP', exts: ARCHIVE_EXTS, color: '#b0883a' }

/** ブラウザがそのまま表示できる画像 */
export const NATIVE_IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'avif', 'ico', 'svg']
/** File Hub が自分で読み込む画像 (C++ などの研究用プログラムがよく書き出す形式) */
export const DECODED_IMAGE_EXTS = [
  'ppm',
  'pgm',
  'pbm',
  'pnm',
  'pam',
  'pfm',
  'tga',
  'hdr',
  'pic',
  'tif',
  'tiff'
]
export const IMAGE_EXTS = [...NATIVE_IMAGE_EXTS, ...DECODED_IMAGE_EXTS]
const IMAGE: Category = { id: 'image', label: 'IMAGE', exts: IMAGE_EXTS, color: '#9a6be0' }

/** Office ページで扱うファイル */
export const OFFICE_CATEGORIES: Category[] = [
  { id: 'pdf', label: 'PDF', exts: ['pdf'], color: '#e5636b' },
  { id: 'word', label: 'WORD', exts: ['docx', 'doc', 'docm', 'rtf', 'odt'], color: '#3d7fe0' },
  { id: 'excel', label: 'EXCEL', exts: ['xlsx', 'xlsm', 'xls', 'csv', 'ods'], color: '#25a865' },
  { id: 'ppt', label: 'POWERPOINT', exts: ['pptx', 'pptm', 'ppt', 'odp'], color: '#e8823a' },
  IMAGE,
  { id: 'text', label: 'TEXT', exts: ['txt', 'log', 'tsv', 'rtf'], color: '#8796a5' },
  AUDIO,
  VIDEO,
  { id: 'font', label: 'フォント', exts: FONT_EXTS, color: '#5f6b7a' },
  ARCHIVE,
  otherOf(() => CODE_CATEGORIES)
]

/** Code ページで扱うファイル */
export const CODE_CATEGORIES: Category[] = [
  { id: 'ts', label: 'TypeScript', exts: ['ts', 'tsx', 'mts', 'cts'], color: '#3178c6' },
  { id: 'js', label: 'JavaScript', exts: ['js', 'jsx', 'mjs', 'cjs'], color: '#d4a514' },
  { id: 'py', label: 'Python', exts: ['py', 'pyw', 'pyi'], color: '#3a75a8' },
  {
    id: 'cpp',
    label: 'C / C++',
    exts: ['c', 'h', 'cpp', 'cc', 'cxx', 'c++', 'hpp', 'hh', 'hxx', 'ino'],
    color: '#5e7fc2'
  },
  { id: 'cs', label: 'C#', exts: ['cs'], color: '#8a5ac7' },
  { id: 'java', label: 'Java / Kotlin', exts: ['java', 'kt', 'kts'], color: '#c96f3a' },
  { id: 'go', label: 'Go', exts: ['go'], color: '#1ea7c4' },
  { id: 'rust', label: 'Rust', exts: ['rs'], color: '#b0573a' },
  {
    id: 'web',
    label: 'HTML / CSS',
    exts: ['html', 'htm', 'css', 'scss', 'sass', 'less', 'vue', 'svelte'],
    color: '#e0583a'
  },
  {
    id: 'data',
    label: 'JSON / YAML',
    exts: ['json', 'jsonc', 'yaml', 'yml', 'toml', 'xml', 'ini', 'cfg', 'lock'],
    color: '#6a8a3a'
  },
  {
    id: 'shell',
    label: 'Shell',
    exts: ['sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd'],
    names: CODE_NAMES,
    color: '#4a5a6a'
  },
  { id: 'sql', label: 'SQL', exts: ['sql'], color: '#c2577a' },
  {
    id: 'lang',
    label: 'その他の言語',
    exts: ['rb', 'php', 'swift', 'dart', 'lua', 'r', 'pl', 'scala', 'vb'],
    color: '#7a8a9a'
  },
  { id: 'md', label: 'Markdown', exts: ['md', 'mdx', 'markdown'], color: '#18a39d' },
  { id: 'nb', label: 'Notebook', exts: ['ipynb'], color: '#e07a2f' },
  {
    id: 'keys',
    label: '鍵・設定',
    exts: [...KEY_EXTS, 'env', 'conf', 'properties', 'cnf', 'service'],
    names: CONFIG_NAMES,
    color: '#a0722a'
  },
  { id: 'log', label: 'ログ', exts: ['log', 'out', 'err'], color: '#6f7d8c' },
  { ...IMAGE, label: '画像' },
  ARCHIVE,
  otherOf(() => OFFICE_CATEGORIES)
]

/**
 * ファイルの分類。拡張子 → 名前 (拡張子のないファイル) → 「その他」の順に探す。
 * name を渡さないときは、拡張子だけで探す
 */
export function categoryOf(ext: string, cats: Category[], name?: string): Category | undefined {
  const byExt = cats.find((c) => c.exts.includes(ext))
  if (byExt) return byExt
  if (name === undefined) return undefined
  const n = name.toLowerCase()
  const named = (c: Category): boolean =>
    !!(c.names?.includes(n) || (n.startsWith('.env') && c.names?.includes('.env')))
  const hit = cats.find(named)
  if (hit) return hit
  const fb = cats.find((c) => c.fallback)
  // もう一方の画面で表示するファイルは入れない
  if (fb?.others?.().some((c) => !c.fallback && (c.exts.includes(ext) || named(c))))
    return undefined
  return fb
}

/** 名前から決まる言語 (Dockerfile など) */
const NAME_LANG: Record<string, string> = {
  dockerfile: 'dockerfile',
  makefile: 'makefile',
  gnumakefile: 'makefile',
  '.gitignore': 'bash',
  '.gitattributes': 'bash',
  '.bashrc': 'bash',
  '.zshrc': 'bash',
  '.profile': 'bash',
  '.bash_profile': 'bash',
  '.editorconfig': 'ini',
  '.gitconfig': 'ini',
  '.gitmodules': 'ini',
  '.npmrc': 'ini',
  '.prettierrc': 'yaml',
  '.eslintrc': 'json',
  gemfile: 'ruby',
  vagrantfile: 'ruby',
  jenkinsfile: 'groovy'
}

export function languageFor(name: string, ext: string): string {
  return NAME_LANG[name.toLowerCase()] ?? languageOf(ext)
}

/** 拡張子 → highlight.js の言語名 */
const LANG: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  pyw: 'python',
  pyi: 'python',
  c: 'c',
  h: 'cpp',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  'c++': 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  ino: 'cpp',
  cs: 'csharp',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  go: 'go',
  rs: 'rust',
  html: 'xml',
  htm: 'xml',
  vue: 'xml',
  svelte: 'xml',
  xml: 'xml',
  css: 'css',
  scss: 'scss',
  sass: 'scss',
  less: 'less',
  json: 'json',
  jsonc: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  cfg: 'ini',
  conf: 'ini',
  cnf: 'ini',
  properties: 'properties',
  service: 'ini',
  env: 'bash',
  fish: 'bash',
  ipynb: 'json',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  ps1: 'plaintext',
  psm1: 'plaintext',
  bat: 'plaintext',
  cmd: 'plaintext',
  sql: 'sql',
  rb: 'ruby',
  php: 'php',
  swift: 'swift',
  lua: 'lua',
  r: 'r',
  pl: 'perl',
  vb: 'vbnet',
  md: 'markdown',
  mdx: 'markdown',
  markdown: 'markdown'
}

export function languageOf(ext: string): string {
  return LANG[ext] ?? 'plaintext'
}

/** 「編集」ボタンに表示するアプリ名 */
export function editLabel(ext: string): string {
  if (['docx', 'doc', 'docm', 'rtf', 'odt'].includes(ext)) return 'Word で編集'
  if (['xlsx', 'xlsm', 'xls', 'csv', 'ods'].includes(ext)) return 'Excel で編集'
  if (['pptx', 'pptm', 'ppt', 'odp'].includes(ext)) return 'PowerPoint で編集'
  return '既定のアプリで開く'
}
