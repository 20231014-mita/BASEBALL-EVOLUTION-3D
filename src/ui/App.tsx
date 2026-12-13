import { lazy, Suspense, useEffect, useState } from 'react';
import { GameProvider, useGame } from './store';
import { Toasts } from './common';
import { TitleScreen } from './screens/Title';
import { HomeScreen } from './screens/Home';

const ExhibitionScreen = lazy(() => import('./screens/Exhibition').then((m) => ({ default: m.ExhibitionScreen })));
const SeasonScreen = lazy(() => import('./screens/Season').then((m) => ({ default: m.SeasonScreen })));
const TeamScreen = lazy(() => import('./screens/Team').then((m) => ({ default: m.TeamScreen })));
const TrainingScreen = lazy(() => import('./screens/Training').then((m) => ({ default: m.TrainingScreen })));
const CareerScreen = lazy(() => import('./screens/Career').then((m) => ({ default: m.CareerScreen })));
const DerbyScreen = lazy(() => import('./screens/Derby').then((m) => ({ default: m.DerbyScreen })));
const PracticeScreen = lazy(() => import('./screens/Practice').then((m) => ({ default: m.PracticeScreen })));
const RecordsScreen = lazy(() => import('./screens/Records').then((m) => ({ default: m.RecordsScreen })));
const SettingsScreen = lazy(() => import('./screens/Settings').then((m) => ({ default: m.SettingsScreen })));

export type Route = 'home' | 'exhibition' | 'season' | 'manager' | 'team' | 'training' | 'career' | 'derby' | 'practice' | 'records' | 'settings';

function Router() {
  const { data } = useGame();
  const [route, setRoute] = useState<Route>('home');
  useEffect(() => {
    const onPop = () => setRoute('home');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  if (!data) return <TitleScreen />;
  const go = (r: Route) => {
    if (r !== 'home') history.pushState({ r }, '');
    setRoute(r);
  };
  const back = () => setRoute('home');
  const loading = <div className="loading"><div className="spinner" /><div className="muted">読み込み中…</div></div>;
  return (
    <Suspense fallback={loading}>
      {route === 'home' && <HomeScreen go={go} />}
      {route === 'exhibition' && <ExhibitionScreen onBack={back} />}
      {route === 'season' && <SeasonScreen onBack={back} manager={false} />}
      {route === 'manager' && <SeasonScreen onBack={back} manager />}
      {route === 'team' && <TeamScreen onBack={back} />}
      {route === 'training' && <TrainingScreen onBack={back} />}
      {route === 'career' && <CareerScreen onBack={back} />}
      {route === 'derby' && <DerbyScreen onBack={back} />}
      {route === 'practice' && <PracticeScreen onBack={back} />}
      {route === 'records' && <RecordsScreen onBack={back} />}
      {route === 'settings' && <SettingsScreen onBack={back} />}
    </Suspense>
  );
}

export function App() {
  return (
    <GameProvider>
      <div className="app">
        <Router />
        <Toasts />
      </div>
    </GameProvider>
  );
}
