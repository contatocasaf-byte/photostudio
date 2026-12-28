// Desconto por quantidade: a planilha traz uma LINHA POR FAIXA (mesmo código,
// quantidades mínimas diferentes). Aqui as linhas viram um produto só, com a
// lista `faixas` ordenada pela quantidade. Os campos de preço/quantidade do
// produto ficam com a MENOR faixa (é o que um card sem a tabela mostra).
//
// Módulo puro (sem "use server"): usado pelas actions de importar/atualizar.
import type { ProdutoImportRow } from "./parsePlanilhaProdutos";

export type Faixa = { qtd: number; preco1: number | null; preco2: number | null; desconto: string | null };

export type ProdutoAgrupado = {
  codigo: string;
  ref: string | null;
  descricao: string | null;
  preco_1: number | null;
  preco_2: number | null;
  quantidade_minima: number | null;
  faixas: Faixa[] | null;
};

// "R$ 1.234,56" -> 1234.56 e "R$ 1,234.56" -> 1234.56. Só vírgula = decimal
// (padrão BR); só ponto = decimal; os dois = vale o que vier por último.
export function parsePreco(raw: string): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[^\d.,]/g, "");
  if (!cleaned) return null;
  // Com os dois separadores, o ÚLTIMO é o decimal: "1.234,50" (pt-BR) e
  // "1,234.50" (en-US, como o Excel exporta com formato de moeda).
  const ultimaVirgula = cleaned.lastIndexOf(",");
  const ultimoPonto = cleaned.lastIndexOf(".");
  const normalized =
    ultimaVirgula > ultimoPonto
      ? cleaned.replace(/\./g, "").replace(",", ".")
      : ultimoPonto > ultimaVirgula && ultimaVirgula >= 0
        ? cleaned.replace(/,/g, "")
        : cleaned;
  const n = Number(normalized);
  return Number.isNaN(n) ? null : n;
}

export function agruparPorCodigo(linhas: ProdutoImportRow[]): ProdutoAgrupado[] {
  const porCodigo = new Map<string, ProdutoImportRow[]>();
  for (const linha of linhas) {
    const grupo = porCodigo.get(linha.codigo);
    if (grupo) grupo.push(linha);
    else porCodigo.set(linha.codigo, [linha]);
  }

  return [...porCodigo.entries()].map(([codigo, grupo]) => {
    // Faixas = quantidades DIFERENTES. Quantidade repetida: a linha mais abaixo
    // vence, como sempre foi com código repetido.
    const porQtd = new Map<number, Faixa>();
    for (const l of grupo) {
      const qtd = parsePreco(l.quantidadeMinima);
      const preco1 = parsePreco(l.preco1);
      const preco2 = parsePreco(l.preco2);
      if (qtd === null || (preco1 === null && preco2 === null)) continue;
      porQtd.set(qtd, { qtd, preco1, preco2, desconto: l.desconto?.trim() || null });
    }
    const faixas = [...porQtd.values()].sort((a, b) => a.qtd - b.qtd);
    const ultima = grupo[grupo.length - 1];
    // Referência/descrição: da última linha que tiver (linhas de faixa às vezes
    // vêm só com quantidade e preço).
    const ultimoCom = (ler: (l: ProdutoImportRow) => string) => [...grupo].reverse().map(ler).find(Boolean) ?? null;
    const temFaixas = faixas.length >= 2;

    return {
      codigo,
      ref: ultimoCom((l) => l.ref),
      descricao: ultimoCom((l) => l.desc),
      preco_1: temFaixas ? faixas[0].preco1 : parsePreco(ultima.preco1),
      preco_2: temFaixas ? faixas[0].preco2 : parsePreco(ultima.preco2),
      quantidade_minima: temFaixas ? faixas[0].qtd : parsePreco(ultima.quantidadeMinima),
      faixas: temFaixas ? faixas : null,
    };
  });
}
