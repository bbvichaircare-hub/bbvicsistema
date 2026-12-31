// Pagamentos recebidos de uma fatura, com data, valor, forma e tipo.
// Fonte: registros de pagamento (coleção "receitas") + adiantamento da fatura.
import { collection, doc, getDocs, query, updateDoc, where } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { parseDataFlex } from '@/lib/faturas'

export interface LinhaPagamento {
  data: Date | null
  valor: number
  forma: string
  tipo: string
  obs?: string
}

const TIPO: Record<string, string> = {
  fatura: 'Quitação',
  fatura_parcial: 'Pagamento parcial',
  parcela: 'Parcela',
  correcao_pagamento: 'Correção de valor',
}

export const TIPO_ADIANTAMENTO = 'Adiantamento / Depósito'

export async function listarPagamentos(invoiceId: string, invoice: any, uid: string, isAdmin: boolean): Promise<LinhaPagamento[]> {
  const q = isAdmin
    ? query(collection(db, 'receitas'), where('invoice_id', '==', invoiceId))
    : query(collection(db, 'receitas'), where('invoice_id', '==', invoiceId), where('vendedor_id', '==', uid))
  const snap = await getDocs(q)
  const lista: LinhaPagamento[] = snap.docs.map(d => {
    const r: any = d.data()
    const data = parseDataFlex(r.data) ?? (r.ano && r.mes ? new Date(r.ano, r.mes - 1, 1, 12) : parseDataFlex(r.created_at))
    const forma = r.forma_pagamento
      || (r.origem === 'fatura' ? invoice.forma_pagamento_recebido : '')
      || ''
    const sub = r.forma_pagamento_sub || (r.origem === 'fatura' ? invoice.forma_pagamento_sub : '')
    const tipo = r.origem === 'parcela'
      ? (String(r.descricao || '').match(/Parcela \d+\/\d+/)?.[0] || 'Parcela')
      : (TIPO[r.origem] || 'Pagamento')
    return { data, valor: Number(r.valor) || 0, forma: sub ? `${forma} (${sub})` : forma, tipo, obs: r.origem === 'fatura' ? invoice.observacao_pagamento || undefined : undefined }
  })

  // Adiantamento / depósito informado na fatura
  if ((invoice.deposit || 0) > 0) {
    lista.push({ data: parseDataFlex(invoice.data_emissao ?? invoice.created_at), valor: invoice.deposit, forma: '', tipo: TIPO_ADIANTAMENTO })
  }

  // Valor pago sem registro detalhado (pagamentos antigos ou feitos por outra tela)
  const registrado = snap.docs.reduce((s, d) => s + (Number((d.data() as any).valor) || 0), 0)
  const pago = invoice.valor_pago || (invoice.status === 'pago' ? (invoice.total || 0) - (invoice.deposit || 0) : 0)
  const semDetalhe = Math.round((pago - registrado) * 100) / 100
  if (semDetalhe > 0.01) {
    lista.push({
      data: parseDataFlex(invoice.data_pagamento),
      valor: semDetalhe,
      forma: invoice.forma_pagamento_recebido || '',
      tipo: 'Pagamento sem detalhe registrado',
    })
  }

  lista.sort((a, b) => (a.data?.getTime() || 0) - (b.data?.getTime() || 0))
  return lista
}

/** Pagamentos que somam o "Already Paid" (sem o adiantamento, que já sai do Total). */
export interface PagamentoFatura { data: string; valor: number; forma: string }

const ymd = (d: Date | null) => d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : ''

export function pagamentosDaFatura(linhas: LinhaPagamento[]): PagamentoFatura[] {
  return linhas
    .filter(l => l.tipo !== TIPO_ADIANTAMENTO && Math.abs(l.valor) > 0.005)
    .map(l => ({ data: ymd(l.data), valor: Math.round(l.valor * 100) / 100, forma: l.forma || '' }))
}

/**
 * Grava na fatura a lista de pagamentos (campo pagamentos_historico), para o
 * link do cliente e o PDF mostrarem as datas. Devolve a lista.
 */
export async function sincronizarPagamentosFatura(invoiceId: string, invoice: any, uid: string, isAdmin: boolean): Promise<PagamentoFatura[]> {
  const lista = pagamentosDaFatura(await listarPagamentos(invoiceId, invoice, uid, isAdmin))
  const atual = JSON.stringify(invoice?.pagamentos_historico || [])
  if (JSON.stringify(lista) !== atual) {
    await updateDoc(doc(db, 'invoices', invoiceId), { pagamentos_historico: lista }).catch(e => console.error('Histórico de pagamentos na fatura:', e))
  }
  return lista
}
