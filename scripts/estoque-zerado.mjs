// SOMENTE LEITURA. Lista produtos Mirra (id, nome, estoque) e movimentos deles desde 21/12 à noite.
import admin from 'firebase-admin'
admin.initializeApp({ projectId: 'bbvic-gestao-premium' })
const db = admin.firestore()
const dt = v => (v && v.toDate ? v.toDate().toISOString().slice(0, 16) : '-')
const prods = (await db.collection('produtos').get()).docs.map(d => ({ id: d.id, ...d.data() }))
const alvo = prods.filter(p => /mirra|trend express|toner/i.test(String(p.nome || '')))
console.log('=== MIRRA', alvo.length, ' id|ativo|kit|estoque|codigo|nome')
for (const p of alvo.sort((a, b) => String(a.nome).localeCompare(String(b.nome)))) console.log(`${p.id}|${p.ativo !== false ? 1 : 0}|${p.eh_kit ? 1 : 0}|${p.estoque ?? ''}|${p.codigo_fornecedor || ''}|${p.nome}`)
const ids = new Set(alvo.map(p => p.id))
const movs = (await db.collection('movimentos_estoque').where('created_at', '>=', admin.firestore.Timestamp.fromDate(new Date('2026-12-21T20:00:00Z'))).get()).docs.map(d => d.data()).filter(m => ids.has(m.produto_id))
console.log('=== MOVIMENTOS DESDE 21/12 20:00Z', movs.length, ' data|produto_id|tipo|qtd|antes|depois')
for (const m of movs.sort((a, b) => dt(a.created_at).localeCompare(dt(b.created_at)))) console.log(`${dt(m.created_at)}|${m.produto_id}|${m.tipo}|${m.quantidade}|${m.estoque_antes}|${m.estoque_depois}|${String(m.observacao || '').replace(/\([^)]*\)/g, '').slice(0, 60)}`)
