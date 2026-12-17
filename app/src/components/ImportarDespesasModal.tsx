import { useState } from 'react'
import { collection, doc, getDocs, query, Timestamp, where, writeBatch } from 'firebase/firestore'
import * as XLSX from 'xlsx'
import { db } from '@/lib/firebase'
import { useAuth } from '@/contexts/AuthContext'
import { CATEGORIAS_DESPESA } from '@/lib/despesas'
import { toast } from 'sonner'
import { X, Upload, AlertTriangle, Loader2 } from 'lucide-react'

/**
 * Importa despesas de uma planilha (ex.: extrato bancário classificado).
 * Colunas: Data, Descrição, Valor, Categoria (ou "Categoria sugerida"),
 * e opcionalmente "Lançar?" (só entram as linhas SIM) e "Conta"/"Observação".
 *
 * - Prévia antes de gravar; nada vai para o banco sem clicar em Importar.
 * - Cada linha ganha um extrato_id: importar o mesmo arquivo de novo não duplica.
 * - Avisa "possível duplicada" quando já existe despesa com o mesmo valor
 *   até 3 dias de distância (vem desmarcada).
 */

interface Linha {
  idx: number; data: Date | null; dataTxt: string; descricao: string; valor: number
  categoria: string; conta: string; obs: string; extratoId: string
  status: 'ok' | 'ja' | 'dup' | 'erro'; motivo: string; marcado: boolean
}

const norm = (s: any) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
const col = (r: any, ...nomes: string[]) => {
  const k = Object.keys(r).find(k => nomes.some(n => norm(k) === norm(n)))
  return k ? r[k] : undefined
}
const r2 = (n: number) => Math.round(n * 100) / 100
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function lerData(v: any, formato: 'us' | 'br'): Date | null {
  if (v instanceof Date && !isNaN(+v)) return new Date(v.getFullYear(), v.getMonth(), v.getDate(), 12)
  if (typeof v === 'number') { const p = XLSX.SSF.parse_date_code(v); return p ? new Date(p.y, p.m - 1, p.d, 12) : null }
  const s = String(v ?? '').trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], 12)
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/)
  if (m) {
    const a = +m[1], b = +m[2], y = +m[3] < 100 ? 2000 + +m[3] : +m[3]
    const [mes, dia] = formato === 'us' ? [a, b] : [b, a]
    if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null
    return new Date(y, mes - 1, dia, 12)
  }
  return null
}

function hash(s: string) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) }

