"use server";

import { randomUUID } from "crypto";
import { createClient } from "@/lib/supabase/server";
import { getPublicUrl } from "@/lib/storage/public-url";
import { fetchAllPages, fetchInChunks } from "@/lib/supabase/fetchAll";
import { defaultCardBorda } from "../core/cardConfig";
import { buildGaleriaIndex, resolveGaleriaArquivo } from "../core/matchGaleriaFoto";
import { chaveDaFoto, chaveMiniatura, chavesEmCache, galeriaCacheAtivo, linkTemporarioDaFoto, type FotoRef } from "@/lib/galeriaCache";
import { listGaleriaImages } from "../galeria/actions";
import type { PageIllustration, PageShape, PageTipo } from "../core/pageConfig";
import type { CardTemplateInput, PageTemplateInput, PaginaAvulsaInput, SectionReflowInput } from "../core/reflow";
import type { ProductRow } from "../produtos/actions";

async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

// Gutter ainda não capturado (Editor de Card-molde, "Definir
// espaçamento") — fallback razoável pro reflow não colapsar os cards
// uns em cima dos outros.
const DEFAULT_GUTTER_X_EXTRA = 20;
const DEFAULT_GUTTER_Y = 20;

// Reaproveitado pra mapear TODAS as versões de um card_templates de
// uma seção (Fase 5, Parte 8 — versionamento), não só a apontada por
// sections.card_template_id.
function cardTemplateFromRow(row: Record<string, unknown>): CardTemplateInput {
  return {
    layout: row.layout_json as CardTemplateInput["layout"],
    largura: row.largura as number,
    alturaMinima: row.altura_minima as number,
    alturaCresceCom: row.altura_cresce_com as CardTemplateInput["alturaCresceCom"],
    gutterX: (row.gutter_x as number | null) ?? (row.largura as number) + DEFAULT_GUTTER_X_EXTRA,
    gutterY: (row.gutter_y as number | null) ?? DEFAULT_GUTTER_Y,
    camposHabilitados: (row.campos_habilitados as CardTemplateInput["camposHabilitados"]) ?? [],
    shapes: (row.shapes_json as CardTemplateInput["shapes"]) ?? [],
    borda: (row.borda_json as CardTemplateInput["borda"]) ?? defaultCardBorda(),
  };
}

export type CatalogPreviewData = {
  catalogNome: string;
  paginaLargura: number;
  paginaAltura: number;
  // Só relevante pra Jornal de Ofertas — disponível como placeholder
  // {validade} nos campos de texto de página (banner/rodapé), formatado
  // "DD/MM a DD/MM/AAAA" (ou só uma ponta, se só uma data existir).
  validadeTexto: string;
  pageTemplates: Partial<Record<PageTipo, PageTemplateInput>>;
  sections: SectionReflowInput[];
  paginasAvulsas: PaginaAvulsaInput[];
};

function formatValidade(inicio: string | null, fim: string | null): string {
  const fmt = (iso: string) => {
    const [y, m, d] = iso.split("-");
    return `${d}/${m}/${y}`;
  };
  if (inicio && fim) return `${fmt(inicio)} a ${fmt(fim)}`;
  if (inicio) return `A partir de ${fmt(inicio)}`;
  if (fim) return `Até ${fmt(fim)}`;
  return "";
}

