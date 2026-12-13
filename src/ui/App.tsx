import { lazy as reactLazy, Suspense, useEffect, useState, type ComponentType } from 'react';
import { GameProvider, useGame } from './store';
import { Toasts } from './common';
import { TitleScreen } from './screens/Title';
import { HomeScreen } from './screens/Home';

/** Lazy screen loader; if a chunk of an older build is gone after an update, reload once to get the new build. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lazy<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return reactLazy(() => load().then((m) => { sessionStorage.removeItem('be3d-chunk-reload'); return m; }).catch((err) => {
    if (!sessionStorage.getItem('be3d-chunk-reload')) {
      sessionStorage.setItem('be3d-chunk-reload', '1');
      window.dispatchEvent(new Event('pagehide'));
      setTimeout(() => location.reload(), 300);
      return new Promise<{ default: T }>(() => {});
    }
    throw err;
  }));
}

function UpdateBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const on = () => setShow(true);
    window.addEventListener('be3d-update', on);
    return () => window.removeEventListener('be3d-update', on);
  }, []);
  if (!show) return null;
  return (
    <div className="update-banner" role="status" data-testid="update-banner">
      <span>新しいバージョンが届きました</span>
      <button className="btn small gold" onClick={() => { window.dispatchEvent(new Event('pagehide')); setTimeout(() => location.reload(), 300); }}>更新して再起動</button>
      <button className="btn small ghost" onClick={() => setShow(false)}>あとで</button>
    </div>
  );
}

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
        <UpdateBanner />
      </div>
    </GameProvider>
  );
}
