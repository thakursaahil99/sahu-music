'use client';

/**
 * DJ controllers over USB (Web MIDI, in Chrome and Edge). Any controller works: the DJ "learns"
 * each control (press LEARN next to an action, then touch the button or knob on the controller).
 * The mapping is kept in this browser.
 */

export interface MidiEvent {
  /** which control: "n0.36" = note 36 on channel 1, "c0.7" = controller 7, "p0" = pitch bend */
  id: string;
  /** 0…1 */
  value: number;
  /** a button pressed (note on, or a controller turned past half way) */
  on: boolean;
}

const STORE = 'sahu-dj-midi';

export function canUseMidi(): boolean {
  return typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;
}

let access: MIDIAccess | null = null;

/** Ask for the controllers (the browser asks the DJ first). Returns their names. */
export async function connectMidi(onEvent: (e: MidiEvent) => void): Promise<string[]> {
  access ??= await navigator.requestMIDIAccess();
  const bind = () => {
    access!.inputs.forEach((input) => {
      input.onmidimessage = (m: MIDIMessageEvent) => {
        const d = m.data;
        if (!d || d.length < 2) return;
        const kind = d[0] & 0xf0;
        const ch = d[0] & 0x0f;
        if (kind === 0x90 || kind === 0x80) {
          const vel = kind === 0x90 ? (d[2] ?? 0) : 0;
          onEvent({ id: `n${ch}.${d[1]}`, value: vel / 127, on: vel > 0 });
        } else if (kind === 0xb0) {
          const v = (d[2] ?? 0) / 127;
          onEvent({ id: `c${ch}.${d[1]}`, value: v, on: v > 0.5 });
        } else if (kind === 0xe0) {
          const v = (((d[2] ?? 0) << 7) | d[1]) / 16383;
          onEvent({ id: `p${ch}`, value: v, on: v > 0.5 });
        }
      };
    });
  };
  bind();
  access.onstatechange = bind;
  return [...access.inputs.values()].map((i) => i.name || 'MIDI controller');
}

export function loadMapping(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORE) || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}
export function saveMapping(m: Record<string, string>): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(m));
  } catch {
    /* private mode: the mapping lasts until the page closes */
  }
}

/** A readable name for a control id. */
export function controlName(id: string): string {
  const m = /^([ncp])(\d+)(?:\.(\d+))?$/.exec(id);
  if (!m) return id;
  const ch = Number(m[2]) + 1;
  return m[1] === 'n' ? `Note ${m[3]} · ch ${ch}` : m[1] === 'c' ? `Knob ${m[3]} · ch ${ch}` : `Pitch bend · ch ${ch}`;
}
