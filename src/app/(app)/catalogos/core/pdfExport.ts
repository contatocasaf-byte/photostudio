// Monta o payload de exportação de PDF (Fase 5, Parte 10) a partir do
// resultado JÁ CALCULADO de reflowCatalog() — espelha, campo a campo,
// a ordem e a lógica de desenho de catalogos/[id]/preview/PreviewPageCanvas.tsx
// (fundo -> formas de página -> campos de cabeçalho/rodapé -> bordas de
// card -> formas de card -> campos de card), só que emitindo uma lista
// plana em vez de nós Konva. Geometria/decisões de merge (cards
// encostados, versão de molde por item) ficam 100% aqui — o backend
// Python só resolve o que exige medição de pixel/fonte (encaixe de
// foto, quebra de texto).
import type { TextAlign } from "@/lib/canvasText";
import { CARD_FIELD_DEFS, DEFAULT_FONT_FAMILY, formasVisiveis, type CardImageElementConfig, type CardShapeType, type CardTextElementConfig } from "./cardConfig";
import { PAGE_FIELD_DEFS, substitutePlaceholders, type PageImageElementConfig, type PageShapeType, type PageTextElementConfig } from "./pageConfig";
import { contornoAtivo, contornoParaPdf, type EstiloContorno } from "./contorno";
import { contornosArredondados, fundosDosCards } from "./fundosDoCard";
import { elementosDoCard, formaNoCard, resolveCardFieldDisplayText, type PreviewPage } from "./reflow";
import { montarTabela } from "./tabelaFaixas";

export type PdfImageSpec = {
  kind: "image";
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fit: "contain" | "stretch";
  // Foto do Produto do card: cantos arredondados (a foto é recortada) e fundo
  // atrás dela. Ausente = como antes.
  raio?: number;
  fundoCor?: string;
  fundoOpacidade?: number;
};

export type PdfTextSpec = {
  kind: "text";
  text: string;
  x: number;
  y: number;
  maxW: number;
  fontSizeMax: number;
  minSize: number;
  color: string;
  align: TextAlign;
  fontWeight: "bold" | "normal";
  fontFamily: string;
  maxLines: number;
  lineSpacing: number;
  // Contorno das letras (px de página); ausente = sem contorno.
  contornoCor?: string;
  contornoOpacidade?: number;
  contornoEspessura?: number;
  // Preço no estilo destacado (ver lib/precoDestacado.ts) — só campos de preço
  // do card configurados assim; ausente = texto comum.
  precoEstilo?: "destacado";
  // R$ e centavos pela base (ausente = no alto).
  precoNaBase?: boolean;
};

export type PdfFieldSpec = PdfImageSpec | PdfTextSpec;

export type PdfShapeSpec = {
  // Card e página usam o mesmo conjunto de tipos (retangulo/elipse/
  // triangulo) — tipos independentes na origem (cardConfig.ts/
  // pageConfig.ts, sem acoplar os dois módulos), mas estruturalmente
  // idênticos aqui, onde só a geometria já resolvida importa.
  shapeType: CardShapeType | PageShapeType;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  opacity: number;
  // Raio dos cantos arredondados (retângulo/triângulo), em px de página;
  // ausente/0 = reto. Mesma geometria de formaArredondada.ts.
  raio?: number;
  // Contorno (px de página); ausente = sem contorno.
  contornoCor?: string;
  contornoOpacidade?: number;
  contornoEspessura?: number;
  contornoEstilo?: EstiloContorno;
};

export type PdfBorderSpec = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  opacity: number;
  width: number;
};

// Fundo de página vetorial (upload de PDF, Fase 5 Parte 17) — a página
// inteira do PDF original é mesclada como camada de BASE do PDF final
// (pdf_logic.py) em vez de desenhada como imagem "stretch", sem perda
// de qualidade nenhuma. Só existe pra exportação: o editor/preview
// continuam desenhando o PNG rasterizado (`fundoKey`/`fundoUrl`),
// nunca este spec.
export type PdfPdfBackgroundSpec = {
  kind: "pdf";
  key: string;
};

export type PdfBackgroundSpec = PdfImageSpec | PdfPdfBackgroundSpec;

// Contorno de card com cantos arredondados (só traço).
export type PdfOutlineSpec = {
  x: number;
  y: number;
  w: number;
  h: number;
  raio: number;
  color: string;
  opacity: number;
  width: number;
};

