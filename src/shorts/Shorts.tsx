import { useEffect, useRef, useState } from 'react';
import { episodes, duration, reveal } from './episodes';
import { paint } from './frame';

export function Shorts() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [index, select] = useState(0),
    [time, seek] = useState(0),
    [playing, play] = useState(false);
  const [choice, pick] = useState<number | null>(null);
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!;
    paint(ctx, index, time);
    let active = true;
    if (document.fonts.status === 'loaded') return;
    document.fonts.ready.then(() => {
      if (active) paint(ctx, index, time);
    });
    return () => {
      active = false;
    };
  }, [index, time]);
  useEffect(() => {
    if (!playing) return;
    const start = performance.now() - time * 1000;
    let id = 0;
    const tick = (now: number) => {
      const t = Math.min(duration, (now - start) / 1000);
      seek(t);
      if (t < duration) id = requestAnimationFrame(tick);
      else play(false);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing, index, choice]);
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!;
    Object.assign(window, {
      shorts: {
        episodes,
        duration,
        draw: (i: number, t: number) => paint(ctx, i, t),
      },
    });
  }, []);
  function reset(i: number) {
    play(false);
    pick(null);
    seek(0);
    select(i);
  }
  return (
    <main className="min-h-screen bg-slate-950 text-white flex flex-wrap justify-center items-center gap-6 p-4">
      <canvas
        ref={canvas}
        width={1080}
        height={1920}
        style={{ width: 'min(92vw,46vh)' }}
      />
      <section className="grid gap-4 max-w-sm">
        <a href="?" className="text-sky-300">
          ← В студию
        </a>
        <h1 className="text-2xl font-bold">Алгебра за 16 секунд</h1>
        <select
          className="bg-slate-800 p-3 w-full"
          value={index}
          onChange={(e) => reset(+e.target.value)}
        >
          {episodes.map(([title], i) => (
            <option key={i} value={i}>
              {i + 1}. {title}
            </option>
          ))}
        </select>
        {time < reveal && (
          <div className="flex gap-3">
            {['А', 'Б'].map((s, i) => (
              <button
                key={i}
                className="bg-indigo-600 rounded-xl p-4 flex-1"
                onClick={() => {
                  pick(i);
                  seek(reveal);
                  play(true);
                }}
              >
                {s}
              </button>
            ))}
          </div>
        )}
        <p aria-live="polite">
          {choice === null
            ? 'Выбери вариант или запусти ролик целиком.'
            : choice === episodes[index][3]
              ? 'Верно! Посмотри ход решения.'
              : 'Проверь этот шаг ещё раз.'}
        </p>
        <input
          aria-label="Время"
          type="range"
          min={0}
          max={duration}
          step={0.01}
          value={time}
          onChange={(e) => {
            play(false);
            seek(+e.target.value);
            pick(null);
          }}
        />
        <button
          className="bg-teal-700 rounded-xl p-3"
          onClick={() => {
            if (time >= duration) reset(index);
            play(!playing);
          }}
        >
          {playing ? 'Пауза' : 'Смотреть'}
        </button>
        <button onClick={() => reset(index)}>Сначала</button>
        <button onClick={() => reset((index + 1) % episodes.length)}>
          Следующий пример →
        </button>
      </section>
    </main>
  );
}
