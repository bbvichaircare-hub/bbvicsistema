// ============================================
// CRM DE VENDAS (o mesmo CRM que já era usado, agora dentro do sistema)
// ============================================

import { useEffect, useRef, useState } from 'react'
import { collection, doc, getDoc, getDocs, limit, query, writeBatch, where, Timestamp, runTransaction } from 'firebase/firestore'
import { toast } from 'sonner'
import { Upload, X, Loader2 } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { db } from '@/lib/firebase'
import { criarPonteCrm, caminhoCrm } from '@/lib/crmPonte'

declare global {
  interface Window { __bbvicCrm?: ReturnType<typeof criarPonteCrm> }
}

// Arquivo exportado do CRM antigo: { colecoes: { "clientes": { id: dados }, "data/users/<uid antigo>": {...}, ... } }
interface Pacote { colecoes: Record<string, Record<string, any>> }
interface Pessoa { uid: string; nome: string }

const COLECOES_OK = ['clientes', 'leads', 'campanhas', 'fin', 'config', 'equipe', 'importacoes']

export function CrmVendas() {
  const { user, isAdmin } = useAuth()
  const [pronto, setPronto] = useState(false)
  const [recarga, setRecarga] = useState(0)

  useEffect(() => {
    if (!user) return
    const total = !isAdmin && (user as any).crm_total === true
    window.__bbvicCrm = criarPonteCrm({ uid: user.uid, nome: user.nome || '', admin: isAdmin, total })
    // Admin: antes de abrir o CRM, manda para ele as faturas novas (o CRM processa ao abrir)
    if (isAdmin || total) {
      const limite = new Promise(res => setTimeout(res, 8000))
      Promise.race([enviarVendasParaCrm().catch(e => console.error('sync CRM', e)), limite]).finally(() => setPronto(true))
    } else setPronto(true)
    return () => { delete window.__bbvicCrm }
  }, [user?.uid, user?.nome, isAdmin, (user as any)?.crm_total])

  if (!pronto) return null
  return (
    <div className="space-y-2">
      {isAdmin && <ImportarCrmAntigo onFeito={() => setRecarga(r => r + 1)} />}
      <div className="rounded-xl overflow-hidden border border-gray-200 bg-white" style={{ height: 'calc(100dvh - 7rem)' }}>
        <iframe
          key={`${user?.uid}-${recarga}`}
          src="/crm-vendas/index.html"
          title="CRM de vendas"
          className="w-full h-full border-0 block"
        />
      </div>
    </div>
  )
}

