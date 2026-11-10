"use client";

import { use, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import JSZip from "jszip";
import { fontPairsFromCardLayout } from "../../core/cardConfig";
import { fontPairsFromPageLayout, PAGE_IMAGEM_LABEL, PAGE_TIPO_IMAGEM } from "../../core/pageConfig";
import { criarSessaoImagens, nomeArquivoImagem, renderizarImagemProduto } from "../../core/renderImagemProduto";
import { ensureFontsLoaded } from "@/lib/fonts/fontLoader";
import { getImagemExportData, type ImagemExportData, type ImagemExportItem, type ImagemExportSecao } from "../../imagens/actions";

const QUALIDADES = [
  { value: 0.92, label: "Alta (92%) — recomendada" },
  { value: 0.98, label: "Muito alta (98%) — arquivos maiores" },
  { value: 0.8, label: "Média (80%)" },
  { value: 0.65, label: "Baixa (65%) — arquivos menores" },
];

// Imagens geradas ao mesmo tempo (as fotos baixam em paralelo; o desenho em si é
// rápido). Mais que isso só enche a memória.
const SIMULTANEAS = 3;
// A partir daqui o ZIP é fechado e baixado, e um novo começa (evita um arquivo
// gigante na memória em catálogos com milhares de produtos).
const LIMITE_ZIP_BYTES = 150 * 1024 * 1024;

type ItemSelecionavel = ImagemExportItem & { secao: ImagemExportSecao };

function Check({ checked, indeterminate, onChange, disabled }: { checked: boolean; indeterminate?: boolean; onChange: () => void; disabled?: boolean }) {
  return (
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      ref={(el) => {
        if (el) el.indeterminate = !!indeterminate && !checked;
      }}
      onChange={onChange}
    />
  );
}

function baixar(blob: Blob, nome: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function nomeBaseZip(catalogNome: string): string {
  const limpo = catalogNome.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
  return `${limpo || "catalogo"} - imagens`;
}

export default function ImagensPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: catalogId } = use(params);
  const [data, setData] = useState<ImagemExportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [busca, setBusca] = useState("");
  const [qualidade, setQualidade] = useState(QUALIDADES[0].value);

  const [confirmando, setConfirmando] = useState(false);
  const [gerando, setGerando] = useState(false);
  const [progresso, setProgresso] = useState({ feitas: 0, total: 0 });
  const [resultado, setResultado] = useState<string | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const cancelarRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    getImagemExportData(catalogId).then((res) => {
      if (cancelled) return;
      if (res.error) setError(res.error);
      else setData(res.data ?? null);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [catalogId]);

  // Todos os itens que PODEM ser exportados (seção com algum card), na ordem do catálogo.
  const exportaveis: ItemSelecionavel[] = useMemo(
    () => (data?.secoes ?? []).filter((s) => s.molde).flatMap((s) => s.itens.map((it) => ({ ...it, secao: s }))),
    [data]
  );

  const termo = busca.trim().toLowerCase();
  function combinaComBusca(it: ImagemExportItem): boolean {
    if (!termo) return true;
    const p = it.product;
    return [p.codigo, p.ref, p.descricao].some((v) => (v ?? "").toLowerCase().includes(termo));
  }

  function alternar(chaves: string[], ligar: boolean) {
    setSelecionados((prev) => {
      const next = new Set(prev);
      for (const c of chaves) {
        if (ligar) next.add(c);
        else next.delete(c);
      }
      return next;
    });
  }

  const selecionadosLista = exportaveis.filter((it) => selecionados.has(it.chave));
  const semFoto = selecionadosLista.filter((it) => !it.product.fotoUrl);
  const podeExportar = !!data?.pagina && selecionadosLista.length > 0 && !gerando;

  function pedirExportacao() {
    setResultado(null);
    setAvisos([]);
    if (semFoto.length > 0) setConfirmando(true);
    else void exportar();
  }

  async function exportar() {
    if (!data?.pagina) return;
    setConfirmando(false);
    setGerando(true);
    setResultado(null);
    setAvisos([]);
    cancelarRef.current = false;
    const itens = selecionadosLista;
    setProgresso({ feitas: 0, total: itens.length });

    try {
      // Fontes de tudo o que vai ser desenhado, antes de começar (o canvas não baixa fonte sozinho).
      const pares = [
        ...fontPairsFromPageLayout(data.pagina.template.layout),
        ...itens.flatMap((it) => fontPairsFromCardLayout(it.secao.molde!.layout)),
      ];
      await ensureFontsLoaded(pares);

      const sessao = criarSessaoImagens(data.pagina.largura, data.pagina.altura, data.pagina.template, data.validadeTexto);
      const usados = new Set<string>();
      const nomes = itens.map((it) => nomeArquivoImagem(it.product, usados));
      const baseZip = nomeBaseZip(data.catalogNome);

      let zip = new JSZip();
      let bytes = 0;
      let parte = 1;
      let fechouCedo = false;
      const fechamentos: Promise<void>[] = [];
      const fecharParte = (z: JSZip, n: number, comNumero: boolean) =>
        z.generateAsync({ type: "blob", compression: "STORE" }).then((blob) => baixar(blob, comNumero ? `${baseZip} - parte ${n}.zip` : `${baseZip}.zip`));

      const falhas: string[] = [];
      let proximo = 0;
      let feitas = 0;

      async function trabalhador() {
        while (!cancelarRef.current) {
          const i = proximo++;
          if (i >= itens.length) return;
          const it = itens[i];
          const res = await renderizarImagemProduto(
            sessao,
            { secaoId: it.secao.id, secaoTitulo: it.secao.titulo, molde: it.secao.molde!, product: it.product },
            qualidade
          );
          if (cancelarRef.current) return;
          if (res.fotoFalhou) falhas.push(it.product.codigo);
          zip.file(nomes[i], res.blob);
          bytes += res.blob.size;
          if (bytes >= LIMITE_ZIP_BYTES) {
            fechamentos.push(fecharParte(zip, parte, true));
            fechouCedo = true;
            zip = new JSZip();
            bytes = 0;
            parte++;
          }
          feitas++;
          setProgresso({ feitas, total: itens.length });
        }
      }
      await Promise.all(Array.from({ length: Math.min(SIMULTANEAS, itens.length) }, () => trabalhador()));

      if (cancelarRef.current) {
        setResultado("Exportação cancelada — nada foi baixado.");
        return;
      }
      if (bytes > 0) fechamentos.push(fecharParte(zip, parte, fechouCedo));
      await Promise.all(fechamentos);

      const arquivos = fechamentos.length;
      setResultado(`✔ ${itens.length} ${itens.length === 1 ? "imagem exportada" : "imagens exportadas"} em ${arquivos} ${arquivos === 1 ? "arquivo ZIP" : "arquivos ZIP"}.`);
      if (falhas.length > 0) setAvisos([`A foto não carregou em ${falhas.length} ${falhas.length === 1 ? "produto" : "produtos"} (a imagem saiu sem ela): ${falhas.slice(0, 20).join(", ")}${falhas.length > 20 ? "…" : ""}`]);
    } catch (e) {
      setResultado(`⚠ Não foi possível exportar: ${e instanceof Error ? e.message : "erro desconhecido"}`);
    } finally {
      setGerando(false);
    }
  }

  if (loading) return <p className="text-sm text-slate-400">Carregando produtos...</p>;
  if (error || !data) return <p className="text-sm text-red-600">{error ?? "Não foi possível carregar."}</p>;

  const exibidosBusca = exportaveis.filter(combinaComBusca);

  return (
    <div>
      <Link href={`/catalogos/${catalogId}`} className="text-xs text-slate-500 hover:text-slate-700">
        ← {data.catalogNome}
      </Link>
      <h1 className="mt-2 text-lg font-semibold text-slate-900">Exportar imagens dos produtos</h1>
      <p className="mt-1 text-sm text-slate-500">
        Gera um JPG por produto, com o card da imagem de cada seção encaixado na página da imagem. Baixa um arquivo ZIP.
      </p>

      <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3 text-sm">
        {data.pagina ? (
          <p className="text-slate-700">
            Página da imagem: <b>{data.pagina.largura} × {data.pagina.altura} px</b>{" "}
            <Link href={`/catalogos/${catalogId}/paginas/${PAGE_TIPO_IMAGEM}`} className="ml-2 text-xs text-slate-500 underline hover:text-slate-700">
              editar
            </Link>
          </p>
        ) : (
          <p className="text-amber-800">
            ⚠ A página da imagem ainda não foi configurada.{" "}
            <Link href={`/catalogos/${catalogId}/paginas/${PAGE_TIPO_IMAGEM}`} className="underline hover:text-amber-600">
              Configurar &quot;{PAGE_IMAGEM_LABEL}&quot;
            </Link>{" "}
            (tamanho, margens e fundo) e salvar.
          </p>
        )}
        <label className="mt-3 flex items-center gap-2 text-xs text-slate-500">
          Qualidade do JPG
          <select
            value={qualidade}
            onChange={(e) => setQualidade(Number(e.target.value))}
            disabled={gerando}
            className="rounded-md border border-slate-300 px-2 py-1 text-sm text-slate-700"
          >
            {QUALIDADES.map((q) => (
              <option key={q.value} value={q.value}>
                {q.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por código, referência ou descrição..."
          className="w-72 rounded-md border border-slate-300 px-2 py-1.5 text-sm"
        />
        <button
          onClick={() => alternar(exportaveis.map((i) => i.chave), true)}
          disabled={gerando}
          className="rounded-md bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50"
        >
          Marcar todos ({exportaveis.length})
        </button>
        {termo && (
          <button
            onClick={() => alternar(exibidosBusca.map((i) => i.chave), true)}
            disabled={gerando}
            className="rounded-md bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50"
          >
            Marcar os {exibidosBusca.length} da busca
          </button>
        )}
        <button
          onClick={() => setSelecionados(new Set())}
          disabled={gerando || selecionados.size === 0}
          className="rounded-md bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50"
        >
          Limpar seleção
        </button>
      </div>

      <div className="mt-3 flex flex-col gap-3">
        {data.secoes.map((secao) => {
          const itensSecao = secao.itens.filter(combinaComBusca);
          if (termo && itensSecao.length === 0) return null;
          const chaves = secao.itens.map((i) => i.chave);
          const marcados = chaves.filter((c) => selecionados.has(c)).length;
          const semCard = !secao.molde;
          return (
            <details key={secao.id} open={secao.itens.length <= 40 || !!termo} className="rounded-lg border border-slate-200 bg-white">
              <summary className="flex cursor-pointer items-center gap-2 px-3 py-2">
                <Check
                  checked={chaves.length > 0 && marcados === chaves.length}
                  indeterminate={marcados > 0 && marcados < chaves.length}
                  disabled={semCard || chaves.length === 0 || gerando}
                  onChange={() => alternar(chaves, marcados < chaves.length)}
                />
                <span className="text-sm font-medium text-slate-900">{secao.titulo}</span>
                <span className="text-xs text-slate-400">
                  {marcados}/{secao.itens.length}
                </span>
                <span className="ml-auto text-xs">
                  {semCard ? (
                    <span className="text-red-600">sem card — não dá pra exportar</span>
                  ) : secao.moldeProprio ? (
                    <span className="text-emerald-700">card da imagem próprio</span>
                  ) : (
                    <span className="text-slate-400">usando o card padrão</span>
                  )}{" "}
                  <Link
                    href={`/catalogos/${catalogId}/secoes/${secao.id}/imagem`}
                    onClick={(e) => e.stopPropagation()}
                    className="ml-1 text-slate-500 underline hover:text-slate-700"
                  >
                    editar card da imagem
                  </Link>
                </span>
              </summary>
              <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto border-t border-slate-100">
                {itensSecao.map((it) => (
                  <li key={it.chave}>
                    <label className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-slate-50">
                      <Check checked={selecionados.has(it.chave)} disabled={semCard || gerando} onChange={() => alternar([it.chave], !selecionados.has(it.chave))} />
                      <span className="w-24 shrink-0 font-mono text-xs text-slate-600">{it.product.codigo}</span>
                      <span className="w-32 shrink-0 truncate text-xs text-slate-500">{it.product.ref}</span>
                      <span className="min-w-0 flex-1 truncate text-slate-800">{it.product.descricao}</span>
                      {!it.product.fotoUrl && <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">sem foto</span>}
                    </label>
                  </li>
                ))}
              </ul>
            </details>
          );
        })}
        {data.secoes.length === 0 && <p className="text-sm text-slate-400">Este catálogo ainda não tem seções.</p>}
      </div>

      <div className="sticky bottom-0 mt-4 border-t border-slate-200 bg-white/95 py-3 backdrop-blur">
        {confirmando && (
          <div className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-3 text-sm text-amber-900">
            <p>
              <b>{semFoto.length}</b> {semFoto.length === 1 ? "produto selecionado está" : "produtos selecionados estão"} <b>sem foto</b>. A imagem{semFoto.length === 1 ? "" : "s"} deles
              {semFoto.length === 1 ? " sairá" : " sairão"} sem a foto (o resto do card aparece normalmente).
            </p>
            <p className="mt-1 text-xs">
              {semFoto.slice(0, 15).map((i) => i.product.codigo).join(", ")}
              {semFoto.length > 15 ? `… e mais ${semFoto.length - 15}` : ""}
            </p>
            <div className="mt-2 flex gap-2">
              <button onClick={() => void exportar()} className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800">
                Exportar mesmo assim
              </button>
              <button onClick={() => setConfirmando(false)} className="rounded-md px-3 py-1.5 text-xs font-medium text-amber-800 hover:underline">
                Cancelar
              </button>
            </div>
          </div>
        )}

        {gerando && (
          <div className="mb-3">
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span>
                Gerando imagens... {progresso.feitas} de {progresso.total} (mantenha esta aba aberta)
              </span>
              <button onClick={() => (cancelarRef.current = true)} className="text-slate-500 underline hover:text-slate-700">
                Cancelar
              </button>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded bg-slate-100">
              <div className="h-full bg-slate-700 transition-all" style={{ width: `${progresso.total ? (progresso.feitas / progresso.total) * 100 : 0}%` }} />
            </div>
          </div>
        )}

        {resultado && <p className="mb-2 text-sm text-slate-700">{resultado}</p>}
        {avisos.map((a) => (
          <p key={a} className="mb-2 text-xs text-amber-800">
            ⚠ {a}
          </p>
        ))}

        <div className="flex items-center gap-3">
          <button
            onClick={pedirExportacao}
            disabled={!podeExportar}
            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Exportar {selecionadosLista.length} {selecionadosLista.length === 1 ? "imagem" : "imagens"}
          </button>
          <span className="text-xs text-slate-500">
            {selecionadosLista.length} selecionado{selecionadosLista.length === 1 ? "" : "s"}
            {semFoto.length > 0 ? ` · ${semFoto.length} sem foto` : ""}
          </span>
        </div>
      </div>
    </div>
  );
}
