import { useEffect, useMemo, useRef, useState } from 'react'
import { collection, doc, Timestamp, writeBatch } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { toast } from 'sonner'
import * as XLSX from 'xlsx'
import { X, Search, Save, CheckCircle2 } from 'lucide-react'

/**
 * Modo Inventário — contagem em massa, por prateleira, em várias etapas.
 *
 * - Cada produto salvo recebe `ultimo_inventario: 'YYYY-MM-DD'` no banco.
 *   Assim o sistema sabe o que já foi contado, mesmo em outro aparelho ou outro dia.
 * - O que é digitado e ainda não salvo fica como rascunho no aparelho.
 * - "Zerar os não contados" zera só produtos sem contagem desde o início do inventário.
 * - Antes de gravar, baixa backup em Excel e registra cada ajuste no histórico.
 */

interface Props {
  produtos: any[]
  onClose: () => void
  onSaved: () => void
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const fmtBR = (s: string) => s ? s.split('-').reverse().join('/') : ''
const LS_INICIO = 'inventario_inicio'
const LS_RASCUNHO = 'inventario_rascunho'
const lsGet = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* ignora */ } }

export function InventarioModal({ produtos, onClose, onSaved }: Props) {
  const hoje = ymd(new Date())
  const [inicio, setInicio] = useState<string>(() => lsGet(LS_INICIO) || hoje)
  const [contagem, setContagem] = useState<Record<string, string>>(() => {
    try { return JSON.parse(lsGet(LS_RASCUNHO) || '{}') || {} } catch { return {} }
  })
  const [busca, setBusca] = useState('')
  const [categoria, setCategoria] = useState('')
  const [soNaoContados, setSoNaoContados] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const inputs = useRef<Record<string, HTMLInputElement | null>>({})

  useEffect(() => { lsSet(LS_INICIO, inicio) }, [inicio])
  useEffect(() => { lsSet(LS_RASCUNHO, JSON.stringify(contagem)) }, [contagem])

  const ordenados = useMemo(() => [...produtos].sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''))), [produtos])
  const categorias = useMemo(() => Array.from(new Set(produtos.map(p => String(p.categoria || '').trim()).filter(Boolean))).sort(), [produtos])

  const jaContado = (p: any) => typeof p.ultimo_inventario === 'string' && p.ultimo_inventario >= inicio
  const digitado = (p: any) => (contagem[p.id] ?? '') !== ''
  const contado = (p: any) => digitado(p) || jaContado(p)

  const visiveis = ordenados.filter(p => {
    if (categoria && String(p.categoria || '').trim() !== categoria) return false
    if (busca) {
      const b = busca.toLowerCase()
      if (!String(p.nome || '').toLowerCase().includes(b) && !String(p.categoria || '').toLowerCase().includes(b)) return false
    }
    if (soNaoContados && contado(p)) return false
    return true
  })

  const totalContados = ordenados.filter(contado).length
  const naoContados = ordenados.filter(p => !contado(p))
  const pendentesSalvar = ordenados.filter(digitado)

  const proximo = (id: string) => {
    const idx = visiveis.findIndex(p => p.id === id)
    const next = visiveis[idx + 1]
    if (next) { inputs.current[next.id]?.focus(); inputs.current[next.id]?.select() }
  }

  const gravar = async (itens: { p: any; depois: number; obs: string }[]) => {
    const rows = ordenados.map(p => ({
      'Nome': p.nome, 'Categoria': p.categoria || '',
      'Estoque anterior': Number(p.estoque) || 0,
      'Novo': itens.find(i => i.p.id === p.id)?.depois ?? '',
    }))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Inventario')
    XLSX.writeFile(wb, `inventario_backup_${hoje}_${Date.now() % 100000}.xlsx`)

    for (let i = 0; i < itens.length; i += 200) {
      const batch = writeBatch(db)
      itens.slice(i, i + 200).forEach(({ p, depois, obs }) => {
        const antes = Number(p.estoque) || 0
        batch.update(doc(db, 'produtos', p.id), { estoque: depois, ultimo_inventario: hoje, updated_at: Timestamp.now() })
        if (antes !== depois) {
          batch.set(doc(collection(db, 'movimentos_estoque')), {
            produto_id: p.id, produto_nome: p.nome, tipo: 'ajuste', quantidade: depois,
            estoque_antes: antes, estoque_depois: depois,
            observacao: `${obs}: ${antes} → ${depois}`,
            created_at: Timestamp.now(),
          })
        }
      })
      await batch.commit()
    }
  }

  const salvarContagem = async () => {
    if (pendentesSalvar.length === 0) { toast.info('Nada digitado para salvar.'); return }
    if (!window.confirm(`Salvar a contagem de ${pendentesSalvar.length} produto(s)?\n\nUma planilha de backup será baixada antes.`)) return
    setSalvando(true)
    try {
      await gravar(pendentesSalvar.map(p => ({ p, depois: Math.max(0, Math.round(Number(contagem[p.id]) || 0)), obs: `Inventário ${fmtBR(hoje)}` })))
      setContagem({})
      toast.success(`Contagem salva: ${pendentesSalvar.length} produto(s). Pode seguir para a próxima prateleira.`)
      onSaved()
    } catch (e) {
      console.error(e)
      toast.error('Erro ao salvar. Parte pode ter sido salva; atualize e confira.')
      onSaved()
    } finally { setSalvando(false) }
  }

  const zerarNaoContados = async () => {
    if (pendentesSalvar.length > 0) { toast.error('Salve a contagem digitada antes de zerar os não contados.'); return }
    if (naoContados.length === 0) { toast.info('Todos os produtos já foram contados.'); return }
    const resp = window.prompt(
      `FINALIZAR INVENTÁRIO\n\n${naoContados.length} produto(s) não foram contados desde ${fmtBR(inicio)} e vão ficar com estoque 0.\n\n` +
      `Uma planilha de backup será baixada antes.\n\nPara confirmar, digite ZERAR:`)
    if ((resp || '').trim().toUpperCase() !== 'ZERAR') { toast.info('Cancelado. Nada foi alterado.'); return }
    setSalvando(true)
    try {
      await gravar(naoContados.map(p => ({ p, depois: 0, obs: `Inventário ${fmtBR(hoje)} (não encontrado)` })))
      toast.success(`Inventário finalizado: ${naoContados.length} produto(s) não contados ficaram com 0.`)
      onSaved()
    } catch (e) {
      console.error(e)
      toast.error('Erro ao zerar. Parte pode ter sido gravada; atualize e confira.')
      onSaved()
    } finally { setSalvando(false) }
  }

  const novoInventario = () => {
    if (!window.confirm('Começar um NOVO inventário a partir de hoje?\n\nTodos os produtos voltam a aparecer como "não contados". O estoque não é alterado.')) return
    setInicio(hoje); setContagem({})
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[95vh] flex flex-col">
        <div className="px-5 py-4 border-b border-gray-100 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Modo Inventário</h2>
            <p className="text-xs text-gray-500">
              Inventário iniciado em <b>{fmtBR(inicio)}</b> · <b>{totalContados}</b> de {ordenados.length} contados
              {' · '}<button onClick={novoInventario} className="underline text-[#6F2738]">começar novo</button>
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100"><X className="w-5 h-5 text-gray-500" /></button>
        </div>

        <div className="px-5 py-3 border-b border-gray-100 space-y-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar produto (ex: marca da prateleira)..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-[#6F2738]" />
            </div>
            {categorias.length > 0 && (
              <select value={categoria} onChange={e => setCategoria(e.target.value)}
                className="px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white focus:outline-none focus:border-[#6F2738]">
                <option value="">Todas as categorias</option>
                {categorias.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            )}
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-600"><input type="checkbox" checked={soNaoContados} onChange={e => setSoNaoContados(e.target.checked)} /> Mostrar só os não contados</label>
        </div>

        <div className="flex-1 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-gray-50 text-xs text-gray-400 uppercase">
              <tr><th className="px-4 py-2 text-left">Produto</th><th className="px-3 py-2 text-center">Atual</th><th className="px-3 py-2 text-center w-28">Contado</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {visiveis.map(p => {
                const v = contagem[p.id] ?? ''
                const atual = Number(p.estoque) || 0
                const ok = jaContado(p)
                return (
                  <tr key={p.id} className={v !== '' ? 'bg-amber-50/60' : ok ? 'bg-green-50/60' : ''}>
                    <td className="px-4 py-2">
                      <p className="text-gray-800">{p.nome}</p>
                      <p className="text-xs text-gray-400">
                        {p.categoria}
                        {ok && <span className="text-green-700 ml-1 inline-flex items-center gap-0.5"><CheckCircle2 className="w-3 h-3" /> contado em {fmtBR(p.ultimo_inventario)}</span>}
                      </p>
                    </td>
                    <td className={`px-3 py-2 text-center ${atual < 0 ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>{atual}</td>
                    <td className="px-3 py-2 text-center">
                      <input ref={el => { inputs.current[p.id] = el }} type="number" inputMode="numeric" min={0} value={v}
                        placeholder={ok ? String(atual) : ''}
                        onChange={e => setContagem(c => ({ ...c, [p.id]: e.target.value }))}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); proximo(p.id) } }}
                        className={`w-20 px-2 py-1.5 rounded-lg border text-center focus:outline-none focus:border-[#6F2738] ${v !== '' ? 'border-amber-400 bg-white' : 'border-gray-200'}`} />
                    </td>
                  </tr>
                )
              })}
              {visiveis.length === 0 && <tr><td colSpan={3} className="px-4 py-10 text-center text-gray-400">Nenhum produto.</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="px-5 py-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-gray-600"><b>{pendentesSalvar.length}</b> digitado(s) para salvar · <b>{naoContados.length}</b> não contado(s)</p>
          <div className="flex flex-wrap gap-2">
            <button onClick={zerarNaoContados} disabled={salvando} className="px-3 py-2 rounded-xl border border-red-200 text-red-600 text-sm hover:bg-red-50 disabled:opacity-50" title="Use no final, depois de contar todas as prateleiras">
              Finalizar: zerar não contados
            </button>
            <button onClick={salvarContagem} disabled={salvando || pendentesSalvar.length === 0} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[#6F2738] text-white text-sm font-medium hover:opacity-90 disabled:opacity-50">
              <Save className="w-4 h-4" /> {salvando ? 'Salvando...' : 'Salvar esta prateleira'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