// Vendas do sistema -> CRM, automático.
// Junta as faturas ainda não enviadas (por cliente) e deixa um "relatório de vendas"
// pendente em crm_importacoes, no mesmo formato que o CRM já sabe processar: ao abrir,
// ele atualiza última compra, histórico e campanha "recorrentes" de cada cliente.
const INICIO_SYNC = new Date('2026-12-16T00:00:00') // o último relatório importado no CRM ia até 15/12
// O primeiro envio automático (26/12) não guardou a lista de faturas: o que foi criado antes disto já foi enviado
const LEGADO_ATE = new Date('2026-12-26T04:47:51Z')
const JANELA_DIAS = 45
async function enviarVendasParaCrm() {
  // CRM ainda vazio (dados antigos não importados): espera a importação para não duplicar clientes
  if ((await getDocs(query(collection(db, 'crm_clientes'), limit(1)))).empty) return
  const marca = doc(db, 'crm_config', 'sync_vendas')
  const agora = new Date()
  const ultima = (m: any): number => m.exists() ? ((m.data() as any).ate?.toDate?.()?.getTime() || 0) : 0
  const antes = ultima(await getDoc(marca))
  if (agora.getTime() - antes < 5 * 60 * 1000) return // no máximo a cada 5 min
  // Faturas dos últimos dias + as que já foram enviadas (cada envio guarda os IDs).
  // Assim um rascunho que depois vira fatura enviada/paga também sobe.
  const desde = new Date(Math.max(INICIO_SYNC.getTime(), agora.getTime() - JANELA_DIAS * 86400000))
  const [snap, envios] = await Promise.all([
    getDocs(query(collection(db, 'invoices'), where('created_at', '>=', Timestamp.fromDate(desde)))),
    getDocs(query(collection(db, 'crm_importacoes'), where('automatico', '==', true))),
  ])
  const enviadas = new Set<string>()
  envios.docs.forEach(d => ((d.data() as any).faturas || []).forEach((id: string) => enviadas.add(id)))
  const novas = snap.docs.filter(d => {
    const f = d.data() as any
    if (['cancelado', 'rascunho'].includes(f.status) || !f.cliente_nome || enviadas.has(d.id)) return false
    const criada = f.created_at?.toDate?.() as Date | undefined
    return !!criada && criada >= LEGADO_ATE
  })
  // Reserva numa transação (se outra pessoa acabou de mandar, não manda de novo)
  const reservado = await runTransaction(db, async t => {
    if (ultima(await t.get(marca)) !== antes) return false
    t.set(marca, { ate: Timestamp.fromDate(agora) }, { merge: true })
    return true
  })
  if (!reservado || !novas.length) return
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const N = (s: string) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/\*\*/g, ' ').replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
  const porCliente = new Map<string, any>()
  let primeira = agora
  for (const d of novas) {
    const f = d.data() as any
    const quando = (f.data_emissao?.toDate?.() || f.created_at?.toDate?.() || agora) as Date
    if (quando < primeira) primeira = quando
    const dia = ymd(quando)
    const primeiro = String(f.vendedor_nome || '').trim().split(/\s+/)[0] || ''
    const vend = primeiro ? primeiro.charAt(0).toUpperCase() + primeiro.slice(1).toLowerCase() : 'Julieth'
    const k = N(f.cliente_nome)
    const c = porCliente.get(k) || { nome: String(f.cliente_nome).trim(), norm: k, datas: [] as string[], fats: 0, total: 0, ultima: '', vend, vendasFat: [] as any[] }
    if (!c.datas.includes(dia)) c.datas.push(dia)
    c.fats++; c.total = Math.round((c.total + (Number(f.total) || 0)) * 100) / 100
    if (dia >= c.ultima) { c.ultima = dia; c.vend = vend }
    // Cada fatura vira uma venda na aba "Vendas e pagamentos" do CRM
    c.vendasFat.push({ id: d.id, numero: f.numero || '', data: dia, total: Number(f.total) || 0, vend,
      pagamento: f.status === 'pago' ? (f.forma_pagamento_recebido || 'Pago') : 'A prazo' })
    porCliente.set(k, c)
  }
  const clientes = [...porCliente.values()].map(c => ({ ...c, datas: c.datas.sort() }))
  const br = (d: Date) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
  await writeBatch(db).set(doc(db, 'crm_importacoes', 'auto_' + agora.getTime()), {
    tipo: 'vendas', status: 'pendente', criado: ymd(agora), automatico: true,
    periodo: `${br(primeira)} a ${br(agora)}`, clientes, faturas: novas.map(d => d.id),
  }).commit()
}

