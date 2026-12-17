/**
 * Liga um nome de produto de uma lista de preços (fornecedor) ao produto do sistema.
 * Os nomes costumam vir em ordem e abreviações diferentes, ex.:
 *   "MINERALS VITAMIN DETOX CONDITIONER - 270ML"  ↔  "COND MINERALS VITAMIN DETOX 270ML MVC"
 * Estratégia: normaliza (acentos, sinônimos, unidades), compara conjuntos de palavras
 * e exige que o tamanho (270ML, 250G...) seja igual quando os dois têm tamanho.
 */

const SINONIMOS: Record<string, string> = {
  SH: 'SHAMPOO', SHAMP: 'SHAMPOO', XAMPU: 'SHAMPOO',
  COND: 'CONDITIONER', CONDICIONADOR: 'CONDITIONER', CONDICIONADORA: 'CONDITIONER', CONDITIONNER: 'CONDITIONER',
  MASC: 'MASK', MASCARA: 'MASK', MASQUE: 'MASK',
  LEAVE: 'LEAVEIN', LEAVEIN: 'LEAVEIN',
  OLEO: 'OIL', OLEOS: 'OIL', OIL: 'OIL', OILS: 'OIL',
  PROTEINAS: 'PROTEINA', PROTEINS: 'PROTEINA', PROTEIN: 'PROTEINA',
  VITAMINS: 'VITAMIN', VITAMINA: 'VITAMIN', VITAMINAS: 'VITAMIN',
  QUERATINA: 'KERATIN', KERATINA: 'KERATIN',
  ACAI: 'ACAI', CACAU: 'CACAU',
  COLORACAO: 'COLOR', COLORACOES: 'COLOR', TINTA: 'COLOR', TINTURA: 'COLOR', COR: 'COLOR',
}
const IGNORAR = new Set(['E', 'DE', 'DO', 'DA', 'DOS', 'DAS', 'COM', 'C', 'NEW', 'PACKING', 'MIRRA', 'PROFESSIONAL', 'MVC', 'MAISON', 'VISAGE', 'THE', 'AND', 'IN',
  // campanha (não descreve o produto)
  'BLACK', 'NOVEMBER', 'FRIDAY',
  // nome do tom da coloração: o número do tom (5.0, 7.1...) já identifica
  'CASTANHO', 'LOURO', 'LOIRO', 'CLARO', 'ESCURO', 'MEDIO', 'MUITO', 'CLARISSIMO', 'EXTRA', 'PRETO', 'CINZA', 'ACINZENTADO', 'DOURADO', 'ACOBREADO', 'VERMELHO', 'MARROM', 'NATURAL'])

const semAcento = (s: string) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')

/** Normaliza tamanhos: "1L"→"1000ML", "1 KG"→"1000G", "270 ML"→"270ML". */
function normalizarTamanhos(s: string): string {
  return s
    .replace(/(\d+(?:[.,]\d+)?)\s*(ML|L|LT|LITRO|LITROS|G|GR|KG|OZ)\b/g, (_, n, u) => {
      const num = parseFloat(String(n).replace(',', '.'))
      if (u === 'L' || u === 'LT' || u === 'LITRO' || u === 'LITROS') return `${Math.round(num * 1000)}ML`
      if (u === 'KG') return `${Math.round(num * 1000)}G`
      if (u === 'GR') return `${num}G`
      return `${num}${u}`
    })
}

export function tokens(nome: string): { palavras: Set<string>; tamanho: string | null; tom: string | null } {
  let s = semAcento(nome).toUpperCase()
  s = s.replace(/LEAVE[\s-]*IN/g, 'LEAVEIN')
  s = normalizarTamanhos(s)
  // Tom de coloração: "5.62", "7,0", ".00" → token TOM5_62 (precisa bater dos dois lados)
  let tom: string | null = null
  s = s.replace(/(^|[^0-9A-Z])(\d{0,2})[.,](\d{1,3})(?![0-9]*(ML|G|OZ)\b)/g, (_m, pre, a, b) => {
    const t = `TOM${a || '0'}_${b}`
    if (!tom) tom = t
    return `${pre} `
  })
  s = s.replace(/[^A-Z0-9]+/g, ' ')
  let tamanho: string | null = null
  const palavras = new Set<string>()
  s.split(/\s+/).filter(Boolean).forEach(w => {
    if (/^\d+(ML|G|OZ)$/.test(w)) { tamanho = tamanho || w; return }
    const t = SINONIMOS[w] || w
    if (!IGNORAR.has(t)) palavras.add(t)
  })
  return { palavras, tamanho, tom }
}

/** 0 a 1. Tamanhos diferentes → 0. */
export function similaridade(a: ReturnType<typeof tokens>, b: ReturnType<typeof tokens>): number {
  if (a.tamanho && b.tamanho && a.tamanho !== b.tamanho) return 0
  if (a.tom !== b.tom && (a.tom || b.tom)) return 0
  if (a.palavras.size === 0 || b.palavras.size === 0) return 0
  let inter = 0
  a.palavras.forEach(w => { if (b.palavras.has(w)) inter++ })
  const uniao = a.palavras.size + b.palavras.size - inter
  let score = inter / uniao
  // "MINI" de um lado só = produto diferente (mini x tamanho normal)
  if (a.palavras.has('MINI') !== b.palavras.has('MINI')) score *= 0.5
  // um lado tem tamanho e o outro não: penaliza um pouco
  if (!!a.tamanho !== !!b.tamanho) score *= 0.85
  return score
}

export interface Sugestao { produto: any; score: number }

/** Melhores produtos do sistema para um nome da lista (até 5), maior score primeiro. */
export function sugerirProdutos(nomeLista: string, produtos: { p: any; t: ReturnType<typeof tokens> }[], n = 5): Sugestao[] {
  const t = tokens(nomeLista)
  return produtos
    .map(x => ({ produto: x.p, score: similaridade(t, x.t) }))
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
}
