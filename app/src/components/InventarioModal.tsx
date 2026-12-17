import { useMemo, useRef, useState } from 'react'
import { collection, doc, Timestamp, writeBatch } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { toast } from 'sonner'
import * as XLSX from 'xlsx'
import { X, Search, Save } from 'lucide-react'

/**
 * Modo Inventário: digitar a contagem de todos os produtos e salvar de uma vez.
 * - Só grava produtos cuja quantidade mudou.
 * - Opção: produtos não contados (em branco) viram 0.
 * - Baixa um backup do estoque anterior antes de salvar e registra cada
 *   alteração no histórico (movimentos_estoque).
 */

interface Props {
  produtos: any[]
  onClose: () => void
  onSaved: () => void
}

const ymdHoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export function InventarioModal({ produtos, onClose, onSaved }: Props) {
  const [contagem, setContagem] = useState<Record<string, string>>({})
  const [busca, setBusca] = useState('')
  const [soNaoContados, setSoNaoContados] = useState(false)
  const [naoContadosZero, setNaoContadosZero] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const inputs = useRef<Record<string, HTMLInputElement | null>>({})

  const ordenados = useMemo(() => [...produtos].sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''))), [produtos])
  const visiveis = ordenados.filter(p => {
    if (busca && !String(p.nome || '').toLowerCase().includes(busca.toLowerCase()) && !String(p.categoria || '').toLowerCase().includes(busca.toLowerCase())) return false
    if (soNaoContados && (contagem[p.id] ?? '') !== '') return false
    return true
  })

  const contados = Object.values(contagem).filter(v => v !== '').length

  const alteracoes = useMemo(() => ordenados.flatMap(p => {
    const antes = Number(p.estoque) || 0
    const v = contagem[p.id]
    let depois: number | null = null
    if (v !== undefined && v !== '') depois = Math.max(0, Math.round(Number(v) || 0))
    else if (naoContadosZero) depois = 0
    return depois !== null && depois !== antes ? [{ p, antes, depois }] : []
  }), [ordenados, contagem, naoContadosZero])

  const proximo = (id: string) => {
    const idx = visiveis.findIndex(p => p.id === id)
    const next = visiveis[idx + 1]
    if (next) { inputs.current[next.id]?.focus(); inputs.current[next.id]?.select() }
  }

  const salvar = async () => {
    if (alteracoes.length === 0) { toast.info('Nenhuma quantidade diferente do estoque atual.'); return }
    if (!window.confirm(`Salvar a contagem? ${alteracoes.length} produto(s) vão mudar de quantidade.\n\nUma planilha de backup do estoque atual será baixada antes.`)) return
    setSalvando(true)
    try {
      const rows = ordenados.map(p => ({
        'Nome': p.nome, 'Categoria': p.categoria || '',
        'Estoque anterior': Number(p.estoque) || 0,
        'Contado': contagem[p.id] ?? '',
      }))
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Inventario')
      XLSX.writeFile(wb, `inventario_${ymdHoje()}.xlsx`)

      for (let i = 0; i < alteracoes.length; i += 200) {
        const batch = writeBatch(db)
        alteracoes.slice(i, i + 200).forEach(({ p, antes, depois }) => {
          batch.update(doc(db, 'produtos', p.id), { estoque: depois, updated_at: Timestamp.now() })
          batch.set(doc(collection(db, 'movimentos_estoque')), {
            produto_id: p.id, produto_nome: p.nome, tipo: 'ajuste', quantidade: depois,
            estoque_antes: antes, estoque_depois: depois,
            observacao: `Inventário ${ymdHoje()}: ${antes} → ${depois}`,
            created_at: Timestamp.now(),
          })
        })
        await batch.commit()
      }
      toast.success(`Inventário salvo: ${alteracoes.length} produto(s) atualizados.`)
      onSaved()
      onClose()
    } catch (e) {
      console.error(e)
      toast.error('Erro ao salvar. Parte pode ter sido salva; atualize a página e confira.')
      onSaved()
    } finally { setSalvando(false) }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[95vh] flex flex-col">
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Modo Inventário</h2>
            <p className="text-xs text-gray-500">Digite a quantidade contada e aperte Enter para ir ao próximo. {contados} de {ordenados.length} contados.</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100"><X className="w-5 h-5 text-gray-500" /></button>
        </div>

        <div className="px-5 py-3 border-b border-gray-100 space-y-2">
          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input autoFocus value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar produto ou categoria..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-[#6F2738]" />
          </div>
          <div className="flex flex-wrap gap-4 text-sm text-gray-600">
            <label className="flex items-center gap-2"><input type="checkbox" checked={soNaoContados} onChange={e => setSoNaoContados(e.target.checked)} /> Mostrar só os não contados</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={naoContadosZero} onChange={e => setNaoContadosZero(e.target.checked)} /> Produtos não contados ficam com 0</label>
          </div>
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
                const mudou = v !== '' && Math.round(Number(v)) !== atual
                return (
                  <tr key={p.id} className={v !== '' ? 'bg-green-50/50' : ''}>
                    <td className="px-4 py-2"><p className="text-gray-800">{p.nome}</p>{p.categoria && <p className="text-xs text-gray-400">{p.categoria}</p>}</td>
                    <td className={`px-3 py-2 text-center ${atual < 0 ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>{atual}</td>
                    <td className="px-3 py-2 text-center">
                      <input ref={el => { inputs.current[p.id] = el }} type="number" inputMode="numeric" min={0} value={v}
                        onChange={e => setContagem(c => ({ ...c, [p.id]: e.target.value }))}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); proximo(p.id) } }}
                        className={`w-20 px-2 py-1.5 rounded-lg border text-center focus:outline-none focus:border-[#6F2738] ${mudou ? 'border-amber-400 bg-amber-50' : 'border-gray-200'}`} />
                    </td>
                  </tr>
                )
              })}
              {visiveis.length === 0 && <tr><td colSpan={3} className="px-4 py-10 text-center text-gray-400">Nenhum produto.</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="px-5 py-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-gray-600"><b>{alteracoes.length}</b> produto(s) vão mudar de quantidade</p>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-4 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50">Cancelar</button>
            <button onClick={salvar} disabled={salvando || alteracoes.length === 0} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[#6F2738] text-white text-sm font-medium hover:opacity-90 disabled:opacity-50">
              <Save className="w-4 h-4" /> {salvando ? 'Salvando...' : 'Salvar contagem'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
