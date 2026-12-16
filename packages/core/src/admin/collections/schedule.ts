/**
 * Agendamento de publicação no painel (posts): conversão entre o campo
 * `datetime-local` (hora do navegador) e o epoch do backend, e o texto do selo.
 * Arquivo puro, testado em `test/admin/schedule.test.ts`.
 */
import { formatDateTime } from "../lib/format";

/** Antecedência mínima aceita pelo backend (`SCHEDULE_MIN_AHEAD_MS`). */
export const MIN_AHEAD_MS = 60_000;

const pad = (n: number) => String(n).padStart(2, "0");

/** Epoch → valor do `<input type="datetime-local">`, na hora local. */
export function toLocalInput(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Valor do `datetime-local` (hora local) → epoch; vazio ou inválido → undefined. */
export function fromLocalInput(value: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return undefined;
  const [, y, mo, d, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  const ms = new Date(y, mo - 1, d, h, mi).getTime();
  return Number.isNaN(ms) ? undefined : ms;
}

/** Sugestão ao abrir: amanhã às 9h. */
export function defaultSchedule(now = Date.now()): number {
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

/** Problema do horário escolhido, ou undefined. */
export function scheduleProblem(at: number | undefined, now = Date.now()): string | undefined {
  if (at === undefined) return "Escolha a data e a hora.";
  if (at < now + MIN_AHEAD_MS) return "Escolha um horário pelo menos 1 minuto à frente.";
  return undefined;
}

export function scheduledLabel(at: number): string {
  return `agendado para ${formatDateTime(at)}`;
}
