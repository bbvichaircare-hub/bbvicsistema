import { useMemo, useState } from 'react'
import { doc, Timestamp, writeBatch } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { toast } from 'sonner'
import * as XLSX from 'xlsx'
import { X, Upload, Search, Download, Save } from 'lucide-react'
import { tokens, similaridade } from '@/lib/matchProdutos'
import { pareceKit } from '@/lib/custoKit'

/**
 * Atualiza o CUSTO dos produtos a partir de uma lista de preços do fornecedor (Excel/CSV).
 * - Custo novo = preço do fornecedor + frete % (padrão 6%).
 * - Liga cada produto do sistema ao item da lista pelo código (se já salvo) ou pelo nome.
 * - Só grava preco_custo (+ margem e código do fornecedor). NÃO altera preço de venda.
 * - Lista os produtos cujo preço de venda está diferente do "Salon Price" da lista.
 * - Filtro "Venda abaixo do Salon": permite subir a venda até o Salon só nos
 *   produtos que você marcar (nada vem marcado), com backup.
 * - Kits, combos e caixas ficam fora (o custo deles é calculado em "Custo dos kits").
 */

interface ItemLista { codigo: string; nome: string; custo: number; salon: number | null; t: ReturnType<typeof tokens> }
interface Props { produtos: any[]; onClose: () => void; onSaved: () => void }

const ALTA = 0.6, MEDIA = 0.4
const r2 = (n: number) => Math.round(n * 100) / 100
const fmt = (n: number | null | undefined) => n === null || n === undefined || isNaN(n) ? '—' : `$${n.toFixed(2)}`
const num = (v: any): number | null => {
  if (v === undefined || v === null || v === '') return null
  const n = parseFloat(String(v).replace(/[$\s]/g, '').replace(',', '.'))
  return isNaN(n) ? null : n
}
const col = (row: any, ...keys: string[]) => {
  const ks = Object.keys(row)
  for (const k of keys) { const f = ks.find(x => x.toLowerCase().trim() === k.toLowerCase()); if (f && row[f] !== '') return row[f] }
  return undefined
}

