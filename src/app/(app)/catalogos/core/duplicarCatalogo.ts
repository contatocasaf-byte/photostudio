// Duplicar um catálogo/jornal: copia TUDO que pertence a ele (modelos de
// página, seções, os três cards de cada seção com as versões, produtos por
// seção e páginas avulsas) com ids novos.
//
// Regras:
// - Vínculos internos ("seguir", abertura/continuação escolhida, card da
//   seção, âncora da avulsa) são remapeados pra CÓPIA. Nada pode apontar pro
//   original, senão salvar um mexeria no outro.
// - Arquivos no R2 (fundos, logos, ilustrações) são compartilhados.
// - Planilha de produtos: sem escolha, a cópia usa a mesma do original. Com
//   uma planilha escolhida, cada item é religado ao produto de MESMO CÓDIGO
//   nela; código que não existe lá fica fora da cópia (nunca leva preço
//   antigo pro jornal novo). O original nunca muda.
// - select("*") de propósito: coluna nova no banco é copiada sem mexer aqui.
// - O supabase-js não tem transação: se qualquer passo falhar, a cópia
//   incompleta é apagada (o cascade leva o resto).
//
// Sem "use server": a checagem de sessão/permissão fica em ../actions.ts.
import { randomUUID } from "crypto";
import { fetchAllPages } from "@/lib/supabase/fetchAll";
import type { SupabaseServerClient } from "./permissoes";

type Row = Record<string, unknown> & { id: string };

const TABELAS_DE_CARD = ["card_templates", "card_templates_destaque", "card_templates_imagem"] as const;

async function lerTodas(supabase: SupabaseServerClient, tabela: string, coluna: string, valores: string[]): Promise<Row[]> {
  const linhas: Row[] = [];
  for (let i = 0; i < valores.length; i += 100) {
    const bloco = valores.slice(i, i + 100);
    const { data, error } = await fetchAllPages<Row>((de, ate) =>
      supabase.from(tabela).select("*").in(coluna, bloco).order("id").range(de, ate)
    );
    if (error) throw new Error(error);
    linhas.push(...data);
  }
  return linhas;
}

async function inserir(supabase: SupabaseServerClient, tabela: string, linhas: Record<string, unknown>[]) {
  for (let i = 0; i < linhas.length; i += 500) {
    const { error } = await supabase.from(tabela).insert(linhas.slice(i, i + 500));
    if (error) throw new Error(error.message);
  }
}

function novosIds(linhas: Row[], mapa = new Map<string, string>()) {
  for (const linha of linhas) mapa.set(linha.id, randomUUID());
  return mapa;
}

// Referência que não pertence ao catálogo copiado vira null — nunca mantém o
// id antigo.
function ref(mapa: Map<string, string>, antigo: unknown): string | null {
  return typeof antigo === "string" ? (mapa.get(antigo) ?? null) : null;
}

export type ItemDeFora = { codigo: string; descricao: string; secao: string };

// Troca o product_id de cada item pelo produto de mesmo código na planilha nova.
async function religarItens(supabase: SupabaseServerClient, itens: Row[], planilhaId: string) {
  const idsAntigos = [...new Set(itens.map((i) => i.product_id as string))];
  const antigos = new Map((await lerTodas(supabase, "products", "id", idsAntigos)).map((p) => [p.id, p]));
  const novos = new Map(
    (await lerTodas(supabase, "products", "planilha_id", [planilhaId])).map((p) => [String(p.codigo).trim(), p.id])
  );
  const religados: Row[] = [];
  const deFora: { item: Row; produto: Row | undefined }[] = [];
  for (const item of itens) {
    const produto = antigos.get(item.product_id as string);
    const novo = produto ? novos.get(String(produto.codigo).trim()) : undefined;
    if (novo) religados.push({ ...item, product_id: novo });
    else deFora.push({ item, produto });
  }
  return { religados, deFora };
}

