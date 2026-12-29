import { useState } from 'react';
import { Minus, Pencil, Plus, Trash2, X } from 'lucide-react';
import { ActionTooltip } from '@/components/common/ActionTooltip';
import { DrawingPreview } from '@/components/annotations/DrawingPreview';
import { SavedAppearancesSection } from '@/components/appearance/SavedAppearancesSection';
import { useBreakpoint } from '@/hooks/useBreakpoint';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { getAndroidSystemBrightness } from '@/services/androidSystemUi';
import { detectBookPlatform } from '@/services/bookProtocol';
import { useAppStore } from '@/state/useAppStore';
import { HIGHLIGHT_COLORS, getHighlightColor } from '@/styles/highlightColors';
import type { ThemeId } from '@/styles/themes';
import {
  clampBrightnessFromSystem,
  fontWeightLabel,
  temperatureLabel,
} from './visualComfort';
import type {
  AnnotationItem,
  ComicFitMode,
  HighlightColorId,
  LayoutType,
  PerBookReaderPrefs,
  ReaderFontFamily,
  ReaderMarginSize,
} from '@/types/domain';

export type AppearancePanelTab = 'appearance' | 'annotations';

interface ReaderAppearancePanelProps {
  open: boolean;
  onClose: () => void;
  activeTab: AppearancePanelTab;
  onTabChange: (tab: AppearancePanelTab) => void;
  layoutType: LayoutType;
  perBookPrefs: PerBookReaderPrefs;
  onChangePerBookPrefs: (patch: Partial<PerBookReaderPrefs>) => void;
  annotations: AnnotationItem[];
  focusedAnnotationId?: string | null;
  onSelectAnnotation: (ann: AnnotationItem) => void;
  onUpdateAnnotation: (
    id: string,
    patch: { color?: HighlightColorId; noteText?: string },
  ) => Promise<void>;
  onDeleteAnnotation: (ann: AnnotationItem) => void;
}

const KIND_LABELS: Record<AnnotationItem['kind'], string> = {
  highlight: 'Grifo',
  note: 'Nota',
  drawing: 'Desenho',
};

