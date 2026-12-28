// Exportação de imagens (JPG) de cada produto: monta UMA imagem do tamanho da
// "página da imagem" (page_templates tipo 'imagem_produto'), com o card do
// produto encaixado automaticamente na área útil (página menos margens) e tudo o
// que a página tem em volta (fundo, formas, ilustrações, banner/logo/contato).
//
// Desenha direto num canvas 2D, na ordem e com as mesmas regras da visualização
// do catálogo (PreviewPageCanvas) — que é feita de componentes React com
// carregamento de imagem assíncrono e não dá pra saber quando terminou; aqui cada
// passo espera o seu, e 400 imagens saem uma atrás da outra sem montar nada na tela.
// Os textos usam o MESMO desenhista da visualização (renderTextoCanvas).
import { CARD_FIELD_DEFS, formasVisiveis, type CardImageElementConfig, type CardTextElementConfig } from "./cardConfig";
import { listarTextosVisiveis } from "./cardElementos";
import { contornoResolvido, margemContornoTexto, tracoDoEstilo, type ContornoResolvido } from "./contorno";
import { corComOpacidade } from "./cor";
import { escalarCardTemplate } from "./escalarCard";
import { raioEfetivoRetangulo, tracarRetanguloArredondado, tracarTriangulo } from "./formaArredondada";
import { contornosArredondados, fundosDosCards } from "./fundosDoCard";
import { PAGE_FIELD_DEFS, substitutePlaceholders, type Margens, type PageImageElementConfig, type PageTextElementConfig } from "./pageConfig";
import { calcularAlturaCard, resolveCardFieldDisplayText, type CardTemplateInput, type PageTemplateInput, type PreviewPage } from "./reflow";
import { renderTextoCanvas } from "./renderTextoCanvas";
import { fitImageOnCanvas, loadImageToCanvas } from "@/lib/fitImageOnCanvas";
import { loadImage } from "@/lib/loadImage";
import type { ProductRow } from "../produtos/actions";
import { camposDoCard, renderTabelaCanvas, tabelaDoCard } from "./tabelaFaixas";

// Os textos são desenhados em bitmap com o dobro da resolução e reduzidos ao
// colar (mesma ideia da visualização: traço fino de letra estreita não some).
const PR_TEXTO = 2;

type CacheImagens = Map<string, Promise<HTMLCanvasElement | null>>;

export type SessaoImagens = {
  largura: number;
  altura: number;
  pageTemplate: PageTemplateInput;
  validadeTexto: string;
  // Imagens fixas (logo, ilustrações) carregadas uma vez só pra todas as imagens.
  cache: CacheImagens;
  // Camada da página (fundo, formas, banner...) já desenhada, uma por seção — só o
  // título da seção muda entre elas.
  bases: Map<string, Promise<HTMLCanvasElement>>;
};

export function criarSessaoImagens(largura: number, altura: number, pageTemplate: PageTemplateInput, validadeTexto: string): SessaoImagens {
  return { largura, altura, pageTemplate, validadeTexto, cache: new Map(), bases: new Map() };
}

function carregarFixa(cache: CacheImagens, url: string): Promise<HTMLCanvasElement | null> {
  let p = cache.get(url);
  if (!p) {
    p = loadImageToCanvas(url).catch(() => null);
    cache.set(url, p);
  }
  return p;
}

function novoCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
}

type FormaParaDesenhar = {
  tipo: "retangulo" | "elipse" | "triangulo";
  x: number;
  y: number;
  w: number;
  h: number;
  cor: string;
  opacidade: number;
  raio: number;
  contorno: ContornoResolvido | null;
};

