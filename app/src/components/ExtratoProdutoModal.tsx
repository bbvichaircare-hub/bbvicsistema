import { useEffect, useState } from 'react';
import { collection, getDocs, query, where, Timestamp } from 'firebase/firestore';
import type { ReactNode } from 'react';
import { db } from '@/lib/firebase';
import { X, AlertTriangle, Download } from 'lucide-react';
import * as XLSX from 'xlsx';

interface Mov {
  id: string;
  tipo: string;
  quantidade: number;
  estoque_antes?: number;
  estoque_depois?: number;
  observacao?: string;
  created_at: any;
}

const tipoCls: Record<string, string> = {
  entrada: 'bg-green-100 text-green-700',
  saida: 'bg-orange-100 text-orange-700',
  ajuste: 'bg-blue-100 text-blue-700',
  venda: 'bg-purple-100 text-purple-700',
};
const tipoLabel: Record<string, string> = { entrada: 'Entrada', saida: 'Saída', ajuste: 'Ajuste', venda: 'Venda' };

const quando = (m: Mov): Date | null => {
  const c = m.created_at;
  if (!c) return null;
  if (typeof c.toDate === 'function') return c.toDate();
  const d = new Date(c);
  return isNaN(d.getTime()) ? null : d;
};

/** Quanto o movimento mexeu no estoque (+ entrou, − saiu). */
const variacao = (m: Mov): number => {
  const q = Number(m.quantidade) || 0;
  if (m.tipo === 'venda' || m.tipo === 'saida') return -q;
  if (m.tipo === 'entrada') return q;
  if (typeof m.estoque_antes === 'number' && typeof m.estoque_depois === 'number') return m.estoque_depois - m.estoque_antes;
  return q;
};

/**
 * Extrato completo de um produto: todas as entradas, vendas, devoluções e ajustes,
 * da mais recente para a mais antiga. Marca linhas suspeitas (gravadas em dobro).
 */
