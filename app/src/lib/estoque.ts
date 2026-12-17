import { addDoc, collection, doc, getDoc, increment, Timestamp, updateDoc } from 'firebase/firestore'
import { db } from './firebase'

/**
 * Movimentação de estoque por itens de venda — ÚNICO lugar com essa regra.
 *
 * - Kit (eh_kit + kit_itens): mexe no estoque de cada componente
 *   (qtd vendida × qtd do componente), nunca no estoque do próprio kit.
 *   Ex.: "Combo 8 óleos" = 1 componente (Óleo) com quantidade 8.
 * - Produto normal: mexe no próprio estoque.
 * - Usa increment() para não perder baixas feitas ao mesmo tempo.
 * - Permite estoque negativo (a venda sempre é registrada).
 * - Registra cada mudança em movimentos_estoque.
 *
 * sinal = -1 → venda (baixa) ; +1 → devolução (fatura excluída).
 */
export async function movimentarEstoqueItens(
  items: any[],
  sinal: -1 | 1,
  observacao: string,
): Promise<{ ok: number; falhas: number }> {
  let ok = 0
  let falhas = 0
  // Junta tudo por produto antes de gravar (kit + avulso do mesmo produto na mesma fatura)
  const porProduto = new Map<string, { qtd: number; via: string[] }>()
  const cacheProd = new Map<string, any>()
  const getProd = async (id: string) => {
    if (!cacheProd.has(id)) {
      const s = await getDoc(doc(db, 'produtos', id))
      cacheProd.set(id, s.exists() ? s.data() : null)
    }
    return cacheProd.get(id)
  }
  const somar = (id: string, qtd: number, via?: string) => {
    const cur = porProduto.get(id) || { qtd: 0, via: [] }
    cur.qtd += qtd
    if (via && !cur.via.includes(via)) cur.via.push(via)
    porProduto.set(id, cur)
  }

  for (const item of items || []) {
    if (!item?.produto_id) continue
    const qtd = Number(item.quantidade) || 1
    try {
      const prod = await getProd(item.produto_id)
      if (!prod) continue
      const comps = prod.eh_kit && Array.isArray(prod.kit_itens) ? prod.kit_itens.filter((k: any) => k?.produto_id) : []
      if (comps.length > 0) {
        for (const k of comps) somar(k.produto_id, qtd * (Number(k.quantidade) || 1), `kit: ${prod.nome}`)
      } else {
        somar(item.produto_id, qtd)
      }
    } catch (e) { console.error('Erro ao ler produto p/ estoque:', e); falhas++ }
  }

  for (const [produtoId, { qtd, via }] of porProduto) {
    try {
      const prod = await getProd(produtoId)
      if (!prod) continue
      const antes = Number(prod.estoque) || 0
      const delta = sinal * qtd
      await updateDoc(doc(db, 'produtos', produtoId), { estoque: increment(delta), updated_at: Timestamp.now() })
      await addDoc(collection(db, 'movimentos_estoque'), {
        produto_id: produtoId,
        produto_nome: prod.nome || '',
        tipo: sinal < 0 ? 'venda' : 'entrada',
        quantidade: qtd,
        estoque_antes: antes,
        estoque_depois: antes + delta,
        observacao: via.length ? `${observacao} (${via.join(', ')})` : observacao,
        created_at: Timestamp.now(),
      }).catch(e => console.error('Erro ao registrar movimento:', e))
      ok++
    } catch (e) { console.error('Erro ao movimentar estoque:', e); falhas++ }
  }
  return { ok, falhas }
}

/** Baixa o estoque da venda e marca a fatura com estoque_baixado. */
export async function baixarEstoqueFatura(invoiceId: string | null, items: any[], observacao: string) {
  const r = await movimentarEstoqueItens(items, -1, observacao)
  if (invoiceId && r.ok > 0) {
    await updateDoc(doc(db, 'invoices', invoiceId), { estoque_baixado: true }).catch(e => console.error('Erro ao marcar fatura:', e))
  }
  return r
}
