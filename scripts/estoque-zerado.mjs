// SOMENTE LEITURA. Lista produtos ativos com estoque zerado ou negativo (só dados de produtos).
import admin from 'firebase-admin'
admin.initializeApp({ projectId: 'bbvic-gestao-premium' })
const prods = (await admin.firestore().collection('produtos').get()).docs.map(d => ({ id: d.id, ...d.data() }))
const ativos = prods.filter(p => p.ativo !== false && !p.eh_kit)
const neg = ativos.filter(p => (Number(p.estoque) || 0) < 0).sort((a, b) => (a.estoque || 0) - (b.estoque || 0))
const zero = ativos.filter(p => (Number(p.estoque) || 0) === 0)
console.log(`PRODUTOS: ${prods.length} | ativos (sem kits): ${ativos.length} | kits: ${prods.filter(p => p.eh_kit).length}`)
console.log(`\n=== NEGATIVOS (${neg.length}) ===`); neg.forEach(p => console.log(`${p.estoque}\t${p.nome}\t[${p.categoria || '-'}]`))
console.log(`\n=== ZERADOS (${zero.length}) ===`); zero.sort((a, b) => (a.nome || '').localeCompare(b.nome || '')).forEach(p => console.log(`0\t${p.nome}\t[${p.categoria || '-'}]`))
const kitsSemItens = prods.filter(p => p.eh_kit && p.ativo !== false && p.kit_tipo !== 'escolha' && !(Array.isArray(p.kit_itens) && p.kit_itens.length))
console.log(`\n=== KITS SEM ITENS CADASTRADOS (${kitsSemItens.length}) ===`); kitsSemItens.forEach(p => console.log(p.nome))

// Lista para conferir contagens (só produtos): id | codigo_fornecedor | estoque | nome
console.log('\n=== LISTA PRODUTOS ===')
prods.filter(p => p.ativo !== false).forEach(p => console.log(`${p.id}|${p.codigo_fornecedor || ''}|${Number(p.estoque) || 0}|${p.eh_kit ? 'KIT' : ''}|${p.nome}`))

// Produtos ativos com preço de venda ou custo zerado (só dados de produtos)
const dt = v => (v && v.toDate ? v.toDate().toISOString().slice(0, 16) : (v ? String(v).slice(0, 16) : '-'))
const semPreco = prods.filter(p => p.ativo !== false && (!(Number(p.preco || p.preco_venda) > 0) || !(Number(p.preco_custo) > 0)))
console.log(`\n=== SEM PRECO DE VENDA OU CUSTO (${semPreco.length}) === venda|custo|estoque|criado|alterado|campos|nome`)
semPreco.sort((a, b) => (a.nome || '').localeCompare(b.nome || '')).forEach(p => console.log(`${Number(p.preco || p.preco_venda) || 0}|${Number(p.preco_custo) || 0}|${Number(p.estoque) || 0}|${dt(p.created_at || p.criado_em)}|${dt(p.updated_at)}|${Object.keys(p).filter(k => /orig|import|fonte/i.test(k)).map(k => k + '=' + String(p[k]).slice(0, 30)).join(',')}|${p.eh_kit ? 'KIT ' : ''}${p.nome}`))

// Produtos com estoque (só dados de produtos): estoque|venda|custo|categoria|codigo|nome
console.log('\n=== COM ESTOQUE ===')
prods.filter(p => p.ativo !== false && !p.eh_kit && (Number(p.estoque) || 0) > 0)
  .sort((a, b) => (a.nome || '').localeCompare(b.nome || ''))
  .forEach(p => console.log(`${Number(p.estoque) || 0}|${Number(p.preco || p.preco_venda) || 0}|${Number(p.preco_custo) || 0}|${p.categoria || ''}|${p.codigo_fornecedor || ''}|${p.nome}`))

