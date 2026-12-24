// SOMENTE LEITURA. Confere se faturas vindas de orçamento baixaram estoque (sem nomes de clientes).
import admin from 'firebase-admin'
admin.initializeApp({ projectId: 'bbvic-gestao-premium' })
const db = admin.firestore()
const dt = v => (v && v.toDate ? v.toDate().toISOString().slice(0, 16) : '-')
const semNome = s => String(s || '').replace(/\([^)]*\)/g, '').trim()
const alvo = 'INV-1797886958191'
const q = await db.collection('invoices').where('numero', '==', alvo).get()
console.log('=== FATURA ALVO', alvo, 'encontradas:', q.size)
for (const d of q.docs) {
  const f = d.data()
  console.log('id', d.id, '| status', f.status, '| estoque_baixado', f.estoque_baixado, '| estimate_origem?', !!f.estimate_origem, '| criada', dt(f.created_at), '| itens', (f.items || []).length)
  for (const it of f.items || []) console.log('  item:', it.quantidade, 'x', it.produto_nome || it.nome, '| produto_id?', !!it.produto_id)
  let est = null
  if (f.estimate_origem) { const e = await db.collection('estimates').doc(f.estimate_origem).get(); est = e.exists ? e.data() : null
    console.log('orçamento:', est?.numero, '| status', est?.status, '| estoque_baixado', est?.estoque_baixado) }
  const ms = (await db.collection('movimentos_estoque').where('created_at', '>=', f.created_at || admin.firestore.Timestamp.fromDate(new Date('2026-12-20'))).get()).docs.map(x => x.data())
  const meus = ms.filter(m => String(m.observacao || '').includes(alvo) || (est?.numero && String(m.observacao || '').includes(est.numero)))
  console.log('movimentos ligados:', meus.length)
  for (const m of meus) console.log('  mov:', dt(m.created_at), m.tipo, m.quantidade, m.produto_nome, m.estoque_antes, '->', m.estoque_depois, '|', semNome(m.observacao))
  for (const it of f.items || []) if (it.produto_id) { const p = await db.collection('produtos').doc(it.produto_id).get(); console.log('  estoque atual:', p.data()?.nome, p.data()?.estoque) }
}
console.log('=== OUTRAS FATURAS DE ORÇAMENTO SEM BAIXA (desde 18/12)')
const invs = (await db.collection('invoices').where('created_at', '>=', admin.firestore.Timestamp.fromDate(new Date('2026-12-18T00:00:00Z'))).get()).docs.map(d => d.data())
for (const f of invs.filter(f => f.estimate_origem && !f.estoque_baixado && f.status !== 'cancelado')) console.log(f.numero, '|', f.status, '|', dt(f.created_at), '| itens', (f.items || []).length)
