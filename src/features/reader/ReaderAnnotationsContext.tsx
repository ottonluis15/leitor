import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { DrawingStroke, LayoutSnapshot } from '@/features/poc/anchorEngine';
import type { AnnotationItem } from '@/types/domain';
import type { DrawingTool } from '@/components/annotations/DrawingToolbar';
import type { StabilizerLevel } from '@/components/annotations/strokeSmoothing';

export interface DrawConfigSnapshot {
  active: boolean;
  tool: DrawingTool;
  color: string;
  widthScale: number;
  stabilizer: StabilizerLevel;
}

const EMPTY_LIST: AnnotationItem[] = [];

const DEFAULT_DRAW_CONFIG: DrawConfigSnapshot = {
  active: false,
  tool: 'pen',
  color: '#D99B26',
  widthScale: 1,
  stabilizer: 'smooth',
};

type Listener = () => void;

class ReaderAnnotationsStore {
  private byLocator = new Map<string, AnnotationItem[]>();
  private locatorListeners = new Map<string, Set<Listener>>();
  private drawConfig: DrawConfigSnapshot = DEFAULT_DRAW_CONFIG;
  private configListeners = new Set<Listener>();

  getForLocator(locatorKey: string): AnnotationItem[] {
    return this.byLocator.get(locatorKey) ?? EMPTY_LIST;
  }

  getDrawConfig(): DrawConfigSnapshot {
    return this.drawConfig;
  }

  subscribeLocator = (locatorKey: string, listener: Listener): (() => void) => {
    let set = this.locatorListeners.get(locatorKey);
    if (!set) {
      set = new Set();
      this.locatorListeners.set(locatorKey, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.locatorListeners.delete(locatorKey);
      }
    };
  };

  subscribeDrawConfig = (listener: Listener): (() => void) => {
    this.configListeners.add(listener);
    return () => {
      this.configListeners.delete(listener);
    };
  };

  syncAnnotations(all: AnnotationItem[]): void {
    const nextMap = new Map<string, AnnotationItem[]>();
    for (const ann of all) {
      const list = nextMap.get(ann.locatorValue);
      if (list) list.push(ann);
      else nextMap.set(ann.locatorValue, [ann]);
    }

    const touchedKeys = new Set<string>();
    for (const [key, nextList] of nextMap.entries()) {
      const prevList = this.byLocator.get(key);
      if (!areAnnotationListsEqual(prevList, nextList)) {
        this.byLocator.set(key, nextList);
        touchedKeys.add(key);
      }
    }
    for (const key of Array.from(this.byLocator.keys())) {
      if (!nextMap.has(key)) {
        this.byLocator.delete(key);
        touchedKeys.add(key);
      }
    }

    for (const key of touchedKeys) {
      const listeners = this.locatorListeners.get(key);
      if (listeners) {
        listeners.forEach((fn) => fn());
      }
    }
  }

  syncDrawConfig(next: DrawConfigSnapshot): void {
    const prev = this.drawConfig;
    if (
      prev.active === next.active &&
      prev.tool === next.tool &&
      prev.color === next.color &&
      prev.widthScale === next.widthScale &&
      prev.stabilizer === next.stabilizer
    ) {
      return;
    }
    this.drawConfig = next;
    this.configListeners.forEach((fn) => fn());
  }
}

function areAnnotationListsEqual(
  prev: AnnotationItem[] | undefined,
  next: AnnotationItem[],
): boolean {
  if (!prev) return false;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i]!;
    const b = next[i]!;
    if (
      a.id !== b.id ||
      a.updatedAt !== b.updatedAt ||
      a.color !== b.color ||
      a.noteText !== b.noteText ||
      a.drawingJson !== b.drawingJson ||
      a.rectsJson !== b.rectsJson
    ) {
      return false;
    }
  }
  return true;
}

interface ReaderAnnotationsContextValue {
  store: ReaderAnnotationsStore;
  commitPageStrokes: (
    locatorKey: string,
    nextStrokes: DrawingStroke[],
    snapshot: LayoutSnapshot,
  ) => void;
  onAnnotationClick: (ann: AnnotationItem) => void;
}

const ReaderAnnotationsContext = createContext<ReaderAnnotationsContextValue | null>(null);

interface ReaderAnnotationsProviderProps {
  annotations: AnnotationItem[];
  drawConfig: DrawConfigSnapshot;
  onCommitPageStrokes: (
    locatorKey: string,
    nextStrokes: DrawingStroke[],
    snapshot: LayoutSnapshot,
  ) => void;
  onAnnotationClick: (ann: AnnotationItem) => void;
  children: ReactNode;
}

export function ReaderAnnotationsProvider({
  annotations,
  drawConfig,
  onCommitPageStrokes,
  onAnnotationClick,
  children,
}: ReaderAnnotationsProviderProps) {
  const [store] = useState(() => new ReaderAnnotationsStore());
  const callbacksRef = useRef({ onCommitPageStrokes, onAnnotationClick });

  useEffect(() => {
    callbacksRef.current = { onCommitPageStrokes, onAnnotationClick };
  });

  useEffect(() => {
    store.syncAnnotations(annotations);
  }, [store, annotations]);

  useEffect(() => {
    store.syncDrawConfig(drawConfig);
  }, [store, drawConfig]);

  const value = useMemo<ReaderAnnotationsContextValue>(
    () => ({
      store,
      commitPageStrokes: (locatorKey, nextStrokes, snapshot) => {
        callbacksRef.current.onCommitPageStrokes(locatorKey, nextStrokes, snapshot);
      },
      onAnnotationClick: (ann) => {
        callbacksRef.current.onAnnotationClick(ann);
      },
    }),
    [store],
  );

  return (
    <ReaderAnnotationsContext.Provider value={value}>
      {children}
    </ReaderAnnotationsContext.Provider>
  );
}

export function usePageAnnotations(locatorKey: string): AnnotationItem[] {
  const ctx = useContext(ReaderAnnotationsContext);
  return useSyncExternalStore(
    (listener) => (ctx ? ctx.store.subscribeLocator(locatorKey, listener) : () => {}),
    () => (ctx ? ctx.store.getForLocator(locatorKey) : EMPTY_LIST),
    () => EMPTY_LIST,
  );
}

export function useDrawConfig(): DrawConfigSnapshot {
  const ctx = useContext(ReaderAnnotationsContext);
  return useSyncExternalStore(
    (listener) => (ctx ? ctx.store.subscribeDrawConfig(listener) : () => {}),
    () => (ctx ? ctx.store.getDrawConfig() : DEFAULT_DRAW_CONFIG),
    () => DEFAULT_DRAW_CONFIG,
  );
}

export function useReaderAnnotationsActions() {
  const ctx = useContext(ReaderAnnotationsContext);
  return {
    commitPageStrokes: ctx?.commitPageStrokes,
    onAnnotationClick: ctx?.onAnnotationClick,
  };
}
