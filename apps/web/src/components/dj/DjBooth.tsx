'use client';

import { useEffect, useRef, useState } from 'react';
import { formatDuration } from '@sahu/shared';
import { useMounted } from '@/lib/hooks';
import { audioOutputs, canPickOutput, canRecord, micLevel, micOff, micOn, setCueMix, setCueOutput, setCueVolume, setMicVolume, setTalkover, startRecording, stopRecording } from '@/lib/dj';

const panel = 'rounded-3xl bg-gradient-to-b from-white/[0.06] to-white/[0.02] p-4 ring-1 ring-white/10';
const label = 'text-[10px] font-bold uppercase tracking-widest text-white/50';
const btn = 'rounded-xl bg-white/[0.07] px-3 py-2 text-xs font-extrabold tracking-wide text-white ring-1 ring-white/15 transition hover:bg-white/15 active:scale-95 disabled:opacity-35';
const on = '!bg-pulse !text-white !ring-pulse';

/** Record the mix, talk over it on the mic, and pre-listen in headphones. */
export function DjBooth({ onNotice }: { onNotice: (m: string) => void }) {
  return (
    <div className="mt-4 grid gap-4 md:grid-cols-3">
      <Recorder onNotice={onNotice} />
      <Mic onNotice={onNotice} />
      <Headphones onNotice={onNotice} />
    </div>
  );
}

function Recorder({ onNotice }: { onNotice: (m: string) => void }) {
  const [since, setSince] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [file, setFile] = useState<{ url: string; name: string; size: number } | null>(null);
  const mounted = useMounted();
  useEffect(() => {
    if (since == null) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [since]);
  useEffect(() => () => void stopRecording(), []);
  const toggle = async () => {
    if (since == null) {
      try {
        startRecording();
        setSince(Date.now());
        setNow(Date.now());
        if (file) URL.revokeObjectURL(file.url);
        setFile(null);
      } catch {
        onNotice('Recording could not start in this browser.');
      }
      return;
    }
    setSince(null);
    const blob = await stopRecording();
    if (!blob) return onNotice('Nothing was recorded.');
    const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const name = `sahu-dj-mix-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.${ext}`;
    setFile({ url: URL.createObjectURL(blob), name, size: blob.size });
  };
  return (
    <section className={panel} aria-label="Record the mix">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-lg font-bold text-white">Record mix</h2>
        {since != null && <span className="flex items-center gap-1.5 font-mono text-sm tabular-nums text-pulse"><span className="h-2.5 w-2.5 animate-pulse rounded-full bg-pulse" /> {formatDuration((now - since) / 1000)}</span>}
      </div>
      <button type="button" disabled={!mounted || !canRecord()} onClick={() => void toggle()} className={`mt-3 w-full ${btn} !py-3 ${since != null ? on : ''}`} aria-pressed={since != null}>
        {since != null ? '■ STOP RECORDING' : '● REC'}
      </button>
      {file && (
        <a href={file.url} download={file.name} className="mt-2 block rounded-xl bg-white/10 px-3 py-2 text-center text-xs font-bold text-white hover:bg-white/20">
          ⬇ Download {file.name} ({(file.size / 1048576).toFixed(1)} MB)
        </a>
      )}
      <p className="mt-2 text-[10px] leading-relaxed text-white/40">Records the master: Full mixer decks, sampler and mic. YouTube and “Audio” decks are not in the recording (the page cannot capture their sound).</p>
    </section>
  );
}

function Mic({ onNotice }: { onNotice: (m: string) => void }) {
  const [live, setLive] = useState(false);
  const [vol, setVol] = useState(1);
  const [talk, setTalk] = useState(true);
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!live) return;
    let raf = 0;
    let last = 0;
    const f = (t: number) => {
      raf = requestAnimationFrame(f);
      if (t - last < 60) return;
      last = t;
      setLevel(micLevel());
    };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, [live]);
  useEffect(
    () => () => {
      micOff();
      setTalkover(false);
    },
    [],
  );
  const toggle = async () => {
    if (live) {
      micOff();
      setTalkover(false);
      setLive(false);
      setLevel(0);
      return;
    }
    try {
      await micOn(vol);
      setTalkover(talk);
      setLive(true);
    } catch {
      onNotice('Mic: the browser did not allow the microphone (or there is none).');
    }
  };
  return (
    <section className={panel} aria-label="Microphone">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-lg font-bold text-white">Mic</h2>
        <div className="h-2 w-24 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
          <div className="h-full bg-pulse transition-[width] duration-75" style={{ width: `${Math.round(level * 100)}%` }} />
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => void toggle()} className={`flex-1 ${btn} !py-3 ${live ? on : ''}`} aria-pressed={live}>
          🎤 {live ? 'MIC ON' : 'MIC OFF'}
        </button>
        <button
          type="button"
          onClick={() => {
            setTalk(!talk);
            if (live) setTalkover(!talk);
          }}
          className={`${btn} ${talk ? on : ''}`}
          aria-pressed={talk}
          title="Turn the music down while the mic is on"
        >
          TALKOVER
        </button>
      </div>
      <label className={`mt-3 flex items-center gap-2 ${label}`}>
        Volume
        <input
          type="range"
          min={0}
          max={1.5}
          step={0.01}
          value={vol}
          onChange={(e) => {
            setVol(Number(e.target.value));
            setMicVolume(Number(e.target.value));
          }}
          className="dj-xfader flex-1"
          aria-label="Mic volume"
        />
      </label>
      <p className="mt-1 text-[10px] leading-relaxed text-white/40">Talkover turns the music down while you speak. Use headphones or keep the mic away from the speakers, or it will howl.</p>
    </section>
  );
}