export type PdfPageSpec = {
  background: PdfBackgroundSpec | null;
  pageShapes: PdfShapeSpec[];
  pageFields: PdfFieldSpec[];
  cardBackgrounds: PdfShapeSpec[];
  cardBorders: PdfBorderSpec[];
  cardOutlines: PdfOutlineSpec[];
  cardShapes: PdfShapeSpec[];
  cardFields: PdfFieldSpec[];
};

export type PdfExportPayload = {
  paginaLargura: number;
  paginaAltura: number;
  pages: PdfPageSpec[];
};

// Toda foto de produto distinta usada no catálogo (por URL da rota-
// proxy da galeria) — usado pra decidir o que precisa ser copiado pro
// R2 antes de chamar o endpoint de geração (Python não acessa o Drive).
export function collectDistinctFotoUrls(pages: PreviewPage[]): string[] {
  const urls = new Set<string>();
  for (const page of pages) {
    for (const card of page.cards) {
      if (card.product.fotoUrl) urls.add(card.product.fotoUrl);
    }
  }
  return [...urls];
}

function buildBackground(page: PreviewPage, paginaLargura: number, paginaAltura: number): PdfBackgroundSpec | null {
  const pdfKey = page.pageTemplate?.fundoPdfKey;
  if (pdfKey) return { kind: "pdf", key: pdfKey };

  const key = page.pageTemplate?.fundoKey;
  if (!key) return null;
  return { kind: "image", key, x: 0, y: 0, w: paginaLargura, h: paginaAltura, fit: "stretch" };
}

// Formas decorativas da PÁGINA (Fase 5, Parte 16) — geometria já
// absoluta (sem origem/escala de card), sem sangria (não faz parte de
// grade nenhuma pra precisar cobrir costura entre vizinhos).
function buildPageShapes(page: PreviewPage): PdfShapeSpec[] {
  if (!page.pageTemplate) return [];
  return page.pageTemplate.formas.map((shape) => ({
    shapeType: shape.type,
    x: shape.x,
    y: shape.y,
    w: shape.w,
    h: shape.h,
    color: shape.color,
    opacity: shape.opacity,
  }));
}

function buildPageFields(page: PreviewPage, numeroPagina: number, validadeTexto: string): PdfFieldSpec[] {
  if (!page.pageTemplate) return [];
  const template = page.pageTemplate;
  const placeholderValues: Record<string, string> = {
    secao_titulo: page.sectionTitulo ?? "",
    pagina: String(numeroPagina),
    validade: validadeTexto,
  };

  const ops: PdfFieldSpec[] = [];
  for (const def of PAGE_FIELD_DEFS) {
    if (!template.elementosHabilitados.includes(def.key)) continue;
    const cfg = template.layout[def.key];
    if (!cfg) continue;

    if (def.type === "image") {
      const imgCfg = cfg as PageImageElementConfig;
      if (!imgCfg.key) continue;
      ops.push({ kind: "image", key: imgCfg.key, x: imgCfg.x, y: imgCfg.y, w: imgCfg.w, h: imgCfg.h, fit: "contain" });
    } else {
      const textCfg = cfg as PageTextElementConfig;
      const text = substitutePlaceholders(textCfg.text ?? "", placeholderValues);
      ops.push({
        kind: "text",
        text,
        x: textCfg.x,
        y: textCfg.y,
        maxW: textCfg.maxW,
        fontSizeMax: textCfg.fontSize,
        minSize: 8,
        color: textCfg.color,
        align: textCfg.align,
        fontWeight: textCfg.fontWeight,
        fontFamily: textCfg.fontFamily ?? DEFAULT_FONT_FAMILY,
        maxLines: textCfg.maxLines,
        lineSpacing: 1.15,
      });
    }
  }

  // Ilustrações (Fase 5, Parte 13) — lista sem limite, fora do
  // PAGE_FIELD_DEFS enumerado acima; mesma regra de "sem arquivo,
  // omite" já usada pros campos fixos de imagem.
  for (const ill of template.illustracoes) {
    if (!ill.key) continue;
    ops.push({ kind: "image", key: ill.key, x: ill.x, y: ill.y, w: ill.w, h: ill.h, fit: "contain" });
  }

  return ops;
}

