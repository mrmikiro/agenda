import { useEffect, useState } from 'react';
import { useAgenda } from './useAgenda';
import type { AgendaEvent } from './types';

function formatTime(iso: string, timezone: string): string {
  return new Date(iso).toLocaleTimeString('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  });
}

function formatDate(iso: string, timezone: string): string {
  return new Date(iso).toLocaleDateString('es-MX', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: timezone,
  });
}

function EventList(props: {
  title: string;
  events: AgendaEvent[];
  selectedId: string | null;
  showDate?: boolean;
  onSelect: (event: AgendaEvent) => void;
}) {
  return (
    <section className="panel">
      <h2>{props.title}</h2>
      {props.events.length === 0 ? (
        <p className="empty">Nada agendado 🎉</p>
      ) : (
        <ul>
          {props.events.map((event) => (
            <li
              key={event.id}
              className={event.id === props.selectedId ? 'selected' : ''}
              onClick={() => props.onSelect(event)}
            >
              <span className="time">
                {props.showDate ? `${formatDate(event.start, event.timezone)} · ` : ''}
                {formatTime(event.start, event.timezone)}
              </span>
              <span className="title">{event.title}</span>
              {event.location && <span className="location">📍 {event.location}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function EventDetail(props: { event: AgendaEvent | null }) {
  const { event } = props;
  if (!event) {
    return (
      <section className="panel detail">
        <h2>Detalle</h2>
        <p className="empty">Selecciona un evento para ver el detalle.</p>
      </section>
    );
  }
  return (
    <section className="panel detail">
      <h2>Detalle</h2>
      <h3>{event.title}</h3>
      <dl>
        <dt>Inicio</dt>
        <dd>
          {formatDate(event.start, event.timezone)} · {formatTime(event.start, event.timezone)}
        </dd>
        {event.end && (
          <>
            <dt>Fin</dt>
            <dd>
              {formatDate(event.end, event.timezone)} · {formatTime(event.end, event.timezone)}
            </dd>
          </>
        )}
        {event.location && (
          <>
            <dt>Lugar</dt>
            <dd>{event.location}</dd>
          </>
        )}
        {event.reminderMinutesBefore != null && (
          <>
            <dt>Recordatorio</dt>
            <dd>{event.reminderMinutesBefore} minutos antes</dd>
          </>
        )}
        {event.notes && (
          <>
            <dt>Notas</dt>
            <dd>{event.notes}</dd>
          </>
        )}
        <dt>Origen</dt>
        <dd>{event.source === 'whatsapp' ? 'WhatsApp' : 'Web'}</dd>
      </dl>
    </section>
  );
}

export default function App() {
  const [userId, setUserId] = useState(() => localStorage.getItem('agenda.userId') ?? '');
  const [draftUserId, setDraftUserId] = useState(userId);
  const [selected, setSelected] = useState<AgendaEvent | null>(null);
  const { today, upcoming, loading, error } = useAgenda(userId);

  useEffect(() => {
    localStorage.setItem('agenda.userId', userId);
  }, [userId]);

  return (
    <div className="app">
      <header>
        <h1>🗓 Mi Agenda</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setUserId(draftUserId.trim());
          }}
        >
          <input
            value={draftUserId}
            onChange={(e) => setDraftUserId(e.target.value)}
            placeholder="Tu número de WhatsApp (ej. 5215512345678)"
          />
          <button type="submit">Ver agenda</button>
        </form>
      </header>

      {!userId && <p className="hint">Escribe tu número de WhatsApp para ver tu agenda.</p>}
      {error && <p className="error">{error}</p>}
      {loading && userId && <p className="hint">Cargando…</p>}

      {userId && !loading && (
        <main>
          <EventList title="Hoy" events={today} selectedId={selected?.id ?? null} onSelect={setSelected} />
          <EventList
            title="Próximos"
            events={upcoming}
            selectedId={selected?.id ?? null}
            showDate
            onSelect={setSelected}
          />
          <EventDetail event={selected} />
        </main>
      )}
    </div>
  );
}
