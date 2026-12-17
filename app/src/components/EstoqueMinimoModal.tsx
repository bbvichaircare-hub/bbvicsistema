import { useEffect, useMemo, useState } from 'react'
import { collection, doc, getDocs, query, Timestamp, where, writeBatch } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { toast } from 'sonner'
import { X, Loader2, Search } from 'lucide-react'

/**
 * Estoque mínimo automático = média mensal de vendas dos últimos N meses
 * (cobertura de 1 mês), arredondada para cima.
 *
 * - Conta faturas emitidas no período, exceto canceladas e rascunhos.
 * - Kit vendido conta para os produtos que compõem o kit (qtd × qtd do item).
 * - Item sem produto_id é ligado ao produto pelo nome.
 * - Mostra prévia; só grava ao confirmar.
 */

interface Props {
  produtos: any[]
  onClose: () => void
  onSaved: () => void
}

const norm = (s: string) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ')

export function EstoqueMinimoModal({ produtos, onClose, onSaved }: Props) {
  const [meses, setMeses] = useState(3)
  const [loading, setLoading] = useState(true)
  const [vendidos, setVendidos] = useState<Record<string, number>>({})
  const [qtdFaturas, setQtdFaturas] = useState(0)
  const [semVendaZerar, setSemVendaZerar] = useState(false)
  const [busca, setBusca] = useState('')
  const [salvando, setSalvando] = useState(false)

  const prodById = useMemo(() => { const m: Record<string, any> = {}; produtos.forEach(p => { m[p.id] = p }); return m }, [produtos])
  const prodByNome = useMemo(() => { const m: Record<string, any> = {}; produtos.forEach(p => { const n = norm(p.nome); if (n && !m[n]) m[n] = p }); return m }, [produtos])

  useEffect(() => {
    let cancel = false
    ;(async () => {
      setLoading(true)
      try {
        const inicio = new Date(); inicio.setHours(0, 0, 0, 0); inicio.setMonth(inicio.getMonth() - meses)
        const snap = await getDocs(query(collection(db, 'invoices'), where('data_emissao', '>=', Timestamp.fromDate(inicio))))
        const soma: Record<string, number> = {}
        const add = (id: string, q: number) => { soma[id] = (soma[id] || 0) + q }
        let n = 0
        snap.docs.forEach(d => {
          const f: any = d.data()
          if (['cancelado', 'rascunho'].includes(f.status)) return
          n++
          ;(f.items || f.itens || []).forEach((i: any) => {
            const qtd = Number(i.quantidade) || 1
            const prod = (i.produto_id && prodById[i.produto_id]) || prodByNome[norm(i.produto_nome || i.descricao || i.nome || '')]
            if (!prod) return
            const comps = prod.eh_kit && Array.isArray(prod.kit_itens) ? prod.kit_itens.filter((k: any) => k?.produto_id) : []
            if (comps.length) comps.forEach((k: any) => add(k.produto_id, qtd * (Number(k.quantidade) || 1)))
            else add(prod.id, qtd)
          })
        })
        if (!cancel) { setVendidos(soma); setQtdFaturas(n) }
      } catch (e) {
        console.error(e)
        if (!cancel) toast.error('Erro ao ler as vendas. Se o limite diário do banco estourou, tente mais tarde.')
      } finally { if (!cancel) setLoading(false) }
    })()
    return () => { cancel = true }
  }, [meses, prodById, prodByNome])

  const linhas = useMemo(() => produtos
    .filter(p => !(p.eh_kit && Array.isArray(p.kit_itens) && p.kit_itens.some((k: any) => k?.produto_id)))
    .map(p => {
      const total = vendidos[p.id] || 0
      const media = total / meses
      const atual = Number(p.estoque_minimo) || 0
      const novo = total > 0 ? Math.ceil(media) : (semVendaZerar ? 0 : atual)
      return { p, total, media, atual, novo }
    })
    .sort((a, b) => b.total - a.total || String(a.p.nome).localeCompare(String(b.p.nome))), [produtos, vendidos, meses, semVendaZerar])

  const mudancas = linhas.filter(l => l.novo !== l.atual)
  const visiveis = busca ? linhas.filter(l => norm(l.p.nome).includes(norm(busca))) : linhas

  const aplicar = async () => {
    if (mudancas.length === 0) { toast.info('Nenhum estoque mínimo muda.'); return }
    if (!window.confirm(`Atualizar o estoque mínimo de ${mudancas.length} produto(s) com a média dos últimos ${meses} meses?`)) return
    setSalvando(true)
    try {
      for (let i = 0; i < mudancas.length; i += 400) {
        const batch = writeBatch(db)
        mudancas.slice(i, i + 400).forEach(l => batch.update(doc(db, 'produtos', l.p.id), {
          estoque_minimo: l.novo,
          estoque_minimo_auto: { meses, vendidos: l.total, calculado_em: Timestamp.now() },
          updated_at: Timestamp.now(),
        }))
        await batch.commit()
      }
      toast.success(`Estoque mínimo atualizado em ${mudancas.length} produto(s).`)
      onSaved(); onClose()
    } catch (e) { console.error(e); toast.error('Erro ao salvar. Atualize a página e confira.') }
    finally { setSalvando(false) }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[95vh] flex flex-col">
        <div className="px-5 py-4 border-b border-gray-100 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Estoque mínimo automático</h2>
            <p className="text-xs text-gray-500">Mínimo = média de vendas por mês (estoque para 1 mês). Kits contam para os itens que os compõem.</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100"><X className="w-5 h-5 text-gray-500" /></button>
        </div>

        <div className="px-5 py-3 border-b border-gray-100 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-gray-600">Média dos últimos</span>
            {[3, 6, 12].map(m => (
              <button key={m} onClick={() => setMeses(m)} className={`px-3 py-1 rounded-full border text-xs font-semibold ${meses === m ? 'bg-[#6F2738] text-white border-[#6F2738]' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>{m} meses</button>
            ))}
            <span className="text-xs text-gray-400 ml-auto">{loading ? 'lendo vendas...' : `${qtdFaturas} fatura(s) no período`}</span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar produto..." className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-[#6F2738]" />
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-600"><input type="checkbox" checked={semVendaZerar} onChange={e => setSemVendaZerar(e.target.checked)} /> Sem venda no período: mínimo 0</label>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-[#6F2738]" /></div>
          ) : (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-gray-50 text-xs text-gray-400 uppercase">
                <tr>
                  <th className="px-4 py-2 text-left">Produto</th>
                  <th className="px-3 py-2 text-center">Vendido ({meses}m)</th>
                  <th className="px-3 py-2 text-center">Média/mês</th>
                  <th className="px-3 py-2 text-center">Mínimo atual</th>
                  <th className="px-3 py-2 text-center">Novo mínimo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {visiveis.map(l => (
                  <tr key={l.p.id} className={l.novo !== l.atual ? 'bg-amber-50/60' : ''}>
                    <td className="px-4 py-2 text-gray-800">{l.p.nome}</td>
                    <td className="px-3 py-2 text-center">{l.total}</td>
                    <td className="px-3 py-2 text-center text-gray-500">{l.media.toFixed(1)}</td>
                    <td className="px-3 py-2 text-center text-gray-500">{l.atual}</td>
                    <td className={`px-3 py-2 text-center font-semibold ${l.novo !== l.atual ? 'text-[#6F2738]' : 'text-gray-400'}`}>{l.novo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="px-5 py-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-gray-600"><b>{mudancas.length}</b> produto(s) vão mudar o estoque mínimo</p>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-4 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50">Cancelar</button>
            <button onClick={aplicar} disabled={loading || salvando || mudancas.length === 0} className="px-4 py-2 rounded-xl bg-[#6F2738] text-white text-sm font-medium hover:opacity-90 disabled:opacity-50">
              {salvando ? 'Salvando...' : 'Aplicar estoque mínimo'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
