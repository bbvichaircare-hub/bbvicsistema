import { useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import { toast } from 'sonner'
import { Download, ChevronDown, Users, AlertCircle } from 'lucide-react'
import { parseDataFlex } from '@/lib/faturas'

/**
 * Relatório de vendas por vendedor e por produto (para comissão e lucro).
 *
 * Regras:
 * - Venda = fatura emitida no período (data_emissao), exceto canceladas e rascunhos.
 * - Valor do item = preço × qtd, com o desconto geral da fatura rateado entre os itens.
 *   Frete e impostos (taxa) NÃO entram no valor dos produtos.
 * - Custo = preco_custo atual do produto × qtd (se o produto não tiver custo, fica marcado).
 * - Comissão % = do item (se gravado) → do produto → da fatura → do vendedor → 0.
 * - Comissão liberada = comissão × fração já recebida da fatura.
 * - Lucro bruto = venda dos produtos − custo − comissão (sem despesas gerais).
 */

const fmt = (v: number) => `$${(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const num = (v: any) => { const n = typeof v === 'string' ? parseFloat(v) : v; return typeof n === 'number' && isFinite(n) ? n : 0 }
const ymdLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const r2 = (v: number) => Math.round(v * 100) / 100

interface Props {
  faturas: any[]
  produtos: any[]
  vendedores: any[]
  dataInicio: string
  dataFim: string
  filtroVendedor: string
}

interface LinhaItem {
  vendedorId: string
  vendedorNome: string
  faturaId: string
  fatura: string
  data: string
  cliente: string
  status: string
  produtoKey: string
  produto: string
  qtd: number
  precoUnit: number
  venda: number
  custo: number
  semCusto: boolean
  comissaoPct: number
  comissao: number
  comissaoLiberada: number
  lucro: number
}

interface Agregado { qtd: number; venda: number; custo: number; comissao: number; comissaoLiberada: number; lucro: number; semCusto: boolean }
const novoAgg = (): Agregado => ({ qtd: 0, venda: 0, custo: 0, comissao: 0, comissaoLiberada: 0, lucro: 0, semCusto: false })
const somar = (a: Agregado, l: LinhaItem) => {
  a.qtd += l.qtd; a.venda += l.venda; a.custo += l.custo; a.comissao += l.comissao
  a.comissaoLiberada += l.comissaoLiberada; a.lucro += l.lucro; if (l.semCusto) a.semCusto = true
}

export function RelatorioVendasComissao({ faturas, produtos, vendedores, dataInicio, dataFim, filtroVendedor }: Props) {
  const [aberto, setAberto] = useState<string | null>(null)

  const dados = useMemo(() => {
    const prodById: Record<string, any> = {}
    const prodByNome: Record<string, any> = {}
    produtos.forEach(p => {
      if (p.id) prodById[p.id] = p
      const n = String(p.nome || '').trim().toLowerCase()
      if (n && !prodByNome[n]) prodByNome[n] = p
    })
    const vendById: Record<string, any> = {}
    vendedores.forEach(v => { vendById[v.uid || v.id] = v })

    const linhas: LinhaItem[] = []
    const faturasPeriodo: any[] = []

    faturas.forEach(f => {
      if (['cancelado', 'rascunho'].includes(f.status)) return
      const d = parseDataFlex(f.data_emissao || f.created_at || f.data_criacao)
      if (!d) return
      const ymd = ymdLocal(d)
      if (ymd < dataInicio || ymd > dataFim) return
      if (filtroVendedor !== 'todos' && f.vendedor_id !== filtroVendedor) return

      const itens: any[] = f.items || f.itens || []
      const brutoItens = itens.reduce((s, i) => s + num(i.preco_unitario ?? i.preco ?? i.preco_venda ?? i.valor_unitario) * (num(i.quantidade) || 1), 0)
      const desconto = num(f.desconto)
      const fatorDesc = brutoItens > 0 && desconto > 0 ? Math.max(0, (brutoItens - desconto) / brutoItens) : 1

      const total = num(f.total)
      const recebido = f.status === 'pago' ? total : Math.min(total, num(f.valor_pago) + num(f.deposit))
      const fracRecebida = total > 0 ? Math.max(0, Math.min(1, recebido / total)) : 0

      const vendId = f.vendedor_id || 'sem'
      const vend = vendById[vendId]
      const vendNome = vend?.nome || f.vendedor_nome || (vendId === 'sem' ? 'Sem vendedor' : 'Admin / outro')
      const pctVendedor = num(f.vendedor_comissao_percentual) || num(vend?.comissao_percentual)

      faturasPeriodo.push({ ...f, _vendNome: vendNome, _data: d, _recebido: recebido })

      itens.forEach(i => {
        const nome = String(i.produto_nome || i.descricao || i.nome || '').trim()
        if (!nome) return
        const qtd = num(i.quantidade) || 1
        const precoUnit = num(i.preco_unitario ?? i.preco ?? i.preco_venda ?? i.valor_unitario)
        const venda = precoUnit * qtd * fatorDesc
        const prod = (i.produto_id && prodById[i.produto_id]) || prodByNome[nome.toLowerCase()]
        const custoUnit = num(prod?.preco_custo)
        const semCusto = !prod || custoUnit <= 0
        const custo = custoUnit * qtd
        const comissaoPct = num(i.comissao_percentual) || num(prod?.comissao_percentual) || pctVendedor
        const comissao = venda * comissaoPct / 100
        linhas.push({
          vendedorId: vendId, vendedorNome: vendNome,
          faturaId: f.id, fatura: f.numero_fatura || f.numero || String(f.id || '').slice(0, 8),
          data: d.toLocaleDateString('pt-BR'), cliente: f.cliente_nome || '—', status: f.status || '—',
          produtoKey: prod?.id || nome.toLowerCase(), produto: prod?.nome || nome,
          qtd, precoUnit, venda, custo, semCusto, comissaoPct, comissao,
          comissaoLiberada: comissao * fracRecebida,
          lucro: venda - custo - comissao,
        })
      })
    })

    // Por vendedor → produtos
    const porVend: Record<string, { nome: string; faturas: Set<string>; recebido: number; totalFaturas: number; agg: Agregado; produtos: Record<string, { nome: string; agg: Agregado }> }> = {}
    faturasPeriodo.forEach(f => {
      const k = f.vendedor_id || 'sem'
      if (!porVend[k]) porVend[k] = { nome: f._vendNome, faturas: new Set(), recebido: 0, totalFaturas: 0, agg: novoAgg(), produtos: {} }
      porVend[k].faturas.add(f.id)
      porVend[k].recebido += f._recebido
      porVend[k].totalFaturas += num(f.total)
    })
    linhas.forEach(l => {
      const v = porVend[l.vendedorId]
      somar(v.agg, l)
      if (!v.produtos[l.produtoKey]) v.produtos[l.produtoKey] = { nome: l.produto, agg: novoAgg() }
      somar(v.produtos[l.produtoKey].agg, l)
    })

    // Por produto (todos os vendedores)
    const porProd: Record<string, { nome: string; agg: Agregado }> = {}
    linhas.forEach(l => {
      if (!porProd[l.produtoKey]) porProd[l.produtoKey] = { nome: l.produto, agg: novoAgg() }
      somar(porProd[l.produtoKey].agg, l)
    })

    const total = novoAgg()
    linhas.forEach(l => somar(total, l))
    const totalFaturas = faturasPeriodo.reduce((s, f) => s + num(f.total), 0)
    const totalRecebido = faturasPeriodo.reduce((s, f) => s + f._recebido, 0)

    return {
      linhas,
      vendedoresList: Object.entries(porVend).sort((a, b) => b[1].agg.venda - a[1].agg.venda),
      produtosList: Object.values(porProd).sort((a, b) => b.agg.venda - a.agg.venda),
      total, totalFaturas, totalRecebido, qtdFaturas: faturasPeriodo.length,
      itensSemCusto: linhas.filter(l => l.semCusto).length,
    }
  }, [faturas, produtos, vendedores, dataInicio, dataFim, filtroVendedor])

  const exportar = () => {
    const wb = XLSX.utils.book_new()
    const periodo = `${dataInicio} a ${dataFim}`

    const resumo = [
      [`Relatório de Vendas e Comissão — ${periodo}`], [],
      ['Vendedor', 'Faturas', 'Total faturado', 'Venda produtos', 'Custo', 'Comissão', 'Comissão liberada (recebido)', 'Lucro bruto', 'Recebido'],
      ...dados.vendedoresList.map(([, v]) => [v.nome, v.faturas.size, r2(v.totalFaturas), r2(v.agg.venda), r2(v.agg.custo), r2(v.agg.comissao), r2(v.agg.comissaoLiberada), r2(v.agg.lucro), r2(v.recebido)]),
      [],
      ['TOTAL', dados.qtdFaturas, r2(dados.totalFaturas), r2(dados.total.venda), r2(dados.total.custo), r2(dados.total.comissao), r2(dados.total.comissaoLiberada), r2(dados.total.lucro), r2(dados.totalRecebido)],
    ]
    const ws1 = XLSX.utils.aoa_to_sheet(resumo)
    ws1['!cols'] = [28, 9, 15, 15, 12, 12, 18, 14, 12].map(w => ({ wch: w }))
    XLSX.utils.book_append_sheet(wb, ws1, 'Por Vendedor')

    const vp = [['Vendedor', 'Produto', 'Qtd', 'Venda', 'Custo', 'Comissão', 'Lucro bruto', 'Sem custo cadastrado']]
    dados.vendedoresList.forEach(([, v]) => Object.values(v.produtos).sort((a, b) => b.agg.venda - a.agg.venda).forEach(p =>
      vp.push([v.nome, p.nome, p.agg.qtd, r2(p.agg.venda), r2(p.agg.custo), r2(p.agg.comissao), r2(p.agg.lucro), p.agg.semCusto ? 'SIM' : ''] as any)))
    const ws2 = XLSX.utils.aoa_to_sheet(vp)
    ws2['!cols'] = [24, 36, 7, 12, 12, 12, 12, 12].map(w => ({ wch: w }))
    XLSX.utils.book_append_sheet(wb, ws2, 'Vendedor x Produto')

    const pr = [['Produto', 'Qtd', 'Venda', 'Custo', 'Comissão', 'Lucro bruto', 'Margem %']]
    dados.produtosList.forEach(p => pr.push([p.nome, p.agg.qtd, r2(p.agg.venda), r2(p.agg.custo), r2(p.agg.comissao), r2(p.agg.lucro), p.agg.venda > 0 ? r2(p.agg.lucro / p.agg.venda * 100) : 0] as any))
    const ws3 = XLSX.utils.aoa_to_sheet(pr)
    ws3['!cols'] = [36, 7, 12, 12, 12, 12, 9].map(w => ({ wch: w }))
    XLSX.utils.book_append_sheet(wb, ws3, 'Por Produto')

    const det = [['Data', 'Fatura', 'Cliente', 'Vendedor', 'Status', 'Produto', 'Qtd', 'Preço unit.', 'Venda', 'Custo', 'Comissão %', 'Comissão', 'Comissão liberada', 'Lucro bruto']]
    dados.linhas.forEach(l => det.push([l.data, l.fatura, l.cliente, l.vendedorNome, l.status, l.produto, l.qtd, r2(l.precoUnit), r2(l.venda), r2(l.custo), l.comissaoPct, r2(l.comissao), r2(l.comissaoLiberada), r2(l.lucro)] as any))
    const ws4 = XLSX.utils.aoa_to_sheet(det)
    ws4['!cols'] = [11, 14, 24, 20, 10, 36, 6, 10, 11, 11, 10, 11, 14, 11].map(w => ({ wch: w }))
    XLSX.utils.book_append_sheet(wb, ws4, 'Detalhado')

    XLSX.writeFile(wb, `vendas_comissao_${dataInicio}_${dataFim}.xlsx`)
    toast.success('Relatório exportado!')
  }

  const card = 'bg-white rounded-2xl border border-gray-200 shadow-sm p-4'
  const { total } = dados

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className={card}><p className="text-xs text-gray-400 uppercase font-semibold mb-1">Vendas</p><p className="text-xl font-bold text-gray-900">{fmt(dados.totalFaturas)}</p><p className="text-xs text-gray-400">{dados.qtdFaturas} fatura(s) emitidas</p></div>
        <div className={card}><p className="text-xs text-gray-400 uppercase font-semibold mb-1">Venda de produtos</p><p className="text-xl font-bold text-blue-600">{fmt(total.venda)}</p><p className="text-xs text-gray-400">sem frete/imposto</p></div>
        <div className={card}><p className="text-xs text-gray-400 uppercase font-semibold mb-1">Custo</p><p className="text-xl font-bold text-orange-600">{fmt(total.custo)}</p><p className="text-xs text-gray-400">preço de custo × qtd</p></div>
        <div className={card}><p className="text-xs text-gray-400 uppercase font-semibold mb-1">Comissões</p><p className="text-xl font-bold text-purple-600">{fmt(total.comissao)}</p><p className="text-xs text-gray-400">liberada: {fmt(total.comissaoLiberada)}</p></div>
        <div className={card}><p className="text-xs text-gray-400 uppercase font-semibold mb-1">Lucro bruto</p><p className={`text-xl font-bold ${total.lucro >= 0 ? 'text-green-600' : 'text-red-600'}`}>{fmt(total.lucro)}</p><p className="text-xs text-gray-400">{total.venda > 0 ? `margem ${(total.lucro / total.venda * 100).toFixed(1)}%` : '—'}</p></div>
        <div className={card}><p className="text-xs text-gray-400 uppercase font-semibold mb-1">Recebido</p><p className="text-xl font-bold text-emerald-600">{fmt(dados.totalRecebido)}</p><p className="text-xs text-gray-400">dessas vendas</p></div>
      </div>

      {dados.itensSemCusto > 0 && (
        <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-800">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{dados.itensSemCusto} item(ns) vendidos sem preço de custo cadastrado no Estoque — o lucro desses itens aparece maior do que o real. Marcados com ⚠.</span>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2"><Users className="w-4 h-4 text-[#6F2738]" /><p className="font-semibold text-gray-900">Vendas por vendedor</p></div>
          <button onClick={exportar} disabled={dados.linhas.length === 0} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-green-600 text-white text-sm font-medium hover:bg-green-700 disabled:opacity-50">
            <Download className="w-4 h-4" /> Exportar Excel
          </button>
        </div>
        {dados.vendedoresList.length === 0 ? (
          <p className="px-6 py-12 text-center text-gray-400">Nenhuma venda emitida neste período.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-xs text-gray-400 uppercase border-b border-gray-100">
                <th className="px-4 py-3 text-left">Vendedor</th>
                <th className="px-4 py-3 text-center">Faturas</th>
                <th className="px-4 py-3 text-right">Vendas</th>
                <th className="px-4 py-3 text-right">Custo</th>
                <th className="px-4 py-3 text-right">Comissão</th>
                <th className="px-4 py-3 text-right">Comissão liberada</th>
                <th className="px-4 py-3 text-right">Lucro bruto</th>
                <th className="px-4 py-3 text-right">Recebido</th>
                <th className="px-2 py-3"></th>
              </tr></thead>
              <tbody>
                {dados.vendedoresList.map(([id, v]) => {
                  const open = aberto === id
                  const prods = Object.values(v.produtos).sort((a, b) => b.agg.venda - a.agg.venda)
                  return [
                    <tr key={id} onClick={() => setAberto(open ? null : id)} className="border-b border-gray-50 hover:bg-gray-50 cursor-pointer">
                      <td className="px-4 py-3 font-medium text-gray-900">{v.nome}</td>
                      <td className="px-4 py-3 text-center">{v.faturas.size}</td>
                      <td className="px-4 py-3 text-right font-semibold">{fmt(v.totalFaturas)}</td>
                      <td className="px-4 py-3 text-right text-orange-600">{fmt(v.agg.custo)}</td>
                      <td className="px-4 py-3 text-right text-purple-600 font-semibold">{fmt(v.agg.comissao)}</td>
                      <td className="px-4 py-3 text-right text-purple-500">{fmt(v.agg.comissaoLiberada)}</td>
                      <td className={`px-4 py-3 text-right font-semibold ${v.agg.lucro >= 0 ? 'text-green-600' : 'text-red-600'}`}>{fmt(v.agg.lucro)}</td>
                      <td className="px-4 py-3 text-right text-emerald-600">{fmt(v.recebido)}</td>
                      <td className="px-2 py-3"><ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} /></td>
                    </tr>,
                    open && (
                      <tr key={id + '-det'}><td colSpan={9} className="bg-gray-50 px-4 py-3">
                        <table className="w-full text-xs">
                          <thead><tr className="text-gray-400 uppercase">
                            <th className="px-3 py-2 text-left">Produto</th>
                            <th className="px-3 py-2 text-center">Qtd</th>
                            <th className="px-3 py-2 text-right">Venda</th>
                            <th className="px-3 py-2 text-right">Custo</th>
                            <th className="px-3 py-2 text-right">Comissão</th>
                            <th className="px-3 py-2 text-right">Lucro</th>
                          </tr></thead>
                          <tbody className="divide-y divide-gray-100">
                            {prods.map(p => (
                              <tr key={p.nome}>
                                <td className="px-3 py-2 text-gray-800">{p.agg.semCusto && <span title="Sem preço de custo cadastrado">⚠ </span>}{p.nome}</td>
                                <td className="px-3 py-2 text-center font-semibold text-purple-600">{p.agg.qtd}</td>
                                <td className="px-3 py-2 text-right">{fmt(p.agg.venda)}</td>
                                <td className="px-3 py-2 text-right text-orange-600">{fmt(p.agg.custo)}</td>
                                <td className="px-3 py-2 text-right text-purple-600">{fmt(p.agg.comissao)}</td>
                                <td className={`px-3 py-2 text-right font-semibold ${p.agg.lucro >= 0 ? 'text-green-700' : 'text-red-600'}`}>{fmt(p.agg.lucro)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </td></tr>
                    ),
                  ]
                })}
                <tr className="bg-blue-50 font-bold border-t-2 border-blue-200">
                  <td className="px-4 py-3">TOTAL</td>
                  <td className="px-4 py-3 text-center">{dados.qtdFaturas}</td>
                  <td className="px-4 py-3 text-right">{fmt(dados.totalFaturas)}</td>
                  <td className="px-4 py-3 text-right text-orange-600">{fmt(total.custo)}</td>
                  <td className="px-4 py-3 text-right text-purple-600">{fmt(total.comissao)}</td>
                  <td className="px-4 py-3 text-right text-purple-500">{fmt(total.comissaoLiberada)}</td>
                  <td className="px-4 py-3 text-right text-green-700">{fmt(total.lucro)}</td>
                  <td className="px-4 py-3 text-right text-emerald-600">{fmt(dados.totalRecebido)}</td>
                  <td></td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>

      {dados.produtosList.length > 0 && (
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100"><p className="font-semibold text-gray-900">Produtos vendidos (todos os vendedores)</p></div>
          <div className="overflow-x-auto max-h-[480px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white"><tr className="text-xs text-gray-400 uppercase border-b border-gray-100">
                <th className="px-4 py-3 text-left">Produto</th>
                <th className="px-4 py-3 text-center">Qtd</th>
                <th className="px-4 py-3 text-right">Venda</th>
                <th className="px-4 py-3 text-right">Custo</th>
                <th className="px-4 py-3 text-right">Comissão</th>
                <th className="px-4 py-3 text-right">Lucro</th>
                <th className="px-4 py-3 text-right">Margem</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {dados.produtosList.map(p => (
                  <tr key={p.nome} className="hover:bg-gray-50">
                    <td className="px-4 py-2.5 text-gray-800">{p.agg.semCusto && <span title="Sem preço de custo cadastrado">⚠ </span>}{p.nome}</td>
                    <td className="px-4 py-2.5 text-center font-semibold text-purple-600">{p.agg.qtd}</td>
                    <td className="px-4 py-2.5 text-right">{fmt(p.agg.venda)}</td>
                    <td className="px-4 py-2.5 text-right text-orange-600">{fmt(p.agg.custo)}</td>
                    <td className="px-4 py-2.5 text-right text-purple-600">{fmt(p.agg.comissao)}</td>
                    <td className={`px-4 py-2.5 text-right font-semibold ${p.agg.lucro >= 0 ? 'text-green-700' : 'text-red-600'}`}>{fmt(p.agg.lucro)}</td>
                    <td className="px-4 py-2.5 text-right text-gray-500">{p.agg.venda > 0 ? `${(p.agg.lucro / p.agg.venda * 100).toFixed(0)}%` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <p className="text-xs text-gray-400">
        Vendas = faturas emitidas no período (sem canceladas e rascunhos). Comissão usa o % do produto se cadastrado, senão o % do vendedor.
        "Comissão liberada" é a parte proporcional ao que o cliente já pagou. Lucro bruto = venda − custo − comissão (sem despesas gerais).
      </p>
    </div>
  )
}
