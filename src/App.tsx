import { AppProvider, useAppStore } from '@/state/useAppStore';
import { AppShell } from '@/components/layout/AppShell';
import { OnboardingScreen } from '@/features/onboarding/OnboardingScreen';
import { HomeScreen } from '@/features/home/HomeScreen';
import { LibraryScreen } from '@/features/library/LibraryScreen';
import { CollectionsScreen } from '@/features/collections/CollectionsScreen';
import { BookDetailsScreen } from '@/features/details/BookDetailsScreen';
import { ReaderScreen } from '@/features/reader/ReaderScreen';
import { AnnotationsScreen } from '@/features/annotations/AnnotationsScreen';
import { ImportScreen } from '@/features/import/ImportScreen';
import { SettingsScreen } from '@/features/settings/SettingsScreen';
import { PocWorkbench } from '@/features/poc/PocWorkbench';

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
    return <OnboardingScreen />;
  }

  if (route === 'reader') {
    return <ReaderScreen />;
  }

  return (
    <AppShell>
      {route === 'home' && <HomeScreen />}
      {route === 'library' && <LibraryScreen />}
      {route === 'favorites' && <LibraryScreen onlyFavorites />}
      {route === 'collections' && <CollectionsScreen />}
      {route === 'details' && <BookDetailsScreen />}
      {route === 'annotations' && <AnnotationsScreen />}
      {route === 'import' && <ImportScreen />}
      {route === 'settings' && <SettingsScreen />}
      {route === 'poc' && <PocWorkbench />}
    </AppShell>
  );
}

export function App() {
  return (
    <AppProvider>
      <AppRoutes />
    </AppProvider>
  );
}
