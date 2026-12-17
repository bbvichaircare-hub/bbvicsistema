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

/** Quanto cada produto consome (kits viram os produtos de dentro). */
async function consumoPorProduto(items: any[], ler: (id: string) => Promise<any>): Promise<Map<string, number>> {
  const m = new Map<string, number>()
  for (const item of items || []) {
    if (!item?.produto_id) continue
    const prod = await ler(item.produto_id)
    if (!prod) continue
    const comps = componentesDoItem(item, prod)
    if (comps === null) m.set(item.produto_id, (m.get(item.produto_id) || 0) + (Number(item.quantidade) || 1))
    else for (const k of comps) m.set(k.produto_id, (m.get(k.produto_id) || 0) + k.quantidade)
  }
  return m
}

function leitorProdutos() {
  const cache = new Map<string, any>()
  return async (id: string) => {
    if (!cache.has(id)) {
      const { getDocFromServer } = await import('firebase/firestore')
      const ref = doc(db, 'produtos', id)
      const s = await getDocFromServer(ref).catch(() => getDoc(ref))
      cache.set(id, s.exists() ? s.data() : null)
    }
    return cache.get(id)
  }
}

/**
 * O que falta para vender estes itens. Com `anteriores` (edição de fatura já baixada),
 * só conta o que a mudança acrescenta. Lista vazia = tem estoque.
 */
export async function faltasDeEstoque(items: any[], anteriores: any[] = []): Promise<{ produto_id: string; nome: string; precisa: number; tem: number }[]> {
  const ler = leitorProdutos()
  const novo = await consumoPorProduto(items, ler)
  const antigo = await consumoPorProduto(anteriores, ler)
  const faltas: { produto_id: string; nome: string; precisa: number; tem: number }[] = []
  for (const [id, qtd] of novo) {
    const extra = qtd - (antigo.get(id) || 0)
    if (extra <= 0) continue
    const p = await ler(id)
    if (!p) continue
    const tem = Number(p.estoque) || 0
    if (tem < extra) faltas.push({ produto_id: id, nome: p.nome || 'Produto', precisa: extra, tem })
  }
  return faltas
}

/** Mensagem pronta para mostrar quando falta estoque. */
export function mensagemFaltas(f: { nome: string; precisa: number; tem: number }[]): string {
  return f.map(x => `• ${x.nome}: precisa ${x.precisa}, tem ${x.tem}`).join('\n')
}

/**
 * Confere o estoque antes de gravar a venda, seguindo a chave em Configurações:
 * - bloqueio ligado: mostra o que falta e NÃO deixa salvar;
 * - bloqueio desligado: mostra o que falta e pergunta se quer vender mesmo assim.
 * Devolve true se pode seguir.
 */
export async function conferirEstoqueAntesDeVender(items: any[], anteriores: any[] = []): Promise<boolean> {
  const { toast } = await import('sonner')
  let faltas
  try { faltas = await faltasDeEstoque(items, anteriores) }
  catch (e) { console.error(e); toast.error('Não foi possível conferir o estoque. Tente de novo.'); return false }
  if (faltas.length === 0) return true
  let bloquear = false
  try {
    const c = await getDoc(doc(db, 'configuracoes', 'estoque'))
    bloquear = c.exists() && c.data().bloquear_venda_sem_estoque === true
  } catch { /* sem config: só avisa */ }
  const lista = mensagemFaltas(faltas)
  if (bloquear) {
    toast.error('Sem estoque suficiente — venda não permitida:\n' + lista + '\nDê entrada no estoque antes de vender.', { duration: 12000, style: { whiteSpace: 'pre-line' } })
    return false
  }
  return window.confirm('Atenção: falta estoque\n\n' + lista + '\n\nO estoque ficará negativo. Vender mesmo assim?')
}

/**
 * Fatura editada (cliente mudou o pedido): o estoque passa a refletir a versão final.
 * Devolve o que saiu do pedido e baixa o que entrou (só a diferença, por produto).
 */
export async function ajustarEstoqueEdicao(anteriores: any[], novos: any[], observacao: string): Promise<{ ok: number; falhas: number }> {
  const ler = leitorProdutos()
  const antigo = await consumoPorProduto(anteriores, ler)
  const novo = await consumoPorProduto(novos, ler)
  const ids = new Set([...antigo.keys(), ...novo.keys()])
  let ok = 0, falhas = 0
  for (const id of ids) {
    const diff = (novo.get(id) || 0) - (antigo.get(id) || 0) // >0 baixa mais ; <0 devolve
    if (diff === 0) continue
    try {
      const p = await ler(id)
      if (!p) continue
      const antes = Number(p.estoque) || 0
      await updateDoc(doc(db, 'produtos', id), { estoque: increment(-diff), updated_at: Timestamp.now() })
      await addDoc(collection(db, 'movimentos_estoque'), {
        produto_id: id, produto_nome: p.nome || '',
        tipo: diff > 0 ? 'venda' : 'entrada',
        quantidade: Math.abs(diff), estoque_antes: antes, estoque_depois: antes - diff,
        observacao, created_at: Timestamp.now(),
      }).catch(e => console.error('Erro ao registrar movimento:', e))
      ok++
    } catch (e) { console.error('Erro ao ajustar estoque:', e); falhas++ }
  }
  return { ok, falhas }
}
