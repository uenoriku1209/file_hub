/**
 * レシピ (開発環境の作り方) の一覧と編集。
 * 言語・ひな形・ライブラリ・ファイル・git・devcontainer をまとめて保存し、
 * ワークフローの「レシピで作る」手順から使う
 */
import { useState } from 'react'
import {
  Boxes,
  ChefHat,
  Container,
  Download,
  FilePlus,
  GitBranch,
  LayoutTemplate,
  ListChecks,
  Package,
  Plus,
  Save,
  SquareTerminal,
  Tag,
  Trash2,
  Upload,
  Workflow as WorkflowIcon,
  X
} from 'lucide-react'
import { APP_TEMPLATES, type AppTemplate, type PackageManager } from '../../../shared/devenv'
import {
  recipeSteps,
  type Recipe,
  type Workflow,
  type WorkflowState
} from '../../../shared/workflow'
import { blankRecipe, RECIPE_TEMPLATES, workflowFromRecipe } from '../lib/workflows'
import { errorMessage } from '../lib/format'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'

const MANAGERS: PackageManager[] = ['npm', 'pnpm', 'yarn', 'bun']
const PYTHONS = ['3.13', '3.12', '3.11', '3.10']

const splitList = (s: string): string[] =>
  s
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean)

const baseLabel = (r: Recipe): string =>
  r.base === 'python'
    ? `Python ${r.python}`
    : r.base === 'app'
      ? (APP_TEMPLATES.find((t) => t.id === r.template)?.label ?? r.template)
      : '空のフォルダ'

/** 見出しつきのまとまり */
function Section({
  icon: Icon,
  title,
  hint,
  children
}: {
  icon: typeof Tag
  title: string
  hint?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="rc-section">
      <header>
        <span className="rc-section-icon">
          <Icon size={14} />
        </span>
        <div>
          <h4>{title}</h4>
          {hint && <p>{hint}</p>}
        </div>
      </header>
      <div className="rc-section-body">{children}</div>
    </section>
  )
}

function Field({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="rc-field">
      <span className="rc-label">{label}</span>
      {children}
      {hint && <span className="rc-hint">{hint}</span>}
    </div>
  )
}