function Headphones({ onNotice }: { onNotice: (m: string) => void }) {
  const [outs, setOuts] = useState<{ id: string; label: string }[]>([]);
  const [dev, setDev] = useState('');
  const [mix, setMix] = useState(0);
  const [vol, setVol] = useState(1);
  const mounted = useMounted();
  const ok = mounted && canPickOutput();
  const refresh = useRef(async () => setOuts(await audioOutputs().catch(() => [])));
  useEffect(() => {
    if (!ok) return;
    void refresh.current();
    const on = () => void refresh.current();
    navigator.mediaDevices?.addEventListener?.('devicechange', on);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', on);
  }, [ok]);
  useEffect(() => () => void setCueOutput('').catch(() => undefined), []);
  const names = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      await refresh.current();
    } catch {
      onNotice('Headphones: the device names show after the browser is allowed the microphone once.');
    }
  };
  return (
    <section className={panel} aria-label="Headphones">
      <h2 className="font-display text-lg font-bold text-white">Headphones 🎧</h2>
      {!mounted ? null : !ok ? (
        <p className="mt-2 text-[11px] leading-relaxed text-white/50">This browser cannot send sound to a second output. Use Chrome or Edge on a computer with headphones on a second sound card (or USB / Bluetooth headphones).</p>
      ) : (
        <>
          <select
            value={dev}
            onChange={(e) => {
              setDev(e.target.value);
              setCueOutput(e.target.value).catch(() => onNotice('Headphones: this output could not be used.'));
            }}
            className="input mt-3 w-full !py-2 text-xs"
            aria-label="Headphone output"
          >
            <option value="">Off (choose your headphones)</option>
            {outs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          {outs.some((o) => /^Output \d+$/.test(o.label)) && (
            <button type="button" onClick={() => void names()} className="mt-1 text-[10px] font-bold text-white/50 underline">
              Show device names
            </button>
          )}
          <label className={`mt-3 flex items-center gap-2 ${label}`}>
            Cue
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={mix}
              onChange={(e) => {
                setMix(Number(e.target.value));
                setCueMix(Number(e.target.value));
              }}
              className="dj-xfader flex-1"
              aria-label="Headphone mix: cue to master"
            />
            Master
          </label>
          <label className={`mt-1 flex items-center gap-2 ${label}`}>
            Volume
            <input
              type="range"
              min={0}
              max={1.2}
              step={0.01}
              value={vol}
              onChange={(e) => {
                setVol(Number(e.target.value));
                setCueVolume(Number(e.target.value));
              }}
              className="dj-xfader flex-1"
              aria-label="Headphone volume"
            />
          </label>
          <p className="mt-1 text-[10px] leading-relaxed text-white/40">Press 🎧 on a mixer channel to hear that deck in the headphones (Full mixer decks).</p>
        </>
      )}
    </section>
  );
}
