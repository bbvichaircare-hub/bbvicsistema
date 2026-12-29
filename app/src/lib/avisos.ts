// Aviso de reajuste: faturas parceladas ou com vencimento depois da data da fatura (PDF e página do link)
export const AVISO_REAJUSTE_PT = 'Pagamentos efetuados após a data de vencimento estarão sujeitos a reajuste.'
export const AVISO_REAJUSTE_EN = 'Payments made after the due date will be subject to adjustment.'
// Linha acrescentada à mensagem de WhatsApp da fatura
export const AVISO_REAJUSTE_WHATS = '\n\n⚠️ *Atenção à data de vencimento:* pagamentos efetuados após o vencimento estarão sujeitos a reajuste.'

function dia(v: any): string {
  if (!v) return ''
  try {
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10)
    const d: Date = v?.toDate ? v.toDate() : v?.seconds ? new Date(v.seconds * 1000) : new Date(v)
    if (isNaN(d.getTime())) return ''
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  } catch { return '' }
}

export function mostrarAvisoReajuste(doc: any): boolean {
  if (!doc) return false
  if (doc.parcelas_ativo && doc.parcelas?.length > 0) return true
  const venc = dia(doc.data_vencimento)
  const emis = dia(doc.data_emissao || doc.created_at || doc.createdAt) || dia(new Date())
  return !!venc && venc > emis
}