function buildCardBorders(page: PreviewPage): PdfBorderSpec[] {
  const cardTemplateAtual = page.cardTemplate;
  if (!cardTemplateAtual) return [];
  const margens = page.pageTemplate?.margens ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const touching = Math.abs(cardTemplateAtual.gutterX - cardTemplateAtual.largura) < 0.5;

  const borders: PdfBorderSpec[] = [];
  for (const card of page.cards) {
    const borda = card.cardTemplate.borda;
    // Card com cantos arredondados usa o contorno arredondado (cardOutlines).
    if (!borda.ativa || (borda.raio ?? 0) > 0) continue;

    const x0 = margens.left + card.x;
    const y0 = margens.top + card.y;
    const x1 = x0 + card.width;
    const y1 = y0 + card.height;

    const drawLeft = !touching || card.isFirstCol;
    const drawRight = !touching || card.isLastCol;
    const width = borda.espessura * page.cardScale;

    const segments: [number, number, number, number][] = [
      [x0, y0, x1, y0],
      [x0, y1, x1, y1],
    ];
    if (drawLeft) segments.push([x0, y0, x0, y1]);
    if (drawRight) segments.push([x1, y0, x1, y1]);

    for (const [sx1, sy1, sx2, sy2] of segments) {
      borders.push({ x1: sx1, y1: sy1, x2: sx2, y2: sy2, color: borda.cor, opacity: borda.opacidade, width });
    }
  }
  return borders;
}

// Sangria de 1px pro caminho de forma DESENHADA INDIVIDUALMENTE (linha
// mista/não fundida) — cheap insurance contra costura visível entre
// vetores adjacentes em alguns leitores de PDF (mesmo raciocínio já
// usado em PreviewCardShape, só que aqui em espaço de página cru, sem
// o fator de escala de tela que o Konva tinha). A faixa fundida
// (retângulo único cobrindo a linha inteira) não precisa disso — já é
// um preenchimento contínuo, sem costura pra cobrir.
const SHAPE_BLEED = 1;

function buildCardShapes(page: PreviewPage): PdfShapeSpec[] {
  const cardTemplateAtual = page.cardTemplate;
  if (!cardTemplateAtual || page.cards.length === 0) return [];
  const margens = page.pageTemplate?.margens ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const cardScale = page.cardScale;
  const touchingX = Math.abs(cardTemplateAtual.gutterX - cardTemplateAtual.largura) < 0.5;

  const linhas = new Map<number, PreviewPage["cards"]>();
  for (const card of page.cards) {
    const grupo = linhas.get(card.y) ?? [];
    grupo.push(card);
    linhas.set(card.y, grupo);
  }

  const shapes: PdfShapeSpec[] = [];

  function pushIndividual(card: PreviewPage["cards"][number], shape: (typeof card.cardTemplate.shapes)[number]) {
    const originX = margens.left + card.x;
    const originY = margens.top + card.y;
    // Com contorno a forma não leva sangria (o traço fica na borda exata).
    const sangria = contornoAtivo(shape) ? 0 : SHAPE_BLEED;
    shapes.push({
      shapeType: shape.type,
      x: originX + shape.x * cardScale - sangria / 2,
      y: originY + shape.y * cardScale - sangria / 2,
      w: shape.w * cardScale + sangria,
      h: shape.h * cardScale + sangria,
      color: shape.color,
      opacity: shape.opacity,
      raio: (shape.raio ?? 0) * cardScale,
      ...contornoParaPdf(shape, cardScale),
    });
  }

  for (const [y, linha] of linhas) {
    const uniforme = linha.every((c) => c.cardTemplate === linha[0].cardTemplate);
    if (!uniforme) {
      for (const card of linha) {
        for (const shape of elementosDoCard(card.cardTemplate, card.product).formas) pushIndividual(card, shape);
      }
      continue;
    }

    const template = linha[0].cardTemplate;
    for (const shape of formasVisiveis(template.shapes)) {
      // Retângulo com cantos arredondados NÃO funde em faixa única (a faixa
      // arredondaria só as pontas): cada card desenha o seu, como na tela.
      const encostaNaBorda = shape.type === "retangulo" && !(shape.raio && shape.raio > 0) && !contornoAtivo(shape) && shape.x + shape.w >= cardTemplateAtual.gutterX - 0.5;
      // Uma faixa só quando todos os cards da linha têm a forma na mesma altura.
      const nosCards = linha.map((card) => formaNoCard(card, shape.id));
      const iguais = nosCards.every((s) => s !== null && s.y === nosCards[0]!.y);
      if (touchingX && encostaNaBorda && linha.length > 1 && iguais) {
        const primeiro = linha[0];
        const ultimo = linha[linha.length - 1];
        const x0 = margens.left + primeiro.x + shape.x * cardScale;
        const x1 = margens.left + ultimo.x + shape.x * cardScale + shape.w * cardScale;
        const yTop = margens.top + y + nosCards[0]!.y * cardScale;
        shapes.push({
          shapeType: "retangulo",
          x: x0,
          y: yTop,
          w: x1 - x0,
          h: shape.h * cardScale,
          color: shape.color,
          opacity: shape.opacity,
        });
      } else {
        linha.forEach((card, ci) => {
          const forma = nosCards[ci];
          if (forma) pushIndividual(card, forma);
        });
      }
    }
  }

  return shapes;
}

