// Observação "Separar: 2x A, 2x B · resto" de itens que são kit.
// Ao mudar a quantidade do item, recalcula as quantidades a separar (proporcional).
export function reescalarSeparar(descricao: string, qtdAntiga: number, qtdNova: number): string {
  const d = String(descricao || '')
  if (!d.startsWith('Separar: ') || qtdAntiga < 1 || qtdNova < 1) return d
  const fim = d.indexOf(' · ')
  const lista = fim >= 0 ? d.slice(9, fim) : d.slice(9)
  const resto = fim >= 0 ? d.slice(fim) : ''
  const nova = lista.split(', ').map(p => {
    const m = p.match(/^(\d+)x (.*)$/)
    if (!m) return p
    const porKit = Math.max(1, Math.round(Number(m[1]) / qtdAntiga))
    return `${porKit * qtdNova}x ${m[2]}`
  }).join(', ')
  return 'Separar: ' + nova + resto
}
