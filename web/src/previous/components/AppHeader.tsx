import type { ClockView } from '../../../../src/contract.ts';
import { clockTime, dateLabel } from '../../lib/format.ts';
import { speedLabel } from '../lib/labels.ts';
import { nextTheme, type Theme, type View } from '../lib/preferences.ts';
import { Icon, type IconName } from './Icon.tsx';

const THEME_ICON: Readonly<Record<Theme, IconName>> = {
  sistema: 'system',
  claro: 'sun',
  oscuro: 'moon',
};

interface AppHeaderProps {
  /** Null antes de abrir un turno. */
  clock: ClockView | null;
  connected: boolean;
  theme: Theme;
  view: View;
  onTheme: (theme: Theme) => void;
  onView: (view: View) => void;
}

export function AppHeader({ clock, connected, theme, view, onTheme, onView }: AppHeaderProps) {
  return (
    <header className="header">
      <div className="header-title">
        <h1>Urgencia</h1>
        <p>Prototipo con datos ficticios</p>
      </div>
      {clock && (
        <div className="header-clock">
          <time dateTime={clock.hora}>
            <span className="visually-hidden">Hora del turno: </span>
            {clockTime(clock.hora)}
          </time>
          <div>
            <p>{dateLabel(clock.hora)}</p>
            <p className="header-state">
              <Icon name={clock.estado === 'en_marcha' ? 'play' : 'pause'} />
              {clock.estado === 'en_marcha' ? speedLabel(clock.velocidad) : 'Reloj en pausa'}
            </p>
          </div>
        </div>
      )}
      <div className="header-controls">
        {clock && (
          <p className="connection" role="status" data-connected={connected}>
            <Icon name={connected ? 'online' : 'offline'} />
            <span className="connection-text">{connected ? 'En línea' : 'Sin conexión'}</span>
          </p>
        )}
        <button
          type="button"
          className="header-button"
          onClick={() => onTheme(nextTheme(theme))}
          title={`Cambiar a tema ${nextTheme(theme)}`}
        >
          <Icon name={THEME_ICON[theme]} />
          <span className="header-button-text">Tema: {theme}</span>
        </button>
        {clock && (
          <button
            type="button"
            className="header-button"
            aria-pressed={view === 'sala'}
            onClick={() => onView(view === 'sala' ? 'normal' : 'sala')}
          >
            <Icon name="screen" />
            <span className="header-button-text">Vista de sala</span>
          </button>
        )}
      </div>
    </header>
  );
}
