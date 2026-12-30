import { describe, expect, it } from "vitest";
import {
  badgeHorario,
  horaParaMin,
  janela,
  plantaoDoAcionamento,
  type Sobreaviso,
} from "@/lib/db";
import { gerarEspelhoPlantao } from "@/lib/espelho";
import { parseDate } from "@/lib/db";

describe("horário customizado e feriado", () => {
  it("feriado usa janela integral 08h→08h mesmo em dia útil", () => {
    const s: Sobreaviso = { id: "2026-10-08", data: "2026-10-08", tipo: "feriado" };
    const j = janela(s);
    expect(j.inicio.getHours()).toBe(8);
    expect(j.fim.getHours()).toBe(8);
    expect(j.horas).toBe(24);
    expect(badgeHorario(s)).toBe("24h");
  });

  it("respeita início e fim personalizados cruzando a meia-noite", () => {
    const s: Sobreaviso = {
      id: "2026-10-08",
      data: "2026-10-08",
      tipo: "custom",
      inicioMin: horaParaMin(4),
      fimMin: horaParaMin(4),
      fimDiaOffset: 1,
    };
    const j = janela(s);
    expect(j.inicio.getHours()).toBe(4);
    expect(j.fim.getDate()).toBe(9);
    expect(j.fim.getHours()).toBe(4);
    expect(j.horas).toBe(24);
    expect(badgeHorario(s)).toBe("04:00→04:00");
  });

  it("gera espelho para plantão 04h→04h", () => {
    const s: Sobreaviso = {
      id: "2026-10-08",
      data: "2026-10-08",
      tipo: "custom",
      inicioMin: horaParaMin(4),
      fimMin: horaParaMin(4),
      fimDiaOffset: 1,
    };
    const espelho = gerarEspelhoPlantao(s, []);
    expect(espelho.linhas.map((l) => l.texto)).toEqual([
      "08/10/2026 04:00 -> 23:59 = Sobreaviso",
      "09/10/2026 00:00 -> 03:59 = Sobreaviso",
    ]);
  });

  it("cobertura no mesmo dia (14h–18h)", () => {
    const s: Sobreaviso = {
      id: "2026-10-08",
      data: "2026-10-08",
      tipo: "custom",
      inicioMin: horaParaMin(14),
      fimMin: horaParaMin(18),
      fimDiaOffset: 0,
    };
    const j = janela(s);
    expect(j.horas).toBe(4);
    expect(badgeHorario(s)).toBe("14:00–18:00");

    const dentro = { inicio_acionamento: parseDate("2026-10-08").setHours(15, 0, 0, 0) };
    const fora = { inicio_acionamento: parseDate("2026-10-08").setHours(19, 0, 0, 0) };
    expect(plantaoDoAcionamento([s], dentro)).toBe(s);
    expect(plantaoDoAcionamento([s], fora)).toBeUndefined();

    expect(gerarEspelhoPlantao(s, []).linhas.map((l) => l.texto)).toEqual([
      "08/10/2026 14:00 -> 17:59 = Sobreaviso",
    ]);
  });
});
