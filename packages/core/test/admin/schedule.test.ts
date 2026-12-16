import { describe, expect, it } from "vitest";
import { defaultSchedule, fromLocalInput, scheduleProblem, toLocalInput } from "../../src/admin/collections/schedule";

describe("agendamento no painel", () => {
  it("datetime-local ida e volta na hora local, sem segundos", () => {
    const at = new Date(2027, 0, 5, 9, 30).getTime();
    expect(toLocalInput(at)).toBe("2027-01-05T09:30");
    expect(fromLocalInput("2027-01-05T09:30")).toBe(at);
    expect(fromLocalInput("")).toBeUndefined();
    expect(fromLocalInput("ontem")).toBeUndefined();
  });

  it("sugere amanhã às 9h", () => {
    const now = new Date(2026, 11, 16, 20, 15).getTime();
    expect(defaultSchedule(now)).toBe(new Date(2026, 11, 17, 9, 0).getTime());
  });

  it("recusa vazio e horário a menos de 1 minuto", () => {
    const now = Date.now();
    expect(scheduleProblem(undefined, now)).toMatch(/data e a hora/);
    expect(scheduleProblem(now + 30_000, now)).toMatch(/1 minuto/);
    expect(scheduleProblem(now + 120_000, now)).toBeUndefined();
  });
});
