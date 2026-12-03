/** ローカル AI (Ollama / LM Studio などの OpenAI 互換サーバー) の設定と結果 */

export type AiProvider = 'ollama' | 'openai'

export interface AiSettings {
  provider: AiProvider
  /** 例: http://localhost:11434 (Ollama) / http://localhost:1234/v1 (LM Studio) */
  endpoint: string
  /** 要約 (と AI による整理) に使うモデル。空なら要約は使わない */
  chatModel: string
  /** 検索 (Embedding) に使うモデル */
  embedModel: string
  /** OpenAI 互換サーバーで必要な場合だけ */
  apiKey: string
  /** このパソコン以外のサーバーへ送るのを許可する (既定: 許可しない) */
  allowRemote: boolean
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: 'ollama',
  endpoint: 'http://localhost:11434',
  chatModel: '',
  embedModel: 'bge-m3',
  apiKey: '',
  allowRemote: false
}

export interface AiModels {
  models: string[]
}

export interface AiIndexStatus {
  root: string
  files: number
  chunks: number
  model: string
  updatedAt: number | null
}

export interface AiProgress {
  job: string
  done: number
  total: number
  current?: string
  /** 要約などの途中経過 (少しずつ届く文字) */
  token?: string
}

export interface AiSearchHit {
  /** file: ファイル / dir: 関係するファイルがまとまっているフォルダ */
  kind: 'file' | 'dir'
  path: string
  name: string
  score: number
  snippet: string
  /** フォルダのとき: 中で関係のあったファイルの数 */
  count?: number
}

export interface AiOrganizeGroup {
  folder: string
  reason: string
  files: string[]
}

/** 整理の方法。embed: Embedding の近さでまとめる (チャットモデル不要) / chat: チャットモデルに考えてもらう */
export type AiOrganizeMethod = 'embed' | 'chat'
/** embed のときのまとめ方の細かさ */
export type AiOrganizeGranularity = 'coarse' | 'normal' | 'fine'

export interface AiOrganizeOptions {
  method: AiOrganizeMethod
  granularity: AiOrganizeGranularity
  /** 索引を探す場所 (作ってあれば索引のベクトルを使い回す) */
  root?: string
}
