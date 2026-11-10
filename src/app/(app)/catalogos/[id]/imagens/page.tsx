import PermissaoGate from "@/components/PermissaoGate";
import { getCatalog } from "../../actions";
import { permissaoParaAcao } from "../../core/permissoes";
import ImagensClient from "./ImagensClient";

// Exportar imagens (um JPG por produto) — mesma tela pra Catálogo e Jornal de
// Ofertas; a permissão certa depende do tipo do catálogo.
export default async function ImagensPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const catalogRes = await getCatalog(id);
  const tipo = catalogRes.catalog?.tipo ?? "catalogo";

  return (
    <PermissaoGate chave={permissaoParaAcao(tipo, "exportar_imagens")}>
      <ImagensClient params={params} />
    </PermissaoGate>
  );
}
