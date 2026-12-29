import { getCurrentAccess, temPermissao } from "@/lib/auth/access";
import AcessoNegado from "@/components/AcessoNegado";
import StudioClient from "./StudioClient";

// A aba Editor (removedor de fundo + editor de fotos) está desligada: o
// servidor passou a ter 512 MB e a remoção de fundo precisa de cerca de 1 GB.
// O código continua no projeto; para religar, mude para true (e aumente o
// servidor antes).
const EDITOR_LIGADO = false;

export default async function StudioPage() {
  const access = await getCurrentAccess();
  const acessos = {
    lote: EDITOR_LIGADO && temPermissao(access, "studio_editor"),
    marca: temPermissao(access, "studio_marca_dagua"),
    renomear: temPermissao(access, "studio_renomeador"),
    comparar: temPermissao(access, "studio_comparador"),
  };
  if (!Object.values(acessos).some(Boolean)) return <AcessoNegado />;
  return <StudioClient acessos={acessos} />;
}
