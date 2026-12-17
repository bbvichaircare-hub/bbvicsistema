// Diagnostico SOMENTE LEITURA dos acessos da equipe. Nao altera nada.
// Mostra so dados dos usuarios do sistema (sem nomes de clientes).
import admin from 'firebase-admin'
admin.initializeApp({ projectId: 'bbvic-gestao-premium' })
const db = admin.firestore()

const users = (await db.collection('users').get()).docs.map(d => ({ uid: d.id, ...d.data() }))
const cont = async (col, uid) => (await db.collection(col).where('vendedor_id', '==', uid).count().get()).data().count
const total = async col => (await db.collection(col).count().get()).data().count
console.log(`Totais no banco: clientes=${await total('clientes')} faturas=${await total('invoices')} orcamentos=${await total('estimates')}`)
for (const u of users) {
  const authU = await admin.auth().getUser(u.uid).then(a => a, () => null)
  console.log('\n---', u.nome || '(sem nome)', '---')
  console.log(' role:', JSON.stringify(u.role), '| ativo:', JSON.stringify(u.ativo), '| ver_todos_clientes:', JSON.stringify(u.ver_todos_clientes))
  console.log(' permissoes:', JSON.stringify(u.permissoes ?? null))
  console.log(' login no Auth:', authU ? `existe${authU.disabled ? ' (DESATIVADO)' : ''}, ultimo acesso ${authU.metadata.lastSignInTime || 'nunca'}` : 'NAO EXISTE com este uid')
  console.log(` registros com vendedor_id dela/dele: clientes=${await cont('clientes', u.uid)} faturas=${await cont('invoices', u.uid)} orcamentos=${await cont('estimates', u.uid)}`)
  const outros = Object.keys(u).filter(k => !['uid','nome','email','role','ativo','ver_todos_clientes','permissoes','telefone','foto_url','avatar_url','comissao_percentual','created_at','updated_at','created_by','last_login'].includes(k))
  if (outros.length) console.log(' outros campos:', outros.join(', '))
}
