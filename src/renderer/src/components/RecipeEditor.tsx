/**
 * レシピ (開発環境の作り方) の一覧と編集。
 * 言語・ひな形・ライブラリ・ファイル・git・devcontainer をまとめて保存し、
 * ワークフローの「レシピで作る」手順から使う
 */
import { useState } from 'react'
import {
  ChefHat,
  Container,
  Download,
  FilePlus,
  GitBranch,
  LayoutTemplate,
  Plus,
  Save,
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

function Form({ r, onChange }: { r: Recipe; onChange: (r: Recipe) => void }): React.JSX.Element {
  const set = (patch: Partial<Recipe>): void => onChange({ ...r, ...patch })
  return (
    <div className="rc-form">
      <div className="wf-field">
        <label>名前</label>
        <input
          className="input small"
          value={r.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </div>
      <div className="wf-field">
        <label>説明</label>
        <input
          className="input small"
          value={r.description}
          onChange={(e) => set({ description: e.target.value })}
        />
      </div>
      <div className="wf-field">
        <label>土台</label>
        <div className="seg">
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
      </div>
      {r.base === 'python' && (
        <div className="rc-grid">
          <div className="wf-field">
            <label>Python のバージョン</label>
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
          </div>
          <div className="wf-field">
            <label>形</label>
            <div className="seg">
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
          </div>
        </div>
      )}
      {r.base === 'app' && (
        <div className="rc-grid">
          <div className="wf-field">
            <label>ひな形</label>
            <select
              className="select"
              value={r.template}
              onChange={(e) => set({ template: e.target.value as AppTemplate })}
            >
              {APP_TEMPLATES.map((t) => (
                <option key={t.id} value={t.id} title={t.description}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div className="wf-field">
            <label>パッケージマネージャー</label>
            <div className="seg">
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
          </div>
        </div>
      )}
      {r.base !== 'empty' && (
        <div className="rc-grid">
          <div className="wf-field">
            <label>最初に入れるライブラリ</label>
            <input
              className="input small"
              defaultValue={r.packages.join(' ')}
              placeholder={r.base === 'python' ? 'pandas requests' : 'zod dayjs'}
              onBlur={(e) => set({ packages: splitList(e.target.value) })}
            />
          </div>
          <div className="wf-field">
            <label>開発用のライブラリ</label>
            <input
              className="input small"
              defaultValue={r.devPackages.join(' ')}
              placeholder={r.base === 'python' ? 'ruff pytest' : 'vitest prettier'}
              onBlur={(e) => set({ devPackages: splitList(e.target.value) })}
            />
          </div>
        </div>
      )}

      <div className="wf-field">
        <label>
          <FilePlus size={12} /> 追加するファイル（{'{{name}}'} でプロジェクト名）
        </label>
        {r.files.map((f, i) => (
          <div key={i} className="rc-file">
            <div className="wf-path">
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
                className="btn-icon small ghost"
                title="このファイルを外す"
                onClick={() => set({ files: r.files.filter((_, j) => j !== i) })}
              >
                <X size={13} />
              </button>
            </div>
            <textarea
              className="input small wf-code"
              rows={3}
              value={f.content}
              onChange={(e) =>
                set({
                  files: r.files.map((x, j) => (j === i ? { ...x, content: e.target.value } : x))
                })
              }
            />
          </div>
        ))}
        <button
          className="btn small"
          onClick={() => set({ files: [...r.files, { path: '', content: '' }] })}
        >
          <Plus size={12} /> ファイル
        </button>
      </div>

      <div className="wf-field">
        <label>
          <GitBranch size={12} /> git
        </label>
        <label className="wf-check">
          <input
            type="checkbox"
            checked={r.git.init}
            onChange={(e) => set({ git: { ...r.git, init: e.target.checked } })}
          />
          git init（.gitignore も作る）
        </label>
        {r.git.init && (
          <>
            <label className="wf-check">
              <input
                type="checkbox"
                checked={r.git.firstCommit}
                onChange={(e) => set({ git: { ...r.git, firstCommit: e.target.checked } })}
              />
              最初のコミットを作る
            </label>
            <input
              className="input small"
              value={r.git.remoteUrl}
              placeholder="リモート URL（任意・例: git@github.com:me/{{name}}.git）"
              onChange={(e) => set({ git: { ...r.git, remoteUrl: e.target.value } })}
            />
            <div className="muted small">
              レシピは登録までで、push はしません。push
              はワークフローの手順（承認のあと）で行います。
            </div>
          </>
        )}
      </div>

      <label className="wf-check">
        <input
          type="checkbox"
          checked={r.devcontainer}
          onChange={(e) => set({ devcontainer: e.target.checked })}
        />
        <Container size={12} /> .devcontainer/devcontainer.json を作る（Docker で環境を揃える）
      </label>

      <div className="wf-field">
        <label>最後に実行するコマンド（1 行に 1 つ）</label>
        <textarea
          className="input small wf-code"
          rows={3}
          defaultValue={r.commands.join('\n')}
          placeholder="例: npx prettier --write ."
          onBlur={(e) => set({ commands: e.target.value.split('\n').filter((x) => x.trim()) })}
        />
      </div>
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

  return (
    <div className="rc-page">
      <div className="card rc-list">
        <div className="card-title row">
          <span>
            <ChefHat size={13} /> レシピ
          </span>
          <span className="spacer" />
          <button
            className="btn-icon small ghost"
            title="読み込む"
            onClick={async () => {
              try {
                const r = await window.api.workflows.importRecipe()
                if (r) {
                  toast('success', `「${r.name}」を読み込みました`)
                  open(r)
                }
              } catch (e) {
                toast('error', errorMessage(e))
              }
            }}
          >
            <Download size={13} />
          </button>
          <button
            className={`btn-icon small ghost ${showTemplates ? 'on' : ''}`}
            title="テンプレートから"
            onClick={() => setShowTemplates((v) => !v)}
          >
            <LayoutTemplate size={13} />
          </button>
          <button
            className="btn-icon small ghost"
            title="新しいレシピ"
            onClick={() => open(blankRecipe())}
          >
            <Plus size={13} />
          </button>
        </div>
        {showTemplates && (
          <div className="rc-templates">
            {RECIPE_TEMPLATES.map((t) => (
              <button
                key={t.label}
                className="btn small"
                onClick={() => {
                  setShowTemplates(false)
                  void open(t.make(), true)
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
        {!recipes.length && !showTemplates && (
          <div className="empty small">
            開発環境の作り方（言語・ひな形・ライブラリ・git）を保存しておくと、ワークフローから同じ環境を何度でも作れます
          </div>
        )}
        {recipes.map((r) => (
          <button
            key={r.id}
            className={`rc-item ${editing?.id === r.id ? 'on' : ''}`}
            onClick={() => open(r)}
          >
            <b>{r.name}</b>
            <span className="muted small">
              {r.description ||
                (r.base === 'python'
                  ? `Python ${r.python}`
                  : r.base === 'app'
                    ? r.template
                    : '空のフォルダ')}
            </span>
          </button>
        ))}
      </div>

      <div className="card rc-detail">
        {!editing ? (
          <div className="empty">左からレシピを選ぶか、新しく作ってください</div>
        ) : (
          <>
            <div className="card-title row">
              <span>
                {editing.name || '名前なし'}
                {dirty && <span className="badge">未保存</span>}
              </span>
              <span className="spacer" />
              <button
                className="btn small"
                title="このレシピで環境を作る、手動実行のワークフローを作ります"
                onClick={async () => {
                  const r =
                    dirty || !recipes.some((x) => x.id === editing.id) ? await save() : editing
                  if (r) onUseInWorkflow(workflowFromRecipe(r))
                }}
              >
                <WorkflowIcon size={13} /> このレシピでワークフローを作る
              </button>
              <button
                className="btn small"
                disabled={!recipes.some((x) => x.id === editing.id)}
                onClick={() =>
                  window.api.workflows
                    .exportRecipe(editing.id)
                    .then((p) => p && toast('success', `書き出しました: ${p}`))
                    .catch((e) => toast('error', errorMessage(e)))
                }
              >
                <Upload size={13} /> 書き出す
              </button>
              <button
                className="btn-icon small ghost danger"
                title="削除"
                disabled={!recipes.some((x) => x.id === editing.id)}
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
                <Trash2 size={13} />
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
              <aside className="wf-recipe-preview">
                <div className="muted small">このレシピで行うこと</div>
                <ol>
                  {recipeSteps(editing).map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ol>
                {used(editing.id).length > 0 && (
                  <div className="muted small">使用: {used(editing.id).join('、')}</div>
                )}
              </aside>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
