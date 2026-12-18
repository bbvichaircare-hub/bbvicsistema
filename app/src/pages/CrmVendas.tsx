// ============================================
// CRM DE VENDAS (o mesmo CRM que já era usado, agora dentro do sistema)
// ============================================

import { useEffect, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { criarPonteCrm } from '@/lib/crmPonte'

declare global {
  interface Window { __bbvicCrm?: ReturnType<typeof criarPonteCrm> }
}

export function CrmVendas() {
  const { user, isAdmin } = useAuth()
  const [pronto, setPronto] = useState(false)

  useEffect(() => {
    if (!user) return
    window.__bbvicCrm = criarPonteCrm({ uid: user.uid, nome: user.nome || '', admin: isAdmin })
    setPronto(true)
    return () => { delete window.__bbvicCrm }
  }, [user?.uid, user?.nome, isAdmin])

  if (!pronto) return null
  return (
    <div className="rounded-xl overflow-hidden border border-gray-200 bg-white" style={{ height: 'calc(100dvh - 7rem)' }}>
      <iframe
        key={user?.uid}
        src="/crm-vendas/index.html"
        title="CRM de vendas"
        className="w-full h-full border-0 block"
      />
    </div>
  )
}