// Fundos das linhas das tabelas de quantidade, em px de página.
function buildTableShapes(page: PreviewPage): PdfShapeSpec[] {
  if (!page.cardTemplate) return [];
  const margens = page.pageTemplate?.margens ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const k = page.cardScale;
  return page.cards.flatMap((card) => {
    const cfg = elementosDoCard(card.cardTemplate, card.product).tabela;
    if (!cfg) return [];
    return montarTabela(cfg, card.product.faixas!).retangulos.map((r) => ({
      shapeType: "retangulo" as const,
      x: margens.left + card.x + r.x * k,
      y: margens.top + card.y + r.y * k,
      w: r.w * k,
      h: r.h * k,
      color: r.cor,
      opacity: 1,
    }));
  });
}

// Contorno de texto no payload do PDF (sem o estilo da linha, que é só de forma).
function contornoTextoParaPdf(cfg: Parameters<typeof contornoParaPdf>[0], k: number) {
  const { contornoCor, contornoOpacidade, contornoEspessura } = contornoParaPdf(cfg, k);
  return contornoEspessura ? { contornoCor, contornoOpacidade, contornoEspessura } : {};
}

function buildCardFields(page: PreviewPage, fotoKeyByUrl: Map<string, string>): PdfFieldSpec[] {
  if (!page.cardTemplate) return [];
  const margens = page.pageTemplate?.margens ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const cardScale = page.cardScale;

  const ops: PdfFieldSpec[] = [];
  for (const card of page.cards) {
    const cardTemplate = card.cardTemplate;
    const originX = margens.left + card.x;
    const originY = margens.top + card.y;

    const elementos = elementosDoCard(cardTemplate, card.product);
    for (const { key: campo, cfg } of elementos.campos) {
      const def = CARD_FIELD_DEFS.find((d) => d.key === campo)!;

      if (def.type === "image") {
        const imgCfg = cfg as CardImageElementConfig;
        const fotoUrl = card.product.fotoUrl;
        const key = fotoUrl ? fotoKeyByUrl.get(fotoUrl) : undefined;
        // Sem foto correspondente (ou ainda não copiada pro R2): omite
        // o campo inteiro no PDF final — o retângulo tracejado do
        // editor/preview é affordance de "ainda editando", não faz
        // sentido num documento final.
        if (!key) continue;
        ops.push({
          kind: "image",
          key,
          x: originX + imgCfg.x * cardScale,
          y: originY + imgCfg.y * cardScale,
          w: imgCfg.w * cardScale,
          h: imgCfg.h * cardScale,
          fit: "contain",
          // Cantos arredondados (a foto é recortada) e fundo atrás dela — o backend
          // já desenhava, mas o payload não os enviava.
          ...((imgCfg.raio ?? 0) > 0 ? { raio: (imgCfg.raio as number) * cardScale } : {}),
          ...(imgCfg.fundo?.ativo ? { fundoCor: imgCfg.fundo.cor, fundoOpacidade: imgCfg.fundo.opacidade } : {}),
        });
      } else {
        const textCfg = cfg as CardTextElementConfig;
        const text = resolveCardFieldDisplayText(def.key, textCfg, card.product);
        if (!text) continue;
        ops.push({
          kind: "text",
          text,
          x: originX + textCfg.x * cardScale,
          y: originY + textCfg.y * cardScale,
          maxW: textCfg.maxW * cardScale,
          fontSizeMax: textCfg.fontSize * cardScale,
          minSize: 8,
          color: textCfg.color,
          align: textCfg.align,
          fontWeight: textCfg.fontWeight,
          fontFamily: textCfg.fontFamily ?? DEFAULT_FONT_FAMILY,
          maxLines: textCfg.maxLines,
          lineSpacing: 1.15,
          ...(textCfg.precoEstilo === "destacado" ? { precoEstilo: "destacado" as const } : {}),
          ...(textCfg.precoEstilo === "destacado" && textCfg.precoNaBase ? { precoNaBase: true } : {}),
          ...contornoTextoParaPdf(textCfg, cardScale),
        });
      }
    }

    // Textos livres (adicionados à mão no card-molde): texto fixo, por cima dos
    // campos fixos, no mesmo espaço do card.
    for (const t of elementos.textos) {
      if (!t.text) continue;
      ops.push({
        kind: "text",
        text: t.text,
        x: originX + t.x * cardScale,
        y: originY + t.y * cardScale,
        maxW: t.maxW * cardScale,
        fontSizeMax: t.fontSize * cardScale,
        minSize: 8,
        color: t.color,
        align: t.align,
        fontWeight: t.fontWeight,
        fontFamily: t.fontFamily ?? DEFAULT_FONT_FAMILY,
        maxLines: t.maxLines,
        lineSpacing: 1.15,
        ...contornoTextoParaPdf(t, cardScale),
      });
    }

    const cfgTabela = elementos.tabela;
    if (cfgTabela) {
      for (const t of montarTabela(cfgTabela, card.product.faixas!).textos) {
        ops.push({
          kind: "text",
          text: t.text,
          x: originX + t.x * cardScale,
          y: originY + t.y * cardScale,
          maxW: t.maxW * cardScale,
          fontSizeMax: t.fontSize * cardScale,
          minSize: 4,
          color: t.color,
          align: t.align,
          fontWeight: t.fontWeight,
          fontFamily: t.fontFamily,
          maxLines: 1,
          lineSpacing: 1.15,
        });
      }
    }
  }
  return ops;
}

