// Conexões ao vivo compartilhadas entre as telas.
// Cada consulta é aberta uma vez só: Dashboard, Faturas e Orçamentos usam a mesma.
// Depois da primeira carga, o Firestore só manda o que mudou (não relê tudo a cada tela).
import { useEffect, useState } from 'react'
import { onSnapshot, type Query } from 'firebase/firestore'

type Estado = { docs: any[]; loading: boolean; error: any; fromCache: boolean }
type Entrada = Estado & { unsub: () => void; ouvintes: Set<(e: Estado) => void>; fechar?: ReturnType<typeof setTimeout>; confirmado: boolean; timer?: ReturnType<typeof setTimeout> }

const ativos = new Map<string, Entrada>()
const MANTER_ABERTO_MS = 10 * 60 * 1000 // mantém a conexão 10 min depois que a tela fecha

function abrir(chave: string, q: Query): Entrada {
  let e = ativos.get(chave)
  if (e) { if (e.fechar) { clearTimeout(e.fechar); e.fechar = undefined } return e }
  const entrada: Entrada = { docs: [], loading: true, error: null, fromCache: true, ouvintes: new Set(), unsub: () => {}, confirmado: false }
  const avisar = () => entrada.ouvintes.forEach(f => f({ docs: entrada.docs, loading: entrada.loading, error: entrada.error, fromCache: entrada.fromCache }))
  entrada.unsub = onSnapshot(q, { includeMetadataChanges: false }, snap => {
    entrada.docs = snap.docs.map(d => ({ id: d.id, ...d.data() }))
    entrada.fromCache = snap.metadata.fromCache
    // Na primeira carga espera o servidor confirmar (a cópia local pode estar incompleta);
    // sem internet, depois de 8 s mostra o que tem guardado.
    if (!snap.metadata.fromCache) entrada.confirmado = true
    entrada.loading = !entrada.confirmado
    entrada.error = null
    avisar()
  }, err => {
    entrada.error = err; entrada.loading = false; avisar()
    // conexão com erro não fica guardada: a próxima tela tenta de novo
    ativos.delete(chave)
  })
  entrada.timer = setTimeout(() => { if (entrada.loading) { entrada.confirmado = true; entrada.loading = false; avisar() } }, 8000)
  ativos.set(chave, entrada)
  return entrada
}

function soltar(chave: string, ouvinte: (e: Estado) => void) {
  const e = ativos.get(chave)
  if (!e) return
  e.ouvintes.delete(ouvinte)
  if (e.ouvintes.size === 0 && !e.fechar) {
    e.fechar = setTimeout(() => { e.unsub(); if (e.timer) clearTimeout(e.timer); ativos.delete(chave) }, MANTER_ABERTO_MS)
  }
}

/** Fecha todas as conexões (usar no logout). */
export function fecharTodasConexoes() {
  ativos.forEach(e => { if (e.fechar) clearTimeout(e.fechar); if (e.timer) clearTimeout(e.timer); e.unsub() })
  ativos.clear()
}

/** Lista ao vivo de uma consulta. `chave` deve identificar a consulta (ex.: 'invoices:todos'). Passe q = null para não abrir. */
export function useLiveCollection<T = any>(chave: string | null, q: Query | null): { docs: T[]; loading: boolean; error: any; fromCache: boolean } {
  const [estado, setEstado] = useState<Estado>(() => {
    const e = chave ? ativos.get(chave) : undefined
    return e ? { docs: e.docs, loading: e.loading, error: e.error, fromCache: e.fromCache } : { docs: [], loading: !!chave, error: null, fromCache: true }
  })
  useEffect(() => {
    if (!chave || !q) { setEstado({ docs: [], loading: false, error: null, fromCache: false }); return }
    const e = abrir(chave, q)
    const ouvinte = (s: Estado) => setEstado(s)
    e.ouvintes.add(ouvinte)
    setEstado({ docs: e.docs, loading: e.loading, error: e.error, fromCache: e.fromCache })
    return () => soltar(chave, ouvinte)
    // a chave identifica a consulta; q muda de referência a cada render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave])
  return estado as any
}

/** Versão "uma vez" para funções async: usa a conexão compartilhada (abre se precisar) e devolve a lista. */
export function obterLista<T = any>(chave: string, q: Query): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const e = abrir(chave, q)
    if (!e.loading) {
      if (e.error) { reject(e.error); return }
      // segura a conexão aberta por mais um tempo
      const nada = () => {}; e.ouvintes.add(nada); soltar(chave, nada)
      resolve(e.docs as T[]); return
    }
    const ouvinte = (s: Estado) => {
      if (s.loading) return
      soltar(chave, ouvinte)
      if (s.error) reject(s.error); else resolve(s.docs as T[])
    }
    e.ouvintes.add(ouvinte)
  })
}
