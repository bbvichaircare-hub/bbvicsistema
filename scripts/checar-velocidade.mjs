// SOMENTE LEITURA. Confere se "faturas recentes + faturas em aberto" cobre os numeros do Dashboard.
// Imprime apenas contagens e totais (sem nomes de clientes).
import admin from 'firebase-admin'
admin.initializeApp({ projectId: 'bbvic-gestao-premium' })
const db = admin.firestore()
const tipo = v => v == null ? 'vazio' : (v instanceof admin.firestore.Timestamp ? 'Timestamp' : typeof v === 'object' && typeof v.seconds === 'number' ? 'obj{seconds}' : typeof v)
const dt = v => { if (!v) return null; if (v.toDate) return v.toDate(); if (typeof v === 'object' && typeof v.seconds === 'number') return new Date(v.seconds * 1000); const d = new Date(v); return isNaN(d) ? null : d }
const cont = (arr, f) => arr.reduce((m, x) => { const k = f(x); m[k] = (m[k] || 0) + 1; return m }, {})

for (const col of ['invoices', 'estimates']) {
  const docs = (await db.collection(col).get()).docs.map(d => d.data())
  console.log(`\n=== ${col}: ${docs.length} documentos ===`)
  console.log('tipo de created_at:', JSON.stringify(cont(docs, d => tipo(d.created_at))))
  console.log('tipo de data_emissao:', JSON.stringify(cont(docs, d => tipo(d.data_emissao))))
  console.log('status:', JSON.stringify(cont(docs, d => String(d.status))))
  if (col === 'invoices') {
    console.log('tipo de data_pagamento:', JSON.stringify(cont(docs, d => tipo(d.data_pagamento))))
    for (const meses of [3, 6, 13]) {
      const corte = new Date(); corte.setMonth(corte.getMonth() - meses); corte.setDate(1); corte.setHours(0, 0, 0, 0)
      const fora = docs.filter(d => !(d.created_at instanceof admin.firestore.Timestamp && d.created_at.toDate() >= corte) && ['pago', 'cancelado'].includes(d.status))
      const pagoRecente = fora.filter(d => { const p = dt(d.data_pagamento || d.updated_at); return d.status === 'pago' && p && p >= corte })
      console.log(`corte ${meses} meses: fora do subconjunto=${fora.length}; dessas, pagas DEPOIS do corte=${pagoRecente.length}`)
    }
  }
}
const kb = s => Math.round(JSON.stringify(s).length / 1024)
const inv = await db.collection('invoices').get()
console.log(`\ntamanho aproximado das faturas: ${kb(inv.docs.map(d => d.data()))} KB`)
for (const col of ['clientes', 'expenses', 'produtos', 'notificacoes', 'agenda']) {
  const c = (await db.collection(col).count().get()).data().count
  console.log(`${col}: ${c}`)
}
