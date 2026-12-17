import { useState } from 'react'
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth'
import { auth } from '@/lib/firebase'
import { toast } from 'sonner'
import { Key, Loader2, Eye, EyeOff } from 'lucide-react'

/**
 * Troca a senha de LOGIN do próprio usuário (Firebase Auth).
 * Pede a senha atual (reautenticação) e a nova duas vezes.
 * A senha não é gravada em lugar nenhum do banco.
 */
export function TrocarSenha() {
  const [atual, setAtual] = useState('')
  const [nova, setNova] = useState('')
  const [conf, setConf] = useState('')
  const [ver, setVer] = useState(false)
  const [salvando, setSalvando] = useState(false)

  const problemas = [
    nova.length > 0 && nova.length < 8 && 'mínimo 8 caracteres',
    nova.length > 0 && !(/[A-Za-z]/.test(nova) && /\d/.test(nova)) && 'use letras e números',
    nova.length > 0 && nova === atual && 'a nova deve ser diferente da atual',
    conf.length > 0 && conf !== nova && 'as duas senhas novas não conferem',
  ].filter(Boolean) as string[]
  const ok = atual.length > 0 && nova.length >= 8 && conf === nova && problemas.length === 0

  const salvar = async () => {
    const u = auth.currentUser
    if (!u?.email) { toast.error('Sessão expirada. Entre de novo.'); return }
    setSalvando(true)
    try {
      await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, atual))
      await updatePassword(u, nova)
      toast.success('Senha alterada! Use a nova senha no próximo login.')
      setAtual(''); setNova(''); setConf('')
    } catch (e: any) {
      const c = e?.code || ''
      if (c.includes('wrong-password') || c.includes('invalid-credential')) toast.error('Senha atual incorreta.')
      else if (c.includes('weak-password')) toast.error('Senha nova muito fraca.')
      else if (c.includes('too-many-requests')) toast.error('Muitas tentativas. Aguarde alguns minutos.')
      else toast.error('Não foi possível trocar a senha: ' + (e?.message || c))
    } finally { setSalvando(false) }
  }

  const input = 'w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-[#6F2738]'
  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6">
      <h2 className="font-semibold text-gray-900 mb-1 flex items-center gap-2"><Key className="w-4 h-4 text-[#6F2738]" /> Alterar minha senha</h2>
      <p className="text-xs text-gray-500 mb-4">Troca a senha que você usa para entrar no sistema.</p>
      <div className="space-y-3 max-w-md">
        <input type={ver ? 'text' : 'password'} value={atual} onChange={e => setAtual(e.target.value)} placeholder="Senha atual" autoComplete="current-password" className={input} />
        <input type={ver ? 'text' : 'password'} value={nova} onChange={e => setNova(e.target.value)} placeholder="Nova senha (mín. 8, letras e números)" autoComplete="new-password" className={input} />
        <input type={ver ? 'text' : 'password'} value={conf} onChange={e => setConf(e.target.value)} placeholder="Repita a nova senha" autoComplete="new-password" className={input} />
        <label className="flex items-center gap-2 text-xs text-gray-500 cursor-pointer select-none">
          <button type="button" onClick={() => setVer(v => !v)} className="text-gray-400">{ver ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button> mostrar senhas
        </label>
        {problemas.length > 0 && <p className="text-xs text-red-600">{problemas.join(' · ')}</p>}
        <button onClick={salvar} disabled={!ok || salvando} className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#6F2738] text-white text-sm font-medium hover:opacity-90 disabled:opacity-50">
          {salvando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Key className="w-4 h-4" />} {salvando ? 'Alterando...' : 'Alterar senha'}
        </button>
      </div>
    </div>
  )
}
