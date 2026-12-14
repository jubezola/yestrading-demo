import { useId, useState, type ReactNode } from 'react';
import { getLocale } from '../lib/i18n';

/**
 * Gráficos SVG pequenos para as métricas. Regras (skill dataviz): um eixo por gráfico, marcas finas,
 * grade discreta, alta/baixa só para polaridade, dica ao passar o mouse e tabela equivalente na página.
 */
const W = 560;
const H = 220;
const PAD = { l: 52, r: 12, t: 12, b: 28 };
const iw = W - PAD.l - PAD.r;
const ih = H - PAD.t - PAD.b;

function niceTicks(lo: number, hi: number, n = 4): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  if (lo === hi) return [lo];
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step)
    out.push(Number(v.toFixed(10)));
  return out;
}

interface Tip {
  x: number;
  y: number;
  text: string;
}

function Frame({
  title,
  desc,
  children,
  tip,
  xLabel,
}: {
  title: string;
  desc: string;
  children: ReactNode;
  tip: Tip | null;
  xLabel?: string;
}) {
  const id = useId();
  return (
    <figure className="relative rounded border border-line bg-panel p-3">
      <figcaption id={id} className="mb-1 text-sm font-semibold">
        {title}
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-labelledby={id}
        className="h-auto w-full overflow-visible text-muted"
      >
        <desc>{desc}</desc>
        {children}
        {xLabel && (
          <text x={PAD.l + iw / 2} y={H - 2} textAnchor="middle" fontSize={11} fill="currentColor">
            {xLabel}
          </text>
        )}
      </svg>
      {tip && (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 rounded border border-line bg-raised px-2 py-1 text-xs text-text shadow"
          style={{
            left: `calc(${(tip.x / W) * 100}% + 12px)`,
            top: `calc(${(tip.y / H) * 100}% + 24px)`,
          }}
        >
          {tip.text}
        </div>
      )}
    </figure>
  );
}

function YAxis({
  ticks,
  y,
  fmt,
}: {
  ticks: number[];
  y: (v: number) => number;
  fmt: (v: number) => string;
}) {
  return (
    <g fontSize={11} fill="currentColor">
      {ticks.map((t) => (
        <g key={t}>
          <line
            x1={PAD.l}
            x2={W - PAD.r}
            y1={y(t)}
            y2={y(t)}
            stroke="var(--c-line)"
            strokeWidth={1}
          />
          <text x={PAD.l - 6} y={y(t) + 4} textAnchor="end">
            {fmt(t)}
          </text>
        </g>
      ))}
    </g>
  );
}

