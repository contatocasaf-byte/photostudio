// Desenha um texto (campo de card, texto livre ou campo de página) num canvas à
// parte, já com o encolhimento até caber (drawTextFit), o preço destacado e o
// contorno das letras. Usado pela visualização do catálogo (PreviewPageCanvas) e
// pela exportação de imagens (renderImagemProduto) — os dois desenham o texto igual.
import { DEFAULT_FONT_FAMILY, type CardTextElementConfig } from "./cardConfig";
import type { PageTextElementConfig } from "./pageConfig";
import { contornoResolvido, margemContornoTexto, type ContornoCampos } from "./contorno";
import { corComOpacidade } from "./cor";
import { drawTextFit } from "@/lib/canvasText";
import { desenharPrecoDestacado } from "@/lib/precoDestacado";

// `contentScale` encolhe maxW/fontSize antes de desenhar — usado só
// pelos campos de CARD (ver `cardScale` em PreviewPage), pra manter a
// proporção do texto quando a grade inteira precisa encolher pra caber
// na largura da página. Campos de página (header/footer) não usam
// (ficam no valor padrão 1).
//
// O bitmap é desenhado em resolução STAGE_PIXEL_RATIO vezes maior que
// o tamanho de exibição (mesma ideia do pixelRatio do Stage, mas
// aplicada manualmente aqui porque esse canvas é criado à parte,
// fora do Stage) — sem isso, o Konva precisa AMPLIAR esse bitmap pra
// caber no Stage (que desenha em alta resolução por causa do
// pixelRatio), e o algoritmo de suavização do navegador borra ou
// literalmente apaga traços finos de letras estreitas (I, J, etc.) ao
// ampliar um bitmap pequeno demais — foi isso que apareceu como
// "texto com falhas" depois de aumentar o preview pra escala 1:1.
// canvas.height sai multiplicado por STAGE_PIXEL_RATIO; quem consome
// o retorno precisa dividir de volta ao calcular a altura de exibição.
export function renderTextoCanvas(
  text: string,
  cfg: CardTextElementConfig | PageTextElementConfig,
  contentScale = 1,
  pixelRatio = 2
): HTMLCanvasElement {
  const maxW = cfg.maxW * contentScale * pixelRatio;
  const fontSize = cfg.fontSize * contentScale * pixelRatio;
  // Contorno (só textos de card): folga `m` em volta do bitmap pro traço não ser
  // cortado; o texto é desenhado em (m, m) e quem usa o canvas desloca -m.
  const ct = contornoResolvido(cfg as ContornoCampos, contentScale * pixelRatio);
  const m = margemContornoTexto(cfg as ContornoCampos, contentScale * pixelRatio);
  const contorno = ct ? { cor: corComOpacidade(ct.cor, ct.opacidade), largura: ct.espessura } : undefined;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(maxW)) + 2 * m;
  canvas.height = Math.max(1, Math.ceil(cfg.maxLines * fontSize * 1.6)) + 2 * m;
  const ctx = canvas.getContext("2d")!;
  // Preço no estilo destacado (só campos de card de preço): R$ e centavos
  // menores no alto. Sem "R$ x,xx" no texto, cai no desenho normal abaixo.
  if (
    "precoEstilo" in cfg &&
    cfg.precoEstilo === "destacado" &&
    desenharPrecoDestacado(ctx, text, cfg.fontFamily ?? DEFAULT_FONT_FAMILY, cfg.fontWeight, fontSize, maxW, m, m, cfg.color, cfg.align, 8 * pixelRatio, contorno, "precoNaBase" in cfg && cfg.precoNaBase)
  ) {
    return canvas;
  }
  // minSize padrão (8) é calibrado pro espaço de desenho normal — aqui
  // fontSize já veio inflado por pixelRatio, então o piso
  // precisa acompanhar, senão o fallback de "não coube nem encolhendo"
  // desenha texto comicamente pequeno (equivalente a uns 4px reais),
  // fino demais pra renderizar sem corromper glifos estreitos (I/J/T)
  // — foi o que sobrou de errado depois da correção de resolução do
  // bitmap: textos longos demais pra caber cain nesse fallback.
  drawTextFit(
    ctx,
    text,
    cfg.fontFamily ?? DEFAULT_FONT_FAMILY,
    cfg.fontWeight,
    fontSize,
    maxW,
    m,
    m,
    cfg.color,
    cfg.align,
    cfg.maxLines,
    1.15,
    8 * pixelRatio,
    contorno
  );
  return canvas;
}
