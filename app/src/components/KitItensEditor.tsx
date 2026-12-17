import { useMemo, useState } from 'react'
import { Search, X, Plus } from 'lucide-react'

/**
 * Editor dos itens de um kit, com busca por nome.
 * Busca ignora acentos e maiúsculas e aceita várias palavras em qualquer ordem
 * (ex.: "ginkgo shampoo 270").
 */

export interface KitItem { produto_id: string; produto_nome: string; quantidade: number }

interface Props {
  itens: KitItem[]
  produtos: any[]
  kitId?: string | null
  nomeKit?: string
  onChange: (itens: KitItem[]) => void
  /** Lista de opções (kit "cliente escolhe"): sem quantidade por item */
  semQuantidade?: boolean
}

const norm = (s: string) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const PALAVRAS_IGNORAR = new Set(['kit', 'combo', 'promo', 'promocional', 'linha', 'de', 'da', 'do', 'com', 'e', 'c/', '+', '-', 'x'])

export function KitItensEditor({ itens, produtos, kitId, nomeKit, onChange, semQuantidade }: Props) {
  const [busca, setBusca] = useState('')

  const candidatos = useMemo(() => produtos.filter(p => !p.eh_kit && p.id !== kitId), [produtos, kitId])

  const resultados = useMemo(() => {
    const palavras = norm(busca).split(/\s+/).filter(Boolean)
    if (palavras.length === 0) return []
    return candidatos
      .filter(p => { const n = norm(p.nome); return palavras.every(w => n.includes(w)) })
      .slice(0, 15)
  }, [busca, candidatos])

  // Sugestão: produtos que têm a palavra principal do nome do kit (ex.: "ginkgo")
  const sugestaoBusca = useMemo(() => {
    const ws = norm(nomeKit || '').split(/[\s()+,/-]+/).filter(w => w.length >= 4 && !PALAVRAS_IGNORAR.has(w) && !/^\d/.test(w))
    return ws[0] || ''
  }, [nomeKit])

  const adicionar = (p: any) => {
    const ja = itens.findIndex(i => i.produto_id === p.id)
    if (ja >= 0 && semQuantidade) return
    if (ja >= 0) onChange(itens.map((it, i) => i === ja ? { ...it, quantidade: (it.quantidade || 1) + 1 } : it))
    else onChange([...itens, { produto_id: p.id, produto_nome: p.nome, quantidade: 1 }])
  }

  const validos = itens.filter(i => i.produto_id)

  return (
    <div className="space-y-3">
      <div>
        <div className="relative">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={busca} onChange={e => setBusca(e.target.value)}
            placeholder="Digite parte do nome (ex: ginkgo shampoo)..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-200 text-sm bg-white focus:outline-none focus:border-[#6F2738]" />
        </div>
        {!busca && sugestaoBusca && (
          <button type="button" onClick={() => setBusca(sugestaoBusca)} className="mt-1 text-xs text-[#6F2738] hover:underline">
            Sugestão: buscar "{sugestaoBusca}"
          </button>
        )}
        {busca && (
          <div className="mt-1 max-h-56 overflow-y-auto bg-white border border-gray-200 rounded-lg divide-y divide-gray-50">
            {resultados.length === 0 ? (
              <p className="px-3 py-3 text-xs text-gray-400">Nenhum produto encontrado com "{busca}".</p>
            ) : resultados.map(p => {
              const qtdNoKit = itens.find(i => i.produto_id === p.id)?.quantidade
              return (
                <button type="button" key={p.id} onClick={() => adicionar(p)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-amber-50">
                  <span className="text-gray-800">{p.nome}</span>
                  <span className="flex items-center gap-2 flex-shrink-0">
                    <span className="text-xs text-gray-400">estoque {Number(p.estoque) || 0}</span>
                    {qtdNoKit ? <span className="text-xs font-semibold text-green-700">{semQuantidade ? 'na lista' : `no kit: ${qtdNoKit}`}</span> : <Plus className="w-4 h-4 text-[#6F2738]" />}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <div>
        <p className="text-xs font-semibold text-gray-500 mb-1">{semQuantidade ? 'Opções que o cliente pode escolher' : 'Itens deste kit'} ({validos.length})</p>
        {validos.length === 0 ? (
          <p className="text-xs text-red-600">{semQuantidade ? 'Nenhuma opção ainda. Busque e clique nos produtos que podem entrar na oferta.' : 'Nenhum item ainda. Sem itens, vender este kit não baixa nada do estoque.'}</p>
        ) : (
          <div className="space-y-1.5">
            {itens.map((item, idx) => item.produto_id && (
              <div key={item.produto_id + idx} className="flex items-center gap-2 bg-white rounded-lg border border-gray-200 px-2 py-1.5">
                <span className="flex-1 text-sm text-gray-800">{item.produto_nome || candidatos.find(p => p.id === item.produto_id)?.nome || 'Produto'}</span>
                {!semQuantidade && <><span className="text-xs text-gray-400">qtd</span>
                <input type="number" min={1} value={item.quantidade}
                  onChange={e => onChange(itens.map((it, i) => i === idx ? { ...it, quantidade: Math.max(1, parseInt(e.target.value) || 1) } : it))}
                  className="w-16 px-2 py-1 rounded-md border border-gray-200 text-sm text-center" /></>}
                <button type="button" onClick={() => onChange(itens.filter((_, i) => i !== idx))} className="p-1.5 rounded-md hover:bg-red-50 text-red-500" title="Remover">
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
