"use client";

import { useEffect, useState } from "react";
import FilePickerZone from "@/components/FilePickerZone";
import { compararPlanilhaCopia, duplicateCatalog, type Catalog } from "./actions";
import type { ItemDeFora } from "./core/duplicarCatalogo";
import { parsePlanilhaProdutos } from "./core/parsePlanilhaProdutos";
import { createPlanilhaComProdutos, listPlanilhas, type Planilha } from "./produtos/actions";

const MESMA = "";
const ARQUIVO_NOVO = "novo";

type Props = {
  catalog: Catalog;
  onCancelar: () => void;
  onCopiado: () => void | Promise<void>;
};

// Painel aberto pelo botão "Copiar": nome da cópia + qual planilha ela usa.
export default function CopiarCatalogoPainel({ catalog, onCancelar, onCopiado }: Props) {
  const [nome, setNome] = useState(`${catalog.nome} (cópia)`);
  const [planilhas, setPlanilhas] = useState<Planilha[]>([]);
  const [escolha, setEscolha] = useState(MESMA);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [nomePlanilha, setNomePlanilha] = useState("");
  // Preenchido quando há produtos fora da planilha escolhida: pede confirmação.
  const [aviso, setAviso] = useState<{ total: number; deFora: ItemDeFora[] } | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listPlanilhas().then((res) => {
      if (cancelled) return;
      if (res.error) setError(res.error);
      else setPlanilhas(res.planilhas ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function importarArquivo(file: File): Promise<string> {
    setOcupado("Importando planilha...");
    const produtos = await parsePlanilhaProdutos(file);
    const res = await createPlanilhaComProdutos(nomePlanilha.trim() || nome, produtos);
    if (res.error || !res.id) throw new Error(res.error ?? "Falha ao importar planilha.");
    // A planilha já existe: passa a ser a escolhida, pra não importar de novo.
    const lista = await listPlanilhas();
    if (lista.planilhas) setPlanilhas(lista.planilhas);
    setEscolha(res.id);
    setArquivo(null);
    return res.id;
  }

  async function handleCopiar() {
    if (!nome.trim()) return setError("Informe o nome da cópia.");
    if (escolha === ARQUIVO_NOVO && !arquivo) return setError("Escolha o arquivo da planilha nova.");
    setError(null);
    try {
      let planilhaId = escolha;
      if (escolha === ARQUIVO_NOVO) planilhaId = await importarArquivo(arquivo!);

      if (planilhaId !== MESMA && !aviso) {
        setOcupado("Conferindo produtos...");
        const comp = await compararPlanilhaCopia(catalog.id, planilhaId);
        if (comp.error) throw new Error(comp.error);
        if (comp.deFora?.length) {
          setAviso({ total: comp.total ?? 0, deFora: comp.deFora });
          return;
        }
      }

      setOcupado("Copiando...");
      const res = await duplicateCatalog(catalog.id, nome, planilhaId || undefined);
      if (res.error) throw new Error(res.error);
      await onCopiado();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro desconhecido.");
    } finally {
      setOcupado(null);
    }
  }

  const campo = "rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900";

  return (
    <div className="mt-3 flex flex-col gap-3 border-t border-slate-200 pt-3">
      <label className="flex flex-col gap-1 text-xs text-slate-500">
        Nome da cópia
        <input value={nome} onChange={(e) => setNome(e.target.value)} className={campo} />
      </label>

      <label className="flex flex-col gap-1 text-xs text-slate-500">
        Planilha de produtos da cópia
        <select
          value={escolha}
          onChange={(e) => {
            setEscolha(e.target.value);
            setAviso(null);
            setError(null);
          }}
          disabled={ocupado !== null}
          className={campo}
        >
          <option value={MESMA}>Manter a mesma do original</option>
          <option value={ARQUIVO_NOVO}>Enviar uma planilha nova (Excel)...</option>
          {planilhas.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nome} — {p.produtoCount} produtos, {new Date(p.criadoEm).toLocaleDateString("pt-BR")}
            </option>
          ))}
        </select>
      </label>

      {escolha === ARQUIVO_NOVO && (
        <div className="flex flex-col gap-2">
          <input
            value={nomePlanilha}
            onChange={(e) => setNomePlanilha(e.target.value)}
            placeholder="Nome da planilha nova (em branco = nome da cópia)"
            className={campo}
          />
          <FilePickerZone
            disabled={ocupado !== null}
            title={arquivo ? `Arquivo escolhido: ${arquivo.name}` : "Arraste uma planilha aqui ou clique para escolher"}
            subtitle="Excel com colunas COD/REF/DESCRIÇÃO/PREÇO 1/PREÇO 2"
            buttonLabel={arquivo ? "Trocar arquivo" : "Escolher arquivo"}
            accept=".xlsx,.xls"
            onFiles={(files) => {
              setArquivo(files[0] ?? null);
              setError(null);
            }}
          />
        </div>
      )}

      {escolha !== MESMA && (
        <p className="text-xs text-slate-500">
          Os produtos das seções passam a usar os dados e preços dessa planilha, pelo código. Produtos novos dela não entram
          sozinhos nas seções.
        </p>
      )}

      {aviso && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <p className="font-medium">
            {aviso.deFora.length} de {aviso.total} produto(s) não estão nessa planilha e ficarão FORA da cópia:
          </p>
          <ul className="mt-2 max-h-40 overflow-y-auto">
            {aviso.deFora.map((item, i) => (
              <li key={i}>
                {item.codigo} — {item.descricao} <span className="text-amber-700">({item.secao})</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex gap-2">
        <button
          onClick={handleCopiar}
          disabled={ocupado !== null}
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {ocupado ?? (aviso ? "Criar cópia mesmo assim" : "Criar cópia")}
        </button>
        <button
          onClick={onCancelar}
          disabled={ocupado !== null}
          className="rounded-md border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}
