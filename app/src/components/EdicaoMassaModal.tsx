import { useMemo, useState } from 'react'
import { doc, Timestamp, writeBatch } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { toast } from 'sonner'
import * as XLSX from 'xlsx'
import { X, Search, Save } from 'lucide-react'

/**
 * Edição em massa de produtos: nome, categoria, custo, venda, estoque mínimo e comissão.
 * - Edita direto na tabela ou aplica uma ação aos produtos selecionados.
 * - Nada é gravado até clicar em Salvar; só os campos alterados são gravados.
 * - Baixa backup em Excel antes de salvar.
 * Estoque NÃO é editado aqui (use o Modo Inventário).
 */

type Campo = 'nome' | 'categoria' | 'preco_custo' | 'preco' | 'estoque_minimo' | 'comissao_percentual'
type Linha = Record<Campo, string>

const CAMPOS: { k: Campo; label: string; num: boolean; w: string }[] = [
  { k: 'nome', label: 'Nome', num: false, w: 'min-w-[220px]' },
  { k: 'categoria', label: 'Categoria', num: false, w: 'w-32' },
  { k: 'preco_custo', label: 'Custo $', num: true, w: 'w-24' },
  { k: 'preco', label: 'Venda $', num: true, w: 'w-24' },
  { k: 'estoque_minimo', label: 'Mínimo', num: true, w: 'w-20' },
  { k: 'comissao_percentual', label: 'Comissão %', num: true, w: 'w-20' },
]

const norm = (s: string) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const original = (p: any): Linha => ({
  nome: String(p.nome || ''),
  categoria: String(p.categoria || ''),
  preco_custo: String(Number(p.preco_custo) || 0),
  preco: String(Number(p.preco ?? p.preco_venda) || 0),
  estoque_minimo: String(Number(p.estoque_minimo) || 0),
  comissao_percentual: String(Number(p.comissao_percentual) || 0),
})
const igual = (a: string, b: string, num: boolean) => num ? Math.abs((parseFloat(a) || 0) - (parseFloat(b) || 0)) < 0.0001 : a.trim() === b.trim()
const r2 = (n: number) => Math.round(n * 100) / 100

interface Props { produtos: any[]; onClose: () => void; onSaved: () => void }

