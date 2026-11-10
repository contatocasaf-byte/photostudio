import PermissaoGate from "@/components/PermissaoGate";
import { getCatalog, getSection } from "../../../../actions";
import { permissaoParaAcao } from "../../../../core/permissoes";
import CardEditorClient from "../CardEditorClient";

// Card da IMAGEM da seção (exportação de JPG por produto) — mesmo editor do card
// padrão, gravando na tabela própria (card_templates_imagem). Mesma permissão do
// card-molde.
export default async function CardImagemPage({ params }: { params: Promise<{ id: string; sectionId: string }> }) {
  const { sectionId } = await params;
  const sectionRes = await getSection(sectionId);
  const catalogRes = sectionRes.section ? await getCatalog(sectionRes.section.catalog_id) : null;
  const tipo = catalogRes?.catalog?.tipo ?? "catalogo";

  return (
    <PermissaoGate chave={permissaoParaAcao(tipo, "card_molde")}>
      <CardEditorClient params={params} variante="imagem" />
    </PermissaoGate>
  );
}