export function ImportarDespesasModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { user } = useAuth()
  const [arquivo, setArquivo] = useState('')
  const [brutas, setBrutas] = useState<any[]>([])
  const [formato, setFormato] = useState<'us' | 'br'>('us')
  const [linhas, setLinhas] = useState<Linha[]>([])
  const [ignoradas, setIgnoradas] = useState(0)
  const [verificando, setVerificando] = useState(false)
  const [salvando, setSalvando] = useState(false)

  const preparar = async (rows: any[], fmt: 'us' | 'br') => {
    setVerificando(true)
    try {
      let ign = 0
      const base: Linha[] = []
      rows.forEach((r, idx) => {
        const lancar = col(r, 'Lançar?', 'Lancar?', 'Lançar', 'Lancar')
        if (lancar !== undefined && norm(lancar) !== 'sim') { ign++; return }
        const descricao = String(col(r, 'Descrição', 'Descricao', 'Description') ?? '').trim()
        const valorRaw = col(r, 'Valor', 'Amount', 'Value')
        let valor = typeof valorRaw === 'number' ? valorRaw : parseFloat(String(valorRaw ?? '').replace(/[$\s]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.'))
        valor = r2(Math.abs(valor || 0))
        const dataRaw = col(r, 'Data', 'Date')
        const data = lerData(dataRaw, fmt)
        const catIn = String(col(r, 'Categoria', 'Categoria sugerida', 'Category') ?? '').trim()
        const categoria = CATEGORIAS_DESPESA.find(c => norm(c) === norm(catIn)) || 'Outros'
        const conta = String(col(r, 'Conta', 'Account') ?? '').trim()
        const obs = String(col(r, 'Observação', 'Observacao', 'Obs') ?? '').trim()
        if (!descricao && !valor) { ign++; return }
        const erro = !data ? 'data inválida' : !descricao ? 'sem descrição' : valor <= 0 ? 'valor inválido' : ''
        const extratoId = hash(`${data ? ymd(data) : dataRaw}|${norm(descricao)}|${valor}|${conta}|${idx}`)
        base.push({ idx, data, dataTxt: data ? data.toLocaleDateString('pt-BR') : String(dataRaw ?? ''), descricao, valor, categoria, conta, obs, extratoId,
          status: erro ? 'erro' : 'ok', motivo: erro, marcado: !erro })
      })

      // Despesas que já existem no período (para não duplicar)
      const datas = base.filter(l => l.data).map(l => +l.data!)
      if (datas.length) {
        const ini = new Date(Math.min(...datas) - 4 * 864e5), fim = new Date(Math.max(...datas) + 4 * 864e5)
        const snap = await getDocs(query(collection(db, 'expenses'), where('data', '>=', Timestamp.fromDate(ini)), where('data', '<=', Timestamp.fromDate(fim))))
        const existentes = snap.docs.map(d => d.data())
        const ids = new Set(existentes.map(e => e.extrato_id).filter(Boolean))
        base.forEach(l => {
          if (l.status === 'erro') return
          if (ids.has(l.extratoId)) { l.status = 'ja'; l.motivo = 'já importada antes'; l.marcado = false; return }
          const parecida = existentes.find(e => Math.abs((Number(e.valor) || 0) - l.valor) < 0.005 &&
            e.data?.toDate && Math.abs(+e.data.toDate() - +l.data!) <= 3 * 864e5)
          if (parecida) { l.status = 'dup'; l.motivo = `possível duplicada: "${parecida.descricao}" (${parecida.data.toDate().toLocaleDateString('pt-BR')})`; l.marcado = false }
        })
      }
      setLinhas(base); setIgnoradas(ign)
    } catch (e) { console.error(e); toast.error('Erro ao conferir as despesas existentes. Tente de novo.') }
    finally { setVerificando(false) }
  }

  const lerArquivo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; if (!f) return
    const reader = new FileReader()
    reader.onload = ev => {
      try {
        const wb = XLSX.read(new Uint8Array(ev.target!.result as ArrayBuffer), { type: 'array' })
        const aba = wb.SheetNames.find(n => norm(n) === 'lancamentos') || wb.SheetNames[0]
        const rows: any[] = XLSX.utils.sheet_to_json(wb.Sheets[aba], { defval: '', raw: true })
        if (!rows.length) { toast.error('Planilha vazia.'); return }
        setArquivo(`${f.name} · aba "${aba}"`); setBrutas(rows); preparar(rows, formato)
      } catch { toast.error('Não consegui ler o arquivo.') }
    }
    reader.readAsArrayBuffer(f)
    e.target.value = ''
  }

  const trocarFormato = (f: 'us' | 'br') => { setFormato(f); if (brutas.length) preparar(brutas, f) }
  const set = (idx: number, p: Partial<Linha>) => setLinhas(ls => ls.map(l => l.idx === idx ? { ...l, ...p } : l))
  const aImportar = linhas.filter(l => l.marcado && l.status !== 'erro')
  const total = aImportar.reduce((s, l) => s + l.valor, 0)
  const porCat: Record<string, number> = {}
  aImportar.forEach(l => { porCat[l.categoria] = (porCat[l.categoria] || 0) + l.valor })

  const importar = async () => {
    if (!user || !aImportar.length) return
    if (!window.confirm(`Lançar ${aImportar.length} despesa(s), total $${total.toFixed(2)}?`)) return
    setSalvando(true)
    try {
      const lote = Date.now().toString(36)
      for (let i = 0; i < aImportar.length; i += 400) {
        const batch = writeBatch(db)
        aImportar.slice(i, i + 400).forEach(l => batch.set(doc(collection(db, 'expenses')), {
          descricao: l.descricao, valor: l.valor, categoria: l.categoria,
          data: Timestamp.fromDate(l.data!),
          vendedor_id: user.uid, vendedor_nome: (user as any).nome || '',
          created_at: Timestamp.now(),
          origem: 'extrato', conta: l.conta || null, observacao: l.obs || null,
          extrato_id: l.extratoId, extrato_arquivo: arquivo, importacao_lote: lote,
        }))
        await batch.commit()
      }
      toast.success(`${aImportar.length} despesa(s) lançadas.`)
      onSaved(); onClose()
    } catch (e) { console.error(e); toast.error('Erro ao lançar. Nada foi duplicado: importe o mesmo arquivo de novo para completar.') }
    finally { setSalvando(false) }
  }

  const badge: Record<Linha['status'], string> = { ok: '', ja: 'bg-gray-100 text-gray-500', dup: 'bg-amber-100 text-amber-700', erro: 'bg-red-100 text-red-600' }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-6xl max-h-[95vh] flex flex-col">
        <div className="px-5 py-4 border-b border-gray-100 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Importar despesas (Excel)</h2>
            <p className="text-xs text-gray-500">Colunas: Data, Descrição, Valor, Categoria. Se houver a coluna "Lançar?", só entram as linhas SIM. Importar o mesmo arquivo de novo não duplica.</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100"><X className="w-5 h-5 text-gray-500" /></button>
        </div>

        <div className="px-5 py-3 border-b border-gray-100 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#6F2738] text-white text-sm cursor-pointer hover:opacity-90">
            <Upload className="w-4 h-4" /> {arquivo ? 'Trocar planilha' : 'Escolher planilha'}
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={lerArquivo} />
          </label>
          {arquivo && <span className="text-xs text-gray-500">{arquivo}</span>}
          <div className="flex items-center gap-1 ml-auto text-xs">
            <span className="text-gray-500 mr-1">Datas no formato</span>
            {([['us', 'MM/DD (banco americano)'], ['br', 'DD/MM']] as const).map(([k, l]) => (
              <button key={k} onClick={() => trocarFormato(k)} className={`px-2.5 py-1 rounded-full border font-semibold ${formato === k ? 'bg-[#6F2738] text-white border-[#6F2738]' : 'border-gray-200 text-gray-600'}`}>{l}</button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-auto">
          {verificando ? (
            <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-[#6F2738]" /></div>
          ) : !linhas.length ? (
            <p className="p-10 text-center text-sm text-gray-500">Escolha a planilha para ver a prévia.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-gray-50 text-xs text-gray-400 uppercase z-10">
                <tr>
                  <th className="px-3 py-2 w-8"><input type="checkbox" checked={linhas.filter(l => l.status === 'ok').every(l => l.marcado)} onChange={e => setLinhas(ls => ls.map(l => l.status === 'ok' ? { ...l, marcado: e.target.checked } : l))} /></th>
                  <th className="px-3 py-2 text-left">Data</th>
                  <th className="px-3 py-2 text-left">Descrição</th>
                  <th className="px-3 py-2 text-right">Valor</th>
                  <th className="px-3 py-2 text-left">Categoria</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {linhas.map(l => (
                  <tr key={l.idx} className={l.status === 'erro' ? 'bg-red-50/50' : l.status === 'dup' ? 'bg-amber-50/50' : l.status === 'ja' ? 'opacity-60' : ''}>
                    <td className="px-3 py-1.5"><input type="checkbox" disabled={l.status === 'erro'} checked={l.marcado} onChange={e => set(l.idx, { marcado: e.target.checked })} /></td>
                    <td className="px-3 py-1.5 whitespace-nowrap text-gray-600">{l.dataTxt}</td>
                    <td className="px-3 py-1.5 text-gray-800">
                      {l.descricao}
                      {l.motivo && <span className={`ml-2 px-1.5 py-0.5 rounded text-[11px] ${badge[l.status]}`}>{l.status === 'dup' && <AlertTriangle className="inline w-3 h-3 mr-0.5" />}{l.motivo}</span>}
                    </td>
                    <td className="px-3 py-1.5 text-right font-semibold whitespace-nowrap">${l.valor.toFixed(2)}</td>
                    <td className="px-3 py-1.5">
                      <select value={l.categoria} onChange={e => set(l.idx, { categoria: e.target.value })} className="px-2 py-1 rounded-md border border-gray-200 text-xs bg-white">
                        {CATEGORIAS_DESPESA.map(c => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="px-5 py-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-gray-600">
            <b>{aImportar.length}</b> despesa(s) · <b>${total.toFixed(2)}</b>
            {ignoradas > 0 && <span className="text-gray-400"> · {ignoradas} linha(s) "NÃO" ignoradas</span>}
            {aImportar.length > 0 && <div className="text-xs text-gray-400">{Object.entries(porCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => `${c} $${v.toFixed(2)}`).join(' · ')}</div>}
          </div>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-4 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50">Cancelar</button>
            <button onClick={importar} disabled={salvando || verificando || !aImportar.length} className="px-4 py-2 rounded-xl bg-[#6F2738] text-white text-sm font-medium hover:opacity-90 disabled:opacity-50">
              {salvando ? 'Lançando...' : 'Lançar despesas'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