// Busca consolidada — catálogo, os 3 page_templates fixos + os
// page_templates tipo='custom' de páginas avulsas (Fase 5, Parte 12),
// seções com seus card_templates, e os itens+produtos de cada seção —
// numa função só, evitando round-trips separados na tela de preview.
export async function getCatalogPreviewData(catalogId: string): Promise<{ data?: CatalogPreviewData; error?: string }> {
  const { supabase, user } = await requireUser();
  if (!user) return { error: "Sessão inválida." };

  const { data: catalog, error: catalogErr } = await supabase
    .from("catalogs")
    .select("nome, pagina_largura, pagina_altura, abertura_secao_default_id, continuacao_default_id, validade_inicio, validade_fim")
    .eq("id", catalogId)
    .single();
  if (catalogErr) return { error: catalogErr.message };

  // Cache de fotos no R2 (privado): se ligado, as fotos já copiadas chegam
  // à tela como link temporário direto do R2 (não passam pela Vercel). Se o
  // bucket falhar, segue como se estivesse desligado.
  const cacheAtivo = galeriaCacheAtivo();
  const [
    { data: pageTemplateRows, error: ptErr },
    { data: sectionRows, error: secErr },
    { data: avulsaRows, error: avErr },
    galeriaRes,
    chavesCacheadas,
  ] =
    await Promise.all([
      supabase
        .from("page_templates")
        .select("id, tipo, header_json, footer_json, margens, fundo_key, fundo_pdf_key, illustracoes_json, formas_json")
        .eq("catalog_id", catalogId),
      supabase
        .from("sections")
        .select("id, titulo, ordem, colunas, card_template_id, abertura_template_id, continuacao_template_id")
        .eq("catalog_id", catalogId)
        .order("ordem", { ascending: true }),
      supabase.from("paginas_avulsas").select("id, titulo, apos_secao_id, ordem, page_template_id").eq("catalog_id", catalogId),
      listGaleriaImages(),
      cacheAtivo ? chavesEmCache().catch(() => null) : Promise.resolve(null),
    ]);
  if (ptErr) return { error: ptErr.message };
  if (secErr) return { error: secErr.message };
  if (avErr) return { error: avErr.message };
  // Erro na galeria não derruba o preview inteiro — só os cards ficam
  // sem foto real (volta pro placeholder tracejado de sempre).
  const galeriaIndex = buildGaleriaIndex(galeriaRes.files ?? []);

  // page_templates tipo='custom' não vai pro slot fixo por tipo (pode
  // haver várias, uma por página avulsa) — fica num mapa por id,
  // resolvido pra cada paginas_avulsas abaixo. tipo='abertura_secao'
  // (Fase 5, Parte 15) e tipo='continuacao' (mesma mudança aplicada
  // depois) têm o mesmo problema — podem ter várias variantes por
  // catálogo — ficam nos próprios mapas, resolvidos por seção
  // (abertura_template_id/continuacao_template_id) ou pelo padrão do
  // catálogo (abertura_secao_default_id/continuacao_default_id) logo
  // abaixo.
  const pageTemplates: Partial<Record<PageTipo, PageTemplateInput>> = {};
  const customTemplatesById = new Map<string, PageTemplateInput>();
  const aberturaTemplatesById = new Map<string, PageTemplateInput>();
  const continuacaoTemplatesById = new Map<string, PageTemplateInput>();
  for (const row of pageTemplateRows ?? []) {
    const tipo = row.tipo as PageTipo;
    const rawHeader = (row.header_json as Record<string, unknown>) ?? {};
    const layout = { ...rawHeader, ...((row.footer_json as object) ?? {}) };

    // Migração suave (Fase 5, Parte 13, mesma lógica de
    // catalogos/paginas/actions.ts): "ilustracao" era 1 campo fixo,
    // agora é lista — modelo salvo antes disso ainda tem o campo solto
    // em header_json, essa ilustração antiga vira o 1º item da lista
    // nova (só nesta leitura; grava de verdade no próximo Salvar).
    let illustracoes = ((row.illustracoes_json as PageIllustration[] | null) ?? []) as PageIllustration[];
    const legacyIlustracao = rawHeader.ilustracao as Omit<PageIllustration, "id"> | undefined;
    if (illustracoes.length === 0 && legacyIlustracao) {
      illustracoes = [{ id: randomUUID(), ...legacyIlustracao }];
    }

    const built: PageTemplateInput = {
      layout: layout as PageTemplateInput["layout"],
      elementosHabilitados: Object.keys(layout).filter((k) => k !== "ilustracao") as PageTemplateInput["elementosHabilitados"],
      margens: row.margens as PageTemplateInput["margens"],
      fundoUrl: row.fundo_key ? getPublicUrl(row.fundo_key as string) : null,
      fundoKey: (row.fundo_key as string | null) ?? null,
      fundoPdfKey: (row.fundo_pdf_key as string | null) ?? null,
      illustracoes,
      formas: ((row.formas_json as PageShape[] | null) ?? []) as PageShape[],
    };
    if (tipo === "custom") customTemplatesById.set(row.id as string, built);
    else if (tipo === "abertura_secao") aberturaTemplatesById.set(row.id as string, built);
    else if (tipo === "continuacao") continuacaoTemplatesById.set(row.id as string, built);
    else pageTemplates[tipo] = built;
  }

  // Padrão do catálogo pra abertura_secao (Parte 15) e continuacao —
  // usado por qualquer seção que não escolher uma variante própria. Sem
  // padrão configurado, `pageTemplates.abertura_secao`/`continuacao`
  // ficam undefined (mesmo comportamento de "não configurado" de antes
  // dessas partes).
  const aberturaSecaoDefaultId = catalog.abertura_secao_default_id as string | null;
  if (aberturaSecaoDefaultId) {
    const aberturaDefault = aberturaTemplatesById.get(aberturaSecaoDefaultId);
    if (aberturaDefault) pageTemplates.abertura_secao = aberturaDefault;
  }
  const continuacaoDefaultId = catalog.continuacao_default_id as string | null;
  if (continuacaoDefaultId) {
    const continuacaoDefault = continuacaoTemplatesById.get(continuacaoDefaultId);
    if (continuacaoDefault) pageTemplates.continuacao = continuacaoDefault;
  }

  const paginasAvulsas: PaginaAvulsaInput[] = (avulsaRows ?? [])
    .map((row) => {
      const template = customTemplatesById.get(row.page_template_id as string);
      if (!template) return null;
      return {
        id: row.id as string,
        titulo: row.titulo as string,
        aposSecaoId: row.apos_secao_id as string | null,
        ordem: row.ordem as number,
        template,
      };
    })
    .filter((x): x is PaginaAvulsaInput => x !== null);

  // Busca TODAS as versões de card_templates de cada seção (Fase 5,
  // Parte 8) — não só a apontada por sections.card_template_id (essa
  // continua sendo "a atual", usada pra estrutura da grade) — pra
  // resolver o molde de cada item pela sua própria versão gravada.
  const sectionIds = (sectionRows ?? []).map((s) => s.id as string);
  // Paginados: o Supabase corta select() em 1000 linhas sem avisar —
  // catálogo com mais de 1000 itens perdia os últimos no preview/PDF.
  const [cardTemplatesRes, destaqueTemplatesRes, itemsRes] = await Promise.all([
    sectionIds.length > 0
      ? fetchAllPages<Record<string, unknown>>((from, to) =>
          supabase
            .from("card_templates")
            .select(
              "id, section_id, versao, layout_json, largura, altura_minima, altura_cresce_com, campos_habilitados, gutter_x, gutter_y, shapes_json, borda_json"
            )
            .in("section_id", sectionIds)
            .order("id", { ascending: true })
            .range(from, to)
        )
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: undefined as string | undefined }),
    // Card-molde de DESTAQUE de cada seção (tabela à parte, ver migração).
    sectionIds.length > 0
      ? fetchAllPages<Record<string, unknown>>((from, to) =>
          supabase
            .from("card_templates_destaque")
            .select(
              "id, section_id, versao, layout_json, largura, altura_minima, altura_cresce_com, campos_habilitados, gutter_x, gutter_y, shapes_json, borda_json"
            )
            .in("section_id", sectionIds)
            .order("id", { ascending: true })
            .range(from, to)
        )
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: undefined as string | undefined }),
    sectionIds.length > 0
      ? fetchAllPages<Record<string, unknown>>((from, to) =>
          supabase
            .from("catalog_items")
            .select("id, section_id, ordem, product_id, card_template_versao, destaque, destaque_versao")
            .in("section_id", sectionIds)
            .order("section_id", { ascending: true })
            .order("ordem", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to)
        )
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: undefined as string | undefined }),
  ]);
  if (cardTemplatesRes.error) return { error: cardTemplatesRes.error };
  if (destaqueTemplatesRes.error) return { error: destaqueTemplatesRes.error };
  if (itemsRes.error) return { error: itemsRes.error };
  const cardTemplateRows = cardTemplatesRes.data;
  const itemRows = itemsRes.data;

  const templatesBySection = new Map<string, { id: string; versao: number; template: CardTemplateInput }[]>();
  for (const row of cardTemplateRows ?? []) {
    const sectionId = row.section_id as string;
    const list = templatesBySection.get(sectionId) ?? [];
    list.push({ id: row.id as string, versao: row.versao as number, template: cardTemplateFromRow(row) });
    templatesBySection.set(sectionId, list);
  }

  const destaqueBySection = new Map<string, { versao: number; template: CardTemplateInput }[]>();
  for (const row of destaqueTemplatesRes.data ?? []) {
    const sectionId = row.section_id as string;
    const list = destaqueBySection.get(sectionId) ?? [];
    list.push({ versao: row.versao as number, template: cardTemplateFromRow(row) });
    destaqueBySection.set(sectionId, list);
  }

  const productIds = [...new Set((itemRows ?? []).map((r) => r.product_id as string))];
  // Em blocos de 150 ids por consulta — um .in() com milhares de uuids
  // estoura o tamanho da URL.
  const productsRes = await fetchInChunks<Record<string, unknown>, string>(productIds, 150, (chunk) =>
    supabase.from("products").select("id, codigo, ref, descricao, preco_1, preco_2, quantidade_minima, faixas").in("id", chunk)
  );
  if (productsRes.error) return { error: productsRes.error };
  const productRows = productsRes.data;

  // Foto de cada produto: link temporário direto do R2 se já está no cache;
  // senão a rota-proxy (que copia pro cache e redireciona); sem cache ligado,
  // a rota-proxy de sempre.
  const fotoPorProduto = new Map<string, { url: string; urlPreview: string | null; ref: FotoRef | null }>();
  await Promise.all(
    productRows.map(async (p) => {
      const arquivo = resolveGaleriaArquivo(galeriaIndex, p.codigo as string);
      if (!arquivo) return;
      if (cacheAtivo && chavesCacheadas && arquivo.version) {
        const key = chaveDaFoto(arquivo.id, arquivo.version, arquivo.name);
        const ref: FotoRef = { fileId: arquivo.id, version: arquivo.version, key };
        const proxy = `/api/catalogos/galeria/${arquivo.id}?v=${arquivo.version}`;
        const url = chavesCacheadas.has(key) ? await linkTemporarioDaFoto(key) : proxy;
        // Para a TELA: miniatura leve (WebP) se já existe; senão a original (se
        // já está no cache) ou a rota-proxy pedindo a miniatura (?p=1).
        const keyMini = chaveMiniatura(key);
        const urlPreview = chavesCacheadas.has(keyMini) ? await linkTemporarioDaFoto(keyMini) : chavesCacheadas.has(key) ? url : `${proxy}&p=1`;
        fotoPorProduto.set(p.id as string, { url, urlPreview, ref });
      } else {
        fotoPorProduto.set(p.id as string, { url: `/api/catalogos/galeria/${arquivo.id}`, urlPreview: null, ref: null });
      }
    })
  );

  const productById = new Map(
    productRows.map((p) => {
      const foto = fotoPorProduto.get(p.id as string);
      return [
        p.id as string,
        {
          id: p.id as string,
          codigo: p.codigo as string,
          ref: p.ref,
          descricao: p.descricao,
          preco1: p.preco_1,
          preco2: p.preco_2,
          quantidadeMinima: p.quantidade_minima,
          faixas: p.faixas,
          fotoUrl: foto?.url ?? null,
          fotoUrlPreview: foto?.urlPreview ?? null,
          fotoRef: foto?.ref ?? null,
        } as ProductRow,
      ];
    })
  );

  // Item sem card_template_versao gravado (não deveria acontecer via
  // addProductToSection, mas todo card_templates existente até a Parte
  // 8 é sempre versão 1 — fallback seguro pra dado legado).
  const itemsBySection = new Map<string, { product: ProductRow; cardTemplateVersao: number; destaque: boolean }[]>();
  for (const row of itemRows ?? []) {
    const product = productById.get(row.product_id as string);
    if (!product) continue;
    const sectionId = row.section_id as string;
    const list = itemsBySection.get(sectionId) ?? [];
    // Item em destaque usa a cadeia de versões do card de destaque (coluna
    // própria); os demais, a do card padrão, como sempre.
    const emDestaque = (row.destaque as boolean | null) === true;
    list.push({
      product,
      cardTemplateVersao: emDestaque ? ((row.destaque_versao as number | null) ?? 1) : ((row.card_template_versao as number | null) ?? 1),
      destaque: emDestaque,
    });
    itemsBySection.set(sectionId, list);
  }

  const sections: SectionReflowInput[] = (sectionRows ?? []).map((s) => {
    const templateId = s.card_template_id as string | null;
    const versions = templatesBySection.get(s.id as string) ?? [];
    const atual = templateId ? versions.find((v) => v.id === templateId) : undefined;

    const aberturaTemplateId = s.abertura_template_id as string | null;
    const continuacaoTemplateId = s.continuacao_template_id as string | null;

    // Card de destaque atual = a versão mais alta.
    const versoesDestaque = destaqueBySection.get(s.id as string) ?? [];
    const destaqueAtual = versoesDestaque.reduce<{ versao: number; template: CardTemplateInput } | null>(
      (maior, v) => (maior === null || v.versao > maior.versao ? v : maior),
      null
    );

    return {
      id: s.id as string,
      titulo: s.titulo as string,
      colunas: s.colunas as number,
      cardTemplate: atual?.template ?? null,
      templateVersions: versions.map(({ versao, template }) => ({ versao, template })),
      destaqueTemplate: destaqueAtual?.template ?? null,
      destaqueTemplateVersions: versoesDestaque,
      items: itemsBySection.get(s.id as string) ?? [],
      aberturaTemplate: aberturaTemplateId ? (aberturaTemplatesById.get(aberturaTemplateId) ?? null) : null,
      continuacaoTemplate: continuacaoTemplateId ? (continuacaoTemplatesById.get(continuacaoTemplateId) ?? null) : null,
    };
  });

  return {
    data: {
      catalogNome: catalog.nome,
      paginaLargura: catalog.pagina_largura,
      paginaAltura: catalog.pagina_altura,
      validadeTexto: formatValidade(catalog.validade_inicio as string | null, catalog.validade_fim as string | null),
      pageTemplates,
      sections,
      paginasAvulsas,
    },
  };
}
