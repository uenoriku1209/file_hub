/** ローカル AI (Ollama / LM Studio などの OpenAI 互換サーバー) の設定と結果 */

export type AiProvider = 'ollama' | 'openai'

export interface AiSettings {
  provider: AiProvider
  /** 例: http://localhost:11434 (Ollama) / http://localhost:1234/v1 (LM Studio) */
  endpoint: string
  /** 要約・整理に使うモデル */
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
  chatModel: 'qwen2.5:7b',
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
  path: string
  name: string
  score: number
  snippet: string
}

export interface AiOrganizeGroup {
  folder: string
  reason: string
  files: string[]
}
