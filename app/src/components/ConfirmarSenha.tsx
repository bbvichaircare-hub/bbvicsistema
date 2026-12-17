import { useRef, useState } from 'react'
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth'
import { auth } from '@/lib/firebase'
import { Lock } from 'lucide-react'

/**
 * Pede a senha de login do usuário atual antes de ações de manutenção.
 * A senha é conferida pelo próprio Firebase Auth (reautenticação) — nada é salvo.
 * Depois de confirmar, não pede de novo por 5 minutos.
 */
const VALIDADE_MS = 5 * 60 * 1000
let confirmadoAte = 0

export function useConfirmarSenha() {
  const [acao, setAcao] = useState<string | null>(null)
  const [senha, setSenha] = useState('')
  const [erro, setErro] = useState('')
  const [verificando, setVerificando] = useState(false)
  const resolver = useRef<((ok: boolean) => void) | null>(null)

  const pedirSenha = (descricao: string): Promise<boolean> => {
    if (Date.now() < confirmadoAte) return Promise.resolve(true)
    setAcao(descricao); setSenha(''); setErro('')
    return new Promise(res => { resolver.current = res })
  }

  const fechar = (ok: boolean) => {
    setAcao(null); setSenha(''); setErro('')
    resolver.current?.(ok); resolver.current = null
  }

  const confirmar = async () => {
    const u = auth.currentUser
    if (!u?.email) { setErro('Sessão expirada. Entre novamente.'); return }
    if (!senha) { setErro('Digite sua senha.'); return }
    setVerificando(true); setErro('')
    try {
      await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, senha))
      confirmadoAte = Date.now() + VALIDADE_MS
      fechar(true)
    } catch (e: any) {
      const code = e?.code || ''
      setErro(code.includes('too-many-requests')
        ? 'Muitas tentativas. Aguarde alguns minutos.'
        : 'Senha incorreta.')
    } finally { setVerificando(false) }
  }

  const modal = acao === null ? null : (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-full bg-[#6F2738]/10 flex items-center justify-center"><Lock className="w-5 h-5 text-[#6F2738]" /></div>
          <div>
            <h3 className="font-semibold text-gray-900">Confirme sua senha</h3>
            <p className="text-xs text-gray-500">{acao}</p>
          </div>
        </div>
        <input type="password" autoFocus value={senha} autoComplete="current-password"
          onChange={e => setSenha(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') confirmar() }}
          placeholder="Sua senha de login"
          className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-[#6F2738]" />
        {erro && <p className="text-xs text-red-600 mt-2">{erro}</p>}
        <div className="flex gap-2 mt-4">
          <button onClick={() => fechar(false)} className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50">Cancelar</button>
          <button onClick={confirmar} disabled={verificando} className="flex-1 py-2.5 rounded-xl bg-[#6F2738] text-white text-sm font-semibold hover:opacity-90 disabled:opacity-50">
            {verificando ? 'Verificando...' : 'Confirmar'}
          </button>
        </div>
      </div>
    </div>
  )

  return { pedirSenha, modalSenha: modal }
}
