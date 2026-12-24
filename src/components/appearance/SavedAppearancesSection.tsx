import { useState } from 'react';
import { BookmarkCheck, Check, Pencil, Trash2, X } from 'lucide-react';
import { formatMessage, getDictionary } from '@/i18n';
import { useAppStore } from '@/state/useAppStore';
import { computeContrastRatio } from '@/styles/themes';

interface SavedAppearancesSectionProps {
  compact?: boolean;
}

export function SavedAppearancesSection({ compact = false }: SavedAppearancesSectionProps) {
  const dict = getDictionary('pt-BR');
  const {
    settings,
    updateSettings,
    saveAppearancePreset,
    applyAppearancePreset,
    renameAppearancePreset,
    deleteAppearancePreset,
    showToast,
  } = useAppStore();

  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const presets = settings.savedAppearances ?? [];
  const customRatio = computeContrastRatio(settings.customTheme.text, settings.customTheme.bg);

  const handleSavePreset = () => {
    setError(null);
    try {
      saveAppearancePreset(newName);
      setNewName('');
      showToast({ message: 'Aparência salva!' });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRename = (id: string) => {
    setError(null);
    try {
      renameAppearancePreset(id, editingName);
      setEditingId(null);
      showToast({ message: 'Aparência renomeada.' });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-3">
      {settings.themeId === 'custom' && (
        <div
          className={`flex flex-wrap items-center gap-3 rounded-[var(--radius-md)] border border-border bg-bg ${
            compact ? 'p-3 text-xs' : 'p-4 text-sm'
          }`}
        >
          <label className="flex items-center gap-2">
            {dict.themes.bgColor}
            <input
              type="color"
              value={settings.customTheme.bg}
              onChange={(e) =>
                void updateSettings({
                  customTheme: { ...settings.customTheme, bg: e.target.value },
                })
              }
            />
          </label>
          <label className="flex items-center gap-2">
            {dict.themes.textColor}
            <input
              type="color"
              value={settings.customTheme.text}
              onChange={(e) =>
                void updateSettings({
                  customTheme: { ...settings.customTheme, text: e.target.value },
                })
              }
            />
          </label>
          <label className="flex items-center gap-2">
            {dict.themes.accentColor}
            <input
              type="color"
              value={settings.customTheme.accent}
              onChange={(e) =>
                void updateSettings({
                  customTheme: { ...settings.customTheme, accent: e.target.value },
                })
              }
            />
          </label>
          <span
            className={
              customRatio >= 4.5 ? 'font-medium text-success' : 'font-medium text-danger'
            }
          >
            {formatMessage(
              customRatio >= 4.5 ? dict.themes.wcagPass : dict.themes.wcagFail,
              { ratio: customRatio.toFixed(2) },
            )}
          </span>
        </div>
      )}

      <div className="space-y-2 rounded-[var(--radius-md)] border border-border bg-bg p-3">
        <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-text-muted">
          <BookmarkCheck className="h-3.5 w-3.5" aria-hidden="true" />
          Aparências salvas
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSavePreset();
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => {
              setNewName(e.target.value);
              if (error) setError(null);
            }}
            placeholder={compact ? 'Nome da aparência' : 'Nomear aparência atual (ex.: Noite Sépia)'}
            aria-label="Nome da aparência personalizada"
            className="h-10 min-w-0 flex-1 rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-2.5 text-xs text-text placeholder:text-text-muted"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            className="touch-target shrink-0 rounded-[var(--radius-sm)] bg-accent-solid px-3 text-xs font-semibold text-on-accent hover:opacity-90 disabled:opacity-45"
          >
            Salvar
          </button>
        </form>

        {error && (
          <p role="alert" className="text-xs font-medium text-danger">
            {error}
          </p>
        )}

        {presets.length === 0 ? (
          <p className="text-xs text-text-muted">
            Salve combinações de cores, fonte, tamanho e espaçamento para reaplicar quando quiser.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {presets.map((preset) => {
              const isActive = settings.activeAppearanceId === preset.id;
              const isEditing = editingId === preset.id;
              return (
                <li
                  key={preset.id}
                  className={`flex items-center gap-2 rounded-[var(--radius-sm)] border px-2.5 py-1.5 ${
                    isActive ? 'border-accent bg-bg-subtle' : 'border-border bg-bg-elevated'
                  }`}
                >
                  {isEditing ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleRename(preset.id);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-1.5"
                    >
                      <input
                        type="text"
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        aria-label="Novo nome da aparência"
                        className="h-8 min-w-0 flex-1 rounded border border-border bg-bg px-2 text-xs text-text"
                        autoFocus
                      />
                      <button
                        type="submit"
                        aria-label="Confirmar nome"
                        className="touch-target inline-flex items-center justify-center rounded bg-accent-solid px-2 text-on-accent"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        aria-label="Cancelar edição"
                        className="touch-target inline-flex items-center justify-center rounded px-1.5 text-text-muted hover:bg-bg-subtle"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          applyAppearancePreset(preset.id);
                          showToast({ message: `Aparência "${preset.name}" aplicada.` });
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs"
                      >
                        <span
                          className="h-4 w-4 shrink-0 rounded-full border border-border"
                          style={{
                            background:
                              preset.themeId === 'custom'
                                ? `linear-gradient(135deg, ${preset.customTheme.bg} 50%, ${preset.customTheme.accent} 50%)`
                                : preset.themeId === 'light'
                                  ? '#FFFFFF'
                                  : preset.themeId === 'cream'
                                    ? '#F6EFDF'
                                    : preset.themeId === 'dark'
                                      ? '#1E1F22'
                                      : '#000000',
                          }}
                          aria-hidden="true"
                        />
                        <span className="truncate font-medium text-text">{preset.name}</span>
                        {!compact && (
                          <span className="hidden text-[11px] text-text-muted sm:inline">
                            {preset.readerPrefs.fontFamily} · {preset.readerPrefs.fontSizePx}px
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(preset.id);
                          setEditingName(preset.name);
                        }}
                        aria-label={`Renomear ${preset.name}`}
                        className="touch-target inline-flex items-center justify-center rounded text-text-muted hover:bg-bg-subtle hover:text-text"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          deleteAppearancePreset(preset.id);
                          showToast({ message: `Aparência "${preset.name}" removida.` });
                        }}
                        aria-label={`Excluir ${preset.name}`}
                        className="touch-target inline-flex items-center justify-center rounded text-text-muted hover:bg-bg-subtle hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
