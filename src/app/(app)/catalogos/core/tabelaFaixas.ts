// Tabela de preços por quantidade dentro do card. Aparece quando o card tem o
// campo "tabela_faixas" ligado E o produto tem 2 faixas ou mais; aí ela entra no
// lugar dos campos de preço e quantidade. Produto de preço único não muda.
//
// `montarTabela` devolve retângulos e textos em px do card: o PDF usa isso
// direto; editor, visualização e JPG usam o bitmap de `renderTabelaCanvas`.
import { drawTextFit } from "@/lib/canvasText";
import type { Faixa } from "./agruparFaixas";
import type { CardFieldKey, CardLayout, CardTextElementConfig } from "./cardConfig";

export type ColunaTabela = "qtd" | "preco1" | "preco2" | "desconto";

export const COLUNAS_TABELA: { key: ColunaTabela; label: string }[] = [
  { key: "qtd", label: "Quantidade" },
  { key: "preco1", label: "Preço 1" },
  { key: "preco2", label: "Preço 2" },
  { key: "desconto", label: "Desconto" },
];

export type TabelaOpcoes = {
  colunas: Record<ColunaTabela, boolean>;
  titulos: Record<ColunaTabela, string>;
  // Texto da coluna de quantidade; {qtd} é o número.
  textoQtd: string;
  cabecalho: boolean;
  corCabecalho: string;
  corTextoCabecalho: string;
  corLinha: string;
  // Linha da maior quantidade (melhor preço) em negrito e com outra cor.
  destacarMelhor: boolean;
  corDestaque: string;
  // px do card. Ausentes = automáticos (títulos 85% da fonte, linha 1,7x).
  tamanhoTitulo?: number;
  alturaLinha?: number;
};

export function defaultTabelaOpcoes(): TabelaOpcoes {
  return {
    colunas: { qtd: true, preco1: true, preco2: true, desconto: true },
    titulos: { qtd: "Quantidade", preco1: "Preço 1", preco2: "Preço 2", desconto: "Desconto" },
    textoQtd: "A partir de {qtd} un.",
    cabecalho: true,
    corCabecalho: "#1a1a1a",
    corTextoCabecalho: "#ffffff",
    corLinha: "#f1f5f9",
    destacarMelhor: true,
    corDestaque: "#fde68a",
  };
}

// Exemplo mostrado no editor de card.
export const FAIXAS_EXEMPLO: Faixa[] = [
  { qtd: 50, preco1: 2.66, preco2: 2.8, desconto: "15%" },
  { qtd: 100, preco1: 2.35, preco2: 2.47, desconto: "25%" },
  { qtd: 200, preco1: 1.99, preco2: 2.09, desconto: "36%" },
];

export const CAMPOS_SUBSTITUIDOS: CardFieldKey[] = ["preco_1", "preco_2", "quantidade_minima"];

type Molde = { camposHabilitados: CardFieldKey[]; layout: CardLayout };
type ComFaixas = { faixas?: Faixa[] | null };

// Config da tabela deste card pra este produto — null = não mostra tabela.
export function tabelaDoCard(molde: Molde, product: ComFaixas): CardTextElementConfig | null {
  if (!molde.camposHabilitados.includes("tabela_faixas")) return null;
  if ((product.faixas?.length ?? 0) < 2) return null;
  return (molde.layout.tabela_faixas as CardTextElementConfig | undefined) ?? null;
}

// Campos fixos que ESTE card desenha (sem os de preço quando há tabela).
export function camposDoCard(molde: Molde, product: ComFaixas): CardFieldKey[] {
  if (!tabelaDoCard(molde, product)) return molde.camposHabilitados;
  return molde.camposHabilitados.filter((k) => !CAMPOS_SUBSTITUIDOS.includes(k));
}

export type Medir = (texto: string, tamanho: number, peso: "bold" | "normal", familia: string) => number;

let ctxMedida: CanvasRenderingContext2D | null = null;
const medirNoCanvas: Medir = (texto, tamanho, peso, familia) => {
  // Sem navegador (renderização no servidor): estimativa.
  if (typeof document !== "undefined") ctxMedida ??= document.createElement("canvas").getContext("2d");
  if (!ctxMedida) return texto.length * tamanho * 0.6;
  ctxMedida.font = `${peso === "bold" ? "bold " : ""}${tamanho}px "${familia}", Arial`;
  return ctxMedida.measureText(texto).width;
};

export type RetanguloTabela = { x: number; y: number; w: number; h: number; cor: string };
export type TextoTabela = CardTextElementConfig & { text: string };
export type TabelaMontada = { retangulos: RetanguloTabela[]; textos: TextoTabela[]; altura: number };