function buildPageSpec(
  page: PreviewPage,
  paginaLargura: number,
  paginaAltura: number,
  numeroPagina: number,
  fotoKeyByUrl: Map<string, string>,
  validadeTexto: string
): PdfPageSpec {
  return {
    background: buildBackground(page, paginaLargura, paginaAltura),
    pageShapes: buildPageShapes(page),
    pageFields: buildPageFields(page, numeroPagina, validadeTexto),
    cardBackgrounds: fundosDosCards(page).map((f) => ({
      shapeType: "retangulo" as const,
      x: f.x,
      y: f.y,
      w: f.w,
      h: f.h,
      color: f.cor,
      opacity: f.opacidade,
      raio: f.raio,
    })),
    cardBorders: buildCardBorders(page),
    cardOutlines: contornosArredondados(page).map((o) => ({
      x: o.x,
      y: o.y,
      w: o.w,
      h: o.h,
      raio: o.raio,
      color: o.cor,
      opacity: o.opacidade,
      width: o.espessura,
    })),
    cardShapes: [...buildCardShapes(page), ...buildTableShapes(page)],
    cardFields: buildCardFields(page, fotoKeyByUrl),
  };
}

// `fotoKeyByUrl` mapeia fotoUrl (rota-proxy da galeria) -> chave R2 já
// copiada lá (ver catalogos/pdf/exportPdf.ts) — produtos cuja foto
// ainda não foi copiada (ou sem foto nenhuma) simplesmente não
// desenham o campo de foto no PDF. `validadeTexto` (Jornal de Ofertas)
// fica "" pra catálogo comum — disponível como {validade} nos campos
// de texto de página.
export function buildPdfExportPayload(
  pages: PreviewPage[],
  paginaLargura: number,
  paginaAltura: number,
  fotoKeyByUrl: Map<string, string>,
  validadeTexto: string = ""
): PdfExportPayload {
  return {
    paginaLargura,
    paginaAltura,
    pages: pages.map((page, i) => buildPageSpec(page, paginaLargura, paginaAltura, i + 1, fotoKeyByUrl, validadeTexto)),
  };
}
