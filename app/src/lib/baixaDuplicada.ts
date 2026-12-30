// Detecta e corrige faturas cujo estoque foi baixado duas vezes:
// uma pela conversão do orçamento e outra pela baixa automática
// ("orçamento aprovado pelo link"), que corriam ao mesmo tempo.
import { addDoc, collection, doc, getDocs, increment, query, Timestamp, updateDoc, where } from 'firebase/firestore'
import { db } from '@/lib/firebase'

export interface Duplicada {
  numero: string
  cliente: string
  itens: { produto_id: string; produto_nome: string; quantidade: number }[]
}

const numeroDe = (obs: string, prefixo: RegExp) => {
  const m = obs.match(prefixo)
  return m ? m[1] : ''
}

export async function acharBaixasDuplicadas(): Promise<Duplicada[]> {
  const desde = Timestamp.fromDate(new Date('2026-12-18T00:00:00Z'))
  const snap = await getDocs(query(collection(db, 'movimentos_estoque'), where('created_at', '>=', desde)))
  const movs = snap.docs.map(d => d.data() as any)
  const conversao = new Set<string>()
  const corrigidas = new Set<string>()
  const auto = new Map<string, Duplicada>()
  for (const m of movs) {
    const obs = String(m.observacao || '')
    const nConv = numeroDe(obs, /^Conversão orçamento → fatura (\S+)/)
    if (nConv && m.tipo === 'venda') conversao.add(nConv)
    const nCor = numeroDe(obs, /^Correção: baixa duplicada da fatura (\S+)/)
    if (nCor) corrigidas.add(nCor)
    if (m.tipo === 'venda' && obs.includes('orçamento aprovado pelo link')) {
      const n = numeroDe(obs, /^Venda via fatura (\S+)/)
      if (!n) continue
      const cli = (obs.match(/^Venda via fatura \S+ \(([^)]*)\)/) || [])[1] || ''
      const d = auto.get(n) || { numero: n, cliente: cli, itens: [] }
      const ex = d.itens.find(i => i.produto_id === m.produto_id)
      if (ex) ex.quantidade += Number(m.quantidade) || 0
      else d.itens.push({ produto_id: m.produto_id, produto_nome: m.produto_nome || '', quantidade: Number(m.quantidade) || 0 })
      auto.set(n, d)
    }
  }
  return [...auto.values()].filter(d => conversao.has(d.numero) && !corrigidas.has(d.numero) && d.itens.length > 0)
}

/** Devolve ao estoque a baixa automática repetida (uma entrada por produto). */
export async function corrigirBaixaDuplicada(d: Duplicada): Promise<number> {
  let ok = 0
  for (const it of d.itens) {
    if (!it.produto_id || !it.quantidade) continue
    const ref = doc(db, 'produtos', it.produto_id)
    const { getDoc } = await import('firebase/firestore')
    const s = await getDoc(ref)
    if (!s.exists()) continue
    const antes = Number((s.data() as any).estoque) || 0
    await updateDoc(ref, { estoque: increment(it.quantidade), updated_at: Timestamp.now() })
    await addDoc(collection(db, 'movimentos_estoque'), {
      produto_id: it.produto_id,
      produto_nome: it.produto_nome,
      tipo: 'entrada',
      quantidade: it.quantidade,
      estoque_antes: antes,
      estoque_depois: antes + it.quantidade,
      observacao: `Correção: baixa duplicada da fatura ${d.numero}`,
      created_at: Timestamp.now(),
    })
    ok++
  }
  return ok
}