function Form({ r, onChange }: { r: Recipe; onChange: (r: Recipe) => void }): React.JSX.Element {
  const set = (patch: Partial<Recipe>): void => onChange({ ...r, ...patch })
  return (
    <div className="rc-form">
      <Section icon={Tag} title="基本" hint="一覧とワークフローに出る名前です">
        <div className="rc-grid">
          <Field label="名前">
            <input
              className="input"
              value={r.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </Field>
          <Field label="説明（任意）">
            <input
              className="input"
              value={r.description}
              placeholder="例: pandas 入りの分析用"
              onChange={(e) => set({ description: e.target.value })}
            />
          </Field>
        </div>
      </Section>

      <Section icon={Boxes} title="土台" hint="何をもとにプロジェクトを作るか">
        <div className="seg rc-seg">
          <button
            className={r.base === 'python' ? 'on' : ''}
            onClick={() => set({ base: 'python' })}
          >
            Python（uv）
          </button>
          <button className={r.base === 'app' ? 'on' : ''} onClick={() => set({ base: 'app' })}>
            Node のひな形
          </button>
          <button className={r.base === 'empty' ? 'on' : ''} onClick={() => set({ base: 'empty' })}>
            空のフォルダ
          </button>
        </div>
        {r.base === 'python' && (
          <div className="rc-grid">
            <Field label="Python のバージョン" hint="無ければ uv が自動で入れます">
              <select
                className="select"
                value={r.python}
                onChange={(e) => set({ python: e.target.value })}
              >
                {[...new Set([r.python, ...PYTHONS])].map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="形">
              <div className="seg rc-seg">
                <button
                  className={r.layout === 'app' ? 'on' : ''}
                  onClick={() => set({ layout: 'app' })}
                >
                  アプリ
                </button>
                <button
                  className={r.layout === 'lib' ? 'on' : ''}
                  onClick={() => set({ layout: 'lib' })}
                >
                  ライブラリ
                </button>
              </div>
            </Field>
          </div>
        )}
        {r.base === 'app' && (
          <div className="rc-grid">
            <Field
              label="ひな形"
              hint={APP_TEMPLATES.find((t) => t.id === r.template)?.description}
            >
              <select
                className="select"
                value={r.template}
                onChange={(e) => set({ template: e.target.value as AppTemplate })}
              >
                {APP_TEMPLATES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="パッケージマネージャー">
              <div className="seg rc-seg">
                {MANAGERS.map((m) => (
                  <button
                    key={m}
                    className={r.manager === m ? 'on' : ''}
                    onClick={() => set({ manager: m })}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </Field>
          </div>
        )}
      </Section>

      {r.base !== 'empty' && (
        <Section icon={Package} title="ライブラリ" hint="スペースかカンマで区切って入力します">
          <div className="rc-grid">
            <Field label="最初に入れるもの">
              <input
                className="input"
                defaultValue={r.packages.join(' ')}
                placeholder={r.base === 'python' ? 'pandas requests' : 'zod dayjs'}
                onBlur={(e) => set({ packages: splitList(e.target.value) })}
              />
            </Field>
            <Field label="開発用">
              <input
                className="input"
                defaultValue={r.devPackages.join(' ')}
                placeholder={r.base === 'python' ? 'ruff pytest' : 'vitest prettier'}
                onBlur={(e) => set({ devPackages: splitList(e.target.value) })}
              />
            </Field>
          </div>
        </Section>
      )}

      <Section
        icon={FilePlus}
        title="追加するファイル"
        hint="{{name}} はプロジェクト名に置き換わります"
      >
        {r.files.map((f, i) => (
          <div key={i} className="rc-file">
            <div className="rc-file-head">
              <input
                className="input small"
                value={f.path}
                placeholder="例: src/main.py"
                onChange={(e) =>
                  set({
                    files: r.files.map((x, j) => (j === i ? { ...x, path: e.target.value } : x))
                  })
                }
              />
              <button
                className="btn-icon small ghost danger"
                title="このファイルを外す"
                onClick={() => set({ files: r.files.filter((_, j) => j !== i) })}
              >
                <X size={14} />
              </button>
            </div>
            <textarea
              className="input small wf-code"
              rows={3}
              value={f.content}
              placeholder="ファイルの中身"
              onChange={(e) =>
                set({
                  files: r.files.map((x, j) => (j === i ? { ...x, content: e.target.value } : x))
                })
              }
            />
          </div>
        ))}
        <button
          className="btn small rc-add"
          onClick={() => set({ files: [...r.files, { path: '', content: '' }] })}
        >
          <Plus size={13} /> ファイルを追加
        </button>
      </Section>

      <Section
        icon={GitBranch}
        title="git"
        hint="レシピは登録までで push はしません（push はワークフローで承認のあとに行います）"
      >
        <div className="rc-checks">
          <label className="wf-check">
            <input
              type="checkbox"
              checked={r.git.init}
              onChange={(e) => set({ git: { ...r.git, init: e.target.checked } })}
            />
            git init（.gitignore も作る）
          </label>
          {r.git.init && (
            <label className="wf-check">
              <input
                type="checkbox"
                checked={r.git.firstCommit}
                onChange={(e) => set({ git: { ...r.git, firstCommit: e.target.checked } })}
              />
              最初のコミットを作る
            </label>
          )}
        </div>
        {r.git.init && (
          <Field label="リモート URL（任意）" hint="例: git@github.com:me/{{name}}.git">
            <input
              className="input"
              value={r.git.remoteUrl}
              onChange={(e) => set({ git: { ...r.git, remoteUrl: e.target.value } })}
            />
          </Field>
        )}
      </Section>

      <Section icon={SquareTerminal} title="仕上げ">
        <label className="wf-check">
          <input
            type="checkbox"
            checked={r.devcontainer}
            onChange={(e) => set({ devcontainer: e.target.checked })}
          />
          <Container size={13} /> devcontainer.json を作る（Docker で環境を揃える）
        </label>
        <Field label="最後に実行するコマンド（1 行に 1 つ・任意）">
          <textarea
            className="input small wf-code"
            rows={3}
            defaultValue={r.commands.join('\n')}
            placeholder="例: npx prettier --write ."
            onBlur={(e) => set({ commands: e.target.value.split('\n').filter((x) => x.trim()) })}
          />
        </Field>
      </Section>
    </div>
  )
}

export function RecipesTab({
  state,
  onUseInWorkflow
}: {
  state: WorkflowState
  onUseInWorkflow: (w: Workflow) => void
}): React.JSX.Element {
  const toast = useToast()
  const ask = useConfirm()
  const [editing, setEditing] = useState<Recipe | null>(null)
  const [dirty, setDirty] = useState(false)
  const [showTemplates, setShowTemplates] = useState(false)
  const recipes = state.recipes

  const open = async (r: Recipe | null, fresh = false): Promise<void> => {
    if (
      dirty &&
      !(await ask({
        title: '保存していない変更があります',
        message: '変更を破棄して切り替えますか？',
        okLabel: '破棄する',
        warn: true
      }))
    )
      return
    setEditing(r)
    setDirty(fresh)
  }
  const save = async (): Promise<Recipe | null> => {
    if (!editing) return null
    if (!editing.name.trim()) {
      toast('error', '名前を入れてください')
      return null
    }
    const next = { ...editing, updatedAt: Date.now() }
    try {
      await window.api.workflows.saveRecipe(next)
      setEditing(next)
      setDirty(false)
      return next
    } catch (e) {
      toast('error', errorMessage(e))
      return null
    }
  }
  const used = (id: string): string[] =>
    state.workflows
      .filter((w) => JSON.stringify(w.steps).includes(`"recipeId":"${id}"`))
      .map((w) => w.name)
  const saved = !!editing && recipes.some((x) => x.id === editing.id)

  return (
    <div className="rc-page">
      <div className="card rc-list">
        <div className="rc-list-head">
          <b>
            <ChefHat size={14} /> レシピ
          </b>
          <span className="spacer" />
          <button
            className="btn-icon small ghost"
            title="ファイルから読み込む"
            onClick={async () => {
              try {
                const r = await window.api.workflows.importRecipe()
                if (r) {
                  toast('success', `「${r.name}」を読み込みました`)
                  void open(r)
                }
              } catch (e) {
                toast('error', errorMessage(e))
              }
            }}
          >
            <Download size={14} />
          </button>
          <button
            className={`btn-icon small ghost ${showTemplates ? 'on' : ''}`}
            title="テンプレートから作る"
            onClick={() => setShowTemplates((v) => !v)}
          >
            <LayoutTemplate size={14} />
          </button>
          <button
            className="btn-icon small ghost"
            title="新しいレシピ"
            onClick={() => void open(blankRecipe(), true)}
          >
            <Plus size={14} />
          </button>
        </div>
        {showTemplates && (
          <div className="rc-templates">
            <span className="rc-hint">テンプレートから作る</span>
            {RECIPE_TEMPLATES.map((t) => (
              <button
                key={t.label}
                className="rc-template"
                onClick={() => {
                  setShowTemplates(false)
                  void open(t.make(), true)
                }}
              >
                <Plus size={12} /> {t.label}
              </button>
            ))}
          </div>
        )}
        <div className="rc-items">
          {!recipes.length && !showTemplates && (
            <div className="rc-empty">
              開発環境の作り方（言語・ひな形・ライブラリ・git）を保存しておくと、ワークフローから同じ環境を何度でも作れます
            </div>
          )}
          {recipes.map((r) => (
            <button
              key={r.id}
              className={`rc-item ${editing?.id === r.id ? 'on' : ''}`}
              onClick={() => void open(r)}
            >
              <b>{r.name}</b>
              <span>{r.description || baseLabel(r)}</span>
            </button>
          ))}
          {editing && !saved && (
            <div className="rc-item on draft">
              <b>{editing.name || '名前なし'}</b>
              <span>まだ保存していません</span>
            </div>
          )}
        </div>
      </div>

      <div className="card rc-detail">
        {!editing ? (
          <div className="rc-placeholder">
            <ChefHat size={30} />
            <b>レシピを選ぶか、新しく作ってください</b>
            <span>
              作ったレシピは「このレシピでワークフローを作る」で、手動で実行する環境構築ワークフローにできます
            </span>
            <div className="rc-placeholder-actions">
              <button className="btn small" onClick={() => setShowTemplates(true)}>
                <LayoutTemplate size={13} /> テンプレートから
              </button>
              <button
                className="btn small btn-primary"
                onClick={() => void open(blankRecipe(), true)}
              >
                <Plus size={13} /> 新しいレシピ
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="rc-detail-head">
              <div className="rc-title">
                <b>
                  {editing.name || '名前なし'}
                  {dirty && <span className="badge">未保存</span>}
                </b>
                <span>{baseLabel(editing)}</span>
              </div>
              <span className="spacer" />
              <button
                className="btn small"
                title="このレシピで環境を作る、手動実行のワークフローを作ります"
                onClick={async () => {
                  const r = dirty || !saved ? await save() : editing
                  if (r) onUseInWorkflow(workflowFromRecipe(r))
                }}
              >
                <WorkflowIcon size={13} /> <span className="btn-label">ワークフローを作る</span>
              </button>
              <button
                className="btn-icon small ghost"
                title="共有用のファイルに書き出す"
                disabled={!saved}
                onClick={() =>
                  window.api.workflows
                    .exportRecipe(editing.id)
                    .then((p) => p && toast('success', `書き出しました: ${p}`))
                    .catch((e) => toast('error', errorMessage(e)))
                }
              >
                <Upload size={14} />
              </button>
              <button
                className="btn-icon small ghost danger"
                title="削除"
                disabled={!saved}
                onClick={async () => {
                  const u = used(editing.id)
                  if (
                    !(await ask({
                      title: `「${editing.name}」を削除しますか？`,
                      message: u.length ? `「${u.join('、')}」で使っています` : '',
                      danger: true
                    }))
                  )
                    return
                  window.api.workflows
                    .removeRecipe(editing.id)
                    .then(() => {
                      setEditing(null)
                      setDirty(false)
                    })
                    .catch((e) => toast('error', errorMessage(e)))
                }}
              >
                <Trash2 size={14} />
              </button>
              <button
                className="btn small btn-primary"
                disabled={!dirty}
                onClick={() => void save()}
              >
                <Save size={13} /> 保存
              </button>
            </div>
            <div className="rc-body">
              <Form
                key={editing.id}
                r={editing}
                onChange={(r) => {
                  setEditing(r)
                  setDirty(true)
                }}
              />
              <aside className="rc-summary">
                <div className="rc-summary-card">
                  <h5>
                    <ListChecks size={14} /> このレシピで行うこと
                  </h5>
                  <ol>
                    {recipeSteps(editing).map((x, i) => (
                      <li key={i}>{x}</li>
                    ))}
                  </ol>
                </div>
                {used(editing.id).length > 0 && (
                  <div className="rc-summary-card">
                    <h5>
                      <WorkflowIcon size={14} /> 使っているワークフロー
                    </h5>
                    <ul>
                      {used(editing.id).map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </aside>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