export function ExtratoProdutoModal({ produto, onClose }: { produto: { id: string; nome: string; estoque?: number }; onClose: () => void }) {
  const [movs, setMovs] = useState<Mov[] | null>(null);
  const [erro, setErro] = useState('');
  const [nomes, setNomes] = useState<Record<string, string>>({});
  // Vendas antigas gravaram só "Venda via fatura" (sem número): fatura achada pelo horário
  const [porHorario, setPorHorario] = useState<Record<string, string>>({});

  useEffect(() => {
    getDocs(query(collection(db, 'movimentos_estoque'), where('produto_id', '==', produto.id)))
      .then(snap => {
        const lista = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })) as Mov[];
        lista.sort((a, b) => (quando(b)?.getTime() || 0) - (quando(a)?.getTime() || 0));
        setMovs(lista);
        // Movimentos antigos só têm o número da fatura: busca o primeiro nome do cliente
        const nums = Array.from(new Set(lista.flatMap(m => String(m.observacao || '').match(/INV-[\w-]+/g) || [])));
        const mapa: Record<string, string> = {};
        const lotes: string[][] = [];
        for (let i = 0; i < nums.length; i += 30) lotes.push(nums.slice(i, i + 30));
        Promise.all(lotes.map(l => getDocs(query(collection(db, 'invoices'), where('numero', 'in', l))).then(sn => sn.docs.forEach(d => {
          const x = d.data() as any; const pn = String(x.cliente_nome || '').trim().split(/\s+/)[0];
          if (x.numero && pn) mapa[x.numero] = pn;
        })))).then(() => setNomes(mapa)).catch(() => {});
        achar_por_horario(lista).then(setPorHorario).catch(() => {});
      })
      .catch(e => { console.error(e); setErro('Não foi possível carregar o extrato.'); });
  }, [produto.id]);

  // Para cada venda sem número, procura a fatura criada até 3 min antes/depois que tenha este produto
  const achar_por_horario = async (lista: Mov[]): Promise<Record<string, string>> => {
    const res: Record<string, string> = {};
    const alvo = lista.filter(m => m.tipo === 'venda' && /^Venda via fatura/.test(String(m.observacao || '')) && !/INV-/.test(String(m.observacao || ''))).slice(0, 60);
    const kitDe = (o?: string) => (String(o || '').match(/\(kit: (.+)\)$/) || [])[1];
    await Promise.all(alvo.map(async m => {
      const d = quando(m); if (!d) return;
      const sn = await getDocs(query(collection(db, 'invoices'),
        where('created_at', '>=', Timestamp.fromMillis(d.getTime() - 180000)),
        where('created_at', '<=', Timestamp.fromMillis(d.getTime() + 180000))));
      const kit = kitDe(m.observacao);
      const cands = sn.docs.map(x => x.data() as any).filter(f => (f.items || []).some((it: any) =>
        kit ? String(it.produto_nome || it.nome || '') === kit : it.produto_id === produto.id));
      if (cands.length === 0) return;
      const t = (f: any) => Math.abs((f.created_at?.toMillis?.() || 0) - d.getTime());
      const f = cands.sort((a, b) => t(a) - t(b))[0];
      const pn = String(f.cliente_nome || '').trim().split(/\s+/)[0];
      res[m.id] = `${f.numero || ''}${pn ? ` (${pn})` : ''}`.trim();
    }));
    return res;
  };

  // Duas linhas iguais (mesmo minuto, tipo, quantidade, saldo e observação) = gravação em dobro
  const chave = (m: Mov) => {
    const d = quando(m);
    return [d ? Math.floor(d.getTime() / 60000) : '', m.tipo, m.quantidade, m.estoque_antes, m.estoque_depois, m.observacao || ''].join('|');
  };
  const contagem: Record<string, number> = {};
  (movs || []).forEach(m => { const k = chave(m); contagem[k] = (contagem[k] || 0) + 1; });
  const duplicados = (movs || []).filter(m => contagem[chave(m)] > 1).length;

  const fmt = (d: Date | null) => d ? d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  // Mostra "INV-123 (Maria)" quando a observação ainda não traz o nome
  const obsComNome = (o?: string, id?: string): string => {
    const base = String(o || '').replace(/(INV-[\w-]+)(?! \()/g, (n) => nomes[n] ? `${n} (${nomes[n]})` : n);
    const extra = id ? porHorario[id] : '';
    return extra ? base.replace(/^Venda via fatura/, `Venda via fatura ${extra}`) : base;
  };

  // Saldo que já existia antes do primeiro registro (estoque lançado no sistema)
  const maisAntigo = movs && movs.length ? movs[movs.length - 1] : null;
  const saldoInicial: number | null = movs === null ? null
    : maisAntigo ? (typeof maisAntigo.estoque_antes === 'number' ? maisAntigo.estoque_antes : null)
    : (produto.estoque ?? 0);
  const linhaInicial: ReactNode = saldoInicial !== null && saldoInicial !== 0 ? (
    <tr className="bg-gray-50">
      <td className="px-2 py-2 text-gray-500 whitespace-nowrap align-top">{maisAntigo ? `antes de ${fmt(quando(maisAntigo))}` : '—'}</td>
      <td className="px-2 py-2 align-top"><span className="text-xs px-2 py-0.5 rounded-full bg-gray-200 text-gray-700">Saldo inicial</span><p className="sm:hidden text-[11px] text-gray-500 mt-1">Estoque lançado no sistema</p></td>
      <td className="px-2 py-2 text-center text-gray-400 align-top">—</td>
      <td className="px-2 py-2 text-center whitespace-nowrap align-top"><b>{saldoInicial}</b></td>
      <td className="px-2 py-2 text-xs text-gray-500 hidden sm:table-cell align-top">Estoque lançado no sistema (antes do primeiro movimento registrado)</td>
    </tr>
  ) : null;


  const exportar = () => {
    const linhas = (movs || []).map(m => ({
      Data: fmt(quando(m)),
      Tipo: tipoLabel[m.tipo] || m.tipo,
      Movimento: variacao(m),
      'Estoque antes': m.estoque_antes ?? '',
      'Estoque depois': m.estoque_depois ?? '',
      Observação: obsComNome(m.observacao, m.id),
      Suspeito: contagem[chave(m)] > 1 ? 'possível duplicado' : '',
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linhas), 'Extrato');
    XLSX.writeFile(wb, `extrato_${produto.nome.replace(/[^\w]+/g, '_').slice(0, 40)}.xlsx`);
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-2 sm:p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 p-4 sm:p-5 border-b border-gray-100">
          <div className="min-w-0">
            <p className="text-xs text-gray-500 uppercase tracking-wide">Extrato do produto</p>
            <h2 className="text-base sm:text-lg font-bold text-gray-900 break-words">{produto.nome}</h2>
            <p className="text-sm text-gray-600">Estoque atual: <b>{produto.estoque ?? 0}</b>{movs ? ` · ${movs.length} movimento(s)` : ''}</p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {movs && movs.length > 0 && (
              <button onClick={exportar} className="p-2 rounded-lg hover:bg-gray-100 text-gray-500" title="Baixar em Excel"><Download className="w-4 h-4" /></button>
            )}
            <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100 text-gray-500" title="Fechar"><X className="w-5 h-5" /></button>
          </div>
        </div>

        {duplicados > 0 && (
          <div className="mx-4 sm:mx-5 mt-3 flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{duplicados} linha(s) marcadas parecem ter sido gravadas em dobro (mesmo minuto, mesma quantidade e mesmo saldo). Confira se o estoque deste produto precisa de ajuste.</span>
          </div>
        )}

        <div className="overflow-auto p-2 sm:p-3">
          {erro && <p className="text-sm text-red-600 p-4">{erro}</p>}
          {!erro && movs === null && <p className="text-sm text-gray-500 p-4">Carregando…</p>}
          {movs && movs.length === 0 && <p className="text-sm text-gray-500 p-4">Nenhum movimento registrado para este produto. O estoque atual ({produto.estoque ?? 0}) foi lançado direto no cadastro.</p>}
          {movs && movs.length > 0 && (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500 uppercase tracking-wide">
                  <th className="px-2 py-2">Data</th>
                  <th className="px-2 py-2">Tipo</th>
                  <th className="px-2 py-2 text-center">Mov.</th>
                  <th className="px-2 py-2 text-center">Saldo</th>
                  <th className="px-2 py-2 hidden sm:table-cell">Observação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {movs.map(m => {
                  const v = variacao(m);
                  const susp = contagem[chave(m)] > 1;
                  return (
                    <tr key={m.id} className={susp ? 'bg-amber-50' : ''}>
                      <td className="px-2 py-2 text-gray-600 whitespace-nowrap align-top">{fmt(quando(m))}{susp && <AlertTriangle className="inline w-3 h-3 ml-1 text-amber-600" />}</td>
                      <td className="px-2 py-2 align-top"><span className={`text-xs px-2 py-0.5 rounded-full ${tipoCls[m.tipo] || 'bg-gray-100 text-gray-600'}`}>{tipoLabel[m.tipo] || m.tipo}</span>{m.observacao && <p className="sm:hidden text-[11px] text-gray-500 mt-1">{obsComNome(m.observacao, m.id)}</p>}</td>
                      <td className={`px-2 py-2 text-center font-bold align-top ${v > 0 ? 'text-green-600' : v < 0 ? 'text-red-600' : 'text-gray-400'}`}>{v > 0 ? `+${v}` : v}</td>
                      <td className="px-2 py-2 text-center text-gray-600 whitespace-nowrap align-top">{m.estoque_antes ?? '?'} → <b>{m.estoque_depois ?? '?'}</b></td>
                      <td className="px-2 py-2 text-xs text-gray-500 hidden sm:table-cell align-top">{obsComNome(m.observacao, m.id) || '—'}</td>
                    </tr>
                  );
                })}
                {linhaInicial}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
