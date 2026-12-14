import {
  atr,
  barAt,
  ema,
  stepToVenueTime,
  vwap,
  type Bar,
  type MarketDay,
} from '@yestrading/engine';
import {
  VENUES,
  getSetup,
  ticksToPriceFor,
  type InstrumentSpec,
  type SetupId,
} from '@yestrading/shared';

export interface SetupCriterion {
  label: string;
  ok: boolean;
}

/** Setup do playbook detectado ao fechar uma barra de 1 min (só com dados até ali). */
export interface SetupSignal {
  id: string;
  setupId: SetupId;
  name: string;
  direction: 'long' | 'short';
  /** Passo em que o sinal fica disponível (fechamento da barra). */
  step: number;
  time: string;
  /** Preços decimais. */
  trigger: number;
  stop: number;
  target: number;
  rr: number;
  criteria: SetupCriterion[];
  invalidation: string;
}

export interface SignalOutcome {
  result: 'alvo' | 'stop' | 'aberto';
  /** Resultado bruto em R (sem custos), se encerrado. */
  r: number | null;
  time: string | null;
}

/** Mesmo setup na mesma direção só volta a sinalizar depois deste intervalo. */
const COOLDOWN_BARS = 15;

const fmt = (x: number, d = 2) =>
  x.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: d });

