// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { demoGateKeyRequested } from "../../src/admin/data/demo-flag";

beforeEach(() => sessionStorage.clear());

describe("demonstração no modo gatekey (flag ?auth=gatekey)", () => {
  it("fica no modo senha por padrão", () => {
    expect(demoGateKeyRequested("")).toBe(false);
    expect(demoGateKeyRequested("?auth=senha")).toBe(false);
  });

  it("liga com ?auth=gatekey e lembra na aba, até pedir ?auth=senha", () => {
    expect(demoGateKeyRequested("?auth=gatekey")).toBe(true);
    expect(demoGateKeyRequested("")).toBe(true);
    expect(demoGateKeyRequested("?auth=senha")).toBe(false);
    expect(demoGateKeyRequested("")).toBe(false);
  });
});
