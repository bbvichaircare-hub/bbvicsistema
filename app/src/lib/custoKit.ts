/**
 * Custo de um kit calculado pelos produtos que o compõem.
 *
 * - Itens fixos: soma de (quantidade × custo do item).
 * - Cliente escolhe: quantidade total × custo médio das opções
 *   (mínimo e máximo também são devolvidos, para mostrar a faixa).
 * - `faltando` lista os itens sem custo cadastrado (custo 0 ou produto apagado):
 *   nesse caso o custo calculado fica incompleto.
 */

const r2 = (n: number) => Math.round(n * 100) / 100

export interface CustoKit {
  custo: number
  min: number
  max: number
  faltando: string[]
  detalhe: string
}

export function custoDoKit(kit: any, porId: Map<string, any>): CustoKit | null {
  if (!kit?.eh_kit) return null
  const custoDe = (id: string) => Number(porId.get(id)?.preco_custo) || 0

  if (kit.kit_tipo === 'escolha') {
    const ops = (kit.kit_opcoes || []).filter((o: any) => o?.produto_id)
    const qtd = Number(kit.kit_qtd_total) || 0
    if (!ops.length || qtd <= 0) return null
    const faltando = ops.filter((o: any) => custoDe(o.produto_id) <= 0).map((o: any) => o.produto_nome || porId.get(o.produto_id)?.nome || '?')
    const custos = ops.map((o: any) => custoDe(o.produto_id)).filter((c: number) => c > 0)
    if (!custos.length) return { custo: 0, min: 0, max: 0, faltando, detalhe: `${qtd} un. (opções sem custo)` }
    const media = custos.reduce((s: number, c: number) => s + c, 0) / custos.length
    const min = Math.min(...custos), max = Math.max(...custos)
    return {
      custo: r2(qtd * media), min: r2(qtd * min), max: r2(qtd * max), faltando,
      detalhe: min === max ? `${qtd} × ${min.toFixed(2)}` : `${qtd} × média ${media.toFixed(2)} (de ${min.toFixed(2)} a ${max.toFixed(2)})`,
    }
  }

  const itens = (kit.kit_itens || []).filter((k: any) => k?.produto_id)
  if (!itens.length) return null
  let total = 0
  const faltando: string[] = []
  const partes: string[] = []
  for (const it of itens) {
    const q = Number(it.quantidade) || 1
    const c = custoDe(it.produto_id)
    const nome = porId.get(it.produto_id)?.nome || it.produto_nome || '?'
    if (c <= 0) faltando.push(nome)
    total += q * c
    partes.push(`${q}× ${nome} (${c.toFixed(2)})`)
  }
  return { custo: r2(total), min: r2(total), max: r2(total), faltando, detalhe: partes.join(' + ') }
}

/** Nome com cara de kit/combo/caixa, para avisar quando o produto ainda não está marcado como kit. */
export const pareceKit = (nome: string) =>
  /\b(KIT|COMBO|CAIXA|CX|PROMO[CÇ][AÃ]O|PROMOCIONAL|OFFER|OFERTA)\b|\d+\s*UN\b|\+/i.test(String(nome || ''))
