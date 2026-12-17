import { addDoc, collection, doc, getDoc, increment, Timestamp, updateDoc } from 'firebase/firestore'
import { db } from './firebase'

/**
 * Componentes de um item vendido, ou null se o item baixa o próprio produto.
 * - item.kit_composicao (kit "cliente escolhe"): quantidades já são o total da linha.
 * - kit fixo: kit_itens × quantidade vendida.
 * - kit "escolha" sem composição registrada: [] (não baixa nada — não dá para saber o que saiu).
 */
export function componentesDoItem(item: any, prod: any): { produto_id: string; quantidade: number }[] | null {
  if (Array.isArray(item?.kit_composicao) && item.kit_composicao.length > 0) {
    return item.kit_composicao.filter((c: any) => c?.produto_id && Number(c.quantidade) > 0)
      .map((c: any) => ({ produto_id: c.produto_id, quantidade: Number(c.quantidade) }))
  }
  if (!prod?.eh_kit) return null
  if (prod.kit_tipo === 'escolha') return []
  const qtd = Number(item?.quantidade) || 1
  const comps = Array.isArray(prod.kit_itens) ? prod.kit_itens.filter((k: any) => k?.produto_id) : []
  if (comps.length === 0) return null
  return comps.map((k: any) => ({ produto_id: k.produto_id, quantidade: qtd * (Number(k.quantidade) || 1) }))
}

/**
 * Movimentação de estoque por itens de venda — ÚNICO lugar com essa regra.
 *
 * - Kit (fixo ou "cliente escolhe"): mexe no estoque de cada componente (ver componentesDoItem)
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
      const comps = componentesDoItem(item, prod)
      if (comps === null) somar(item.produto_id, qtd)
      else for (const k of comps) somar(k.produto_id, k.quantidade, `kit: ${prod.nome}`)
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

/**
 * Venda sem estoque não é permitida: devolve o que falta para vender estes itens.
 * Kits são conferidos pelos produtos de dentro (mesma regra da baixa). Lista vazia = pode vender.
 */
export async function faltasDeEstoque(items: any[]): Promise<{ produto_id: string; nome: string; precisa: number; tem: number }[]> {
  const { getDocFromServer } = await import('firebase/firestore')
  const cache = new Map<string, any>()
  const ler = async (id: string) => {
    if (!cache.has(id)) {
      const ref = doc(db, 'produtos', id)
      const s = await getDocFromServer(ref).catch(() => getDoc(ref))
      cache.set(id, s.exists() ? s.data() : null)
    }
    return cache.get(id)
  }
  const precisa = new Map<string, number>()
  for (const item of items || []) {
    if (!item?.produto_id) continue
    const prod = await ler(item.produto_id)
    if (!prod) continue
    const comps = componentesDoItem(item, prod)
    if (comps === null) precisa.set(item.produto_id, (precisa.get(item.produto_id) || 0) + (Number(item.quantidade) || 1))
    else for (const k of comps) precisa.set(k.produto_id, (precisa.get(k.produto_id) || 0) + k.quantidade)
  }
  const faltas: { produto_id: string; nome: string; precisa: number; tem: number }[] = []
  for (const [id, qtd] of precisa) {
    const p = await ler(id)
    if (!p) continue
    const tem = Number(p.estoque) || 0
    if (tem < qtd) faltas.push({ produto_id: id, nome: p.nome || 'Produto', precisa: qtd, tem })
  }
  return faltas
}

/** Mensagem pronta para mostrar quando falta estoque. */
export function mensagemFaltas(f: { nome: string; precisa: number; tem: number }[]): string {
  return 'Sem estoque suficiente — venda não permitida:\n' + f.map(x => `• ${x.nome}: precisa ${x.precisa}, tem ${x.tem}`).join('\n') + '\nDê entrada no estoque antes de vender.'
}
