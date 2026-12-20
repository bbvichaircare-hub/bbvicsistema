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