/** Linha única (curva de capital): crosshair e dica no ponto mais próximo. */
export function LineChart({
  title,
  desc,
  points,
  fmtY,
  fmtTip,
  xLabel,
}: {
  title: string;
  desc: string;
  points: Array<{ x: number; y: number }>;
  fmtY: (v: number) => string;
  fmtTip: (p: { x: number; y: number }) => string;
  xLabel: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2)
    return (
      <Frame title={title} desc={desc} tip={null}>
        <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={12} fill="currentColor">
          Poucos trades para a curva.
        </text>
      </Frame>
    );
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  let [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  if (y0 === y1) [y0, y1] = [y0 - 1, y1 + 1];
  const ticks = niceTicks(y0, y1);
  const sx = (v: number) => PAD.l + ((v - x0) / (x1 - x0 || 1)) * iw;
  const sy = (v: number) => PAD.t + ih - ((v - y0) / (y1 - y0)) * ih;
  const d = points
    .map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`)
    .join('');
  const h = hover !== null ? points[hover]! : null;
  return (
    <Frame
      title={title}
      desc={desc}
      xLabel={xLabel}
      tip={h ? { x: sx(h.x), y: sy(h.y), text: fmtTip(h) } : null}
    >
      <YAxis ticks={ticks} y={sy} fmt={fmtY} />
      <path d={d} fill="none" stroke="var(--c-brand)" strokeWidth={2} strokeLinejoin="round" />
      {h && (
        <g>
          <line
            x1={sx(h.x)}
            x2={sx(h.x)}
            y1={PAD.t}
            y2={PAD.t + ih}
            stroke="var(--c-muted)"
            strokeDasharray="3 3"
          />
          <circle
            cx={sx(h.x)}
            cy={sy(h.y)}
            r={4}
            fill="var(--c-brand)"
            stroke="var(--c-panel)"
            strokeWidth={2}
          />
        </g>
      )}
      <rect
        x={PAD.l}
        y={PAD.t}
        width={iw}
        height={ih}
        fill="transparent"
        onPointerMove={(e) => {
          const svg = e.currentTarget.ownerSVGElement!;
          const pt = svg.createSVGPoint();
          pt.x = e.clientX;
          pt.y = e.clientY;
          const loc = pt.matrixTransform(svg.getScreenCTM()!.inverse());
          const xv = x0 + ((loc.x - PAD.l) / iw) * (x1 - x0);
          let best = 0;
          points.forEach((p, i) => {
            if (Math.abs(p.x - xv) < Math.abs(points[best]!.x - xv)) best = i;
          });
          setHover(best);
        }}
        onPointerLeave={() => setHover(null)}
      />
    </Frame>
  );
}

/** Histograma de R: barras abaixo de zero em cor de baixa, acima em cor de alta. */
export function Histogram({
  title,
  desc,
  bins,
}: {
  title: string;
  desc: string;
  bins: Array<{ from: number; to: number; count: number }>;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (!bins.length)
    return (
      <Frame title={title} desc={desc} tip={null}>
        <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={12} fill="currentColor">
          Sem trades com stop.
        </text>
      </Frame>
    );
  const max = Math.max(1, ...bins.map((b) => b.count));
  const ticks = niceTicks(0, max).filter((t) => Number.isInteger(t));
  const sy = (v: number) => PAD.t + ih - (v / max) * ih;
  const bw = iw / bins.length;
  const h = hover !== null ? bins[hover]! : null;
  const fmt = (v: number) => v.toLocaleString(getLocale(), { maximumFractionDigits: 1 });
  return (
    <Frame
      title={title}
      desc={desc}
      xLabel="Resultado em R"
      tip={
        h
          ? {
              x: PAD.l + (hover! + 0.5) * bw,
              y: sy(h.count),
              text: `${fmt(h.from)}R a ${fmt(h.to)}R: ${h.count} trades`,
            }
          : null
      }
    >
      <YAxis ticks={ticks} y={sy} fmt={(v) => String(v)} />
      {bins.map((b, i) => {
        const x = PAD.l + i * bw + 1;
        const top = sy(b.count);
        const hgt = PAD.t + ih - top;
        const color = b.to <= 0 ? 'var(--c-down)' : b.from >= 0 ? 'var(--c-up)' : 'var(--c-muted)';
        return (
          <g key={b.from} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
            <rect x={PAD.l + i * bw} y={PAD.t} width={bw} height={ih} fill="transparent" />
            {b.count > 0 && (
              <path
                d={`M${x},${PAD.t + ih} V${top + Math.min(4, hgt)} q0,-4 4,-4 H${x + bw - 6} q4,0 4,4 V${PAD.t + ih} Z`}
                fill={color}
                opacity={hover === null || hover === i ? 1 : 0.5}
              />
            )}
          </g>
        );
      })}
      <g fontSize={11} fill="currentColor">
        {bins.map((b, i) =>
          i % Math.ceil(bins.length / 8) === 0 ? (
            <text key={b.from} x={PAD.l + i * bw} y={PAD.t + ih + 14} textAnchor="middle">
              {fmt(b.from)}
            </text>
          ) : null,
        )}
      </g>
    </Frame>
  );
}

/** Dispersão MAE × MFE em R: ganhos em cor de alta, perdas em cor de baixa (forma também difere). */
export function Scatter({
  title,
  desc,
  points,
}: {
  title: string;
  desc: string;
  points: Array<{ id: string; x: number; y: number; r: number }>;
}) {
  const [hover, setHover] = useState<string | null>(null);
  if (!points.length)
    return (
      <Frame title={title} desc={desc} tip={null}>
        <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={12} fill="currentColor">
          Sem trades com stop.
        </text>
      </Frame>
    );
  const x0 = Math.min(-1, ...points.map((p) => p.x));
  const x1 = Math.max(0, ...points.map((p) => p.x));
  const y1 = Math.max(1, ...points.map((p) => p.y));
  const sx = (v: number) => PAD.l + ((v - x0) / (x1 - x0)) * iw;
  const sy = (v: number) => PAD.t + ih - (v / y1) * ih;
  const h = points.find((p) => p.id === hover);
  const fmt = (v: number) => v.toLocaleString(getLocale(), { maximumFractionDigits: 2 });
  return (
    <Frame
      title={title}
      desc={desc}
      xLabel="MAE: quanto andou contra (R)"
      tip={
        h
          ? {
              x: sx(h.x),
              y: sy(h.y),
              text: `${h.id}: MAE ${fmt(h.x)}R, MFE ${fmt(h.y)}R, resultado ${fmt(h.r)}R`,
            }
          : null
      }
    >
      <YAxis ticks={niceTicks(0, y1)} y={sy} fmt={(v) => `${fmt(v)}R`} />
      <line
        x1={sx(-1)}
        x2={sx(-1)}
        y1={PAD.t}
        y2={PAD.t + ih}
        stroke="var(--c-muted)"
        strokeDasharray="3 3"
      />
      <g fontSize={11} fill="currentColor">
        {niceTicks(x0, x1).map((t) => (
          <text key={t} x={sx(t)} y={PAD.t + ih + 14} textAnchor="middle">
            {fmt(t)}R
          </text>
        ))}
      </g>
      <text x={sx(-1) + 4} y={PAD.t + 10} fontSize={11} fill="currentColor">
        stop (−1R)
      </text>
      {points.map((p) =>
        p.r >= 0 ? (
          <circle
            key={p.id}
            cx={sx(p.x)}
            cy={sy(p.y)}
            r={hover === p.id ? 6 : 4}
            fill="var(--c-up)"
            stroke="var(--c-panel)"
            strokeWidth={2}
            onPointerEnter={() => setHover(p.id)}
            onPointerLeave={() => setHover(null)}
          />
        ) : (
          <rect
            key={p.id}
            x={sx(p.x) - 4}
            y={sy(p.y) - 4}
            width={8}
            height={8}
            rx={1}
            fill="var(--c-down)"
            stroke="var(--c-panel)"
            strokeWidth={2}
            onPointerEnter={() => setHover(p.id)}
            onPointerLeave={() => setHover(null)}
          />
        ),
      )}
    </Frame>
  );
}

/** Mapa de calor dia × meia hora: cor divergente pela expectativa em R (neutro em 0). */
export function Heatmap({
  cells,
}: {
  cells: Array<{ weekday: number; slot: number; n: number; avgR: number; netMinor: number }>;
}) {
  if (!cells.length) return <p className="text-sm text-muted">Sem trades para o mapa.</p>;
  const days = [1, 2, 3, 4, 5, 6, 0].filter((d) => cells.some((c) => c.weekday === d));
  const slots = [...new Set(cells.map((c) => c.slot))].sort((a, b) => a - b);
  const name = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const fmtSlot = (s: number) => `${String(Math.floor(s)).padStart(2, '0')}:${s % 1 ? '30' : '00'}`;
  const max = Math.max(0.5, ...cells.map((c) => (Number.isFinite(c.avgR) ? Math.abs(c.avgR) : 0)));
  return (
    <div className="overflow-x-auto">
      <table className="border-separate border-spacing-0.5 text-xs">
        <thead>
          <tr>
            <th scope="col" className="sr-only">
              Dia
            </th>
            {slots.map((s) => (
              <th key={s} scope="col" className="px-1 font-normal text-muted">
                {fmtSlot(s)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d}>
              <th scope="row" className="pr-2 text-left font-normal text-muted">
                {name[d]}
              </th>
              {slots.map((s) => {
                const c = cells.find((x) => x.weekday === d && x.slot === s);
                if (!c) return <td key={s} className="h-8 w-12 rounded-sm bg-raised" />;
                const r = Number.isFinite(c.avgR) ? c.avgR : 0;
                const a = Math.min(1, Math.abs(r) / max);
                const bg = `color-mix(in oklab, ${r >= 0 ? 'var(--c-up)' : 'var(--c-down)'} ${Math.round(15 + a * 70)}%, var(--c-raised))`;
                const label = `${name[d]} ${fmtSlot(s)}: ${c.n} trades, ${Number.isFinite(c.avgR) ? `${r.toFixed(2)}R em média` : 'sem R'}`;
                return (
                  <td
                    key={s}
                    title={label}
                    aria-label={label}
                    className="h-8 w-12 rounded-sm text-center tabular-nums text-text"
                    style={{ background: bg }}
                  >
                    {c.n}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-muted">
        Número de trades em cada meia hora (horário da bolsa); a cor mostra a expectativa média em
        R, de negativa a positiva.
      </p>
    </div>
  );
}
