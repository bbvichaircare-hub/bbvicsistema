import { useEffect, useMemo, useState } from 'react'
import { doc, Timestamp, writeBatch } from 'firebase/firestore'
import * as XLSX from 'xlsx'
import { db } from '@/lib/firebase'
import { custoDoKit, pareceKit } from '@/lib/custoKit'
import { toast } from 'sonner'
import { X, Search, AlertTriangle } from 'lucide-react'

/**
 * Atualiza o custo dos kits somando o custo dos produtos que os compõem.
 * - Só mexe no CUSTO (e na margem). O preço de venda não muda.
 * - Baixa backup em Excel antes de salvar.
 * - Lista também produtos com nome de kit/combo/caixa que ainda não estão
 *   configurados como kit (para configurar e o custo passar a ser calculado).
 */

interface Props {
  produtos: any[]
  onClose: () => void
  onSaved: () => void
}

const r2 = (n: number) => Math.round(n * 100) / 100
const norm = (s: string) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const venda = (p: any) => Number(p.preco ?? p.preco_venda) || 0
const margem = (c: number, v: number) => (c > 0 ? r2(((v - c) / c) * 100) : 0)

export function CustoKitsModal({ produtos, onClose, onSaved }: Props) {
  const [aba, setAba] = useState<'kits' | 'naoconfig'>('kits')
  const [busca, setBusca] = useState('')
  const [salvando, setSalvando] = useState(false)

  const porId = useMemo(() => new Map(produtos.map(p => [p.id, p])), [produtos])

  const linhas = useMemo(() => produtos
    .map(p => ({ p, calc: custoDoKit(p, porId) }))
    .filter((l): l is { p: any; calc: NonNullable<ReturnType<typeof custoDoKit>> } => !!l.calc)
    .map(l => ({ ...l, atual: Number(l.p.preco_custo) || 0 }))
    .sort((a, b) => Math.abs(b.calc.custo - b.atual) - Math.abs(a.calc.custo - a.atual)), [produtos, porId])

  const naoConfig = useMemo(() => produtos
    .filter(p => !custoDoKit(p, porId) && pareceKit(p.nome))
    .sort((a, b) => String(a.nome).localeCompare(String(b.nome))), [produtos, porId])

  const muda = (l: typeof linhas[number]) => l.calc.custo > 0 && Math.abs(l.calc.custo - l.atual) >= 0.01
  const [marcados, setMarcados] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    setMarcados(new Set(linhas.filter(l => muda(l) && l.calc.faltando.length === 0).map(l => l.p.id)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linhas])

  const f = norm(busca)
  const visiveis = f ? linhas.filter(l => norm(l.p.nome).includes(f)) : linhas
  const naoConfigVis = f ? naoConfig.filter(p => norm(p.nome).includes(f)) : naoConfig
  const aAplicar = linhas.filter(l => marcados.has(l.p.id) && muda(l))

  const toggle = (id: string) => setMarcados(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const todosVis = visiveis.filter(muda)
  const todosMarcados = todosVis.length > 0 && todosVis.every(l => marcados.has(l.p.id))
  const toggleTodos = () => setMarcados(s => {
    const n = new Set(s)
    todosVis.forEach(l => (todosMarcados ? n.delete(l.p.id) : n.add(l.p.id)))
    return n
  })

  const exportar = () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linhas.map(l => ({
      Kit: l.p.nome, 'Custo atual': l.atual, 'Custo pelos itens': l.calc.custo, 'Venda': venda(l.p),
      'Margem nova %': margem(l.calc.custo, venda(l.p)), 'Composição': l.calc.detalhe,
      'Itens sem custo': l.calc.faltando.join(', '),
    }))), 'Kits')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(naoConfig.length ? naoConfig.map(p => ({
      Produto: p.nome, 'Custo atual': Number(p.preco_custo) || 0, Venda: venda(p),
      'O que fazer': 'Editar o produto, marcar "Este produto é um Kit" e adicionar os itens',
    })) : [{ Resultado: 'Nenhum' }]), 'Nao configurados')
    XLSX.writeFile(wb, `custo_kits_${new Date().toISOString().slice(0, 10)}.xlsx`)
  }

  const aplicar = async () => {
    if (!aAplicar.length) { toast.info('Nenhum kit marcado para mudar.'); return }
    if (!window.confirm(`Atualizar o CUSTO de ${aAplicar.length} kit(s) com a soma dos itens?\n\nO preço de venda não muda. Um backup será baixado antes.`)) return
    setSalvando(true)
    try {
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(aAplicar.map(l => ({
        Kit: l.p.nome, 'Custo antes': l.atual, 'Custo novo': l.calc.custo, Venda: venda(l.p), 'Composição': l.calc.detalhe,
      }))), 'Backup')
      XLSX.writeFile(wb, `backup_custo_kits_${new Date().toISOString().slice(0, 10)}_${Date.now() % 100000}.xlsx`)
      for (let i = 0; i < aAplicar.length; i += 400) {
        const batch = writeBatch(db)
        aAplicar.slice(i, i + 400).forEach(l => batch.update(doc(db, 'produtos', l.p.id), {
          preco_custo: l.calc.custo,
          margem_lucro: margem(l.calc.custo, venda(l.p)),
          custo_kit_calculado_em: Timestamp.now(),
          updated_at: Timestamp.now(),
        }))
        await batch.commit()
      }
      toast.success(`Custo atualizado em ${aAplicar.length} kit(s).`)
      onSaved(); onClose()
    } catch (e) { console.error(e); toast.error('Erro ao salvar. Atualize a página e confira.') }
    finally { setSalvando(false) }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-5xl max-h-[95vh] flex flex-col">
        <div className="px-5 py-4 border-b border-gray-100 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Custo dos kits</h2>
            <p className="text-xs text-gray-500">Custo do kit = soma de (quantidade × custo) de cada item. Oferta "cliente escolhe" = quantidade × custo médio das opções. Só o custo muda; a venda fica igual.</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100"><X className="w-5 h-5 text-gray-500" /></button>
        </div>

        <div className="px-5 py-3 border-b border-gray-100 flex flex-col sm:flex-row gap-2 sm:items-center">
          <div className="flex gap-2">
            <button onClick={() => setAba('kits')} className={`px-3 py-1.5 rounded-full border text-xs font-semibold ${aba === 'kits' ? 'bg-[#6F2738] text-white border-[#6F2738]' : 'border-gray-200 text-gray-600'}`}>Kits configurados ({linhas.length})</button>
            <button onClick={() => setAba('naoconfig')} className={`px-3 py-1.5 rounded-full border text-xs font-semibold ${aba === 'naoconfig' ? 'bg-amber-500 text-white border-amber-500' : 'border-amber-300 text-amber-700'}`}>Parecem kit, mas não estão configurados ({naoConfig.length})</button>
          </div>
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar..." className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-[#6F2738]" />
          </div>
          <button onClick={exportar} className="px-3 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50">Exportar Excel</button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {aba === 'kits' ? (
            linhas.length === 0 ? (
              <p className="p-8 text-center text-sm text-gray-500">Nenhum kit configurado ainda. Veja a aba "Parecem kit" para configurar.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-gray-50 text-xs text-gray-400 uppercase">
                  <tr>
                    <th className="px-3 py-2"><input type="checkbox" checked={todosMarcados} onChange={toggleTodos} title="Marcar todos" /></th>
                    <th className="px-3 py-2 text-left">Kit / composição</th>
                    <th className="px-3 py-2 text-right">Custo atual</th>
                    <th className="px-3 py-2 text-right">Custo pelos itens</th>
                    <th className="px-3 py-2 text-right">Venda</th>
                    <th className="px-3 py-2 text-right">Margem nova</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {visiveis.map(l => {
                    const m = muda(l), v = venda(l.p), mg = margem(l.calc.custo, v)
                    return (
                      <tr key={l.p.id} className={m ? 'bg-amber-50/50' : ''}>
                        <td className="px-3 py-2 text-center">{m && <input type="checkbox" checked={marcados.has(l.p.id)} onChange={() => toggle(l.p.id)} />}</td>
                        <td className="px-3 py-2">
                          <div className="text-gray-800 font-medium">{l.p.nome}</div>
                          <div className="text-xs text-gray-500">{l.calc.detalhe}</div>
                          {l.calc.faltando.length > 0 && (
                            <div className="text-xs text-red-600 flex items-center gap-1 mt-0.5"><AlertTriangle className="w-3 h-3" /> Sem custo: {l.calc.faltando.join(', ')}. Cadastre o custo desses itens primeiro.</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right text-gray-500">{l.atual.toFixed(2)}</td>
                        <td className={`px-3 py-2 text-right font-semibold ${m ? 'text-[#6F2738]' : 'text-gray-400'}`}>
                          {l.calc.custo.toFixed(2)}
                          {l.calc.min !== l.calc.max && <div className="text-[10px] font-normal text-gray-400">{l.calc.min.toFixed(2)} a {l.calc.max.toFixed(2)}</div>}
                        </td>
                        <td className="px-3 py-2 text-right text-gray-700">{v.toFixed(2)}</td>
                        <td className={`px-3 py-2 text-right font-semibold ${mg >= 30 ? 'text-green-600' : mg >= 15 ? 'text-amber-600' : 'text-red-600'}`}>{l.calc.custo > 0 ? `${mg.toFixed(0)}%` : '-'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )
          ) : (
            <div>
              <p className="px-5 py-3 text-xs text-gray-600 bg-amber-50 border-b border-amber-100">
                Estes produtos têm nome de kit/combo/caixa, mas não estão configurados como kit — o custo deles não pode ser calculado e, na venda, o estoque dos itens não baixa.
                Para corrigir: feche esta janela, clique no lápis do produto, marque <b>"Este produto é um Kit"</b>, adicione os itens com a quantidade (ex.: caixa com 12 = item com qtd 12) e salve. Depois volte aqui.
              </p>
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-gray-50 text-xs text-gray-400 uppercase">
                  <tr><th className="px-4 py-2 text-left">Produto</th><th className="px-3 py-2 text-right">Custo atual</th><th className="px-3 py-2 text-right">Venda</th><th className="px-3 py-2 text-left">Situação</th></tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {naoConfigVis.map(p => (
                    <tr key={p.id}>
                      <td className="px-4 py-2 text-gray-800">{p.nome}</td>
                      <td className="px-3 py-2 text-right text-gray-500">{(Number(p.preco_custo) || 0).toFixed(2)}</td>
                      <td className="px-3 py-2 text-right text-gray-700">{venda(p).toFixed(2)}</td>
                      <td className="px-3 py-2 text-xs text-amber-700">{p.eh_kit ? 'Marcado como kit, sem itens' : 'Não marcado como kit'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-gray-600"><b>{aAplicar.length}</b> kit(s) marcados para atualizar o custo</p>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-4 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50">Fechar</button>
            <button onClick={aplicar} disabled={salvando || aAplicar.length === 0} className="px-4 py-2 rounded-xl bg-[#6F2738] text-white text-sm font-medium hover:opacity-90 disabled:opacity-50">
              {salvando ? 'Salvando...' : 'Atualizar custo dos kits'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