// Só o administrador vê. Lê o arquivo .json com os dados do CRM antigo e grava
// nas coleções crm_* com os mesmos IDs. A lista de cada pessoa da equipe vai para
// o usuário do sistema escolhido na tela.
function ImportarCrmAntigo({ onFeito }: { onFeito: () => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const [vazio, setVazio] = useState<boolean | null>(null)
  const [pacote, setPacote] = useState<Pacote | null>(null)
  const [pessoas, setPessoas] = useState<Pessoa[]>([])
  const [mapa, setMapa] = useState<Record<string, string>>({})
  const [gravando, setGravando] = useState(false)
  const [progresso, setProgresso] = useState('')

  useEffect(() => {
    getDocs(query(collection(db, 'crm_clientes'), limit(1)))
      .then(s => setVazio(s.empty)).catch(() => setVazio(null))
  }, [])

  const uidsAntigos = pacote
    ? [...new Set([
        ...Object.keys(pacote.colecoes).filter(p => p.startsWith('data/users/')).map(p => p.split('/')[2]),
        ...Object.keys(pacote.colecoes.equipe || {}),
      ])]
    : []

  const abrirArquivo = async (f: File) => {
    try {
      const p = JSON.parse(await f.text()) as Pacote
      if (!p || typeof p.colecoes !== 'object') throw new Error('formato')
      const invalidas = Object.keys(p.colecoes).filter(c => !COLECOES_OK.includes(c) && !/^data\/users\/[\w-]+$/.test(c))
      if (invalidas.length) throw new Error('Coleções desconhecidas: ' + invalidas.join(', '))
      const us = await getDocs(collection(db, 'users'))
      const lista = us.docs.map(d => ({ uid: d.id, nome: String(d.data().nome || '') })).filter(x => x.nome)
        .sort((a, b) => a.nome.localeCompare(b.nome))
      setPessoas(lista)
      // Sugere a pessoa do sistema pelo primeiro nome cadastrado na equipe do CRM antigo
      const sug: Record<string, string> = {}
      for (const [old, d] of Object.entries(p.colecoes.equipe || {})) {
        const primeiro = String((d as any).nome || '').trim().split(/\s+/)[0].toLowerCase()
        const achou = lista.filter(x => x.nome.trim().split(/\s+/)[0].toLowerCase() === primeiro)
        if (primeiro && achou.length === 1) sug[old] = achou[0].uid
      }
      setMapa(sug)
      setPacote(p)
    } catch (e: any) {
      toast.error('Arquivo inválido. ' + (e?.message && e.message !== 'formato' ? e.message : 'Use o arquivo do CRM enviado pelo Claude.'))
    }
  }

  const gravar = async () => {
    if (!pacote) return
    const faltam = uidsAntigos.filter(u => !mapa[u])
    if (faltam.length) { toast.error('Escolha a pessoa do sistema para cada lista da equipe.'); return }
    const escritas: [string, any][] = []
    for (const [col, docs] of Object.entries(pacote.colecoes)) {
      let destino = col
      if (col.startsWith('data/users/')) destino = 'data/users/' + mapa[col.split('/')[2]]
      for (const [id, dados] of Object.entries(docs)) {
        const idFinal = col === 'equipe' ? mapa[id] : id
        escritas.push([caminhoCrm(destino) + '/' + idFinal, dados])
      }
    }
    if (!window.confirm(`Gravar ${escritas.length} registros do CRM no sistema?` + (vazio === false ? '\n\nATENÇÃO: o CRM do sistema já tem dados. Os registros com o mesmo ID serão substituídos.' : ''))) return
    setGravando(true)
    try {
      for (let i = 0; i < escritas.length; i += 400) {
        const b = writeBatch(db)
        escritas.slice(i, i + 400).forEach(([p, d]) => b.set(doc(db, p), JSON.parse(JSON.stringify(d))))
        await b.commit()
        setProgresso(`${Math.min(i + 400, escritas.length)} de ${escritas.length}`)
      }
      toast.success(`CRM importado: ${escritas.length} registros.`)
      setPacote(null); setVazio(false); onFeito()
    } catch (e: any) {
      toast.error('Erro ao gravar: ' + (e?.message || e) + '. O que já foi gravado fica; pode importar de novo o mesmo arquivo.')
    } finally { setGravando(false); setProgresso('') }
  }

  return (
    <>
      <div className="flex items-center justify-end gap-2">
        {vazio && <span className="text-xs text-amber-700">O CRM do sistema ainda está vazio.</span>}
        <button
          onClick={() => ref.current?.click()}
          className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[#6F2738]/40 text-[#6F2738] text-xs hover:bg-[#6F2738]/5"
        >
          <Upload className="w-3.5 h-3.5" /> Importar dados do CRM antigo
        </button>
        <input ref={ref} type="file" accept=".json,application/json" className="hidden"
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) abrirArquivo(f) }} />
      </div>

      {pacote && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg max-h-[90vh] overflow-auto p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-gray-900">Importar dados do CRM antigo</h2>
              <button onClick={() => !gravando && setPacote(null)}><X className="w-5 h-5 text-gray-400" /></button>
            </div>
            <table className="w-full text-sm">
              <tbody>
                {Object.entries(pacote.colecoes).map(([c, d]) => (
                  <tr key={c} className="border-b border-gray-100">
                    <td className="py-1.5 text-gray-600">{c.startsWith('data/users/') ? 'Lista da equipe' : c}</td>
                    <td className="py-1.5 text-right font-medium">{Object.keys(d).length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {uidsAntigos.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium text-gray-800">De quem é cada lista da equipe?</p>
                {uidsAntigos.map(old => {
                  const nomeAntigo = (pacote.colecoes.equipe || {})[old]?.nome || old
                  const qtd = Object.keys(pacote.colecoes['data/users/' + old] || {}).length
                  return (
                    <div key={old} className="flex items-center gap-2 text-sm">
                      <span className="w-40 text-gray-600">{nomeAntigo} ({qtd} clientes)</span>
                      <select value={mapa[old] || ''} onChange={e => setMapa(m => ({ ...m, [old]: e.target.value }))}
                        className="flex-1 border border-gray-300 rounded-lg px-2 py-1.5">
                        <option value="">Escolha…</option>
                        {pessoas.map(p => <option key={p.uid} value={p.uid}>{p.nome}</option>)}
                      </select>
                    </div>
                  )
                })}
                <p className="text-xs text-gray-500">Lembre de ligar a chave "CRM de Vendas" no cadastro dessa pessoa (Vendedores → editar).</p>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button disabled={gravando} onClick={() => setPacote(null)} className="px-4 py-2 rounded-xl border text-sm">Cancelar</button>
              <button disabled={gravando} onClick={gravar} className="px-4 py-2 rounded-xl bg-[#6F2738] text-white text-sm flex items-center gap-2">
                {gravando && <Loader2 className="w-4 h-4 animate-spin" />} {gravando ? `Gravando ${progresso}` : 'Importar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
