import { create } from 'zustand';
import {
  serverMessageSchema,
  type AccountDto,
  type BarDto,
  type ClientMessageInput,
  type FillDto,
  type HistoryDto,
  type MarketDto,
  type OrderDto,
  type PositionDto,
  type RiskDto,
  type ServerMessage,
  type SessionEventDto,
  type SetupSignalDto,
  type SessionMetaDto,
  type TradeDto,
} from '@yestrading/shared';
import { captureForJournal } from './chartCapture';
import { playFillSound } from './sound';

export type ConnState = 'connecting' | 'open' | 'closed';

export interface LiveSessionState {
  meta: SessionMetaDto;
  speed: number;
  paused: boolean;
  status: 'open' | 'closing' | 'ended';
  bars: BarDto[];
  /** Pregões anteriores por tempo gráfico (stack 1D/4H/15m/5m). */
  history: HistoryDto;
  market: MarketDto;
  orders: OrderDto[];
  position: PositionDto | null;
  account: AccountDto;
  risk: RiskDto;
  trades: TradeDto[];
  fills: FillDto[];
  /** Setups do playbook detectados pelo scanner (modo Treino). */
  signals: SetupSignalDto[];
}

export interface Toast extends SessionEventDto {
  id: number;
}

interface Connection {
  state: ConnState;
  latencyMs: number | null;
  retryInSec: number | null;
  /** null = ainda não sabemos se há sessão; false = nenhuma. */
  session: LiveSessionState | null | false;
  events: Toast[];
  toasts: Toast[];
}

export const useConnection = create<Connection>(() => ({
  state: 'connecting',
  latencyMs: null,
  retryInSec: null,
  session: null,
  events: [],
  toasts: [],
}));

let socket: WebSocket | null = null;
let started = false;
let toastSeq = 0;
const pending = new Map<string, (m: Extract<ServerMessage, { type: 'command.result' }>) => void>();
const pings = new Map<string, number>();
let soundsOn = false;

export function setSounds(on: boolean) {
  soundsOn = on;
}

export function pushToast(e: Omit<SessionEventDto, 'step'> & { step?: number }) {
  const t: Toast = { ...e, step: e.step ?? 0, id: ++toastSeq };
  useConnection.setState((s) => ({ toasts: [...s.toasts.slice(-3), t] }));
  setTimeout(
    () => useConnection.setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) })),
    4500,
  );
}

export function dismissToast(id: number) {
  useConnection.setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }));
}

export function send(msg: ClientMessageInput): boolean {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    pushToast({ kind: 'reject', tone: 'error', text: 'Sem conexão com o servidor.' });
    return false;
  }
  socket.send(JSON.stringify(msg));
  return true;
}

/** Envia um comando de ordem e espera o resultado do servidor. */
export function request(
  msg:
    | Extract<ClientMessageInput, { requestId: string }>
    | DistributiveOmit<Extract<ClientMessageInput, { requestId: string }>, 'requestId'>,
) {
  const requestId = Math.random().toString(36).slice(2, 12);
  const full = { ...msg, requestId } as ClientMessageInput;
  return new Promise<Extract<ServerMessage, { type: 'command.result' }>>((resolve) => {
    if (!send(full)) {
      resolve({
        type: 'command.result',
        requestId,
        ok: false,
        orderIds: [],
        message: 'Sem conexão.',
      });
      return;
    }
    pending.set(requestId, resolve);
    setTimeout(() => {
      if (pending.delete(requestId))
        resolve({
          type: 'command.result',
          requestId,
          ok: false,
          orderIds: [],
          message: 'Sem resposta do servidor.',
        });
    }, 5000);
  });
}

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;

function mergeBars(bars: BarDto[], updates: BarDto[]): BarDto[] {
  if (!updates.length) return bars;
  const out = bars.slice();
  for (const u of updates) {
    const last = out[out.length - 1];
    if (last && last.time === u.time) out[out.length - 1] = u;
    else if (!last || u.time > last.time) out.push(u);
    else {
      const i = out.findIndex((b) => b.time === u.time);
      if (i >= 0) out[i] = u;
    }
  }
  return out;
}