// Vendas desde a importação da contagem (17/12 20:30 Boston). Sem nomes de clientes.
const desde = new Date('2026-12-18T01:30:00Z')
const tsd = v => (v && v.toDate ? v.toDate() : (v && typeof v.seconds === 'number' ? new Date(v.seconds * 1000) : null))
const invs = (await admin.firestore().collection('invoices').where('created_at', '>=', admin.firestore.Timestamp.fromDate(desde)).get()).docs.map(d => ({ id: d.id, ...d.data() }))
console.log(`\n=== FATURAS DESDE A CONTAGEM (${invs.length}) === numero|criada|status|estoque_baixado|devolvido|itens`)
invs.sort((a, b) => tsd(a.created_at) - tsd(b.created_at)).forEach(f => console.log(`${f.numero}|${tsd(f.created_at)?.toISOString().slice(0, 16)}|${f.status}|${f.estoque_baixado === true}|${f.estoque_devolvido === true}|${(f.items || f.itens || []).map(i => `${i.quantidade}x ${i.nome || i.descricao || i.produto_id}`).join('; ')}`))
const movs = (await admin.firestore().collection('movimentos_estoque').where('created_at', '>=', admin.firestore.Timestamp.fromDate(desde)).get()).docs.map(d => d.data())
console.log(`\n=== MOVIMENTOS DE ESTOQUE DESDE A CONTAGEM (${movs.length}) === quando|tipo|qtd|antes|depois|produto|obs`)
movs.sort((a, b) => tsd(a.created_at) - tsd(b.created_at)).forEach(m => console.log(`${tsd(m.created_at)?.toISOString().slice(0, 16)}|${m.tipo || ''}|${m.quantidade ?? m.delta ?? ''}|${m.estoque_antes ?? ''}|${m.estoque_depois ?? ''}|${m.produto_nome || m.produto_id}|${String(m.observacao || m.motivo || '').slice(0, 90)}`))

console.log(`\n=== CONTAGEM (${ativos.length}) === categoria|codigo|estoque|nome`)
ativos.forEach(p => console.log(`${String(p.categoria || '').trim()}|${p.codigo_fornecedor || p.codigo || ''}|${Number(p.estoque) || 0}|${p.nome}`))

const desdeC = new Date('2026-12-19T00:00:00Z')
const comps = (await admin.firestore().collection('compras').get()).docs.map(d => ({ id: d.id, ...d.data() })).filter(c => (tsd(c.created_at) || 0) >= desdeC)
console.log(`\n=== COMPRAS RECENTES (${comps.length}) === criada|fornecedor|nota|total|subtotal|frete|acresc|desc|vencimento|itens`)
for (const c of comps.sort((a, b) => tsd(a.created_at) - tsd(b.created_at))) {
  console.log(`${tsd(c.created_at)?.toISOString().slice(0, 16)}|${c.fornecedor}|${c.numero_nota || ''}|${c.total}|${c.subtotal_itens ?? ''}|${c.frete ?? ''}|${c.acrescimo ?? ''}|${c.desconto ?? ''}|${tsd(c.data_vencimento)?.toISOString().slice(0, 10)}|${(c.items || []).map(i => `${i.quantidade}x ${i.produto_nome} @${i.preco_custo}${i.custo_final ? '->' + i.custo_final : ''}`).join('; ')}`)
  const cps = (await admin.firestore().collection('contas_pagar').where('compra_id', '==', c.id).get()).docs.map(d => d.data())
  console.log(`   contas_pagar: ${cps.map(x => `${x.valor} ${x.status}`).join(', ') || 'NENHUMA'}`)
}
const movsC = (await admin.firestore().collection('movimentos_estoque').where('created_at', '>=', admin.firestore.Timestamp.fromDate(desdeC)).get()).docs.map(d => d.data()).filter(m => String(m.observacao || '').startsWith('Compra'))
console.log(`\n=== MOVIMENTOS DE COMPRA (${movsC.length}) === quando|qtd|antes|depois|produto|obs`)
movsC.sort((a, b) => tsd(a.created_at) - tsd(b.created_at)).forEach(m => console.log(`${tsd(m.created_at)?.toISOString().slice(0, 16)}|${m.quantidade}|${m.estoque_antes}|${m.estoque_depois}|${m.produto_nome}|${m.observacao}`))
