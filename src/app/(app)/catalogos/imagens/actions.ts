"use server";

import { createClient } from "@/lib/supabase/server";
import { getCurrentAccess, temPermissao } from "@/lib/auth/access";
import { defaultCardBorda } from "../core/cardConfig";
import { getCatalogTipo, permissaoParaAcao, type CatalogTipo } from "../core/permissoes";
import type { CardTemplateInput, PageTemplateInput } from "../core/reflow";
import { getCatalogPreviewData } from "../preview/actions";
import type { ProductRow } from "../produtos/actions";

// Tudo o que a tela "Exportar imagens" precisa pra gerar um JPG por produto, numa
// chamada só: a página da imagem (tamanho próprio + modelo), as seções com o card
// da imagem de cada uma e os produtos (já com a foto resolvida).
export type ImagemExportItem = { chave: string; product: ProductRow };

export type ImagemExportSecao = {
  id: string;
  titulo: string;
  // Card usado nas imagens dessa seção: o card da imagem, se a seção tem um; senão o
  // card padrão dela (atual). null = a seção não tem nenhum card — não dá pra exportar.
  molde: CardTemplateInput | null;
  moldeProprio: boolean;
  itens: ImagemExportItem[];
};

export type ImagemExportData = {
  catalogNome: string;
  tipo: CatalogTipo;
  validadeTexto: string;
  // null = a página da imagem ainda não foi configurada.
  pagina: { largura: number; altura: number; template: PageTemplateInput } | null;
  secoes: ImagemExportSecao[];
};

function moldeDaLinha(row: Record<string, unknown>): CardTemplateInput {
  const largura = row.largura as number;
  return {
    layout: row.layout_json as CardTemplateInput["layout"],
    largura,
    alturaMinima: row.altura_minima as number,
    alturaCresceCom: row.altura_cresce_com as CardTemplateInput["alturaCresceCom"],
    gutterX: (row.gutter_x as number | null) ?? largura + 20,
    gutterY: (row.gutter_y as number | null) ?? 20,
    camposHabilitados: (row.campos_habilitados as CardTemplateInput["camposHabilitados"]) ?? [],
    shapes: (row.shapes_json as CardTemplateInput["shapes"]) ?? [],
    borda: (row.borda_json as CardTemplateInput["borda"]) ?? defaultCardBorda(),
  };
}

export async function getImagemExportData(catalogId: string): Promise<{ data?: ImagemExportData; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sessão inválida." };

  const tipo = await getCatalogTipo(supabase, catalogId);
  const access = await getCurrentAccess();
  if (!temPermissao(access, permissaoParaAcao(tipo, "exportar_imagens"))) {
    return { error: "Sem permissão pra exportar imagens." };
  }

  // Catálogo, seções, produtos e fotos: a mesma consulta da visualização do catálogo.
  const previewRes = await getCatalogPreviewData(catalogId);
  if (previewRes.error || !previewRes.data) return { error: previewRes.error ?? "Não foi possível carregar o catálogo." };
  const preview = previewRes.data;

  const sectionIds = preview.sections.map((s) => s.id);
  const [paginaRes, cardsRes] = await Promise.all([
    supabase.from("page_templates").select("largura, altura").eq("catalog_id", catalogId).eq("tipo", "imagem_produto").maybeSingle(),
    sectionIds.length > 0
      ? supabase
          .from("card_templates_imagem")
          .select(
            "section_id, versao, layout_json, largura, altura_minima, altura_cresce_com, campos_habilitados, gutter_x, gutter_y, shapes_json, borda_json"
          )
          .in("section_id", sectionIds)
          .order("versao", { ascending: false })
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
  ]);
  if (paginaRes.error) return { error: paginaRes.error.message };
  if (cardsRes.error) return { error: cardsRes.error.message };

  // Versão mais alta do card da imagem de cada seção (a lista já vem da mais nova pra mais antiga).
  const moldeImagemPorSecao = new Map<string, CardTemplateInput>();
  for (const row of cardsRes.data ?? []) {
    const sid = row.section_id as string;
    if (!moldeImagemPorSecao.has(sid)) moldeImagemPorSecao.set(sid, moldeDaLinha(row as Record<string, unknown>));
  }

  const templatePagina = preview.pageTemplates.imagem_produto ?? null;
  const largura = paginaRes.data?.largura as number | null | undefined;
  const altura = paginaRes.data?.altura as number | null | undefined;

  return {
    data: {
      catalogNome: preview.catalogNome,
      tipo,
      validadeTexto: preview.validadeTexto,
      pagina: templatePagina && largura && altura ? { largura, altura, template: templatePagina } : null,
      secoes: preview.sections.map((s) => {
        const proprio = moldeImagemPorSecao.get(s.id) ?? null;
        return {
          id: s.id,
          titulo: s.titulo,
          molde: proprio ?? s.cardTemplate,
          moldeProprio: proprio !== null,
          itens: s.items.map((it, i) => ({ chave: `${s.id}|${i}`, product: it.product })),
        };
      }),
    },
  };
}
