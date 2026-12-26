// SOMENTE LEITURA. Situação do envio automático de vendas para o CRM (sem nomes de clientes).
import admin from 'firebase-admin'
admin.initializeApp({ projectId: 'bbvic-gestao-premium' })
const db = admin.firestore()
const m = await db.doc('crm_config/sync_vendas').get()
console.log('marca sync_vendas:', m.exists ? m.data().ate?.toDate?.().toISOString() : '(não existe)')
const imps = await db.collection('crm_importacoes').get()
for (const d of imps.docs) { const x = d.data(); console.log(d.id, '|', x.status, '|', x.periodo, '| clientes', (x.clientes || []).length, '| atualizados', x.atualizados, '| novos', x.novos, '| fim', x.fim) }
console.log('crm_clientes:', (await db.collection('crm_clientes').count().get()).data().count)
const desde = admin.firestore.Timestamp.fromDate(new Date(Date.now() - 6 * 3600 * 1000))
const inv = await db.collection('invoices').where('created_at', '>=', desde).get()
for (const d of inv.docs) { const f = d.data(); console.log('fatura últimas 6h:', f.numero, f.status, f.created_at?.toDate?.().toISOString(), '| vendedor', f.vendedor_nome || '-') }