// Mesmo desenho de PreviewCardShape/PreviewPageShape: sem contorno, preenche com a
// opacidade da forma; com contorno, o preenchimento já leva a transparência na cor
// e o traço (cor/transparência próprias, centrado na borda) vai por cima.
function desenharForma(ctx: CanvasRenderingContext2D, f: FormaParaDesenhar) {
  ctx.save();
  ctx.translate(f.x, f.y);
  ctx.beginPath();
  if (f.tipo === "retangulo") {
    tracarRetanguloArredondado(ctx, 0, 0, f.w, f.h, f.raio);
  } else if (f.tipo === "elipse") {
    ctx.ellipse(f.w / 2, f.h / 2, Math.max(0.01, f.w / 2), Math.max(0.01, f.h / 2), 0, 0, Math.PI * 2);
    ctx.closePath();
  } else {
    tracarTriangulo(ctx, f.w, f.h, f.raio);
  }

  if (f.contorno) {
    ctx.fillStyle = corComOpacidade(f.cor, f.opacidade);
    ctx.fill();
    ctx.strokeStyle = corComOpacidade(f.contorno.cor, f.contorno.opacidade);
    ctx.lineWidth = f.contorno.espessura;
    ctx.setLineDash(tracoDoEstilo(f.contorno.estilo, f.contorno.espessura) ?? []);
    ctx.lineCap = f.contorno.estilo === "pontilhado" ? "round" : "butt";
    ctx.lineJoin = "round";
    ctx.stroke();
  } else {
    ctx.globalAlpha = f.opacidade;
    ctx.fillStyle = f.cor;
    ctx.fill();
  }
  ctx.restore();
}

async function desenharImagemFixa(cache: CacheImagens, ctx: CanvasRenderingContext2D, cfg: PageImageElementConfig) {
  if (!cfg.url) return;
  const fonte = await carregarFixa(cache, cfg.url);
  if (!fonte) return;
  const ajustada = fitImageOnCanvas(fonte, cfg.w, cfg.h);
  ctx.drawImage(ajustada, cfg.x, cfg.y, cfg.w, cfg.h);
}

// Camada da PÁGINA: fundo, formas, campos de texto/imagem do cabeçalho e rodapé e
// ilustrações — tudo o que fica ATRÁS do card, na mesma ordem da visualização.
async function desenharBasePagina(sessao: SessaoImagens, secaoTitulo: string): Promise<HTMLCanvasElement> {
  const { largura, altura, pageTemplate, cache } = sessao;
  const { canvas, ctx } = novoCanvas(largura, altura);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (pageTemplate.fundoUrl) {
    try {
      const fundo = await loadImage(pageTemplate.fundoUrl);
      ctx.drawImage(fundo, 0, 0, largura, altura);
    } catch {
      // fundo que não carrega fica branco — a imagem sai mesmo assim
    }
  }

  for (const forma of pageTemplate.formas) {
    desenharForma(ctx, {
      tipo: forma.type,
      x: forma.x,
      y: forma.y,
      w: forma.w,
      h: forma.h,
      cor: forma.color,
      opacidade: forma.opacity,
      raio: 0,
      contorno: null,
    });
  }

  const valores: Record<string, string> = { secao_titulo: secaoTitulo, pagina: "", validade: sessao.validadeTexto };
  for (const def of PAGE_FIELD_DEFS.filter((d) => pageTemplate.elementosHabilitados.includes(d.key))) {
    const cfg = pageTemplate.layout[def.key];
    if (!cfg) continue;
    if (def.type === "image") {
      await desenharImagemFixa(cache, ctx, cfg as PageImageElementConfig);
      continue;
    }
    const textCfg = cfg as PageTextElementConfig;
    const texto = substitutePlaceholders(textCfg.text ?? "", valores);
    if (!texto) continue;
    const tc = renderTextoCanvas(texto, textCfg, 1, PR_TEXTO);
    ctx.drawImage(tc, textCfg.x, textCfg.y, textCfg.maxW, tc.height / PR_TEXTO);
  }

  for (const ilustracao of pageTemplate.illustracoes) await desenharImagemFixa(cache, ctx, ilustracao);

  return canvas;
}

function baseDaSecao(sessao: SessaoImagens, secaoId: string, secaoTitulo: string): Promise<HTMLCanvasElement> {
  let p = sessao.bases.get(secaoId);
  if (!p) {
    p = desenharBasePagina(sessao, secaoTitulo);
    sessao.bases.set(secaoId, p);
  }
  return p;
}

export type EncaixeCard = {
  // Molde já escalado pro tamanho final (largura, altura mínima, campos, formas, fontes...).
  molde: CardTemplateInput;
  // Posição (relativa ao início da área útil) e tamanho do card na imagem, em px.
  x: number;
  y: number;
  largura: number;
  altura: number;
};

