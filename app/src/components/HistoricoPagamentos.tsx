import { useEffect, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { formatCurrency } from '@/lib/utils'
import { listarPagamentos, type LinhaPagamento as Linha } from '@/lib/pagamentos'

/**
 * Histórico detalhado dos pagamentos de uma fatura: data, valor, forma e tipo.
 * Fonte: registros de pagamento (coleção "receitas") + adiantamento da fatura.
 * Se houver valor pago sem registro detalhado, mostra a diferença numa linha à parte.
 */
export function HistoricoPagamentos({ invoiceId, invoice }: { invoiceId: string; invoice: any }) {
  const { user, isAdmin } = useAuth()
  const [linhas, setLinhas] = useState<Linha[] | null>(null)
  const [erro, setErro] = useState(false)

  useEffect(() => {
    if (!invoiceId || !invoice || !user) return
    let cancel = false
    ;(async () => {
      try {
        const lista = await listarPagamentos(invoiceId, invoice, user.uid, isAdmin)
        if (!cancel) setLinhas(lista)
      } catch (e) {
        console.error('Histórico de pagamentos:', e)
        if (!cancel) setErro(true)
      }
    })()
    return () => { cancel = true }
  }, [invoiceId, invoice, user, isAdmin])

  if (erro) return <p className="text-xs text-gray-400 mt-3">Não foi possível carregar o histórico de pagamentos.</p>
  if (linhas === null) return <p className="text-xs text-gray-400 mt-3">Carregando pagamentos…</p>
  if (linhas.length === 0) return null

  const totalRecebido = linhas.reduce((s, l) => s + l.valor, 0)

  return (
    <div className="mt-3 rounded-xl border border-gray-200 overflow-hidden">
      <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
        <span className="text-sm font-semibold text-gray-800">Histórico de pagamentos</span>
        <span className="text-xs text-gray-500">{linhas.length} registro{linhas.length !== 1 ? 's' : ''}</span>
      </div>
      <ul className="divide-y divide-gray-100">
        {linhas.map((l, i) => (
          <li key={i} className="px-3 py-2 text-sm">
            <div className="flex justify-between gap-3">
              <span className="text-gray-700 font-medium">{l.data ? l.data.toLocaleDateString('pt-BR') : 'Sem data'}</span>
              <span className={`font-semibold ${l.valor < 0 ? 'text-red-600' : 'text-green-700'}`}>{formatCurrency(l.valor)}</span>
            </div>
            <div className="flex justify-between gap-3 text-xs text-gray-500 mt-0.5">
              <span>{l.tipo}</span>
              <span>{l.forma || 'Forma não informada'}</span>
            </div>
            {l.obs && <p className="text-xs text-gray-400 mt-0.5">{l.obs}</p>}
          </li>
        ))}
      </ul>
      <div className="px-3 py-2 bg-gray-50 border-t border-gray-200 flex justify-between text-sm">
        <span className="text-gray-600">Total recebido</span>
        <span className="font-bold text-green-700">{formatCurrency(totalRecebido)}</span>
      </div>
    </div>
  )
}
