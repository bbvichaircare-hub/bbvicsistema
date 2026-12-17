import { collection, getDocs, query, Timestamp, where } from 'firebase/firestore'
import { db } from './firebase'
import { componentesDoItem } from './estoque'

/**
 * Quantidade vendida por produto nos últimos N meses.
 * - Faturas emitidas no período, sem canceladas e rascunhos.
 * - Kit conta para os itens que o compõem (qtd × qtd do item).
 * - Item sem produto_id é ligado ao produto pelo nome.
 */
const norm = (s: string) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ')

export async function vendidosPorProduto(produtos: any[], meses: number): Promise<{ vendidos: Record<string, number>; faturas: number }> {
  const prodById: Record<string, any> = {}
  const prodByNome: Record<string, any> = {}
  produtos.forEach(p => { prodById[p.id] = p; const n = norm(p.nome); if (n && !prodByNome[n]) prodByNome[n] = p })

  const inicio = new Date(); inicio.setHours(0, 0, 0, 0); inicio.setMonth(inicio.getMonth() - meses)
  const snap = await getDocs(query(collection(db, 'invoices'), where('data_emissao', '>=', Timestamp.fromDate(inicio))))
  const vendidos: Record<string, number> = {}
  const add = (id: string, q: number) => { vendidos[id] = (vendidos[id] || 0) + q }
  let faturas = 0
  snap.docs.forEach(d => {
    const f: any = d.data()
    if (['cancelado', 'rascunho'].includes(f.status)) return
    faturas++
    ;(f.items || f.itens || []).forEach((i: any) => {
      const qtd = Number(i.quantidade) || 1
      const prod = (i.produto_id && prodById[i.produto_id]) || prodByNome[norm(i.produto_nome || i.descricao || i.nome || '')]
      if (!prod) return
      const comps = componentesDoItem(i, prod)
      if (comps === null) add(prod.id, qtd)
      else comps.forEach(k => add(k.produto_id, k.quantidade))
    })
  })
  return { vendidos, faturas }
}

/** Mínimo para 1 mês = média mensal, arredondada para cima. */
export const minimoUmMes = (vendidosNoPeriodo: number, meses: number) => vendidosNoPeriodo > 0 ? Math.ceil(vendidosNoPeriodo / meses) : 0

export const ehKitConfigurado = (p: any) => !!(p?.eh_kit && (
  (p.kit_tipo === 'escolha' && Array.isArray(p.kit_opcoes) && p.kit_opcoes.length > 0) ||
  (Array.isArray(p.kit_itens) && p.kit_itens.some((k: any) => k?.produto_id))))
