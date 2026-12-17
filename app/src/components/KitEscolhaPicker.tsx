import { Minus, Plus } from 'lucide-react'

/**
 * Escolha dos produtos de uma oferta "cliente escolhe" na hora da venda.
 * composicao: { produto_id → quantidade } para a linha inteira (total = kit_qtd_total × qtd de ofertas).
 */

export const totalNecessario = (produto: any, qtdOfertas: number) => (Number(produto?.kit_qtd_total) || 0) * (qtdOfertas || 1)
export const ehOfertaEscolha = (produto: any) => !!(produto?.eh_kit && produto?.kit_tipo === 'escolha' && Array.isArray(produto.kit_opcoes) && produto.kit_opcoes.length > 0)

export function composicaoParaItem(produto: any, composicao: Record<string, number>) {
  return (produto.kit_opcoes || [])
    .filter((o: any) => (composicao[o.produto_id] || 0) > 0)
    .map((o: any) => ({ produto_id: o.produto_id, produto_nome: o.produto_nome, quantidade: composicao[o.produto_id] }))
}
export const textoComposicao = (comp: { produto_nome: string; quantidade: number }[]) =>
  comp.length ? 'Escolha: ' + comp.map(c => `${c.quantidade}x ${c.produto_nome}`).join(', ') : ''

interface Props {
  produto: any
  qtdOfertas: number
  produtosEstoque?: Record<string, number>
  composicao: Record<string, number>
  onChange: (c: Record<string, number>) => void
}

export function KitEscolhaPicker({ produto, qtdOfertas, produtosEstoque, composicao, onChange }: Props) {
  const total = totalNecessario(produto, qtdOfertas)
  const soma = Object.values(composicao).reduce((s, v) => s + (v || 0), 0)
  const falta = total - soma
  const set = (id: string, v: number) => onChange({ ...composicao, [id]: Math.max(0, v) })
  return (
    <div className="mb-4 bg-amber-50 border border-amber-200 rounded-xl p-3">
      <div className="flex items-center justify-between mb-2">
        <p className="text-sm font-semibold text-gray-800">Escolha do cliente</p>
        <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${falta === 0 ? 'bg-green-100 text-green-700' : falta > 0 ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-700'}`}>
          {soma} de {total}{falta > 0 ? ` · faltam ${falta}` : falta < 0 ? ` · ${-falta} a mais` : ' ✓'}
        </span>
      </div>
      <div className="space-y-1.5 max-h-64 overflow-y-auto">
        {(produto.kit_opcoes || []).map((o: any) => {
          const v = composicao[o.produto_id] || 0
          const est = produtosEstoque?.[o.produto_id]
          return (
            <div key={o.produto_id} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${v > 0 ? 'bg-white border border-amber-300' : 'bg-white/60'}`}>
              <div className="flex-1 min-w-0">
                <p className="text-sm text-gray-800 truncate">{o.produto_nome}</p>
                {est !== undefined && <p className={`text-[11px] ${est <= 0 ? 'text-red-500' : 'text-gray-400'}`}>estoque {est}</p>}
              </div>
              <button type="button" onClick={() => set(o.produto_id, v - 1)} className="w-8 h-8 rounded-lg border border-gray-200 flex items-center justify-center bg-white hover:bg-gray-50"><Minus className="w-3.5 h-3.5" /></button>
              <input type="number" min={0} value={v || ''} placeholder="0" onChange={e => set(o.produto_id, parseInt(e.target.value) || 0)}
                className="w-12 text-center py-1 rounded-lg border border-gray-200 text-sm font-semibold" />
              <button type="button" onClick={() => set(o.produto_id, v + 1)} disabled={falta <= 0} className="w-8 h-8 rounded-lg border border-gray-200 flex items-center justify-center bg-white hover:bg-gray-50 disabled:opacity-40"><Plus className="w-3.5 h-3.5" /></button>
            </div>
          )
        })}
      </div>
    </div>
  )
}