function handle(msg: ServerMessage) {
  switch (msg.type) {
    case 'session.none':
      useConnection.setState({ session: false });
      break;
    case 'session.snapshot':
      useConnection.setState({
        session: {
          meta: msg.meta,
          ...msg.state,
          bars: msg.bars,
          history: msg.history,
          market: msg.market,
          orders: msg.orders,
          position: msg.position,
          account: msg.account,
          risk: msg.risk,
          trades: msg.trades,
          fills: msg.fills,
          signals: msg.signals,
        },
        events: [],
      });
      break;
    case 'session.update': {
      const cur = useConnection.getState().session;
      if (!cur || cur.meta.id !== msg.sessionId) break;
      const evs = msg.events.map((e) => ({ ...e, id: ++toastSeq }));
      useConnection.setState((s) => ({
        session: {
          ...cur,
          ...msg.state,
          bars: mergeBars(cur.bars, msg.bars),
          market: msg.market,
          orders: msg.orders,
          position: msg.position,
          account: msg.account,
          risk: msg.risk,
          trades: msg.newTrades.length ? [...cur.trades, ...msg.newTrades] : cur.trades,
          fills: msg.newFills.length ? [...cur.fills, ...msg.newFills] : cur.fills,
          signals: msg.events.some((e) => e.signal)
            ? [...cur.signals, ...msg.events.flatMap((e) => (e.signal ? [e.signal] : []))]
            : cur.signals,
        },
        events: evs.length ? [...s.events, ...evs].slice(-200) : s.events,
      }));
      // screenshots do diário: entrada (primeira execução de um trade novo) e saída (trade fechado)
      const known = new Set(cur.fills.map((f) => f.tradeId));
      for (const f of msg.newFills)
        if (!known.has(f.tradeId)) {
          known.add(f.tradeId);
          captureForJournal(msg.sessionId, f.tradeId, 'entry');
        }
      for (const t of msg.newTrades) captureForJournal(msg.sessionId, t.id, 'exit');
      for (const e of evs) if (e.kind !== 'fill') pushToast(e);
      if (soundsOn && msg.newFills.length) playFillSound();
      break;
    }
    case 'command.result': {
      const fn = pending.get(msg.requestId);
      pending.delete(msg.requestId);
      fn?.(msg);
      if (!msg.ok && msg.message) pushToast({ kind: 'reject', tone: 'error', text: msg.message });
      break;
    }
    case 'pong': {
      const t0 = pings.get(msg.id);
      if (t0 !== undefined) {
        pings.delete(msg.id);
        useConnection.setState({ latencyMs: Math.round(performance.now() - t0) });
      }
      break;
    }
    case 'error':
      pushToast({ kind: 'reject', tone: 'error', text: msg.message });
      break;
    default:
      break;
  }
}

/** Abre o WebSocket com reconexão (backoff exponencial até 10 s) e mede a latência por ping. */
export function startConnection() {
  if (started) return;
  started = true;
  let attempt = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const open = () => {
    useConnection.setState({ state: 'connecting', retryInSec: null });
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    socket = ws;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    const ping = () => {
      const id = Math.random().toString(36).slice(2, 10);
      pings.set(id, performance.now());
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping', id }));
    };
    ws.onopen = () => {
      attempt = 0;
      useConnection.setState({ state: 'open' });
      ping();
      pingTimer = setInterval(ping, 5000);
    };
    ws.onmessage = (ev) => {
      let data: unknown;
      try {
        data = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      const parsed = serverMessageSchema.safeParse(data);
      if (parsed.success) handle(parsed.data);
    };
    ws.onclose = () => {
      clearInterval(pingTimer);
      pings.clear();
      const delay = Math.min(10, 2 ** attempt);
      attempt++;
      useConnection.setState({ state: 'closed', latencyMs: null, retryInSec: delay });
      retry = setTimeout(open, delay * 1000);
    };
  };

  reconnectFn = () => {
    clearTimeout(retry);
    attempt = 0;
    const old = socket;
    if (old && old.readyState <= WebSocket.OPEN) {
      old.onclose = null;
      old.close();
    }
    useConnection.setState({ session: null, events: [], toasts: [] });
    open();
  };
  open();
}

let reconnectFn: (() => void) | null = null;

/** Reconecta já (depois de entrar ou sair: o servidor associa o WebSocket ao usuário). */
export function reconnectNow(): void {
  reconnectFn?.();
}
