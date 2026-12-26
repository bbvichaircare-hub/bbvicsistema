// ============================================
// PONTE DO CRM DE VENDAS
// O CRM de vendas (public/crm-vendas/index.html) é o mesmo CRM que a Julieth
// já usava. Ele foi feito para guardar os dados com `window.claude.use('db')`.
// Aqui essa mesma interface é atendida pelo Firestore do sistema, nas coleções
// com prefixo "crm_" (crm_clientes, crm_leads, crm_data/users/<uid>/... etc).
// ============================================

import {
  collection, doc, getDoc, getDocs, onSnapshot, query, limit as qLimit,
  setDoc, updateDoc, deleteDoc, addDoc,
  type DocumentData, type Query, type DocumentReference,
} from 'firebase/firestore'
import { db } from '@/lib/firebase'

// Enquanto o CRM de vendas não estiver com os dados importados e testado, o menu e a
// chave no cadastro ficam escondidos (a página /crm-vendas existe, mas ninguém chega nela pelo menu).
export const CRM_VENDAS_LIBERADO = true

export interface CrmUsuario {
  uid: string
  nome: string
  admin: boolean
  // CRM completo: vê todas as clientes como a dona, mas assina com o próprio nome (sem valores)
  total?: boolean
}

// "clientes" -> "crm_clientes"; "data/users/X/abc" -> "crm_data/users/X/abc"
export function caminhoCrm(path: string): string {
  const limpo = String(path || '').replace(/^\/+|\/+$/g, '')
  if (!limpo) throw new Error('Caminho vazio')
  return 'crm_' + limpo
}

// O Firestore não aceita "undefined"; os dados do CRM são JSON puro.
function limpar<T>(dados: T): T {
  return JSON.parse(JSON.stringify(dados ?? {}))
}

function docSnap(id: string, existe: boolean, dados: DocumentData | undefined) {
  return { id, exists: existe, data: () => (existe ? dados : undefined) }
}

function querySnap(docs: { id: string; data: () => DocumentData }[]) {
  return {
    docs: docs.map(d => ({ id: d.id, exists: true, data: d.data })),
    size: docs.length,
    empty: docs.length === 0,
    forEach: (fn: (d: any) => void) => docs.forEach(fn),
  }
}

function refDoc(path: string) {
  const ref = doc(db, caminhoCrm(path)) as DocumentReference
  return {
    id: ref.id,
    path,
    set: (dados: DocumentData, opts?: { merge?: boolean }) =>
      setDoc(ref, limpar(dados), opts?.merge ? { merge: true } : {}),
    update: (dados: DocumentData) => updateDoc(ref, limpar(dados)),
    delete: () => deleteDoc(ref),
    get: async () => {
      const s = await getDoc(ref)
      return docSnap(s.id, s.exists(), s.data())
    },
    onSnapshot: (next: (s: any) => void, erro?: (e: any) => void) =>
      onSnapshot(ref, s => next(docSnap(s.id, s.exists(), s.data())), e => { console.warn('CRM', path, e); erro?.(e) }),
  }
}

function refColecao(path: string, lim?: number): any {
  const col = collection(db, caminhoCrm(path))
  const q: Query = lim ? query(col, qLimit(lim)) : col
  return {
    id: col.id,
    path,
    limit: (n: number) => refColecao(path, n),
    doc: (id?: string) => refDoc(path + '/' + (id || doc(col).id)),
    add: async (dados: DocumentData) => {
      const r = await addDoc(col, limpar(dados))
      return refDoc(path + '/' + r.id)
    },
    get: async () => {
      const s = await getDocs(q)
      return querySnap(s.docs.map(d => ({ id: d.id, data: () => d.data() })))
    },
    onSnapshot: (next: (s: any) => void, erro?: (e: any) => void) =>
      onSnapshot(q, s => next(querySnap(s.docs.map(d => ({ id: d.id, data: () => d.data() })))), e => { console.warn('CRM', path, e); erro?.(e) }),
  }
}

function primeiroNome(n: string) {
  const p = String(n || '').trim().split(/\s+/)[0] || ''
  return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : ''
}

export function criarPonteCrm(usuario: CrmUsuario) {
  const banco = {
    collection: (path: string) => refColecao(path),
    doc: (path: string) => refDoc(path),
  }
  const quem = {
    isOwner: async () => usuario.admin || usuario.total === true,
    id: async () => usuario.uid,
    me: async () => ({ name: usuario.nome, id: usuario.uid, crmNome: usuario.admin ? 'Julieth' : primeiroNome(usuario.nome) }),
  }
  return {
    use: async (k: string) => (k === 'db' ? banco : k === 'user' ? quem : null),
  }
}