interface Series {
  bars: Bar[];
  e9: number[];
  e21: number[];
  atr: number[];
  vw: number[];
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

type Raw = Omit<
  SetupSignal,
  'id' | 'name' | 'time' | 'trigger' | 'stop' | 'target' | 'rr' | 'invalidation'
> & {
  triggerT: number;
  stopT: number;
  targetT: number;
};

/** Avalia os setups na barra fechada `i` (índice) usando só as barras 0..i. */
function evaluate(s: Series, i: number, day: MarketDay, spec: InstrumentSpec): Raw[] {
  const { bars, e9, e21, vw } = s;
  const b = bars[i]!;
  const a = s.atr[i];
  const A = a !== undefined && Number.isFinite(a) && a > 0 ? a : null;
  const step = b.t + 59;
  const out: Raw[] = [];
  const push = (r: Omit<Raw, 'step'>) => {
    const risk = Math.abs(r.triggerT - r.stopT);
    if (risk >= 1 && Math.abs(r.targetT - r.triggerT) >= risk * 0.99) out.push({ ...r, step });
  };
  const o0 = bars[0]!.o;

  // ORB: primeiro candle de 5 min com corpo claro
  if (i === 4) {
    const first = bars.slice(0, 5);
    const hi = Math.max(...first.map((x) => x.h));
    const lo = Math.min(...first.map((x) => x.l));
    const body = b.c - o0;
    const range = hi - lo;
    if (range > 0 && Math.abs(body) / range >= 0.5) {
      const d = body > 0 ? 1 : -1;
      const stopT = d > 0 ? lo : hi;
      const risk = Math.abs(b.c - stopT);
      push({
        setupId: 'orb',
        direction: d > 0 ? 'long' : 'short',
        triggerT: b.c,
        stopT,
        targetT: b.c + d * 10 * risk,
        criteria: [
          { label: `Primeiro candle de 5 min ${d > 0 ? 'de alta' : 'de baixa'}`, ok: true },
          {
            label: `Corpo de ${fmt((Math.abs(body) / range) * 100, 0)}% da amplitude (mínimo 50%)`,
            ok: true,
          },
        ],
      });
    }
  }

  // Gap-and-go: gap de abertura relevante e rompimento da faixa do primeiro candle de 5 min
  if (i >= 5 && i < 30) {
    const gap = (o0 - day.prevClose) / day.prevClose;
    if (Math.abs(gap) >= 0.5 * spec.sim.dailyVol) {
      const first = bars.slice(0, 5);
      const hi = Math.max(...first.map((x) => x.h));
      const lo = Math.min(...first.map((x) => x.l));
      const d = gap > 0 ? 1 : -1;
      const prev = bars[i - 1]!;
      const broke = d > 0 ? b.c > hi && prev.c <= hi : b.c < lo && prev.c >= lo;
      const v = vw[i]!;
      if (broke) {
        const stopT = d > 0 ? (v < b.c ? Math.max(lo, v) : lo) : v > b.c ? Math.min(hi, v) : hi;
        push({
          setupId: 'gap_and_go',
          direction: d > 0 ? 'long' : 'short',
          triggerT: b.c,
          stopT,
          targetT: b.c + d * 2 * Math.abs(b.c - stopT),
          criteria: [
            { label: `Gap de ${fmt(gap * 100)}% sobre o fechamento anterior`, ok: true },
            {
              label: `Rompeu a ${d > 0 ? 'máxima' : 'mínima'} do primeiro candle de 5 min`,
              ok: true,
            },
          ],
        });
      }
    }
  }

  // Red-to-green (e o espelho green-to-red): cruza o fechamento anterior com volume
  if (i >= 10 && i < 120) {
    const pc = day.prevClose;
    const prev = bars[i - 1]!;
    const vAvg = avg(bars.slice(i - 10, i).map((x) => x.v));
    const up = o0 < pc && prev.c <= pc && b.c > pc;
    const down = o0 > pc && prev.c >= pc && b.c < pc;
    if ((up || down) && b.v >= 1.2 * vAvg) {
      const d = up ? 1 : -1;
      const window = bars.slice(Math.max(0, i - 15), i + 1);
      const stopT =
        d > 0 ? Math.min(...window.map((x) => x.l)) : Math.max(...window.map((x) => x.h));
      push({
        setupId: 'red_to_green',
        direction: d > 0 ? 'long' : 'short',
        triggerT: b.c,
        stopT,
        targetT: b.c + d * 2 * Math.abs(b.c - stopT),
        criteria: [
          { label: `Abriu ${d > 0 ? 'abaixo' : 'acima'} do fechamento anterior`, ok: true },
          {
            label: `Volume da barra ${fmt(b.v / vAvg)}× a média das 10 anteriores (mínimo 1,2×)`,
            ok: true,
          },
        ],
      });
    }
  }

  if (A !== null && i >= 21) {
    // Pullback: impulso ≥ 2 ATR, recuo raso (≤ 50%) até a EMA/VWAP com volume menor, rompimento
    for (const d of [1, -1] as const) {
      const trendOk =
        d > 0
          ? e9[i]! > e21[i]! && e21[i]! > e21[i - 5]!
          : e9[i]! < e21[i]! && e21[i]! < e21[i - 5]!;
      if (!trendOk) continue;
      for (let k = i - 3; k >= i - 7; k--) {
        const pb = bars.slice(k + 1, i);
        if (pb.length < 2) continue;
        const peak = d > 0 ? bars[k]!.h : bars[k]!.l;
        const isPeak = pb.every((x) => (d > 0 ? x.h <= peak : x.l >= peak));
        if (!isPeak) continue;
        const before = bars.slice(Math.max(0, k - 10), k + 1);
        const base =
          d > 0 ? Math.min(...before.map((x) => x.l)) : Math.max(...before.map((x) => x.h));
        const impulse = Math.abs(peak - base);
        if (impulse < 2 * A) continue;
        const extreme = d > 0 ? Math.min(...pb.map((x) => x.l)) : Math.max(...pb.map((x) => x.h));
        const retrace = Math.abs(peak - extreme) / impulse;
        const near = Math.min(
          Math.abs(extreme - e9[i]!),
          Math.abs(extreme - e21[i]!),
          Math.abs(extreme - vw[i]!),
        );
        const volLess = avg(pb.map((x) => x.v)) < avg(before.slice(-5).map((x) => x.v));
        const pbEdge = d > 0 ? Math.max(...pb.map((x) => x.h)) : Math.min(...pb.map((x) => x.l));
        const breaks = d > 0 ? b.c > pbEdge : b.c < pbEdge;
        if (retrace <= 0.5 && near <= 0.5 * A && volLess && breaks) {
          push({
            setupId: 'pullback',
            direction: d > 0 ? 'long' : 'short',
            triggerT: b.c,
            stopT: extreme,
            targetT: b.c + d * 2 * Math.abs(b.c - extreme),
            criteria: [
              {
                label: `Tendência de 1 min: EMA 9 ${d > 0 ? 'acima' : 'abaixo'} da EMA 21`,
                ok: true,
              },
              { label: `Impulso de ${fmt(impulse / A, 1)} ATR (mínimo 2)`, ok: true },
              {
                label: `Recuo de ${fmt(retrace * 100, 0)}% do impulso (máximo 50%), perto da EMA/VWAP`,
                ok: true,
              },
              { label: 'Volume menor no recuo', ok: true },
              { label: `Rompeu a ${d > 0 ? 'máxima' : 'mínima'} do recuo`, ok: true },
            ],
          });
          break;
        }
      }
    }

    // VWAP em tendência: 15 barras do mesmo lado, toque na VWAP e rejeição
    for (const d of [1, -1] as const) {
      const side = bars
        .slice(i - 15, i)
        .every((x, j) => (d > 0 ? x.c > vw[i - 15 + j]! : x.c < vw[i - 15 + j]!));
      const v = vw[i]!;
      const touch = d > 0 ? b.l <= v + 0.2 * A : b.h >= v - 0.2 * A;
      const reject = d > 0 ? b.c > v && b.c > b.o : b.c < v && b.c < b.o;
      if (side && touch && reject) {
        const stopT = v - d * A;
        const dayExt =
          d > 0
            ? Math.max(...bars.slice(0, i + 1).map((x) => x.h))
            : Math.min(...bars.slice(0, i + 1).map((x) => x.l));
        const risk = Math.abs(b.c - stopT);
        const targetT = Math.abs(dayExt - b.c) >= 1.5 * risk ? dayExt : b.c + d * 2 * risk;
        push({
          setupId: 'vwap',
          direction: d > 0 ? 'long' : 'short',
          triggerT: b.c,
          stopT,
          targetT,
          criteria: [
            { label: `15 barras fechando ${d > 0 ? 'acima' : 'abaixo'} da VWAP`, ok: true },
            { label: 'Tocou a VWAP e fechou rejeitando', ok: true },
          ],
        });
      }
    }

    // Reversão: extremo do dia esticado da VWAP (2,5 a 6 ATR; mais que isso é tendência, não
    // exaustão), pico de volume na barra do extremo e quebra da estrutura curta. Alvo na VWAP,
    // limitado a 4R.
    const prev = bars[i - 1]!;
    const dayHi = Math.max(...bars.slice(0, i).map((x) => x.h));
    const dayLo = Math.min(...bars.slice(0, i).map((x) => x.l));
    const v = vw[i - 1]!;
    const volAvg = avg(bars.slice(Math.max(0, i - 11), i - 1).map((x) => x.v));
    const spike = prev.v >= 1.5 * volAvg;
    for (const d of [-1, 1] as const) {
      const ext = d < 0 ? (prev.h - v) / A : (v - prev.l) / A;
      const atExtreme = d < 0 ? prev.h >= dayHi : prev.l <= dayLo;
      const breaks = d < 0 ? b.c < prev.l : b.c > prev.h;
      if (!atExtreme || !breaks || !spike || ext < 2.5 || ext > 6) continue;
      const stopT = d < 0 ? dayHi + 1 : dayLo - 1;
      const risk = Math.abs(b.c - stopT);
      const toVwap = Math.abs(vw[i]! - b.c);
      push({
        setupId: 'reversal',
        direction: d > 0 ? 'long' : 'short',
        triggerT: b.c,
        stopT,
        targetT: b.c + d * Math.min(toVwap, 4 * risk),
        criteria: [
          {
            label: `${d < 0 ? 'Máxima' : 'Mínima'} do dia a ${fmt(ext, 1)} ATR da VWAP (entre 2,5 e 6)`,
            ok: true,
          },
          {
            label: `Pico de volume no extremo: ${fmt(prev.v / volAvg, 1)}× a média (mínimo 1,5×)`,
            ok: true,
          },
          {
            label: `Fechou ${d < 0 ? 'abaixo da mínima' : 'acima da máxima'} da barra anterior`,
            ok: true,
          },
        ],
      });
    }
  }
  return out;
}

/**
 * Scanner incremental de um pregão: guarda as barras de 1 min já fechadas e, a cada chamada,
 * avalia só as que fecharam desde a anterior (o servidor chama a cada minuto; reprocessar o dia
 * inteiro a cada minuto custava O(passos) por pregão e dominava o relógio com muitos alunos).
 */
export class DayScanner {
  private readonly bars: Bar[] = [];
  private readonly last = new Map<string, number>();
  private evaluated = -1;

