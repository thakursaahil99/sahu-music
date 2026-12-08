'use client';

import { useEffect, useRef, useState } from 'react';
import { useMounted } from '@/lib/hooks';
import { canUseMidi, connectMidi, controlName, loadMapping, saveMapping, type MidiEvent } from '@/lib/dj-midi';

export interface MidiAction {
  id: string;
  label: string;
  group: string;
  /** button: fires when pressed; knob: follows the control 0…1 */
  kind: 'button' | 'knob';
  run: (value: number) => void;
}

/** Plug in a DJ controller and teach the page what each button and knob does. */
export function DjMidi({ actions, onNotice }: { actions: MidiAction[]; onNotice: (m: string) => void }) {
  const [devices, setDevices] = useState<string[] | null>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const [learning, setLearning] = useState<string | null>(null);
  const [lastSeen, setLastSeen] = useState<string | null>(null);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const mapRef = useRef(map);
  mapRef.current = map;
  const learnRef = useRef(learning);
  learnRef.current = learning;
  const wasOn = useRef<Record<string, boolean>>({});
  const mounted = useMounted();

  useEffect(() => setMap(loadMapping()), []);

  const onEvent = (e: MidiEvent) => {
    const learn = learnRef.current;
    if (learn) {
      // a note-off or a knob going back to 0 right after the press is not a new control
      if (e.id.startsWith('n') && !e.on) return;
      const next = { ...mapRef.current };
      for (const k of Object.keys(next)) if (next[k] === e.id) delete next[k];
      next[learn] = e.id;
      saveMapping(next);
      setMap(next);
      setLearning(null);
      wasOn.current[e.id] = e.on;
      return;
    }
    setLastSeen(e.id);
    for (const [actionId, controlId] of Object.entries(mapRef.current)) {
      if (controlId !== e.id) continue;
      const a = actionsRef.current.find((x) => x.id === actionId);
      if (!a) continue;
      if (a.kind === 'knob') a.run(e.value);
      else if (e.on && !wasOn.current[e.id]) a.run(1);
    }
    wasOn.current[e.id] = e.on;
  };
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const connect = async () => {
    try {
      const names = await connectMidi((e) => onEventRef.current(e));
      setDevices(names);
      if (!names.length) onNotice('MIDI: no controller found. Plug it in by USB; it shows up by itself.');
    } catch {
      onNotice('MIDI: the browser did not allow access to controllers (works in Chrome and Edge).');
    }
  };

  const groups = [...new Set(actions.map((a) => a.group))];
  return (
    <details className="mt-4 rounded-2xl bg-white/[0.03] px-4 py-3 ring-1 ring-white/10">
      <summary className="cursor-pointer text-sm font-bold text-white/70">DJ controller (MIDI)</summary>
      {!mounted ? null : !canUseMidi() ? (
        <p className="mt-2 text-xs text-white/50">This browser cannot talk to DJ controllers. Use Chrome or Edge on a computer.</p>
      ) : (
        <div className="mt-3">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void connect()} className="btn-pulse !px-4 !py-2 text-sm">
              {devices ? 'Reconnect' : 'Connect controller'}
            </button>
            {devices && <span className="text-xs text-white/60">{devices.length ? devices.join(', ') : 'No controller found'}</span>}
            {lastSeen && <span className="font-mono text-[10px] text-white/40">last: {controlName(lastSeen)}</span>}
            {Object.keys(map).length > 0 && (
              <button
                type="button"
                onClick={() => {
                  saveMapping({});
                  setMap({});
                }}
                className="ml-auto text-[11px] font-bold text-white/50 underline"
              >
                Clear all
              </button>
            )}
          </div>
          <p className="mt-2 text-[11px] text-white/45">Press LEARN next to an action, then press the button or turn the knob on your controller. Mappings are saved in this browser.</p>
          {learning && <p className="mt-2 rounded-lg bg-pulse/15 px-3 py-2 text-xs font-bold text-white ring-1 ring-pulse/40">Now touch the control for “{actions.find((a) => a.id === learning)?.label}”… (or press LEARN again to cancel)</p>}
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {groups.map((g) => (
              <div key={g}>
                <h3 className="mb-1 text-[10px] font-bold uppercase tracking-widest text-white/45">{g}</h3>
                <ul className="space-y-1">
                  {actions
                    .filter((a) => a.group === g)
                    .map((a) => (
                      <li key={a.id} className="flex items-center gap-2 text-xs">
                        <span className="min-w-0 flex-1 truncate text-white/75">{a.label}</span>
                        <span className="truncate font-mono text-[10px] text-white/40">{map[a.id] ? controlName(map[a.id]) : ''}</span>
                        <button
                          type="button"
                          disabled={!devices}
                          onClick={() => setLearning(learning === a.id ? null : a.id)}
                          className={`rounded-md px-1.5 py-0.5 text-[9px] font-extrabold disabled:opacity-30 ${learning === a.id ? 'bg-pulse text-white' : 'bg-white/10 text-white/70'}`}
                        >
                          LEARN
                        </button>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}
    </details>
  );
}
