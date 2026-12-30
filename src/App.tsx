import { Suspense, lazy } from 'react';
import { AppProvider, useAppStore } from '@/state/useAppStore';
import { AppShell } from '@/components/layout/AppShell';
import { PerfMonitorOverlay } from '@/components/common/PerfMonitorOverlay';

const OnboardingScreen = lazy(() =>
  import('@/features/onboarding/OnboardingScreen').then((m) => ({ default: m.OnboardingScreen })),
);
const HomeScreen = lazy(() =>
  import('@/features/home/HomeScreen').then((m) => ({ default: m.HomeScreen })),
);
const LibraryScreen = lazy(() =>
  import('@/features/library/LibraryScreen').then((m) => ({ default: m.LibraryScreen })),
);
const CollectionsScreen = lazy(() =>
  import('@/features/collections/CollectionsScreen').then((m) => ({ default: m.CollectionsScreen })),
);
const TablesScreen = lazy(() =>
  import('@/features/tables/TablesScreen').then((m) => ({ default: m.TablesScreen })),
);
const BookDetailsScreen = lazy(() =>
  import('@/features/details/BookDetailsScreen').then((m) => ({ default: m.BookDetailsScreen })),
);
const ReaderScreen = lazy(() =>
  import('@/features/reader/ReaderScreen').then((m) => ({ default: m.ReaderScreen })),
);
const AnnotationsScreen = lazy(() =>
  import('@/features/annotations/AnnotationsScreen').then((m) => ({ default: m.AnnotationsScreen })),
);
const ImportScreen = lazy(() =>
  import('@/features/import/ImportScreen').then((m) => ({ default: m.ImportScreen })),
);
const SettingsScreen = lazy(() =>
  import('@/features/settings/SettingsScreen').then((m) => ({ default: m.SettingsScreen })),
);
const PocWorkbench = lazy(() =>
  import('@/features/poc/PocWorkbench').then((m) => ({ default: m.PocWorkbench })),
);

function RouteFallback() {
  return (
    <div className="flex h-full items-center justify-center bg-bg text-sm text-text-muted">
      Carregando...
    </div>
  );
}

function AppRoutes() {
  const { route, settingsLoaded } = useAppStore();

  if (!settingsLoaded) {
    return (
      <div className="flex h-full items-center justify-center bg-bg text-sm text-text-muted">
        Carregando biblioteca...
      </div>
    );
  }

  if (route === 'onboarding') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <OnboardingScreen />
      </Suspense>
    );
  }

  if (route === 'reader') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <ReaderScreen />
      </Suspense>
    );
  }

  return (
    <AppShell>
      <Suspense fallback={<RouteFallback />}>
        {route === 'home' && <HomeScreen />}
        {route === 'library' && <LibraryScreen />}
        {route === 'favorites' && <LibraryScreen onlyFavorites />}
        {route === 'collections' && <CollectionsScreen />}
        {route === 'tables' && <TablesScreen />}
        {route === 'details' && <BookDetailsScreen />}
        {route === 'annotations' && <AnnotationsScreen />}
        {route === 'import' && <ImportScreen />}
        {route === 'settings' && <SettingsScreen />}
        {route === 'poc' && <PocWorkbench />}
      </Suspense>
    </AppShell>
  );
}

export function App() {
  return (
    <AppProvider>
      <AppRoutes />
      <PerfMonitorOverlay />
    </AppProvider>
  );
}
