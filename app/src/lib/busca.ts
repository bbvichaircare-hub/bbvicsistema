/** Minúsculas e sem acento: "Proteínas" → "proteinas". */
export const normalizarBusca = (s: unknown): string =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Busca por palavras soltas: todas as palavras digitadas precisam aparecer
 * em algum dos textos, em qualquer ordem e posição, sem ligar para acento.
 * Ex.: "leite mask 250" acha "MASK PROTEINAS DO LEITE 250G ELEMENTS".
 */
export function buscaBate(termo: string, ...textos: unknown[]): boolean {
  const palavras = normalizarBusca(termo).split(/\s+/).filter(Boolean);
  if (palavras.length === 0) return true;
  const alvo = normalizarBusca(textos.filter(Boolean).join(' '));
  return palavras.every(p => alvo.includes(p));
}
