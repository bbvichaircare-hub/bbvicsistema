// SOMENTE LEITURA. Faturas que aparecem como vencidas: por que (sem nomes de clientes).
import admin from 'firebase-admin'
admin.initializeApp({ projectId: 'bbvic-gestao-premium' })
const db = admin.firestore()
const pd = v => { if (!v) return null; if (v.toDate) { const d = v.toDate(); return d.getUTCHours() === 0 && d.getUTCMinutes() === 0 ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 17)) : d }
  const s = String(v); let m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/); if (m) return new Date(`${m[3]}-${m[2]}-${m[1]}T17:00:00Z`)
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return new Date(`${m[1]}-${m[2]}-${m[3]}T17:00:00Z`); const d = new Date(s); return isNaN(d) ? null : d }
const f10 = d => d ? d.toISOString().slice(0, 10) : '-'
const hoje = new Date(); hoje.setUTCHours(5, 0, 0, 0)
const venceu = d => d && d < hoje
const snap = await db.collection('invoices').get()
let vencidas = 0, suspeitas = 0
const motivos = {}
for (const doc of snap.docs) {
  const f = doc.data()
  if (['pago', 'cancelado', 'rascunho'].includes(f.status)) continue
  const saldo = (f.total || 0) - (f.deposit || 0) - (f.valor_pago || 0); if (saldo <= 0.01) continue
  const parc = Array.isArray(f.parcelas) && f.parcelas.length > 0 && f.parcelas_ativo !== false
  const vencInv = pd(f.data_vencimento ?? f.vencimento ?? f.due_date)
  let atrasada = false, motivo = ''
  if (parc) {
    const ab = f.parcelas.filter(p => p.status !== 'pago')
    const lidas = ab.map(p => ({ p, d: pd(p.data_vencimento ?? p.data ?? p.vencimento ?? p.due_date), dForm: pd(p.data) }))
    const venc = lidas.filter(x => venceu(x.d))
    atrasada = venc.length > 0
    if (atrasada) {
      if (venc.some(x => x.p.data_vencimento && x.dForm && !venceu(x.dForm))) motivo = 'parcela com campo antigo data_vencimento (data do formulário está no futuro)'
      else if (f.parcelas_ativo === undefined) motivo = 'parcelas sem parcelas_ativo (formulário não mostra as parcelas)'
      else if (vencInv && !venceu(vencInv)) motivo = 'vencimento da fatura no futuro, mas parcela em aberto vencida'
      else motivo = 'parcela vencida'
      if (motivo !== 'parcela vencida') { suspeitas++; console.log(f.numero, '|', f.status, '| venc fatura', f10(vencInv), '| parcelas_ativo', f.parcelas_ativo, '|', motivo)
        for (const p of f.parcelas) console.log('   parcela', p.numero, p.status, '| data', p.data ?? '-', '| data_vencimento', p.data_vencimento ? f10(pd(p.data_vencimento)) : '-', '| valor', p.valor, '| pago', p.valor_pago || 0) }
    } else if (vencInv && venceu(vencInv)) { /* parcelada: a regra usa só as parcelas */ }
  } else {
    if (vencInv) atrasada = venceu(vencInv)
    else { const e = pd(f.data_emissao ?? f.created_at); if (e) { const l = new Date(e); l.setDate(l.getDate() + 30); atrasada = venceu(l); motivo = 'sem data de vencimento: usa emissão + 30 dias' } }
    if (atrasada && Array.isArray(f.parcelas) && f.parcelas.length && f.parcelas_ativo === false) motivo = motivo || 'parcelamento desligado; vale o vencimento da fatura'
    if (atrasada && motivo) { suspeitas++; console.log(f.numero, '|', f.status, '| venc fatura', f10(vencInv), '|', motivo) }
  }
  if (atrasada) { vencidas++; motivos[motivo || (parc ? 'parcela vencida' : 'vencimento da fatura passou')] = (motivos[motivo || (parc ? 'parcela vencida' : 'vencimento da fatura passou')] || 0) + 1 }
}
console.log('=== total faturas', snap.size, '| vencidas', vencidas, '| suspeitas', suspeitas)
console.log(motivos)