// Encaixe automático: o card inteiro (largura e altura reais DESTE produto — a altura
// cresce com descrições longas) é reduzido/ampliado, sem distorcer, até caber na área
// útil da página (página menos margens), e fica centralizado nela.
export function encaixarCard(molde: CardTemplateInput, product: ProductRow, largura: number, altura: number, margens: Margens): EncaixeCard {
  let areaW = largura - margens.left - margens.right;
  let areaH = altura - margens.top - margens.bottom;
  // Margens que comem a página inteira: usa a página toda em vez de não desenhar nada.
  if (!(areaW > 0) || !(areaH > 0)) {
    areaW = largura;
    areaH = altura;
  }
  const alturaNatural = calcularAlturaCard(molde, product);
  const escala = Math.min(areaW / molde.largura, areaH / alturaNatural);
  const larguraFinal = molde.largura * escala;
  const alturaFinal = alturaNatural * escala;
  return {
    molde: escalarCardTemplate(molde, escala),
    x: (areaW - larguraFinal) / 2,
    y: (areaH - alturaFinal) / 2,
    largura: larguraFinal,
    altura: alturaFinal,
  };
}

async function desenharFoto(ctx: CanvasRenderingContext2D, fotoUrl: string, cfg: CardImageElementConfig, ox: number, oy: number): Promise<boolean> {
  const x = ox + cfg.x;
  const y = oy + cfg.y;
  const w = cfg.w;
  const h = cfg.h;
  let ajustada: HTMLCanvasElement;
  try {
    const fonte = await loadImageToCanvas(fotoUrl);
    ajustada = fitImageOnCanvas(fonte, Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  } catch {
    return false;
  }
  const raio = cfg.raio ?? 0;
  if (cfg.fundo?.ativo) {
    ctx.save();
    ctx.fillStyle = corComOpacidade(cfg.fundo.cor, cfg.fundo.opacidade);
    ctx.beginPath();
    tracarRetanguloArredondado(ctx, x, y, w, h, raioEfetivoRetangulo(w, h, raio));
    ctx.fill();
    ctx.restore();
  }
  ctx.save();
  if (raio > 0) {
    tracarRetanguloArredondado(ctx, x, y, w, h, raio);
    ctx.clip();
  }
  ctx.drawImage(ajustada, x, y, w, h);
  ctx.restore();
  return true;
}

function desenharTexto(ctx: CanvasRenderingContext2D, cfg: CardTextElementConfig, texto: string, ox: number, oy: number) {
  const tc = renderTextoCanvas(texto, cfg, 1, PR_TEXTO);
  // Folga do contorno em volta do bitmap (ver renderTextoCanvas), em px.
  const folga = margemContornoTexto(cfg, PR_TEXTO) / PR_TEXTO;
  ctx.drawImage(tc, ox + cfg.x - folga, oy + cfg.y - folga, cfg.maxW + 2 * folga, tc.height / PR_TEXTO);
}

export type ItemImagem = {
  secaoId: string;
  secaoTitulo: string;
  molde: CardTemplateInput;
  product: ProductRow;
};

export type ResultadoImagem = { blob: Blob; fotoFalhou: boolean };

// Gera o JPG de UM produto. `qualidade` de 0 a 1.
export async function renderizarImagemProduto(sessao: SessaoImagens, item: ItemImagem, qualidade: number): Promise<ResultadoImagem> {
  const { largura, altura, pageTemplate } = sessao;
  const { product } = item;
  const margens = pageTemplate.margens;
  const enc = encaixarCard(item.molde, product, largura, altura, margens);
  const molde = enc.molde;
  const ox = margens.left + enc.x;
  const oy = margens.top + enc.y;

  const base = await baseDaSecao(sessao, item.secaoId, item.secaoTitulo);
  const { canvas, ctx } = novoCanvas(largura, altura);
  ctx.drawImage(base, 0, 0);

  // Página "de um card só" — alimenta os mesmos cálculos de fundo e contorno do card
  // que a visualização e o PDF usam (fundosDosCards / contornosArredondados).
  const page: PreviewPage = {
    tipo: "imagem_produto",
    sectionId: item.secaoId,
    sectionTitulo: item.secaoTitulo,
    pageTemplate,
    cardTemplate: molde,
    cardScale: 1,
    cards: [
      { x: enc.x, y: enc.y, width: enc.largura, height: enc.altura, product, cardTemplate: molde, isFirstCol: true, isLastCol: true },
    ],
  };

  for (const f of fundosDosCards(page)) {
    ctx.save();
    ctx.globalAlpha = f.opacidade;
    ctx.fillStyle = f.cor;
    ctx.beginPath();
    tracarRetanguloArredondado(ctx, f.x, f.y, f.w, f.h, raioEfetivoRetangulo(f.w, f.h, f.raio));
    ctx.fill();
    ctx.restore();
  }

  // Contorno do card: linhas retas nas quatro bordas, ou contorno fechado e
  // arredondado quando o card tem cantos arredondados.
  const borda = molde.borda;
  if (borda.ativa && !((borda.raio ?? 0) > 0)) {
    ctx.save();
    ctx.globalAlpha = borda.opacidade;
    ctx.strokeStyle = borda.cor;
    ctx.lineWidth = borda.espessura;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + enc.largura, oy);
    ctx.moveTo(ox, oy + enc.altura);
    ctx.lineTo(ox + enc.largura, oy + enc.altura);
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox, oy + enc.altura);
    ctx.moveTo(ox + enc.largura, oy);
    ctx.lineTo(ox + enc.largura, oy + enc.altura);
    ctx.stroke();
    ctx.restore();
  }
  for (const o of contornosArredondados(page)) {
    ctx.save();
    ctx.globalAlpha = o.opacidade;
    ctx.strokeStyle = o.cor;
    ctx.lineWidth = o.espessura;
    ctx.beginPath();
    tracarRetanguloArredondado(ctx, o.x, o.y, o.w, o.h, raioEfetivoRetangulo(o.w, o.h, o.raio));
    ctx.stroke();
    ctx.restore();
  }

  for (const forma of formasVisiveis(molde.shapes)) {
    desenharForma(ctx, {
      tipo: forma.type,
      x: ox + forma.x,
      y: oy + forma.y,
      w: forma.w,
      h: forma.h,
      cor: forma.color,
      opacidade: forma.opacity,
      raio: forma.raio ?? 0,
      contorno: contornoResolvido(forma, 1),
    });
  }

  // Campos do card (foto e textos do produto) e, por cima, os textos livres.
  let fotoFalhou = false;
  const visiveis = camposDoCard(molde, product);
  for (const def of CARD_FIELD_DEFS.filter((d) => visiveis.includes(d.key))) {
    const cfg = molde.layout[def.key];
    if (!cfg) continue;
    if (def.type === "image") {
      // Produto sem foto: o campo simplesmente não aparece (nada de quadro tracejado
      // numa imagem pronta).
      if (!product.fotoUrl) continue;
      const ok = await desenharFoto(ctx, product.fotoUrl, cfg as CardImageElementConfig, ox, oy);
      if (!ok) fotoFalhou = true;
      continue;
    }
    const textCfg = cfg as CardTextElementConfig;
    const texto = resolveCardFieldDisplayText(def.key, textCfg, product);
    if (texto) desenharTexto(ctx, textCfg, texto, ox, oy);
  }
  for (const t of listarTextosVisiveis(molde.layout)) {
    if (t.text) desenharTexto(ctx, t, t.text, ox, oy);
  }
  const cfgTabela = tabelaDoCard(molde, product);
  if (cfgTabela) {
    const tabela = renderTabelaCanvas(cfgTabela, product.faixas!, 1, PR_TEXTO);
    ctx.drawImage(tabela.canvas, ox + cfgTabela.x, oy + cfgTabela.y, tabela.largura, tabela.altura);
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Não foi possível gerar o JPG."))), "image/jpeg", qualidade);
  });
  return { blob, fotoFalhou };
}

// "Código - Referência - Descrição.jpg": sem os caracteres que o Windows não aceita em
// nome de arquivo, sem partes vazias e sem repetir nome dentro do mesmo ZIP.
function limparParteDoNome(s: string | null | undefined): string {
  return (s ?? "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
}

export function nomeArquivoImagem(product: Pick<ProductRow, "codigo" | "ref" | "descricao">, usados: Set<string>): string {
  const partes = [product.codigo, product.ref, product.descricao].map(limparParteDoNome).filter(Boolean);
  let base = partes.join(" - ") || "produto";
  if (base.length > 150) base = base.slice(0, 150).trim();
  let nome = base;
  let n = 2;
  while (usados.has(nome.toLowerCase())) nome = `${base} (${n++})`;
  usados.add(nome.toLowerCase());
  return `${nome}.jpg`;
}