  constructor(
    private readonly day: MarketDay,
    private readonly spec: InstrumentSpec,
  ) {}

  /** Sinais novos das barras fechadas até `upToStep` (sem olhar o futuro). */
  advance(upToStep: number): SetupSignal[] {
    const upTo = Math.min(upToStep, this.day.totalSteps - 1);
    // a barra que começa em t fecha no passo t + 59
    const closed = Math.floor((upTo + 1) / 60);
    for (let k = this.bars.length; k < closed; k++)
      this.bars.push(barAt(this.day, 60, k * 60, k * 60 + 59));
    if (this.evaluated >= this.bars.length - 1) return [];
    const bars = this.bars;
    const closes = bars.map((b) => b.c);
    const s: Series = {
      bars,
      e9: ema(closes, 9),
      e21: ema(closes, 21),
      atr: atr(bars, 14),
      vw: vwap(bars).vwap,
    };
    const venue = VENUES[this.spec.venue];
    const px = (t: number) => ticksToPriceFor(Math.round(t), this.spec);
    const out: SetupSignal[] = [];
    for (let i = this.evaluated + 1; i < bars.length; i++) {
      for (const r of evaluate(s, i, this.day, this.spec)) {
        const key = `${r.setupId}:${r.direction}`;
        if (i - (this.last.get(key) ?? -Infinity) < COOLDOWN_BARS) continue;
        this.last.set(key, i);
        const setup = getSetup(r.setupId)!;
        const risk = Math.abs(r.triggerT - r.stopT);
        out.push({
          id: `${r.setupId}-${r.direction}-${r.step}`,
          setupId: r.setupId,
          name:
            r.setupId === 'red_to_green' && r.direction === 'short'
              ? 'Green-to-red (espelho)'
              : setup.name,
          direction: r.direction,
          step: r.step,
          time: stepToVenueTime(venue, r.step + 1).slice(0, 5),
          trigger: px(r.triggerT),
          stop: px(r.stopT),
          target: px(r.targetT),
          rr: Math.round((Math.abs(r.targetT - r.triggerT) / risk) * 10) / 10,
          criteria: r.criteria,
          invalidation: setup.invalidation,
        });
      }
    }
    this.evaluated = bars.length - 1;
    return out;
  }
}

/** Todos os sinais do pregão até `upToStep`, em ordem, sem olhar o futuro. */
export function scanDay(day: MarketDay, spec: InstrumentSpec, upToStep: number): SetupSignal[] {
  return new DayScanner(day, spec).advance(upToStep);
}

/** O que aconteceu depois do sinal (stop ou alvo primeiro), olhando até `upToStep`. */
export function signalOutcome(
  day: MarketDay,
  spec: InstrumentSpec,
  sig: SetupSignal,
  upToStep: number,
): SignalOutcome {
  const venue = VENUES[spec.venue];
  const t = (p: number) => p / spec.tickSize;
  const entry = t(sig.trigger);
  const stop = t(sig.stop);
  const target = t(sig.target);
  const d = sig.direction === 'long' ? 1 : -1;
  const risk = Math.abs(entry - stop);
  const end = Math.min(upToStep, day.totalSteps - 1);
  for (let s = sig.step + 1; s <= end; s++) {
    const p = day.last[s]!;
    if (d > 0 ? p <= stop : p >= stop)
      return {
        result: 'stop',
        r: Math.round((((p - entry) * d) / risk) * 100) / 100,
        time: stepToVenueTime(venue, s).slice(0, 5),
      };
    if (d > 0 ? p >= target : p <= target)
      return {
        result: 'alvo',
        r: Math.round((Math.abs(target - entry) / risk) * 100) / 100,
        time: stepToVenueTime(venue, s).slice(0, 5),
      };
  }
  return { result: 'aberto', r: null, time: null };
}

/** Texto do sinal no modo Treino. Com apoio baixo, só o essencial (o coach interfere menos). */
export function signalText(sig: SetupSignal, support: 'alto' | 'médio' | 'baixo'): string {
  const dir = sig.direction === 'long' ? 'compra' : 'venda';
  const head = `${sig.name} (${dir}) às ${sig.time}: gatilho ${fmt(sig.trigger, 5)}, stop ${fmt(sig.stop, 5)}, alvo ${fmt(sig.target, 5)} (${fmt(sig.rr, 1)}R).`;
  if (support === 'baixo') return head;
  const crit = sig.criteria.map((c) => `${c.ok ? '✓' : '✗'} ${c.label}`).join('; ');
  return support === 'médio'
    ? `${head} ${crit}.`
    : `${head} Critérios: ${crit}. Invalidação: ${sig.invalidation}`;
}