function preco(v: number | null): string {
  return v === null ? "-" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

const ALTURA_DA_LINHA = 1.7; // x tamanho da fonte

export function montarTabela(cfg: CardTextElementConfig, faixas: Faixa[], medir: Medir = medirNoCanvas): TabelaMontada {
  const padrao = defaultTabelaOpcoes();
  const op: TabelaOpcoes = {
    ...padrao,
    ...cfg.tabela,
    colunas: { ...padrao.colunas, ...cfg.tabela?.colunas },
    titulos: { ...padrao.titulos, ...cfg.tabela?.titulos },
  };
  const familia = cfg.fontFamily ?? "Arial";

  const valor: Record<ColunaTabela, (f: Faixa) => string> = {
    qtd: (f) => op.textoQtd.replace(/\{qtd\}/g, f.qtd.toLocaleString("pt-BR")),
    preco1: (f) => preco(f.preco1),
    preco2: (f) => preco(f.preco2),
    desconto: (f) => f.desconto ?? "-",
  };
  // Coluna sem nenhum dado nesse produto não aparece.
  const temDado: Record<ColunaTabela, boolean> = {
    qtd: true,
    preco1: faixas.some((f) => f.preco1 !== null),
    preco2: faixas.some((f) => f.preco2 !== null),
    desconto: faixas.some((f) => !!f.desconto),
  };
  const colunas = COLUNAS_TABELA.map((c) => c.key).filter((k) => op.colunas[k] && temDado[k]);
  if (colunas.length === 0 || faixas.length === 0) return { retangulos: [], textos: [], altura: 0 };

  const melhor = faixas.length - 1;
  const linhas = faixas.map((f, i) => {
    const destaque = op.destacarMelhor && i === melhor;
    return {
      celulas: colunas.map((k) => valor[k](f)),
      peso: destaque ? ("bold" as const) : (cfg.fontWeight ?? "normal"),
      cor: cfg.color,
      fundo: destaque ? op.corDestaque : op.corLinha,
      escala: 1,
    };
  });
  if (op.cabecalho) {
    linhas.unshift({
      celulas: colunas.map((k) => op.titulos[k]),
      peso: "bold" as const,
      cor: op.corTextoCabecalho,
      fundo: op.corCabecalho,
      escala: op.tamanhoTitulo ? op.tamanhoTitulo / cfg.fontSize : 0.85,
    });
  }

  // Largura que cada coluna precisa no tamanho pedido (com folga: a métrica do
  // PDF difere um pouco da do navegador). Se a soma passa da largura da tabela,
  // a fonte inteira encolhe; se sobra, a sobra é repartida.
  const margem = cfg.fontSize * 0.35;
  const naturais = colunas.map(
    (_, c) => Math.max(...linhas.map((l) => medir(l.celulas[c], cfg.fontSize * l.escala, l.peso, familia))) * 1.08 + 2 * margem
  );
  const total = naturais.reduce((a, b) => a + b, 0);
  const k = Math.min(1, cfg.maxW / total);
  const fonte = cfg.fontSize * k;
  // Altura pedida (encolhe junto com a fonte), nunca menor que o texto da linha.
  const alturas = linhas.map((l) => Math.max((op.alturaLinha ?? cfg.fontSize * ALTURA_DA_LINHA) * k, fonte * l.escala * 1.3));
  const larguras = naturais.map((n) => (n * cfg.maxW) / total);

  const retangulos: RetanguloTabela[] = [];
  const textos: TextoTabela[] = [];
  const vao = Math.max(0.5, fonte * 0.08); // fresta entre as linhas
  let y = cfg.y;
  linhas.forEach((linha, i) => {
    const alturaLinha = alturas[i];
    retangulos.push({ x: cfg.x, y, w: cfg.maxW, h: alturaLinha - vao, cor: linha.fundo });
    let x = cfg.x;
    linha.celulas.forEach((texto, c) => {
      const tamanho = fonte * linha.escala;
      textos.push({
        text: texto,
        x: x + margem * k * 0.5,
        y: y + (alturaLinha - vao - tamanho) / 2,
        maxW: larguras[c] - margem * k,
        fontSize: tamanho,
        color: linha.cor,
        fontFamily: familia,
        fontWeight: linha.peso,
        align: "center",
        maxLines: 1,
      });
      x += larguras[c];
    });
    y += alturaLinha;
  });

  return { retangulos, textos, altura: y - cfg.y };
}

// Bitmap da tabela inteira (mesma ideia de renderTextoCanvas): `contentScale` é
// o encolhimento do card na página, `pixelRatio` a resolução extra do bitmap.
export function renderTabelaCanvas(
  cfg: CardTextElementConfig,
  faixas: Faixa[],
  contentScale = 1,
  pixelRatio = 2
): { canvas: HTMLCanvasElement; largura: number; altura: number } {
  const tabela = montarTabela(cfg, faixas);
  const k = contentScale * pixelRatio;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(cfg.maxW * k));
  canvas.height = Math.max(1, Math.ceil(tabela.altura * k));
  const ctx = canvas.getContext("2d")!;
  for (const r of tabela.retangulos) {
    ctx.fillStyle = r.cor;
    ctx.fillRect((r.x - cfg.x) * k, (r.y - cfg.y) * k, r.w * k, r.h * k);
  }
  for (const t of tabela.textos) {
    drawTextFit(
      ctx,
      t.text,
      t.fontFamily,
      t.fontWeight,
      t.fontSize * k,
      t.maxW * k,
      (t.x - cfg.x) * k,
      (t.y - cfg.y) * k,
      t.color,
      t.align,
      1,
      1.15,
      4 * pixelRatio
    );
  }
  return { canvas, largura: cfg.maxW * contentScale, altura: canvas.height / pixelRatio };
}
