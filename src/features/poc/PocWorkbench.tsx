import { useState } from 'react';
import { ArrowLeft, FolderOpen, Layers, ShieldCheck, Sparkles } from 'lucide-react';
import { getDictionary } from '@/i18n';
import { useAppStore } from '@/state/useAppStore';
import { FoldersPoc } from './FoldersPoc';
import { EpubSecurityPoc } from './EpubSecurityPoc';
import { AnchorAndTurnPoc } from './AnchorAndTurnPoc';
import { PdfStreamPoc } from './PdfStreamPoc';
import { ComicStreamPoc } from './ComicStreamPoc';
import { CurvedPageTurnPrototype } from './CurvedPageTurnPrototype';

type PocTab = 'folders' | 'epub' | 'anchor' | 'pageturn' | 'media';

export function PocWorkbench() {
  const dict = getDictionary('pt-BR');
  const { navigate } = useAppStore();
  const [activeTab, setActiveTab] = useState<PocTab>('folders');

  const tabs: Array<{ id: PocTab; label: string; icon: typeof FolderOpen }> = [
    { id: 'folders', label: dict.tabs.folders, icon: FolderOpen },
    { id: 'epub', label: dict.tabs.epub, icon: ShieldCheck },
    { id: 'anchor', label: dict.tabs.anchor, icon: Sparkles },
    { id: 'pageturn', label: 'Folha Curva', icon: Sparkles },
    { id: 'media', label: dict.tabs.media, icon: Layers },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate('settings')}
          aria-label="Voltar para Ajustes"
          className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg-elevated hover:bg-bg-subtle"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <div>
          <h1 className="text-xl font-semibold">Diagnóstico das PoCs (Fase 0)</h1>
          <p className="text-xs text-text-muted">Ferramentas de validação técnica de segurança e streaming.</p>
        </div>
      </div>

      <nav aria-label="Provas de conceito" className="flex flex-wrap gap-2">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            aria-current={activeTab === id ? 'page' : undefined}
            className={`touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === id
                ? 'bg-bg-subtle text-accent-text ring-1 ring-inset ring-border'
                : 'border border-border bg-bg-elevated hover:bg-bg-subtle'
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>

      {activeTab === 'folders' && <FoldersPoc />}
      {activeTab === 'epub' && <EpubSecurityPoc />}
      {activeTab === 'anchor' && <AnchorAndTurnPoc />}
      {activeTab === 'pageturn' && <CurvedPageTurnPrototype />}
      {activeTab === 'media' && (
        <div className="space-y-6">
          <PdfStreamPoc />
          <ComicStreamPoc />
        </div>
      )}
    </div>
  );
}