// Só leitura: o que ficaria de fora se a cópia usasse essa planilha.
export async function compararComPlanilha(
  supabase: SupabaseServerClient,
  origemId: string,
  planilhaId: string
): Promise<{ total?: number; deFora?: ItemDeFora[]; error?: string }> {
  try {
    const secoes = await lerTodas(supabase, "sections", "catalog_id", [origemId]);
    const itens = await lerTodas(supabase, "catalog_items", "section_id", secoes.map((s) => s.id));
    const { deFora } = await religarItens(supabase, itens, planilhaId);
    const posicao = new Map(secoes.map((s) => [s.id, s.ordem as number]));
    const titulo = new Map(secoes.map((s) => [s.id, String(s.titulo)]));
    return {
      total: itens.length,
      deFora: deFora
        .sort(
          (a, b) =>
            posicao.get(a.item.section_id as string)! - posicao.get(b.item.section_id as string)! ||
            (a.item.ordem as number) - (b.item.ordem as number)
        )
        .map(({ item, produto }) => ({
          codigo: String(produto?.codigo ?? "?"),
          descricao: String(produto?.descricao ?? produto?.ref ?? ""),
          secao: titulo.get(item.section_id as string) ?? "",
        })),
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function duplicarCatalogo(
  supabase: SupabaseServerClient,
  origemId: string,
  nome: string,
  planilhaId?: string
): Promise<{ id?: string; error?: string }> {
  const novoId = randomUUID();
  let criado = false;
  try {
    // 1) Lê tudo antes de gravar qualquer coisa.
    const { data: origem, error: origemErr } = await supabase.from("catalogs").select("*").eq("id", origemId).single();
    if (origemErr) throw new Error(origemErr.message);

    const modelos = await lerTodas(supabase, "page_templates", "catalog_id", [origemId]);
    const secoes = await lerTodas(supabase, "sections", "catalog_id", [origemId]);
    const avulsas = await lerTodas(supabase, "paginas_avulsas", "catalog_id", [origemId]);
    const idsSecoes = secoes.map((s) => s.id);
    const cards = [];
    for (const tabela of TABELAS_DE_CARD) {
      cards.push({ tabela, linhas: await lerTodas(supabase, tabela, "section_id", idsSecoes) });
    }
    let itens = await lerTodas(supabase, "catalog_items", "section_id", idsSecoes);
    if (planilhaId) itens = (await religarItens(supabase, itens, planilhaId)).religados;

    const idModelo = novosIds(modelos);
    const idSecao = novosIds(secoes);
    const idCard = new Map<string, string>();
    for (const { linhas } of cards) novosIds(linhas, idCard);

    // 2) Grava na ordem das dependências.
    const catalogo: Record<string, unknown> = {
      ...(origem as Row),
      id: novoId,
      nome,
      ...(planilhaId ? { planilha_id: planilhaId } : {}),
      // entram depois, quando os modelos já existirem
      abertura_secao_default_id: null,
      continuacao_default_id: null,
    };
    delete catalogo.criado_em;
    delete catalogo.atualizado_em;
    await inserir(supabase, "catalogs", [catalogo]);
    criado = true;

    await inserir(
      supabase,
      "page_templates",
      modelos.map((m) => ({
        ...m,
        id: idModelo.get(m.id),
        catalog_id: novoId,
        segue_template_id: ref(idModelo, m.segue_template_id),
      }))
    );

    await inserir(
      supabase,
      "sections",
      secoes.map((s) => ({
        ...s,
        id: idSecao.get(s.id),
        catalog_id: novoId,
        abertura_template_id: ref(idModelo, s.abertura_template_id),
        continuacao_template_id: ref(idModelo, s.continuacao_template_id),
        segue_secao_id: ref(idSecao, s.segue_secao_id),
        card_template_id: null, // entra depois que os cards existirem
      }))
    );

    for (const { tabela, linhas } of cards) {
      await inserir(
        supabase,
        tabela,
        linhas.map((c) => ({ ...c, id: idCard.get(c.id), section_id: ref(idSecao, c.section_id) }))
      );
    }

    for (const s of secoes) {
      const card = ref(idCard, s.card_template_id);
      if (!card) continue;
      const { error } = await supabase.from("sections").update({ card_template_id: card }).eq("id", idSecao.get(s.id)!);
      if (error) throw new Error(error.message);
    }

    await inserir(
      supabase,
      "catalog_items",
      itens.map((i) => ({ ...i, id: randomUUID(), section_id: ref(idSecao, i.section_id) }))
    );

    await inserir(
      supabase,
      "paginas_avulsas",
      avulsas.map((a) => ({
        ...a,
        id: randomUUID(),
        catalog_id: novoId,
        apos_secao_id: ref(idSecao, a.apos_secao_id),
        page_template_id: ref(idModelo, a.page_template_id),
      }))
    );

    const { error: padraoErr } = await supabase
      .from("catalogs")
      .update({
        abertura_secao_default_id: ref(idModelo, (origem as Row).abertura_secao_default_id),
        continuacao_default_id: ref(idModelo, (origem as Row).continuacao_default_id),
      })
      .eq("id", novoId);
    if (padraoErr) throw new Error(padraoErr.message);

    return { id: novoId };
  } catch (e) {
    const motivo = e instanceof Error ? e.message : String(e);
    if (criado) {
      const { error } = await supabase.from("catalogs").delete().eq("id", novoId);
      if (error) return { error: `Falha ao copiar (${motivo}). A cópia incompleta ficou na lista — exclua-a antes de tentar de novo.` };
    }
    return { error: `Falha ao copiar: ${motivo}` };
  }
}