export function EdicaoMassaModal({ produtos, onClose, onSaved }: Props) {
  const ordenados = useMemo(() => [...produtos].sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''))), [produtos])
  const orig = useMemo(() => { const m: Record<string, Linha> = {}; ordenados.forEach(p => { m[p.id] = original(p) }); return m }, [ordenados])
  const [edit, setEdit] = useState<Record<string, Partial<Linha>>>({})
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [busca, setBusca] = useState('')
  const [categoria, setCategoria] = useState('')
  const [acaoCampo, setAcaoCampo] = useState<Campo>('categoria')
  const [acaoOp, setAcaoOp] = useState<'definir' | 'aumentar' | 'diminuir'>('definir')
  const [acaoValor, setAcaoValor] = useState('')
  const [salvando, setSalvando] = useState(false)

  const valor = (id: string, k: Campo) => edit[id]?.[k] ?? orig[id][k]
  const setValor = (id: string, k: Campo, v: string) => setEdit(e => ({ ...e, [id]: { ...e[id], [k]: v } }))

  const categorias = useMemo(() => Array.from(new Set(produtos.map(p => String(p.categoria || '').trim()).filter(Boolean))).sort(), [produtos])
  const visiveis = ordenados.filter(p => {
    if (categoria && String(p.categoria || '').trim() !== categoria) return false
    if (busca) { const ws = norm(busca).split(/\s+/).filter(Boolean); const n = norm(p.nome); if (!ws.every(w => n.includes(w))) return false }
    return true
  })

  const alterados = useMemo(() => ordenados.flatMap(p => {
    const campos = CAMPOS.filter(c => edit[p.id]?.[c.k] !== undefined && !igual(edit[p.id]![c.k]!, orig[p.id][c.k], c.num))
    return campos.length ? [{ p, campos }] : []
  }), [ordenados, edit, orig])

  const todosVisiveisSel = visiveis.length > 0 && visiveis.every(p => sel.has(p.id))
  const toggleTodos = () => setSel(s => { const n = new Set(s); if (todosVisiveisSel) visiveis.forEach(p => n.delete(p.id)); else visiveis.forEach(p => n.add(p.id)); return n })
  const toggle = (id: string) => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })

  const campoInfo = CAMPOS.find(c => c.k === acaoCampo)!
  const aplicar = () => {
    if (sel.size === 0) { toast.error('Selecione os produtos primeiro.'); return }
    if (acaoValor.trim() === '' && !(acaoOp === 'definir' && !campoInfo.num)) { toast.error('Digite o valor.'); return }
    const v = parseFloat(acaoValor.replace(',', '.'))
    if (campoInfo.num && isNaN(v)) { toast.error('Valor inválido.'); return }
    setEdit(e => {
      const n = { ...e }
      sel.forEach(id => {
        if (!orig[id]) return
        const atual = parseFloat(valor(id, acaoCampo)) || 0
        let novo: string
        if (!campoInfo.num) novo = acaoValor
        else if (acaoOp === 'definir') novo = String(v)
        else {
          const fator = acaoOp === 'aumentar' ? 1 + v / 100 : 1 - v / 100
          const res = atual * fator
          novo = String(acaoCampo === 'estoque_minimo' ? Math.max(0, Math.round(res)) : r2(Math.max(0, res)))
        }
        n[id] = { ...n[id], [acaoCampo]: novo }
      })
      return n
    })
    toast.success(`Aplicado em ${sel.size} produto(s). Revise e clique em Salvar.`)
  }

  const salvar = async () => {
    if (alterados.length === 0) { toast.info('Nenhuma alteração.'); return }
    const semNome = alterados.find(a => !String(valor(a.p.id, 'nome')).trim())
    if (semNome) { toast.error('Há produto com nome vazio.'); return }
    if (!window.confirm(`Salvar alterações em ${alterados.length} produto(s)?\n\nUma planilha de backup será baixada antes.`)) return
    setSalvando(true)
    try {
      const rows = alterados.map(({ p }) => {
        const o = orig[p.id]
        return { 'Produto (antes)': o.nome, 'Categoria (antes)': o.categoria, 'Custo (antes)': +o.preco_custo, 'Venda (antes)': +o.preco, 'Mínimo (antes)': +o.estoque_minimo, 'Comissão % (antes)': +o.comissao_percentual,
          'Produto (novo)': valor(p.id, 'nome'), 'Categoria (nova)': valor(p.id, 'categoria'), 'Custo (novo)': +valor(p.id, 'preco_custo'), 'Venda (nova)': +valor(p.id, 'preco'), 'Mínimo (novo)': +valor(p.id, 'estoque_minimo'), 'Comissão % (nova)': +valor(p.id, 'comissao_percentual') }
      })
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Edicao')
      XLSX.writeFile(wb, `backup_edicao_massa_${new Date().toISOString().slice(0, 10)}_${Date.now() % 100000}.xlsx`)

      for (let i = 0; i < alterados.length; i += 400) {
        const batch = writeBatch(db)
        alterados.slice(i, i + 400).forEach(({ p, campos }) => {
          const upd: any = { updated_at: Timestamp.now() }
          campos.forEach(c => {
            const v = valor(p.id, c.k)
            if (c.k === 'nome' || c.k === 'categoria') upd[c.k] = v.trim()
            else if (c.k === 'estoque_minimo') upd.estoque_minimo = Math.max(0, Math.round(parseFloat(v) || 0))
            else if (c.k === 'preco') { upd.preco = r2(parseFloat(v) || 0); upd.preco_venda = upd.preco }
            else upd[c.k] = r2(parseFloat(v) || 0)
          })
          if (campos.some(c => c.k === 'preco' || c.k === 'preco_custo')) {
            const custo = parseFloat(valor(p.id, 'preco_custo')) || 0
            const venda = parseFloat(valor(p.id, 'preco')) || 0
            upd.margem_lucro = custo > 0 ? r2(((venda - custo) / custo) * 100) : 0
          }
          batch.update(doc(db, 'produtos', p.id), upd)
        })
        await batch.commit()
      }
      toast.success(`${alterados.length} produto(s) atualizados.`)
      onSaved(); onClose()
    } catch (e) { console.error(e); toast.error('Erro ao salvar. Atualize a página e confira.') }
    finally { setSalvando(false) }
  }

  const fechar = () => { if (alterados.length && !window.confirm('Sair sem salvar as alterações?')) return; onClose() }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-6xl max-h-[95vh] flex flex-col">
        <div className="px-5 py-4 border-b border-gray-100 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Editar em massa</h2>
            <p className="text-xs text-gray-500">Edite na tabela ou selecione produtos e aplique uma ação. Nada é gravado até clicar em Salvar.</p>
          </div>
          <button onClick={fechar} className="p-2 rounded-lg hover:bg-gray-100"><X className="w-5 h-5 text-gray-500" /></button>
        </div>

        <div className="px-5 py-3 border-b border-gray-100 space-y-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar produto (várias palavras)..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-[#6F2738]" />
            </div>
            <select value={categoria} onChange={e => setCategoria(e.target.value)} className="px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white">
              <option value="">Todas as categorias</option>
              {categorias.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2 bg-amber-50 rounded-xl px-3 py-2 text-sm">
            <span className="font-semibold text-gray-700">{sel.size} selecionado(s):</span>
            <select value={acaoCampo} onChange={e => { const k = e.target.value as Campo; setAcaoCampo(k); if (!CAMPOS.find(c => c.k === k)!.num) setAcaoOp('definir') }} className="px-2 py-1.5 rounded-lg border border-gray-200 bg-white text-sm">
              {CAMPOS.filter(c => c.k !== 'nome').map(c => <option key={c.k} value={c.k}>{c.label}</option>)}
            </select>
            <select value={acaoOp} onChange={e => setAcaoOp(e.target.value as any)} className="px-2 py-1.5 rounded-lg border border-gray-200 bg-white text-sm">
              <option value="definir">definir como</option>
              {campoInfo.num && <option value="aumentar">aumentar %</option>}
              {campoInfo.num && <option value="diminuir">diminuir %</option>}
            </select>
            {!campoInfo.num ? (
              <input list="cats-massa" value={acaoValor} onChange={e => setAcaoValor(e.target.value)} placeholder="Nova categoria" className="px-2 py-1.5 rounded-lg border border-gray-200 bg-white text-sm w-40" />
            ) : (
              <input type="number" value={acaoValor} onChange={e => setAcaoValor(e.target.value)} placeholder={acaoOp === 'definir' ? 'valor' : '%'} className="px-2 py-1.5 rounded-lg border border-gray-200 bg-white text-sm w-24" />
            )}
            <datalist id="cats-massa">{categorias.map(c => <option key={c} value={c} />)}</datalist>
            <button onClick={aplicar} className="px-3 py-1.5 rounded-lg bg-[#6F2738] text-white text-sm font-medium hover:opacity-90">Aplicar</button>
            {sel.size > 0 && <button onClick={() => setSel(new Set())} className="text-xs text-gray-500 underline">limpar seleção</button>}
          </div>
        </div>

        <div className="flex-1 overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-gray-50 text-xs text-gray-400 uppercase z-10">
              <tr>
                <th className="px-3 py-2 w-8"><input type="checkbox" checked={todosVisiveisSel} onChange={toggleTodos} title="Selecionar todos os visíveis" /></th>
                {CAMPOS.map(c => <th key={c.k} className="px-2 py-2 text-left">{c.label}</th>)}
                <th className="px-2 py-2 text-right">Margem</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {visiveis.map(p => {
                const custo = parseFloat(valor(p.id, 'preco_custo')) || 0
                const venda = parseFloat(valor(p.id, 'preco')) || 0
                return (
                  <tr key={p.id} className={sel.has(p.id) ? 'bg-amber-50/50' : ''}>
                    <td className="px-3 py-1.5"><input type="checkbox" checked={sel.has(p.id)} onChange={() => toggle(p.id)} /></td>
                    {CAMPOS.map(c => {
                      const v = valor(p.id, c.k)
                      const mudou = !igual(v, orig[p.id][c.k], c.num)
                      return (
                        <td key={c.k} className="px-2 py-1.5">
                          <input value={v} type={c.num ? 'number' : 'text'} step="any" list={c.k === 'categoria' ? 'cats-massa' : undefined}
                            onChange={e => setValor(p.id, c.k, e.target.value)}
                            title={mudou ? `Antes: ${orig[p.id][c.k]}` : undefined}
                            className={`${c.w} w-full px-2 py-1 rounded-md border text-sm focus:outline-none focus:border-[#6F2738] ${mudou ? 'border-amber-400 bg-amber-50' : 'border-gray-200'}`} />
                        </td>
                      )
                    })}
                    <td className="px-2 py-1.5 text-right text-xs text-gray-500">{custo > 0 ? `${(((venda - custo) / custo) * 100).toFixed(0)}%` : '—'}</td>
                  </tr>
                )
              })}
              {visiveis.length === 0 && <tr><td colSpan={8} className="px-4 py-10 text-center text-gray-400">Nenhum produto.</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="px-5 py-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-gray-600"><b>{alterados.length}</b> produto(s) alterado(s) · {visiveis.length} na lista</p>
          <div className="flex gap-2">
            {alterados.length > 0 && <button onClick={() => setEdit({})} className="px-3 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50">Desfazer tudo</button>}
            <button onClick={fechar} className="px-4 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50">Cancelar</button>
            <button onClick={salvar} disabled={salvando || alterados.length === 0} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[#6F2738] text-white text-sm font-medium hover:opacity-90 disabled:opacity-50">
              <Save className="w-4 h-4" /> {salvando ? 'Salvando...' : 'Salvar alterações'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
