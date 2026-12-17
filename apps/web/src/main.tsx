import { render } from 'preact';
import { useState } from 'preact/hooks';
import { Home, Top } from './Home';
import { RoomScreen } from './RoomScreen';
import { Daily } from './Daily';
import { init, parseStart } from './tg';
import './styles.css';
import { unlockAudio } from './sound';

type Route =
  | { name: 'home'; ref?: string }
  | { name: 'top' }
  | { name: 'daily'; ref?: string }
  | { name: 'room'; room: string; ref?: string; quick?: boolean; practice?: boolean };

function App() {
  const [route, setRoute] = useState<Route>(() => {
    const s = parseStart();
    return s.room ? { name: 'room', room: s.room, ref: s.ref } : s.daily ? { name: 'daily', ref: s.ref } : { name: 'home', ref: s.ref };
  });
  const home = () => setRoute({ name: 'home' });

  if (route.name === 'top') return <Top onBack={home} />;
  if (route.name === 'daily') return <Daily refId={route.ref} onBack={home} />;
  if (route.name === 'room')
    return (
      <RoomScreen
        key={route.room}
        room={route.room}
        refId={route.ref}
        quick={route.quick}
        practice={route.practice}
        onHome={home}
        onNewRoom={(room) => setRoute({ name: 'room', room })}
      />
    );
  return <Home refId={route.ref} open={(room, opts) => setRoute({ name: 'room', room, ...opts })} onTop={() => setRoute({ name: 'top' })} onDaily={() => setRoute({ name: 'daily' })} />;
}

init();
unlockAudio();
render(<App />, document.getElementById('app')!);
