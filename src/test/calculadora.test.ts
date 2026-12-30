import { describe, expect, it } from "vitest";
import {
  calcularPrevisao,
  cicloPagamento,
  configPadrao,
  splitDiurnoNoturno,
} from "@/lib/calculadora";
import { parseDate, type Acionamento, type Sobreaviso } from "@/lib/db";

const em = (iso: string, h: number, m = 0) => {
  const d = parseDate(iso);
  d.setHours(h, m, 0, 0);
  return d.getTime();
};

describe("ciclo de pagamento 16→15", () => {
  it("para abril usa 16/03 até 15/04", () => {
    expect(cicloPagamento("2026-04")).toEqual({
      de: "2026-03-16",
      ate: "2026-04-15",
      label: "16/03/2026 → 15/04/2026",
    });
  });

  it("cruza o ano em janeiro", () => {
    expect(cicloPagamento("2026-01").de).toBe("2025-12-16");
    expect(cicloPagamento("2026-01").ate).toBe("2026-01-15");
  });
});

describe("split diurno/noturno", () => {
  it("marca 22h–05h como noturno", () => {
    const { diurno, noturno } = splitDiurnoNoturno(
      em("2026-10-08", 21),
      em("2026-10-08", 23),
      22 * 60,
      5 * 60,
    );
    expect(diurno).toBeCloseTo(1, 5);
    expect(noturno).toBeCloseTo(1, 5);
  });
});

describe("previsão de pagamento", () => {
  it("paga sobreaviso líquido e HE+AN no acionamento noturno", () => {
    const cfg = {
      ...configPadrao(),
      salarioBruto: 2200,
      horasMes: 220, // R$ 10 / h
      fatorSobreaviso: 1 / 3,
      he50: 0.5,
      adicionalNoturno: 0.2,
    };

    // Plantão quinta 19→08 = 13h; acionamento 23:00–00:00 (1h noturna)
    const plantao: Sobreaviso = { id: "2026-04-09", data: "2026-04-09", tipo: "dia_semana" };
    const ac: Acionamento = {
      id: "1",
      sobreaviso_id: "2026-04-09",
      inicio_acionamento: em("2026-04-09", 23),
      fim_acionamento: em("2026-04-10", 0),
      justificativa: "incidente",
    };

    const r = calcularPrevisao("2026-04", [plantao], [ac], cfg);

    expect(r.ciclo.de).toBe("2026-03-16");
    expect(r.diasPlantao).toBe(1);
    expect(r.horasSobreavisoBrutas).toBe(13);
    expect(r.horasSobreavisoPagas).toBeCloseTo(12, 5);
    expect(r.horasTrabalho).toBeCloseTo(1, 5);
    expect(r.horasTrabalhoNoturnas).toBeCloseTo(1, 5);

    // Sobreaviso: 12h * 10 * 1/3 = 40
    expect(r.totalSobreaviso).toBeCloseTo(40, 5);
    // Trabalho noturno: 1h * 10 * 1.5 * 1.2 = 18
    expect(r.totalTrabalho).toBeCloseTo(18, 5);
    expect(r.totalVariaveis).toBeCloseTo(58, 5);
    expect(r.liquido).toBeCloseTo(2200 + 58, 5);
  });

  it("aplica desconto percentual sobre bruto + variáveis", () => {
    const cfg = {
      ...configPadrao(),
      salarioBruto: 1000,
      horasMes: 220,
      descontos: [{ id: "1", nome: "teste", tipo: "percentual" as const, valor: 10 }],
    };
    const r = calcularPrevisao("2026-04", [], [], cfg);
    expect(r.totalDescontos).toBeCloseTo(100, 5);
    expect(r.liquido).toBeCloseTo(900, 5);
  });

  it("usa HE 100% em domingo", () => {
    const cfg = { ...configPadrao(), salarioBruto: 2200, horasMes: 220 };
    // 2026-04-12 é domingo
    const plantao: Sobreaviso = { id: "2026-04-12", data: "2026-04-12", tipo: "domingo" };
    const ac: Acionamento = {
      id: "1",
      sobreaviso_id: "2026-04-12",
      inicio_acionamento: em("2026-04-12", 10),
      fim_acionamento: em("2026-04-12", 11),
      justificativa: "chamado",
    };
    const r = calcularPrevisao("2026-04", [plantao], [ac], cfg);
    // 1h * 10 * (1+1) = 20 (HE 100%, diurno)
    expect(r.totalTrabalho).toBeCloseTo(20, 5);
  });
});