export function CustosListaModal({ produtos, onClose, onSaved }: Props) {
  const [lista, setLista] = useState<ItemLista[]>([])
  const [arquivo, setArquivo] = useState('')
  const [frete, setFrete] = useState('6')
  const [escolha, setEscolha] = useState<Record<string, string>>({}) // produtoId → codigo da lista ('' = nenhum)
  const [marcado, setMarcado] = useState<Record<string, boolean>>({})
  const [filtro, setFiltro] = useState<'muda' | 'abaixo' | 'venda' | 'conferir' | 'sem' | 'todos'>('muda')
  const [subir, setSubir] = useState<Record<string, boolean>>({}) // produtoId → subir venda ao Salon
  const [busca, setBusca] = useState('')
  const [salvando, setSalvando] = useState(false)

  const candidatos = useMemo(() => produtos.filter(p => !p.eh_kit && !pareceKit(p.nome)).sort((a, b) => String(a.nome).localeCompare(String(b.nome))), [produtos])
  const fator = 1 + (parseFloat(frete.replace(',', '.')) || 0) / 100
  const listaPorCodigo = useMemo(() => { const m: Record<string, ItemLista> = {}; lista.forEach(l => { if (l.codigo) m[l.codigo] = l }); return m }, [lista])

  // Melhor item da lista para cada produto
  const sugestoes = useMemo(() => {
    const out: Record<string, { item: ItemLista; score: number }[]> = {}
    if (!lista.length) return out
    candidatos.forEach(p => {
      const cod = String(p.codigo_fornecedor || '')
      const tp = tokens(p.nome)
      if (cod && listaPorCodigo[cod]) {
        // o mesmo código pode aparecer em mais de um item da lista: fica o de nome mais parecido
        const mesmos = lista.filter(l => l.codigo === cod)
        const melhor = mesmos.length > 1 ? mesmos.reduce((a, b) => similaridade(tp, b.t) > similaridade(tp, a.t) ? b : a) : listaPorCodigo[cod]
        out[p.id] = [{ item: melhor, score: 1 }]; return
      }
      out[p.id] = lista.map(l => ({ item: l, score: similaridade(tp, l.t) })).filter(x => x.score >= 0.25).sort((a, b) => b.score - a.score).slice(0, 5)
    })
    return out
  }, [candidatos, lista, listaPorCodigo])

  const linhas = useMemo(() => candidatos.map(p => {
    const sug = sugestoes[p.id] || []
    const cod = escolha[p.id] !== undefined ? escolha[p.id] : (sug[0] && sug[0].score >= MEDIA ? sug[0].item.codigo : '')
    const item = cod ? (sug.find(s => s.item.codigo === cod)?.item || lista.find(l => l.codigo === cod) || null) : null
    const score = item ? (sug.find(s => s.item.codigo === cod)?.score ?? 1) : 0
    const custoAtual = Number(p.preco_custo) || 0
    const custoNovo = item ? r2(item.custo * fator) : null
    const venda = Number(p.preco ?? p.preco_venda) || 0
    const mudaCusto = custoNovo !== null && Math.abs(custoNovo - custoAtual) >= 0.005
    const vendaDif = !!item && item.salon !== null && Math.abs(venda - item.salon) >= 0.005
    const marcadoPadrao = mudaCusto && (escolha[p.id] !== undefined || score >= ALTA)
    const abaixo = vendaDif && venda < (item!.salon as number)
    return { p, sug, item, score, custoAtual, custoNovo, venda, mudaCusto, vendaDif, abaixo, aplicar: marcado[p.id] ?? marcadoPadrao }
  }), [candidatos, sugestoes, escolha, marcado, lista, fator])

  const contagem = {
    muda: linhas.filter(l => l.mudaCusto).length,
    abaixo: linhas.filter(l => l.abaixo).length,
    venda: linhas.filter(l => l.vendaDif).length,
    conferir: linhas.filter(l => l.item && l.score < ALTA).length,
    sem: linhas.filter(l => !l.item).length,
    todos: linhas.length,
  }
  const visiveis = linhas.filter(l => {
    if (filtro === 'muda' && !l.mudaCusto) return false
    if (filtro === 'abaixo' && !l.abaixo) return false
    if (filtro === 'venda' && !l.vendaDif) return false
    if (filtro === 'conferir' && !(l.item && l.score < ALTA)) return false
    if (filtro === 'sem' && l.item) return false
    if (busca) { const b = busca.toLowerCase(); if (!String(l.p.nome).toLowerCase().includes(b)) return false }
    return true
  })
  const aAplicar = linhas.filter(l => l.aplicar && l.item && l.mudaCusto)
  const aSubir = linhas.filter(l => l.abaixo && subir[l.p.id])
  const modoVenda = filtro === 'abaixo'

  // "marcar todos" do cabeçalho: age só nas linhas visíveis
  const marcaveis = visiveis.filter(l => modoVenda ? l.abaixo : (l.item && l.mudaCusto))
  const todosMarcados = marcaveis.length > 0 && marcaveis.every(l => modoVenda ? subir[l.p.id] : l.aplicar)
  const marcarTodos = (v: boolean) => {
    if (modoVenda) setSubir(s => { const n = { ...s }; marcaveis.forEach(l => { n[l.p.id] = v }); return n })
    else setMarcado(m => { const n = { ...m }; marcaveis.forEach(l => { n[l.p.id] = v }); return n })
  }

  const salvarVenda = async () => {
    if (!aSubir.length) { toast.info('Marque os produtos que devem subir para o preço Salon.'); return }
    if (!window.confirm(`Subir o PREÇO DE VENDA de ${aSubir.length} produto(s) para o Salon Price da lista?\n\nO custo não muda. Um backup será baixado antes.`)) return
    setSalvando(true)
    try {
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(aSubir.map(l => ({
        'Produto': l.p.nome, 'Item da lista': l.item!.nome, 'Código': l.item!.codigo,
        'Venda anterior': l.venda, 'Venda nova (Salon)': l.item!.salon, 'Custo': l.custoAtual,
      }))), 'Venda')
      XLSX.writeFile(wb, `backup_venda_salon_${new Date().toISOString().slice(0, 10)}_${Date.now() % 100000}.xlsx`)
      for (let i = 0; i < aSubir.length; i += 400) {
        const batch = writeBatch(db)
        aSubir.slice(i, i + 400).forEach(l => {
          const venda = r2(l.item!.salon as number)
          batch.update(doc(db, 'produtos', l.p.id), {
            preco: venda,
            preco_venda: venda,
            margem_lucro: l.custoAtual > 0 ? r2(((venda - l.custoAtual) / l.custoAtual) * 100) : 0,
            updated_at: Timestamp.now(),
          })
        })
        await batch.commit()
      }
      toast.success(`Preço de venda atualizado em ${aSubir.length} produto(s).`)
      onSaved(); onClose()
    } catch (e) { console.error(e); toast.error('Erro ao salvar. Atualize a página e confira.') }
    finally { setSalvando(false) }
  }

  const lerArquivo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; if (!f) return
    const reader = new FileReader()
    reader.onload = ev => {
      try {
        const wb = XLSX.read(new Uint8Array(ev.target!.result as ArrayBuffer), { type: 'array' })
        const rows: any[] = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' })
        const itens: ItemLista[] = []
        rows.forEach(r => {
          const nome = String(col(r, 'Produto', 'Nome', 'Product', 'Descricao', 'Description') || '').trim()
          const custo = num(col(r, 'Distribuidor', 'Distributor', 'Custo', 'Cost', 'Preco Custo', 'Preço Custo'))
          if (!nome || custo === null) return
          itens.push({ codigo: String(col(r, 'Codigo', 'Código', 'Code', 'SKU', 'Item') || nome).trim(), nome, custo, salon: num(col(r, 'Salon', 'Salon Price', 'Venda', 'Preco Venda', 'Preço Venda')), t: tokens(nome) })
        })
        if (!itens.length) { toast.error('Não achei as colunas Produto e Distribuidor/Custo na planilha.'); return }
        setLista(itens); setArquivo(f.name); setEscolha({}); setMarcado({})
        toast.success(`${itens.length} itens lidos da lista.`)
      } catch (err) { console.error(err); toast.error('Não consegui ler a planilha.') }
    }
    reader.readAsArrayBuffer(f)
    e.target.value = ''
  }

  const exportarVendaDiferente = () => {
    const rows = linhas.filter(l => l.vendaDif).map(l => ({
      'Produto (sistema)': l.p.nome, 'Item da lista': l.item!.nome, 'Código': l.item!.codigo,
      'Sua venda': l.venda, 'Salon Price': l.item!.salon, 'Diferença': r2(l.venda - (l.item!.salon || 0)),
    }))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Venda diferente')
    XLSX.writeFile(wb, `venda_diferente_salon_${new Date().toISOString().slice(0, 10)}.xlsx`)
  }

  const exportarDivergencias = () => {
    const wb = XLSX.utils.book_new()
    const fr = parseFloat(frete.replace(',', '.')) || 0
    const aba = (nome: string, rows: any[]) => {
      const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ 'Resultado': 'Nenhum item' }])
      ws['!cols'] = Object.keys(rows[0] || { a: 1 }).map((_k, i) => ({ wch: i < 2 ? 50 : 14 }))
      XLSX.utils.book_append_sheet(wb, ws, nome)
    }
    const base = (l: typeof linhas[number]) => ({ 'Produto (sistema)': l.p.nome, 'Item da lista': l.item?.nome || '', 'Código': l.item?.codigo || '' })
    aba('Custo diferente', linhas.filter(l => l.mudaCusto).map(l => ({
      ...base(l), 'Custo atual': l.custoAtual, 'Preço lista': l.item!.custo, [`Custo novo (+${fr}%)`]: l.custoNovo,
      'Diferença': r2((l.custoNovo || 0) - l.custoAtual), 'Ligação': l.score >= ALTA ? 'ok' : 'conferir',
    })))
    aba('Venda diferente do Salon', linhas.filter(l => l.vendaDif).map(l => ({
      ...base(l), 'Sua venda': l.venda, 'Salon Price': l.item!.salon, 'Diferença': r2(l.venda - (l.item!.salon || 0)),
      'Ligação': l.score >= ALTA ? 'ok' : 'conferir',
    })))
    aba('Conferir ligação', linhas.filter(l => l.item && l.score < ALTA).map(l => ({
      ...base(l), 'Confiança %': Math.round(l.score * 100), 'Custo atual': l.custoAtual, 'Custo novo': l.custoNovo,
    })))
    aba('Sem correspondência', linhas.filter(l => !l.item).map(l => ({
      'Produto (sistema)': l.p.nome, 'Categoria': l.p.categoria || '', 'Custo atual': l.custoAtual, 'Venda': l.venda,
    })))
    XLSX.writeFile(wb, `divergencias_custos_${new Date().toISOString().slice(0, 10)}.xlsx`)
    toast.success('Excel de divergências baixado.')
  }

  const salvar = async () => {
    if (!aAplicar.length) { toast.info('Nenhum custo marcado para atualizar.'); return }
    if (!window.confirm(`Atualizar o CUSTO de ${aAplicar.length} produto(s)?\n(preço da lista + ${frete}% de frete)\n\nO preço de venda não muda. Um backup será baixado antes.`)) return
    setSalvando(true)
    try {
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(aAplicar.map(l => ({
        'Produto': l.p.nome, 'Item da lista': l.item!.nome, 'Código': l.item!.codigo,
        'Custo anterior': l.custoAtual, 'Preço lista': l.item!.custo, 'Frete %': +frete, 'Custo novo': l.custoNovo,
      }))), 'Custos')
      XLSX.writeFile(wb, `backup_custos_${new Date().toISOString().slice(0, 10)}_${Date.now() % 100000}.xlsx`)
      for (let i = 0; i < aAplicar.length; i += 400) {
        const batch = writeBatch(db)
        aAplicar.slice(i, i + 400).forEach(l => {
          const custo = l.custoNovo!
          batch.update(doc(db, 'produtos', l.p.id), {
            preco_custo: custo,
            margem_lucro: custo > 0 ? r2(((l.venda - custo) / custo) * 100) : 0,
            codigo_fornecedor: l.item!.codigo,
            custo_atualizado: { origem: arquivo || 'lista', preco_lista: l.item!.custo, frete_pct: +frete, em: Timestamp.now() },
            updated_at: Timestamp.now(),
          })
        })
        await batch.commit()
      }
      toast.success(`Custo atualizado em ${aAplicar.length} produto(s).`)
      onSaved(); onClose()
    } catch (e) { console.error(e); toast.error('Erro ao salvar. Atualize a página e confira.') }
    finally { setSalvando(false) }
  }

  const corScore = (s: number) => s >= ALTA ? 'text-green-700' : s >= MEDIA ? 'text-amber-600' : 'text-red-500'

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-6xl max-h-[95vh] flex flex-col">
        <div className="px-5 py-4 border-b border-gray-100 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Atualizar custos pela lista do fornecedor</h2>
            <p className="text-xs text-gray-500">Custo = preço da lista + frete. "Atualizar custos" só grava o custo. A venda só muda no filtro "Venda ABAIXO do Salon", nos produtos que você marcar.</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100"><X className="w-5 h-5 text-gray-500" /></button>
        </div>

        <div className="px-5 py-3 border-b border-gray-100 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#6F2738] text-white text-sm cursor-pointer hover:opacity-90">
            <Upload className="w-4 h-4" /> {arquivo ? 'Trocar planilha' : 'Escolher planilha (Excel/CSV)'}
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={lerArquivo} />
          </label>
          {arquivo && <span className="text-xs text-gray-500">{arquivo} · {lista.length} itens</span>}
          <label className="flex items-center gap-2 text-sm text-gray-700 ml-auto">
            Frete
            <input type="number" step="0.1" value={frete} onChange={e => setFrete(e.target.value)} className="w-16 px-2 py-1.5 rounded-lg border border-gray-200 text-center" /> %
          </label>
        </div>

        {lista.length === 0 ? (
          <div className="flex-1 p-10 text-center text-sm text-gray-500">
            Escolha a planilha da lista de preços. Colunas usadas: <b>Codigo</b>, <b>Produto</b>, <b>Distribuidor</b> (seu preço de compra) e <b>Salon</b> (opcional, para comparar com o seu preço de venda).
          </div>
        ) : (<>
          <div className="px-5 py-2 border-b border-gray-100 flex flex-wrap items-center gap-2">
            {([
              ['muda', 'Custo muda'], ['abaixo', 'Venda ABAIXO do Salon'], ['venda', 'Venda ≠ Salon'], ['conferir', 'Conferir ligação'], ['sem', 'Sem correspondência'], ['todos', 'Todos'],
            ] as const).map(([k, l]) => (
              <button key={k} onClick={() => setFiltro(k)} className={`px-3 py-1 rounded-full text-xs font-semibold border ${filtro === k ? 'bg-[#6F2738] text-white border-[#6F2738]' : 'border-gray-200 text-gray-600'}`}>
                {l} ({contagem[k]})
              </button>
            ))}
            {filtro === 'venda' && contagem.venda > 0 && (
              <button onClick={exportarVendaDiferente} className="flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold border border-green-600 text-green-700"><Download className="w-3 h-3" /> Exportar lista</button>
            )}
            <button onClick={exportarDivergencias} className="flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-green-600 text-white hover:bg-green-700"><Download className="w-3 h-3" /> Exportar divergências (Excel)</button>
            <div className="relative ml-auto">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar..." className="pl-8 pr-2 py-1.5 rounded-lg border border-gray-200 text-sm w-48" />
            </div>
          </div>

          <div className="flex-1 overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-gray-50 text-xs text-gray-400 uppercase z-10">
                <tr>
                  <th className="px-3 py-2 w-8"><input type="checkbox" title="Marcar todos os visíveis" checked={todosMarcados} disabled={!marcaveis.length} onChange={e => marcarTodos(e.target.checked)} /></th>
                  <th className="px-3 py-2 text-left">Produto (sistema)</th>
                  <th className="px-3 py-2 text-left">Item da lista</th>
                  <th className="px-3 py-2 text-right">Custo atual</th>
                  <th className="px-3 py-2 text-right">Custo novo</th>
                  <th className="px-3 py-2 text-right">Sua venda</th>
                  <th className="px-3 py-2 text-right">Salon</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {visiveis.map(l => (
                  <tr key={l.p.id} className={modoVenda ? (subir[l.p.id] ? 'bg-green-50/60' : '') : (l.aplicar && l.mudaCusto ? 'bg-amber-50/40' : '')}>
                    <td className="px-3 py-2">{modoVenda
                      ? <input type="checkbox" checked={!!subir[l.p.id]} onChange={e => setSubir(s => ({ ...s, [l.p.id]: e.target.checked }))} title="Subir a venda para o Salon" />
                      : <input type="checkbox" disabled={!l.item || !l.mudaCusto} checked={!!(l.aplicar && l.item && l.mudaCusto)} onChange={e => setMarcado(m => ({ ...m, [l.p.id]: e.target.checked }))} />}</td>
                    <td className="px-3 py-2 text-gray-800">{l.p.nome}</td>
                    <td className="px-3 py-2">
                      <select value={l.item?.codigo || ''} onChange={e => { setEscolha(s => ({ ...s, [l.p.id]: e.target.value })); setMarcado(m => { const n = { ...m }; delete n[l.p.id]; return n }) }}
                        className="w-full max-w-[320px] px-2 py-1 rounded-md border border-gray-200 text-xs bg-white">
                        <option value="">— não ligar —</option>
                        {l.sug.map(s => <option key={s.item.codigo} value={s.item.codigo}>{s.item.nome} ({Math.round(s.score * 100)}%)</option>)}
                        {l.item && !l.sug.some(s => s.item.codigo === l.item!.codigo) && <option value={l.item.codigo}>{l.item.nome}</option>}
                      </select>
                      {l.item && <span className={`ml-1 text-[11px] ${corScore(l.score)}`}>{l.score >= ALTA ? '✓' : 'conferir'}</span>}
                    </td>
                    <td className="px-3 py-2 text-right text-gray-500">{fmt(l.custoAtual)}</td>
                    <td className={`px-3 py-2 text-right font-semibold ${l.mudaCusto ? 'text-[#6F2738]' : 'text-gray-400'}`}>{fmt(l.custoNovo)}</td>
                    <td className={`px-3 py-2 text-right ${l.vendaDif ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>{fmt(l.venda)}</td>
                    <td className={`px-3 py-2 text-right ${l.abaixo ? 'text-green-700 font-semibold' : 'text-gray-500'}`}>{fmt(l.item?.salon)}{l.abaixo && <div className="text-[10px] font-normal text-red-500">-{fmt(r2((l.item!.salon as number) - l.venda))}</div>}</td>
                  </tr>
                ))}
                {visiveis.length === 0 && <tr><td colSpan={7} className="px-4 py-10 text-center text-gray-400">Nada neste filtro.</td></tr>}
              </tbody>
            </table>
          </div>

          {modoVenda ? (
            <div className="px-5 py-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3 bg-green-50/40">
              <p className="text-sm text-gray-600"><b>{aSubir.length}</b> preço(s) de venda marcados para subir ao Salon · confira se o item da lista é o mesmo produto antes de marcar</p>
              <div className="flex gap-2">
                <button onClick={onClose} className="px-4 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50">Cancelar</button>
                <button onClick={salvarVenda} disabled={salvando || !aSubir.length} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-green-600 text-white text-sm font-medium hover:bg-green-700 disabled:opacity-50">
                  <Save className="w-4 h-4" /> {salvando ? 'Salvando...' : 'Subir venda para o Salon'}
                </button>
              </div>
            </div>
          ) : (
          <div className="px-5 py-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-gray-600"><b>{aAplicar.length}</b> custo(s) marcados para atualizar · ligações "conferir" vêm desmarcadas</p>
              <div className="flex gap-2">
                <button onClick={onClose} className="px-4 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50">Cancelar</button>
                <button onClick={salvar} disabled={salvando || !aAplicar.length} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[#6F2738] text-white text-sm font-medium hover:opacity-90 disabled:opacity-50">
                  <Save className="w-4 h-4" /> {salvando ? 'Salvando...' : 'Atualizar custos'}
                </button>
              </div>
            </div>
          )}
        </>)}
      </div>
    </div>
  )
}