export function ReaderAppearancePanel({
  open,
  onClose,
  activeTab,
  onTabChange,
  layoutType,
  perBookPrefs,
  onChangePerBookPrefs,
  annotations,
  focusedAnnotationId = null,
  onSelectAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
}: ReaderAppearancePanelProps) {
  const bp = useBreakpoint();
  const systemReduced = useReducedMotion();
  const { settings, updateSettings, updateReaderPrefs } = useAppStore();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingColor, setEditingColor] = useState<HighlightColorId>('amber');
  const [editingNote, setEditingNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  if (!open) return null;

  const isMobile = bp === 'mobile';
  const isReflow = layoutType === 'reflowable';
  const isComic = layoutType === 'comic';
  const isPdf = layoutType === 'fixed';
  const flowMode = perBookPrefs.flowMode ?? settings.readerPrefs.flowMode;
  const prefs = settings.readerPrefs;

  const themeOptions: Array<{ id: ThemeId; label: string }> = [
    { id: 'light', label: 'Branco' },
    { id: 'cream', label: 'Creme' },
    { id: 'dark', label: 'Escuro' },
    { id: 'oled', label: 'Preto' },
    { id: 'custom', label: 'Custom' },
  ];

  const fonts: Array<{ id: ReaderFontFamily; label: string }> = [
    { id: 'literata', label: 'Literata' },
    { id: 'inter', label: 'Inter' },
    { id: 'georgia', label: 'Georgia' },
    { id: 'system', label: 'Sistema' },
  ];

  const content = (
    <div className="space-y-4 text-sm">
      <div className="flex items-center justify-between border-b border-border pb-3">
        <div role="tablist" aria-label="Opções do painel" className="flex gap-1">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'appearance'}
            onClick={() => onTabChange('appearance')}
            className={`touch-target rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-semibold ${
              activeTab === 'appearance'
                ? 'bg-accent-solid text-on-accent'
                : 'text-text-muted hover:bg-bg-subtle hover:text-text'
            }`}
          >
            Aparência
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'annotations'}
            onClick={() => onTabChange('annotations')}
            className={`touch-target rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-semibold ${
              activeTab === 'annotations'
                ? 'bg-accent-solid text-on-accent'
                : 'text-text-muted hover:bg-bg-subtle hover:text-text'
            }`}
          >
            Anotações ({annotations.length})
          </button>
        </div>
        <ActionTooltip label="Fechar painel" shortcut="Esc">
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 hover:bg-bg-subtle"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </ActionTooltip>
      </div>

      {activeTab === 'annotations' ? (
        <div className="space-y-3" role="tabpanel" aria-label="Anotações desta obra">
          {annotations.length === 0 ? (
            <p className="py-6 text-center text-xs text-text-muted">
              Nenhuma anotação nesta obra ainda. Selecione um trecho de texto para grifar ou ative
              o modo de desenho livre na barra superior.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {annotations.map((ann) => {
                const colorHex = getHighlightColor(ann.color).solid;
                const locParts = [
                  ann.chapterTitle,
                  ann.pageNumber ? `Pág. ${ann.pageNumber}` : null,
                  ann.percentage !== null ? `${Math.round(ann.percentage)}%` : null,
                ].filter(Boolean);
                const isEditing = editingId === ann.id;
                const isFocused = focusedAnnotationId === ann.id;
                return (
                  <li
                    key={ann.id}
                    className={`rounded-[var(--radius-md)] border bg-bg-elevated p-3 ${
                      isFocused ? 'border-accent ring-1 ring-accent/40' : 'border-border'
                    }`}
                    style={{ borderLeftWidth: '4px', borderLeftColor: colorHex }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectAnnotation(ann);
                          if (isMobile) onClose();
                        }}
                        className="min-w-0 flex-1 space-y-1.5 text-left"
                      >
                        <p className="text-[11px] font-medium text-text-muted">
                          {KIND_LABELS[ann.kind]}
                          {locParts.length > 0 ? ` · ${locParts.join(' · ')}` : ''}
                        </p>
                        {ann.quoteExact && (
                          <blockquote className="line-clamp-3 text-xs italic text-text">
                            &ldquo;{ann.quoteExact}&rdquo;
                          </blockquote>
                        )}
                        {!isEditing && ann.noteText && (
                          <p className="text-xs text-text">{ann.noteText}</p>
                        )}
                        {ann.kind === 'drawing' && <DrawingPreview drawingJson={ann.drawingJson} />}
                      </button>
                      <div className="flex shrink-0 items-center">
                        {ann.kind !== 'drawing' && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(ann.id);
                              setEditingColor(getHighlightColor(ann.color).id);
                              setEditingNote(ann.noteText ?? '');
                            }}
                            aria-label="Editar anotação"
                            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:text-text"
                          >
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteAnnotation(ann)}
                          aria-label="Remover anotação"
                          className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:text-danger"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          setSavingEdit(true);
                          void onUpdateAnnotation(ann.id, {
                            color: editingColor,
                            noteText: editingNote.trim(),
                          }).finally(() => {
                            setSavingEdit(false);
                            setEditingId(null);
                          });
                        }}
                        className="mt-2.5 space-y-2 border-t border-border pt-2.5"
                      >
                        <div className="flex items-center gap-1.5" role="group" aria-label="Alterar cor">
                          {HIGHLIGHT_COLORS.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              aria-label={`Cor ${c.label}`}
                              aria-pressed={editingColor === c.id}
                              onClick={() => setEditingColor(c.id)}
                              className={`h-6 w-6 rounded-[var(--radius-pill)] border border-border ${
                                editingColor === c.id ? 'ring-2 ring-text ring-offset-1' : ''
                              }`}
                              style={{ backgroundColor: c.solid }}
                            />
                          ))}
                        </div>
                        <textarea
                          rows={2}
                          value={editingNote}
                          onChange={(e) => setEditingNote(e.target.value)}
                          placeholder="Editar comentário..."
                          className="w-full rounded-[var(--radius-sm)] border border-border bg-bg p-2 text-xs text-text"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="touch-target rounded-[var(--radius-sm)] px-2.5 text-xs text-text-muted hover:bg-bg-subtle"
                          >
                            Cancelar
                          </button>
                          <button
                            type="submit"
                            disabled={savingEdit}
                            className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-3 text-xs font-medium text-on-accent disabled:opacity-50"
                          >
                            {savingEdit ? 'Salvando...' : 'Salvar'}
                          </button>
                        </div>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <div className="space-y-5">

      {/* Tema */}
      <section className="space-y-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">Tema</p>
        <div className="grid grid-cols-5 gap-1.5">
          {themeOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => void updateSettings({ themeId: opt.id })}
              aria-pressed={settings.themeId === opt.id}
              className={`touch-target rounded-[var(--radius-sm)] px-1 text-[11px] font-medium ${
                settings.themeId === opt.id
                  ? 'bg-accent-solid text-on-accent'
                  : 'border border-border bg-bg-elevated hover:bg-bg-subtle'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <SavedAppearancesSection compact />
      </section>

      {/* Orientação / fluxo + página dupla + animação */}
      <section className="space-y-3 border-t border-border pt-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
          Orientação de leitura
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              onChangePerBookPrefs({
                flowMode: 'paginated',
                readingOrientation: 'horizontal',
              });
              void updateReaderPrefs({ flowMode: 'paginated' });
            }}
            aria-pressed={flowMode === 'paginated'}
            className={`touch-target rounded-[var(--radius-sm)] px-3 py-2 text-xs font-medium ${
              flowMode === 'paginated'
                ? 'bg-accent-solid text-on-accent'
                : 'border border-border bg-bg-elevated hover:bg-bg-subtle'
            }`}
          >
            Horizontal (páginas)
          </button>
          <button
            type="button"
            onClick={() => {
              onChangePerBookPrefs({
                flowMode: 'scrolled',
                readingOrientation: 'vertical',
              });
              void updateReaderPrefs({ flowMode: 'scrolled' });
            }}
            aria-pressed={flowMode === 'scrolled'}
            className={`touch-target rounded-[var(--radius-sm)] px-3 py-2 text-xs font-medium ${
              flowMode === 'scrolled'
                ? 'bg-accent-solid text-on-accent'
                : 'border border-border bg-bg-elevated hover:bg-bg-subtle'
            }`}
          >
            Vertical (rolagem)
          </button>
        </div>

        {(isReflow || isPdf) && flowMode === 'paginated' && (
          <label className="touch-target flex cursor-pointer items-center justify-between gap-2 text-xs">
            <span>Página dupla (ideal em paisagem/tablet)</span>
            <input
              type="checkbox"
              checked={Boolean(perBookPrefs.doublePage)}
              onChange={(e) => onChangePerBookPrefs({ doublePage: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent-solid)]"
            />
          </label>
        )}

        <label className="touch-target flex cursor-pointer items-center justify-between gap-2 text-xs">
          <span>
            Animação de virar página
            {systemReduced && (
              <span className="block text-[10px] text-warning">
                Reduzir movimento ativo no sistema
              </span>
            )}
          </span>
          <input
            type="checkbox"
            checked={prefs.pageTurnAnimation}
            onChange={(e) => void updateReaderPrefs({ pageTurnAnimation: e.target.checked })}
            className="h-4 w-4 accent-[var(--accent-solid)]"
          />
        </label>

        {(isPdf || isComic) && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs text-text-muted">Páginas carregadas por vez</span>
              <span className="text-[11px] tabular-nums text-text-muted">Padrão: 3</span>
            </div>
            <div
              role="radiogroup"
              aria-label="Páginas carregadas por vez"
              className="grid grid-cols-5 overflow-hidden rounded-[var(--radius-sm)] border border-border bg-bg"
            >
              {([1, 2, 3, 4, 5] as const).map((count, idx) => {
                const selected = (prefs.pagesLoadedAtOnce ?? 3) === count;
                return (
                  <button
                    key={count}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => void updateReaderPrefs({ pagesLoadedAtOnce: count })}
                    className={`touch-target text-xs font-medium tabular-nums transition-colors duration-150 ${
                      idx > 0 ? 'border-l border-border' : ''
                    } ${
                      selected
                        ? 'bg-accent-solid text-on-accent'
                        : 'text-text-muted hover:bg-bg-subtle hover:text-text'
                    }`}
                  >
                    {count}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-text-muted">
              Em página dupla o par completo é sempre mantido.
            </p>
          </div>
        )}
      </section>

      {/* Tipografia (somente texto refluível) */}
      {isReflow && (
        <section className="space-y-4 border-t border-border pt-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Tipografia
          </p>

          <div className="grid grid-cols-2 gap-1.5">
            {fonts.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => void updateReaderPrefs({ fontFamily: f.id })}
                aria-pressed={prefs.fontFamily === f.id}
                className={`touch-target rounded-[var(--radius-sm)] px-2 text-xs font-medium ${
                  prefs.fontFamily === f.id
                    ? 'bg-bg-subtle text-accent-text ring-1 ring-inset ring-accent/40'
                    : 'border border-border bg-bg-elevated hover:bg-bg-subtle'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs text-text-muted">Tamanho ({prefs.fontSizePx} px)</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Diminuir fonte"
                onClick={() =>
                  void updateReaderPrefs({ fontSizePx: Math.max(12, prefs.fontSizePx - 1) })
                }
                className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg-elevated hover:bg-bg-subtle"
              >
                <Minus className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Aumentar fonte"
                onClick={() =>
                  void updateReaderPrefs({ fontSizePx: Math.min(36, prefs.fontSizePx + 1) })
                }
                className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg-elevated hover:bg-bg-subtle"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-xs text-text-muted">
              Espaçamento ({prefs.lineHeight.toFixed(2)})
            </span>
            <input
              type="range"
              min={1.2}
              max={2.2}
              step={0.05}
              value={prefs.lineHeight}
              onChange={(e) => void updateReaderPrefs({ lineHeight: Number(e.target.value) })}
              className="w-full accent-[var(--accent-solid)]"
            />
          </label>

          <label className="block space-y-1">
            <span className="flex items-center justify-between text-xs text-text-muted">
              <span>Peso da fonte</span>
              <span>
                {fontWeightLabel(prefs.fontWeight ?? 400)} ({prefs.fontWeight ?? 400})
              </span>
            </span>
            <input
              type="range"
              min={300}
              max={700}
              step={50}
              value={prefs.fontWeight ?? 400}
              onChange={(e) => void updateReaderPrefs({ fontWeight: Number(e.target.value) })}
              className="w-full accent-[var(--accent-solid)]"
            />
          </label>

          <div className="space-y-1.5">
            <span className="text-xs text-text-muted">Margens</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(['small', 'medium', 'large'] as ReaderMarginSize[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => void updateReaderPrefs({ marginSize: m })}
                  aria-pressed={prefs.marginSize === m}
                  className={`touch-target rounded-[var(--radius-sm)] text-xs font-medium ${
                    prefs.marginSize === m
                      ? 'bg-accent-solid text-on-accent'
                      : 'border border-border bg-bg-elevated hover:bg-bg-subtle'
                  }`}
                >
                  {m === 'small' ? 'P' : m === 'medium' ? 'M' : 'G'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {(['left', 'justify'] as const).map((align) => (
              <button
                key={align}
                type="button"
                onClick={() => void updateReaderPrefs({ textAlign: align })}
                aria-pressed={prefs.textAlign === align}
                className={`touch-target rounded-[var(--radius-sm)] text-xs font-medium ${
                  prefs.textAlign === align
                    ? 'bg-accent-solid text-on-accent'
                    : 'border border-border bg-bg-elevated hover:bg-bg-subtle'
                }`}
              >
                {align === 'left' ? 'Esquerda' : 'Justificado'}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* HQ / Mangá */}
      {isComic && (
        <section className="space-y-3 border-t border-border pt-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            HQ e Mangá
          </p>
          <div className="space-y-1 opacity-60">
            <span className="text-xs text-text-muted">Peso da fonte (indisponível)</span>
            <input
              type="range"
              min={300}
              max={700}
              step={50}
              value={400}
              disabled
              aria-disabled="true"
              className="w-full"
            />
            <p className="text-[11px] text-text-muted">
              Indisponível em PDF e HQs porque as páginas têm layout fixo ou são imagens.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onChangePerBookPrefs({ rtl: false })}
              aria-pressed={!perBookPrefs.rtl}
              className={`touch-target rounded-[var(--radius-sm)] text-xs font-medium ${
                !perBookPrefs.rtl
                  ? 'bg-accent-solid text-on-accent'
                  : 'border border-border bg-bg-elevated'
              }`}
            >
              Esq → Dir
            </button>
            <button
              type="button"
              onClick={() => onChangePerBookPrefs({ rtl: true })}
              aria-pressed={Boolean(perBookPrefs.rtl)}
              className={`touch-target rounded-[var(--radius-sm)] text-xs font-medium ${
                perBookPrefs.rtl
                  ? 'bg-accent-solid text-on-accent'
                  : 'border border-border bg-bg-elevated'
              }`}
            >
              Dir → Esq (Mangá)
            </button>
          </div>

          <label className="touch-target flex cursor-pointer items-center justify-between text-xs">
            <span>Página dupla</span>
            <input
              type="checkbox"
              checked={Boolean(perBookPrefs.doublePage)}
              onChange={(e) => onChangePerBookPrefs({ doublePage: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent-solid)]"
            />
          </label>

          <div
            role="radiogroup"
            aria-label="Ajuste de página"
            className="grid grid-cols-3 overflow-hidden rounded-[var(--radius-sm)] border border-border bg-bg"
          >
            {(['height', 'width', 'original'] as ComicFitMode[]).map((fit, idx) => {
              const selected = (perBookPrefs.fitMode ?? 'height') === fit;
              return (
                <button
                  key={fit}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onChangePerBookPrefs({ fitMode: fit })}
                  className={`touch-target text-xs font-medium transition-colors duration-150 ${
                    idx > 0 ? 'border-l border-border' : ''
                  } ${
                    selected
                      ? 'bg-accent-solid text-on-accent'
                      : 'text-text-muted hover:bg-bg-subtle hover:text-text'
                  }`}
                >
                  {fit === 'height' ? 'Tela' : fit === 'width' ? 'Largura' : 'Original'}
                </button>
              );
            })}
          </div>

          <label className="block space-y-1">
            <span className="text-xs text-text-muted">
              Zoom ({Math.round((perBookPrefs.zoom ?? 1) * 100)}%)
            </span>
            <input
              type="range"
              min={0.5}
              max={3}
              step={0.1}
              value={perBookPrefs.zoom ?? 1}
              onChange={(e) => onChangePerBookPrefs({ zoom: Number(e.target.value) })}
              className="w-full accent-[var(--accent-solid)]"
            />
          </label>
        </section>
      )}

      {/* PDF */}
      {isPdf && (
        <section className="space-y-3 border-t border-border pt-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">PDF</p>
          <div className="space-y-1 opacity-60">
            <span className="text-xs text-text-muted">Peso da fonte (indisponível)</span>
            <input
              type="range"
              min={300}
              max={700}
              step={50}
              value={400}
              disabled
              aria-disabled="true"
              className="w-full"
            />
            <p className="text-[11px] text-text-muted">
              Indisponível em PDF e HQs porque as páginas têm layout fixo ou são imagens.
            </p>
          </div>
          <div
            role="radiogroup"
            aria-label="Ajuste de página"
            className="grid grid-cols-3 overflow-hidden rounded-[var(--radius-sm)] border border-border bg-bg"
          >
            {(['height', 'width', 'original'] as ComicFitMode[]).map((fit, idx) => {
              const selected = (perBookPrefs.fitMode ?? 'height') === fit;
              return (
                <button
                  key={fit}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onChangePerBookPrefs({ fitMode: fit })}
                  className={`touch-target text-xs font-medium transition-colors duration-150 ${
                    idx > 0 ? 'border-l border-border' : ''
                  } ${
                    selected
                      ? 'bg-accent-solid text-on-accent'
                      : 'text-text-muted hover:bg-bg-subtle hover:text-text'
                  }`}
                >
                  {fit === 'height' ? 'Tela' : fit === 'width' ? 'Largura' : 'Original'}
                </button>
              );
            })}
          </div>
          <label className="block space-y-1">
            <span className="text-xs text-text-muted">
              Zoom ({Math.round((perBookPrefs.zoom ?? 1) * 100)}%)
            </span>
            <input
              type="range"
              min={0.5}
              max={3}
              step={0.1}
              value={perBookPrefs.zoom ?? 1}
              onChange={(e) => onChangePerBookPrefs({ zoom: Number(e.target.value) })}
              className="w-full accent-[var(--accent-solid)]"
            />
          </label>
        </section>
      )}
      {/* Conforto visual: brilho e temperatura de luz (todos os formatos) */}
      <section className="space-y-3 border-t border-border pt-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
          Conforto visual
        </p>

        <div className="space-y-2">
          <label className="touch-target flex cursor-pointer items-center justify-between gap-2 text-xs">
            <span>Usar brilho do sistema</span>
            <input
              type="checkbox"
              checked={prefs.useSystemBrightness ?? true}
              onChange={(e) => {
                const useSys = e.target.checked;
                if (useSys) {
                  void updateReaderPrefs({ useSystemBrightness: true });
                } else {
                  const base =
                    detectBookPlatform() === 'android'
                      ? (getAndroidSystemBrightness() ?? prefs.brightness ?? 0.5)
                      : (prefs.brightness ?? 1);
                  void updateReaderPrefs({ useSystemBrightness: false, brightness: base });
                }
              }}
              className="h-4 w-4 accent-[var(--accent-solid)]"
            />
          </label>

          {(() => {
            const isAndroid = detectBookPlatform() === 'android';
            const useSys = prefs.useSystemBrightness ?? true;
            const sysLevel = isAndroid ? (getAndroidSystemBrightness() ?? 0.5) : 1;
            const sliderValue = useSys ? sysLevel : (prefs.brightness ?? sysLevel);
            return (
              <>
                <div className="flex items-center justify-between text-xs text-text-muted">
                  <span>
                    Brilho ({useSys ? `Sistema · ${Math.round(sysLevel * 100)}%` : `${Math.round(sliderValue * 100)}%`})
                  </span>
                  {!useSys && (
                    <button
                      type="button"
                      onClick={() => void updateReaderPrefs({ useSystemBrightness: true })}
                      className="rounded-[4px] px-1.5 py-0.5 text-[11px] hover:bg-bg-subtle hover:text-text"
                    >
                      Sistema
                    </button>
                  )}
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.02}
                  value={sliderValue}
                  aria-label="Brilho da leitura"
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    const nextBrightness =
                      useSys && isAndroid ? clampBrightnessFromSystem(raw, sysLevel) : raw;
                    void updateReaderPrefs({
                      useSystemBrightness: false,
                      brightness: nextBrightness,
                    });
                  }}
                  className="w-full accent-[var(--accent-solid)]"
                />
                <p className="text-[11px] text-text-muted">
                  {isAndroid
                    ? 'Parte do brilho atual do aparelho (nunca clareia ao reduzir) e restaura automaticamente ao sair do leitor.'
                    : 'Aplica escurecimento sobre a área de leitura sem alterar o arquivo.'}
                </p>
              </>
            );
          })()}
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs text-text-muted">
            <span>Temperatura ({temperatureLabel(prefs.lightTemperature ?? 0)})</span>
            <button
              type="button"
              onClick={() => void updateReaderPrefs({ lightTemperature: 0 })}
              className="rounded-[4px] px-1.5 py-0.5 text-[11px] hover:bg-bg-subtle hover:text-text"
            >
              Neutra
            </button>
          </div>
          <input
            type="range"
            min={-100}
            max={100}
            step={5}
            value={prefs.lightTemperature ?? 0}
            aria-label="Temperatura de luz"
            onChange={(e) => void updateReaderPrefs({ lightTemperature: Number(e.target.value) })}
            className="w-full accent-[var(--accent-solid)]"
          />
          <div className="flex justify-between text-[10px] text-text-muted">
            <span>Fria</span>
            <span>Neutra</span>
            <span>Quente</span>
          </div>
        </div>
      </section>
        </div>
      )}
    </div>
  );

  if (isMobile) {
    return (
      <div
        role="dialog"
        aria-label="Aparência e configurações de leitura"
        className="fixed inset-0 z-40 flex items-end bg-black/40 backdrop-blur-[1px]"
        onClick={onClose}
      >
        <div
          className="max-h-[82vh] w-full overflow-y-auto rounded-t-[var(--radius-lg)] border-t border-border bg-bg p-5 pb-[calc(20px+var(--safe-bottom))] pl-[calc(20px+var(--safe-left))] pr-[calc(20px+var(--safe-right))] shadow-xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mx-auto mb-4 h-1 w-10 rounded-[var(--radius-pill)] bg-border" aria-hidden="true" />
          {content}
        </div>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-label="Aparência e configurações de leitura"
      className="fixed inset-0 z-40 flex justify-end bg-black/25"
      onClick={onClose}
    >
      <aside
        className="h-full w-80 max-w-[90vw] overflow-y-auto border-l border-border bg-bg p-5 pb-[calc(20px+var(--safe-bottom))] pr-[calc(20px+var(--safe-right))] pt-[calc(20px+var(--safe-top))] shadow-xl md:w-96"
        onClick={(e) => e.stopPropagation()}
      >
        {content}
      </aside>
    </div>
  );
}
