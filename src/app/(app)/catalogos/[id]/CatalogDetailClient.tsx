"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy, useSortable, arrayMove } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  renameCatalog,
  setCatalogValidade,
  listSections,
  createSection,
  updateSection,
  deleteSection,
  reorderSections,
  type Section,
} from "../actions";
import type { CatalogTipo } from "../core/permissoes";
import { getCatalogFotoStats, type CatalogFotoStats, type FotoStats } from "../fotos/actions";
import FotoStatsResumo, { percentual } from "../fotos/FotoStatsResumo";
import PlanilhaPicker from "../produtos/PlanilhaPicker";
import {
  createPaginaAvulsa,
  deletePaginaAvulsa,
  listPaginasAvulsas,
  swapPaginaAvulsaOrdem,
  type PaginaAvulsaListItem,
} from "../paginas-avulsas/actions";
import type { AberturaSecaoListItem, ContinuacaoListItem } from "../paginas/actions";
import { carregarTelaCatalogo } from "../telaCatalogoActions";

type SectionFormValues = {
  numero: string;
  titulo: string;
  colunas: number;
  aberturaTemplateId: string | null;
  continuacaoTemplateId: string | null;
};

function SectionForm({
  initial,
  aberturaOptions,
  continuacaoOptions,
  onCancel,
  onSubmit,
  submitLabel,
}: {
  initial: SectionFormValues;
  aberturaOptions: AberturaSecaoListItem[];
  continuacaoOptions: ContinuacaoListItem[];
  onCancel?: () => void;
  onSubmit: (values: SectionFormValues) => Promise<void>;
  submitLabel: string;
}) {
  const [numero, setNumero] = useState(initial.numero);
  const [titulo, setTitulo] = useState(initial.titulo);
  const [colunas, setColunas] = useState(initial.colunas);
  const [aberturaTemplateId, setAberturaTemplateId] = useState(initial.aberturaTemplateId);
  const [continuacaoTemplateId, setContinuacaoTemplateId] = useState(initial.continuacaoTemplateId);
  const [saving, setSaving] = useState(false);

  async function handleSubmit() {
    if (!titulo.trim()) return;
    setSaving(true);
    try {
      await onSubmit({ numero, titulo, colunas, aberturaTemplateId, continuacaoTemplateId });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        value={numero}
        onChange={(e) => setNumero(e.target.value)}
        placeholder="Nº"
        className="w-16 rounded-md border border-slate-300 px-2 py-1.5 text-sm"
      />
      <input
        value={titulo}
        onChange={(e) => setTitulo(e.target.value)}
        placeholder="Título da seção"
        className="min-w-[10rem] flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-sm"
      />
      <label className="flex items-center gap-1.5 text-xs text-slate-500">
        Colunas
        <input
          type="number"
          min={1}
          max={12}
          value={colunas}
          onChange={(e) => setColunas(Math.max(1, Number(e.target.value) || 1))}
          className="w-14 rounded-md border border-slate-300 px-2 py-1 text-sm"
        />
      </label>
      <label className="flex items-center gap-1.5 text-xs text-slate-500">
        Abertura desta seção
        <select
          value={aberturaTemplateId ?? ""}
          onChange={(e) => setAberturaTemplateId(e.target.value || null)}
          className="rounded-md border border-slate-300 px-2 py-1 text-xs"
        >
          <option value="">Padrão do catálogo</option>
          {aberturaOptions.map((t) => (
            <option key={t.id} value={t.id}>
              {t.nome}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1.5 text-xs text-slate-500">
        Continuação desta seção
        <select
          value={continuacaoTemplateId ?? ""}
          onChange={(e) => setContinuacaoTemplateId(e.target.value || null)}
          className="rounded-md border border-slate-300 px-2 py-1 text-xs"
        >
          <option value="">Padrão do catálogo</option>
          {continuacaoOptions.map((t) => (
            <option key={t.id} value={t.id}>
              {t.nome}
            </option>
          ))}
        </select>
      </label>
      <button
        onClick={handleSubmit}
        disabled={saving || !titulo.trim()}
        className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
      >
        {saving ? "Salvando..." : submitLabel}
      </button>
      {onCancel && (
        <button onClick={onCancel} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50">
          Cancelar
        </button>
      )}
    </div>
  );
}

function SectionRow({
  catalogId,
  section,
  aberturaOptions,
  continuacaoOptions,
  podeEditarSecoes,
  podeExcluirSecoes,
  fotoStats,
  onSave,
  onDelete,
}: {
  catalogId: string;
  section: Section;
  aberturaOptions: AberturaSecaoListItem[];
  continuacaoOptions: ContinuacaoListItem[];
  podeEditarSecoes: boolean;
  podeExcluirSecoes: boolean;
  fotoStats?: FotoStats;
  onSave: (values: SectionFormValues) => Promise<void>;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: section.id });
  const [editing, setEditing] = useState(false);

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }}
      className="rounded-md border border-slate-200 bg-white px-3 py-2.5"
    >
      {editing && podeEditarSecoes ? (
        <SectionForm
          initial={{
            numero: section.numero ?? "",
            titulo: section.titulo,
            colunas: section.colunas,
            aberturaTemplateId: section.abertura_template_id,
            continuacaoTemplateId: section.continuacao_template_id,
          }}
          aberturaOptions={aberturaOptions}
          continuacaoOptions={continuacaoOptions}
          submitLabel="Salvar"
          onCancel={() => setEditing(false)}
          onSubmit={async (values) => {
            await onSave(values);
            setEditing(false);
          }}
        />
      ) : (
        <div className="flex items-center gap-2">
          {podeEditarSecoes ? (
            <button {...attributes} {...listeners} className="cursor-grab px-1 text-slate-300 hover:text-slate-600" title="Arrastar">
              ⠿
            </button>
          ) : (
            <span className="px-1 text-slate-200">⠿</span>
          )}
          <span className="w-8 shrink-0 text-xs font-semibold text-slate-400">{section.numero || "—"}</span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-900">{section.titulo}</span>
          {fotoStats && (
            <span
              className={`shrink-0 text-xs font-medium ${
                fotoStats.total === 0 ? "text-slate-300" : fotoStats.comFoto === fotoStats.total ? "text-emerald-700" : "text-amber-700"
              }`}
              title="Produtos com foto / produtos listados na seção"
            >
              {fotoStats.comFoto}/{fotoStats.total}
              {percentual(fotoStats) !== null && <span className="ml-1.5">{percentual(fotoStats)}%</span>}
            </span>
          )}
          <span className="shrink-0 text-xs text-slate-400">{section.colunas} colunas</span>
          <Link
            href={`/catalogos/${catalogId}/secoes/${section.id}`}
            className="shrink-0 rounded-md border border-slate-300 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
          >
            Editar card
          </Link>
          <Link
            href={`/catalogos/${catalogId}/secoes/${section.id}/produtos`}
            className="shrink-0 rounded-md border border-slate-300 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
          >
            Produtos
          </Link>
          {podeEditarSecoes && (
            <button
              onClick={() => setEditing(true)}
              className="shrink-0 rounded-md border border-slate-300 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
            >
              Editar
            </button>
          )}
          {podeExcluirSecoes && (
            <button
              onClick={onDelete}
              className="shrink-0 rounded-md border border-red-200 px-2.5 py-1 text-xs text-red-700 hover:bg-red-50"
            >
              Excluir
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// Espaço "entre" duas seções (ou antes da 1ª, aposSecaoId=null) onde
// dá pra inserir páginas avulsas de layout próprio (Fase 5, Parte 12)
// — ancoradas pela seção vizinha, não por um número de ordem
// compartilhado com elas (sections.ordem é renumerado de forma densa a
// cada drag-reorder, o que "arrancaria" uma avulsa do lugar). Poucas
// avulsas esperadas por âncora — reordenar é só um swap com o vizinho
// (↑/↓), sem precisar de drag-and-drop pra um grupo tão pequeno.
function AvulsaSlot({
  catalogId,
  aposSecaoId,
  avulsas,
  onChange,
}: {
  catalogId: string;
  aposSecaoId: string | null;
  avulsas: PaginaAvulsaListItem[];
  onChange: () => void;
}) {
  const [showForm, setShowForm] = useState(false);
  const [titulo, setTitulo] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleCreate() {
    if (!titulo.trim()) return;
    setSaving(true);
    try {
      const res = await createPaginaAvulsa(catalogId, titulo, aposSecaoId);
      if (!res.error) {
        setTitulo("");
        setShowForm(false);
        onChange();
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(avulsa: PaginaAvulsaListItem) {
    if (!confirm(`Excluir a página avulsa "${avulsa.titulo}"?`)) return;
    await deletePaginaAvulsa(avulsa.id);
    onChange();
  }

  async function handleMove(index: number, direction: -1 | 1) {
    const other = avulsas[index + direction];
    const current = avulsas[index];
    if (!other) return;
    await swapPaginaAvulsaOrdem(current.id, current.ordem, other.id, other.ordem);
    onChange();
  }

  return (
    <div className="pl-6">
      {avulsas.map((av, i) => (
        <div key={av.id} className="my-1 flex items-center gap-2 rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-1.5">
          <span className="text-xs text-slate-400">📄</span>
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-700">{av.titulo}</span>
          <button
            onClick={() => handleMove(i, -1)}
            disabled={i === 0}
            className="rounded px-1 text-xs text-slate-400 hover:text-slate-700 disabled:opacity-30"
            title="Mover pra cima"
          >
            ↑
          </button>
          <button
            onClick={() => handleMove(i, 1)}
            disabled={i === avulsas.length - 1}
            className="rounded px-1 text-xs text-slate-400 hover:text-slate-700 disabled:opacity-30"
            title="Mover pra baixo"
          >
            ↓
          </button>
          <Link
            href={`/catalogos/${catalogId}/paginas-avulsas/${av.id}`}
            className="shrink-0 rounded-md border border-slate-300 px-2 py-1 text-xs text-slate-600 hover:bg-white"
          >
            Editar
          </Link>
          <button
            onClick={() => handleDelete(av)}
            className="shrink-0 rounded-md border border-red-200 px-2 py-1 text-xs text-red-700 hover:bg-red-50"
          >
            Excluir
          </button>
        </div>
      ))}

      {showForm ? (
        <div className="my-1 flex items-center gap-2">
          <input
            value={titulo}
            onChange={(e) => setTitulo(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleCreate()}
            autoFocus
            placeholder="Título da página avulsa"
            className="min-w-[10rem] flex-1 rounded-md border border-slate-300 px-2 py-1 text-xs"
          />
          <button
            onClick={handleCreate}
            disabled={saving || !titulo.trim()}
            className="rounded-md bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? "Criando..." : "Criar"}
          </button>
          <button
            onClick={() => setShowForm(false)}
            className="rounded-md border border-slate-300 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
          >
            Cancelar
          </button>
        </div>
      ) : (
        <button onClick={() => setShowForm(true)} className="my-1 text-xs text-slate-400 underline underline-offset-2 hover:text-slate-600">
          + Página avulsa
        </button>
      )}
    </div>
  );
}

export default function CatalogDetailPage({
  params,
  podeExcluirPlanilhas,
  podeAtualizarPlanilhas,
  podeEditarCatalogo,
  podeCriarSecoes,
  podeEditarSecoes,
  podeExcluirSecoes,
  podeExportarImagens,
}: {
  params: Promise<{ id: string }>;
  podeExcluirPlanilhas: boolean;
  podeAtualizarPlanilhas: boolean;
  podeEditarCatalogo: boolean;
  podeCriarSecoes: boolean;
  podeEditarSecoes: boolean;
  podeExcluirSecoes: boolean;
  podeExportarImagens: boolean;
}) {
  const { id } = use(params);

  const [catalogNome, setCatalogNome] = useState<string | null>(null);
  const [tipo, setTipo] = useState<CatalogTipo>("catalogo");
  const [editingNome, setEditingNome] = useState(false);
  const [nomeDraft, setNomeDraft] = useState("");
  const [validadeInicio, setValidadeInicio] = useState<string>("");
  const [validadeFim, setValidadeFim] = useState<string>("");
  const [savingValidade, setSavingValidade] = useState(false);
  const [planilhaId, setPlanilhaId] = useState<string | null>(null);
  const [showPlanilhaPicker, setShowPlanilhaPicker] = useState(false);
  const [sections, setSections] = useState<Section[]>([]);
  const [avulsas, setAvulsas] = useState<PaginaAvulsaListItem[]>([]);
  const [aberturaOptions, setAberturaOptions] = useState<AberturaSecaoListItem[]>([]);
  const [continuacaoOptions, setContinuacaoOptions] = useState<ContinuacaoListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showNewForm, setShowNewForm] = useState(false);
  const [fotoStats, setFotoStats] = useState<CatalogFotoStats | null>(null);
  const [fotoStatsLoading, setFotoStatsLoading] = useState(true);

  async function loadFotoStats() {
    setFotoStatsLoading(true);
    try {
      const res = await getCatalogFotoStats(id);
      if (res.stats) setFotoStats(res.stats);
    } finally {
      setFotoStatsLoading(false);
    }
  }

  // Só começa DEPOIS que a tela principal carregou: o Next executa as
  // chamadas de servidor do cliente uma de cada vez (fila), então esta —
  // que lê todos os itens do catálogo e lista a galeria do Drive — passava
  // na frente das demais e segurava o "Carregando catálogo...".
  useEffect(() => {
    if (loading) return;
    let cancelled = false;
    getCatalogFotoStats(id).then((res) => {
      if (cancelled) return;
      if (res.stats) setFotoStats(res.stats);
      setFotoStatsLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [id, loading]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  async function loadAvulsas() {
    const res = await listPaginasAvulsas(id);
    if (res.error) setError(res.error);
    else setAvulsas(res.avulsas ?? []);
  }

  useEffect(() => {
    let cancelled = false;
    carregarTelaCatalogo(id).then((tela) => {
      if (cancelled) return;
      const { catalog: catalogRes, sections: sectionsRes, avulsas: avulsasRes, abertura: aberturaRes, continuacao: continuacaoRes } = tela;
      if (catalogRes.error) setError(catalogRes.error);
      else {
        setCatalogNome(catalogRes.catalog?.nome ?? "");
        setTipo(catalogRes.catalog?.tipo ?? "catalogo");
        setPlanilhaId(catalogRes.catalog?.planilhaId ?? null);
        setValidadeInicio(catalogRes.catalog?.validadeInicio ?? "");
        setValidadeFim(catalogRes.catalog?.validadeFim ?? "");
      }
      if (sectionsRes.error) setError(sectionsRes.error);
      else setSections(sectionsRes.sections ?? []);
      if (avulsasRes.error) setError(avulsasRes.error);
      else setAvulsas(avulsasRes.avulsas ?? []);
      if (aberturaRes.error) setError(aberturaRes.error);
      else setAberturaOptions(aberturaRes.templates ?? []);
      if (continuacaoRes.error) setError(continuacaoRes.error);
      else setContinuacaoOptions(continuacaoRes.templates ?? []);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Agrupado + ordenado por âncora uma vez por render — cada slot só
  // lê o próprio grupo (evita cada AvulsaSlot refazer o filtro/sort).
  const avulsasByAnchor = new Map<string | null, PaginaAvulsaListItem[]>();
  for (const av of avulsas) {
    const list = avulsasByAnchor.get(av.aposSecaoId) ?? [];
    list.push(av);
    avulsasByAnchor.set(av.aposSecaoId, list);
  }
  for (const list of avulsasByAnchor.values()) list.sort((a, b) => a.ordem - b.ordem);

  async function handleSaveNome() {
    if (!nomeDraft.trim()) return;
    const res = await renameCatalog(id, nomeDraft);
    if (res.error) setError(res.error);
    else setCatalogNome(nomeDraft.trim());
    setEditingNome(false);
  }

  async function handleSaveValidade() {
    setSavingValidade(true);
    try {
      const res = await setCatalogValidade(id, validadeInicio || null, validadeFim || null);
      if (res.error) setError(res.error);
    } finally {
      setSavingValidade(false);
    }
  }

  async function handleCreateSection(values: SectionFormValues) {
    const res = await createSection({ catalogId: id, ...values });
    if (res.error) {
      setError(res.error);
      return;
    }
    const refreshed = await listSections(id);
    if (refreshed.sections) setSections(refreshed.sections);
    setShowNewForm(false);
  }

  async function handleSaveSection(sectionId: string, values: SectionFormValues) {
    const res = await updateSection(sectionId, values);
    if (res.error) {
      setError(res.error);
      return;
    }
    setSections((prev) =>
      prev.map((s) =>
        s.id === sectionId
          ? {
              ...s,
              ...values,
              numero: values.numero || null,
              abertura_template_id: values.aberturaTemplateId,
              continuacao_template_id: values.continuacaoTemplateId,
            }
          : s
      )
    );
  }

  async function handleDeleteSection(section: Section) {
    if (!confirm(`Excluir a seção "${section.titulo}"?`)) return;
    const res = await deleteSection(section.id);
    if (res.error) {
      setError(res.error);
      return;
    }
    setSections((prev) => prev.filter((s) => s.id !== section.id));
    // Páginas avulsas ancoradas nesta seção caem pro início (on delete
    // set null, ver schema) — recarrega pra refletir isso na tela.
    loadAvulsas();
  }

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = sections.findIndex((s) => s.id === active.id);
    const newIndex = sections.findIndex((s) => s.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const reordered = arrayMove(sections, oldIndex, newIndex);
    setSections(reordered);
    const res = await reorderSections(reordered.map((s) => s.id));
    if (res.error) setError(res.error);
  }

  if (loading) return <p className="text-sm text-slate-400">Carregando catálogo...</p>;

  return (
    <div>
      <Link href={tipo === "jornal_ofertas" ? "/catalogos/jornais" : "/catalogos"} className="text-xs text-slate-500 hover:text-slate-700">
        ← {tipo === "jornal_ofertas" ? "Jornais de Ofertas" : "Catálogos"}
      </Link>

      <div className="mt-2">
        {editingNome && podeEditarCatalogo ? (
          <div className="flex items-center gap-2">
            <input
              value={nomeDraft}
              onChange={(e) => setNomeDraft(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSaveNome()}
              autoFocus
              className="rounded-md border border-slate-300 px-2 py-1.5 text-lg font-semibold"
            />
            <button onClick={handleSaveNome} className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800">
              Salvar
            </button>
            <button onClick={() => setEditingNome(false)} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50">
              Cancelar
            </button>
          </div>
        ) : podeEditarCatalogo ? (
          <h1
            className="cursor-pointer text-lg font-semibold text-slate-900 hover:underline"
            title="Clique para renomear"
            onClick={() => {
              setNomeDraft(catalogNome ?? "");
              setEditingNome(true);
            }}
          >
            {catalogNome}
          </h1>
        ) : (
          <h1 className="text-lg font-semibold text-slate-900">{catalogNome}</h1>
        )}
      </div>

      <div className="mt-1 flex items-center gap-3">
        <Link
          href={`/catalogos/${id}/paginas`}
          className="inline-block text-xs text-slate-500 underline underline-offset-2 hover:text-slate-700"
        >
          Modelos de página (capa, abertura de seção, continuação)
        </Link>
        <Link
          href={`/catalogos/${id}/preview`}
          className="inline-block text-xs font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900"
        >
          Ver catálogo
        </Link>
        {podeExportarImagens && (
          <Link
            href={`/catalogos/${id}/imagens`}
            className="inline-block text-xs font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900"
          >
            Exportar imagens (JPG)
          </Link>
        )}
      </div>

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      {tipo === "jornal_ofertas" && (
        <div className="mt-4 rounded-lg border border-slate-200 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Prazo de validade</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-slate-500">
              De
              <input
                type="date"
                value={validadeInicio}
                onChange={(e) => setValidadeInicio(e.target.value)}
                disabled={!podeEditarCatalogo}
                className="rounded-md border border-slate-300 px-2 py-1 text-sm disabled:bg-slate-50"
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs text-slate-500">
              Até
              <input
                type="date"
                value={validadeFim}
                onChange={(e) => setValidadeFim(e.target.value)}
                disabled={!podeEditarCatalogo}
                className="rounded-md border border-slate-300 px-2 py-1 text-sm disabled:bg-slate-50"
              />
            </label>
            {podeEditarCatalogo && (
              <button
                onClick={handleSaveValidade}
                disabled={savingValidade}
                className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {savingValidade ? "Salvando..." : "Salvar validade"}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="mt-4 rounded-lg border border-slate-200 p-3">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Planilha de Produtos</p>
          <button onClick={() => setShowPlanilhaPicker((v) => !v)} className="text-xs text-slate-400 hover:text-slate-700">
            {showPlanilhaPicker ? "Fechar" : "Escolher"}
          </button>
        </div>
        <p className="mt-1 text-sm text-slate-600">
          {planilhaId ? "Planilha selecionada" : "Nenhuma planilha selecionada"}
        </p>
        {showPlanilhaPicker && (
          <div className="mt-2">
            <PlanilhaPicker
              catalogId={id}
              value={planilhaId}
              onChange={setPlanilhaId}
              podeExcluir={podeExcluirPlanilhas}
              podeAtualizar={podeAtualizarPlanilhas}
            />
          </div>
        )}
      </div>

      <div className="mt-6 flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Seções</p>
        {podeCriarSecoes && !showNewForm && (
          <button
            onClick={() => setShowNewForm(true)}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            + Nova seção
          </button>
        )}
      </div>

      <FotoStatsResumo catalogId={id} catalogNome={catalogNome ?? ""} stats={fotoStats} loading={fotoStatsLoading} onRefresh={loadFotoStats} />

      {podeCriarSecoes && showNewForm && (
        <div className="mt-2 rounded-md border border-dashed border-slate-300 p-3">
          <SectionForm
            initial={{ numero: "", titulo: "", colunas: 3, aberturaTemplateId: null, continuacaoTemplateId: null }}
            aberturaOptions={aberturaOptions}
            continuacaoOptions={continuacaoOptions}
            submitLabel="Criar seção"
            onCancel={() => setShowNewForm(false)}
            onSubmit={handleCreateSection}
          />
        </div>
      )}

      {sections.length === 0 && !showNewForm && (
        <p className="mt-4 text-sm text-slate-400">Nenhuma seção ainda — crie a primeira acima.</p>
      )}

      <div className="mt-3">
        <AvulsaSlot catalogId={id} aposSecaoId={null} avulsas={avulsasByAnchor.get(null) ?? []} onChange={loadAvulsas} />
      </div>

      {sections.length > 0 && (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={sections.map((s) => s.id)} strategy={verticalListSortingStrategy}>
            <div className="flex flex-col gap-2">
              {sections.map((s) => (
                <div key={s.id}>
                  <SectionRow
                    catalogId={id}
                    section={s}
                    aberturaOptions={aberturaOptions}
                    continuacaoOptions={continuacaoOptions}
                    podeEditarSecoes={podeEditarSecoes}
                    podeExcluirSecoes={podeExcluirSecoes}
                    fotoStats={fotoStats?.porSecao[s.id]}
                    onSave={(values) => handleSaveSection(s.id, values)}
                    onDelete={() => handleDeleteSection(s)}
                  />
                  <AvulsaSlot catalogId={id} aposSecaoId={s.id} avulsas={avulsasByAnchor.get(s.id) ?? []} onChange={loadAvulsas} />
                </div>
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}
