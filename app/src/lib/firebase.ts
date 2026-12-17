import { initializeApp, getApps, getApp } from 'firebase/app'
import { getAuth, connectAuthEmulator } from 'firebase/auth'
import { getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator } from 'firebase/firestore'
import { getStorage } from 'firebase/storage'

// ============================================
// CONFIGURAÇÃO DO FIREBASE - BBVIC GESTÃO
// ============================================

const firebaseConfig = {
  apiKey: "AIzaSyC8bUzmGsfMCuBHIuONhW7qOTb5vqQQOP0",
  authDomain: "bbvic-gestao-premium.firebaseapp.com",
  projectId: "bbvic-gestao-premium",
  storageBucket: "bbvic-gestao-premium.firebasestorage.app",
  messagingSenderId: "214158661970",
  appId: "1:214158661970:web:b7b9746296f5c35159c28b"
}

// Inicializar Firebase apenas se ainda não foi inicializado
const app = getApps().length === 0
  ? initializeApp(firebaseConfig)
  : getApp()

export const auth = getAuth(app)
// Cópia local (IndexedDB) dos dados já baixados: reabrir o app mostra a tela na hora
// e as conexões ao vivo só recebem o que mudou. Se o navegador não suportar, segue sem cache.
function criarDb() {
  try {
    return initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) })
  } catch {
    return getFirestore(app)
  }
}
export const db = criarDb()

// Só para testes locais (nunca ativo no site publicado): VITE_EMULADOR=1
if ((import.meta as any).env?.VITE_EMULADOR === '1') {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  connectFirestoreEmulator(db, '127.0.0.1', 8080)
}
export const storage = getStorage(app)

export default app