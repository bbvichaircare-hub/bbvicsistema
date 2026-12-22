// SOMENTE LEITURA. Procura vendas de um produto para um cliente (nome do cliente só em hash; não imprime nomes).
import admin from 'firebase-admin'
import { createHash } from 'crypto'
admin.initializeApp({ projectId: 'bbvic-gestao-premium' })
const db = admin.firestore()
const h = s => createHash('sha256').update(s).digest('hex').slice(0, 16)
const ALVOS = new Set(['eeeb61a1a46a6f7c', '2d9ff0b012860f57', 'eaef8fecc1756252'])
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
const bate = nome => { const w = norm(nome).split(' '); for (let i = 0; i < w.length; i++) for (let n = 1; n <= 3 && i + n <= w.length; n++) if (ALVOS.has(h(w.slice(i, i + n).join(' ')))) return true; return false }
const dt = v => (v && v.toDate ? v.toDate().toISOString().slice(0, 10) : (v ? String(v).slice(0, 10) : '-'))
const clis = (await db.collection('clientes').get()).docs.filter(d => bate(d.data().nome) || bate(d.data().empresa) || bate(d.data().nome_empresa))
console.log('cadastros encontrados:', clis.length, clis.map(d => d.id).join(', '))
const prodItem = it => { const n = norm(it.produto_nome || it.nome); return n.includes('acidic') && n.includes('900') }
const vistos = new Set()
for (const col of ['invoices', 'estimates']) {
  console.log(`=== ${col}`)
  for (const c of clis) {
    const fs = (await db.collection(col).where('cliente_id', '==', c.id).get()).docs
    console.log(`cliente ${c.id}: ${fs.length} documentos`)
    for (const d of fs.sort((a, b) => dt(a.data().created_at).localeCompare(dt(b.data().created_at)))) {
      const f = d.data(); vistos.add(d.id)
      for (const it of (f.items || []).filter(prodItem)) console.log(`  ${f.numero} | emissão ${dt(f.data_emissao || f.created_at)} | criada ${dt(f.created_at)} | status ${f.status} | ${it.quantidade}x ${it.produto_nome || it.nome} | $${it.preco_unitario ?? it.preco ?? '-'}`)
    }
  }
}
console.log('=== produto(s) ACIDIC 900 no cadastro')
for (const d of (await db.collection('produtos').get()).docs.filter(d => prodItem({ nome: d.data().nome }))) console.log(' ', d.id, d.data().nome, '| estoque', d.data().estoque)
