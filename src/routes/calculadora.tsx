import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type ChangeEvent } from "react";
import { Shell } from "@/components/Shell";
import { MonthPicker } from "@/components/DatePickers";
import {
  calcularPrevisao,
  cicloPagamento,
  configPadrao,
  fmtBRL,
  mesPagamentoAtual,
  type ConfigCalculadora,
  type DescontoConfig,
} from "@/lib/calculadora";
import { db, fmtHoras, type Acionamento, type Sobreaviso } from "@/lib/db";

export const Route = createFileRoute("/calculadora")({
  head: () => ({
    meta: [
      { title: "Calculadora — Ponto de Sobreaviso" },
      {
        name: "description",
        content: "Previsão de recebimento no ciclo 16→15 com sobreaviso, HE e adicional noturno.",
      },
      { property: "og:title", content: "Calculadora — Ponto de Sobreaviso" },
    ],
  }),
  component: CalculadoraPage,
});

function mergeConfig(raw: Record<string, unknown> | null | undefined): ConfigCalculadora {
  const base = configPadrao();
  if (!raw) return base;
  return {
    ...base,
    ...raw,
    id: "calculadora",
    descontos: Array.isArray(raw.descontos)
      ? (raw.descontos as DescontoConfig[])
      : base.descontos,
  };
}

export function CalculadoraPage() {
  const [mes, setMes] = useState(() => mesPagamentoAtual());
  const [cfg, setCfg] = useState<ConfigCalculadora>(configPadrao);
  const [s, setS] = useState<Sobreaviso[]>([]);
  const [a, setA] = useState<Acionamento[]>([]);
  const [ready, setReady] = useState(false);
  const [salvo, setSalvo] = useState("");
  const [paramsAbertos, setParamsAbertos] = useState(false);

  useEffect(() => {
    Promise.all([
      db.allSobreavisos(),
      db.allAcionamentos(),
      db.getConfig<ConfigCalculadora>("calculadora"),
    ]).then(([plantoes, acs, config]) => {
      setS(plantoes);
      setA(acs);
      setCfg(mergeConfig(config as unknown as Record<string, unknown> | null));
      setReady(true);
      if (!config || !(config as ConfigCalculadora).salarioBruto) setParamsAbertos(true);
    });
  }, []);

  const salvar = async () => {
    await db.putConfig(cfg);
    setSalvo("Parâmetros salvos neste navegador.");
    setTimeout(() => setSalvo(""), 2500);
  };

  if (!ready) {
    return (
      <Shell>
        <p className="text-muted-foreground">Carregando…</p>
      </Shell>
    );
  }

  const r = calcularPrevisao(mes, s, a, cfg);
  const ciclo = cicloPagamento(mes);

  const setNum = (campo: keyof ConfigCalculadora) => (e: ChangeEvent<HTMLInputElement>) => {
    const v = Number(e.target.value.replace(",", "."));
    setCfg((c) => ({ ...c, [campo]: Number.isFinite(v) ? v : 0 }));
  };

  const setPct =
    (campo: "fatorSobreaviso" | "he50" | "he100" | "adicionalNoturno") =>
    (e: ChangeEvent<HTMLInputElement>) => {
      const v = Number(e.target.value.replace(",", "."));
      setCfg((c) => ({ ...c, [campo]: Number.isFinite(v) ? v / 100 : 0 }));
    };

  return (
    <Shell>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Calculadora</h1>
          <p className="text-sm text-muted-foreground">
            Folha fecha dia 15 · ciclo {ciclo.label}
          </p>
        </div>
        <MonthPicker value={mes} onChange={setMes} />
      </div>

      <div className="panel mb-6 space-y-3">
        <button
          type="button"
          className="flex w-full items-center justify-between text-left"
          onClick={() => setParamsAbertos((v) => !v)}
        >
          <span className="font-mono text-xs tracking-widest text-muted-foreground">
            PARÂMETROS
          </span>
          <span className="text-sm text-muted-foreground">{paramsAbertos ? "ocultar" : "editar"}</span>
        </button>

        {paramsAbertos && (
          <div className="space-y-4 border-t border-border pt-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-sm">
                <span className="text-muted-foreground">Salário bruto (R$)</span>
                <input
                  className="field"
                  type="number"
                  min={0}
                  step={0.01}
                  value={cfg.salarioBruto || ""}
                  onChange={setNum("salarioBruto")}
                  placeholder="0,00"
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="text-muted-foreground">Horas/mês (divisor)</span>
                <input
                  className="field"
                  type="number"
                  min={1}
                  step={1}
                  value={cfg.horasMes || ""}
                  onChange={setNum("horasMes")}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="text-muted-foreground">Sobreaviso (% da hora)</span>
                <input
                  className="field"
                  type="number"
                  min={0}
                  step={0.01}
                  value={+(cfg.fatorSobreaviso * 100).toFixed(4)}
                  onChange={setPct("fatorSobreaviso")}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="text-muted-foreground">HE dia comum (%)</span>
                <input
                  className="field"
                  type="number"
                  min={0}
                  step={1}
                  value={+(cfg.he50 * 100).toFixed(2)}
                  onChange={setPct("he50")}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="text-muted-foreground">HE domingo/feriado (%)</span>
                <input
                  className="field"
                  type="number"
                  min={0}
                  step={1}
                  value={+(cfg.he100 * 100).toFixed(2)}
                  onChange={setPct("he100")}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="text-muted-foreground">Adicional noturno (%)</span>
                <input
                  className="field"
                  type="number"
                  min={0}
                  step={1}
                  value={+(cfg.adicionalNoturno * 100).toFixed(2)}
                  onChange={setPct("adicionalNoturno")}
                />
              </label>
            </div>

            <p className="text-xs text-muted-foreground">
              Valor da hora: {fmtBRL(r.valorHora)} · Noturno padrão 22h–05h · HE 100% em domingo ou
              plantão marcado como feriado.
            </p>

            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={cfg.anSobreaviso}
                onChange={(e) => setCfg((c) => ({ ...c, anSobreaviso: e.target.checked }))}
              />
              Aplicar adicional noturno também no sobreaviso (não só no acionamento)
            </label>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium">Descontos</h3>
                <button
                  type="button"
                  className="btn-ghost text-sm"
                  onClick={() =>
                    setCfg((c) => ({
                      ...c,
                      descontos: [
                        ...c.descontos,
                        { id: crypto.randomUUID(), nome: "", tipo: "fixo", valor: 0 },
                      ],
                    }))
                  }
                >
                  + Desconto
                </button>
              </div>
              {cfg.descontos.length === 0 && (
                <p className="text-sm text-muted-foreground">Nenhum desconto cadastrado.</p>
              )}
              <ul className="space-y-2">
                {cfg.descontos.map((d, i) => (
                  <li key={d.id} className="grid grid-cols-[1fr_auto_7rem_auto] items-end gap-2">
                    <label className="block space-y-1 text-sm">
                      <span className="text-muted-foreground">Nome</span>
                      <input
                        className="field"
                        value={d.nome}
                        placeholder="Ex.: VT, plano"
                        onChange={(e) => {
                          const nome = e.target.value;
                          setCfg((c) => {
                            const descontos = [...c.descontos];
                            descontos[i] = { ...d, nome };
                            return { ...c, descontos };
                          });
                        }}
                      />
                    </label>
                    <label className="block space-y-1 text-sm">
                      <span className="text-muted-foreground">Tipo</span>
                      <select
                        className="field"
                        value={d.tipo}
                        onChange={(e) => {
                          const tipo = e.target.value as DescontoConfig["tipo"];
                          setCfg((c) => {
                            const descontos = [...c.descontos];
                            descontos[i] = { ...d, tipo };
                            return { ...c, descontos };
                          });
                        }}
                      >
                        <option value="fixo">R$</option>
                        <option value="percentual">%</option>
                      </select>
                    </label>
                    <label className="block space-y-1 text-sm">
                      <span className="text-muted-foreground">Valor</span>
                      <input
                        className="field"
                        type="number"
                        min={0}
                        step={0.01}
                        value={d.valor || ""}
                        onChange={(e) => {
                          const valor = Number(e.target.value.replace(",", "."));
                          setCfg((c) => {
                            const descontos = [...c.descontos];
                            descontos[i] = { ...d, valor: Number.isFinite(valor) ? valor : 0 };
                            return { ...c, descontos };
                          });
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      className="btn-ghost text-destructive"
                      onClick={() =>
                        setCfg((c) => ({
                          ...c,
                          descontos: c.descontos.filter((x) => x.id !== d.id),
                        }))
                      }
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                Desconto % incide sobre salário bruto + variáveis do ciclo.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn-primary" onClick={salvar}>
                Salvar parâmetros
              </button>
              {salvo && <span className="text-sm text-success">{salvo}</span>}
            </div>
          </div>
        )}

        {!paramsAbertos && (
          <p className="text-sm text-muted-foreground">
            Bruto {fmtBRL(cfg.salarioBruto)} · hora {fmtBRL(r.valorHora)} · sobreaviso{" "}
            {(cfg.fatorSobreaviso * 100).toFixed(2)}% · HE {(cfg.he50 * 100).toFixed(0)}%/
            {(cfg.he100 * 100).toFixed(0)}% · AN {(cfg.adicionalNoturno * 100).toFixed(0)}%
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Dias de plantão" value={String(r.diasPlantao)} />
        <Stat label="Sobreaviso pago" value={fmtHoras(r.horasSobreavisoPagas)} />
        <Stat label="Horas trabalhadas" value={fmtHoras(r.horasTrabalho)} accent="primary" />
        <Stat label="Destas, noturnas" value={fmtHoras(r.horasTrabalhoNoturnas)} accent="info" />
      </div>

      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <div className="panel space-y-3">
          <h2 className="font-mono text-xs tracking-widest text-muted-foreground">PREVISTO</h2>
          <Row label="Salário bruto" value={fmtBRL(r.salarioBruto)} />
          <Row label="Sobreaviso" value={fmtBRL(r.totalSobreaviso)} />
          <Row label="Acionamentos / extras" value={fmtBRL(r.totalTrabalho)} />
          <Row label="Total variáveis" value={fmtBRL(r.totalVariaveis)} />
          <Row label="Bruto do mês" value={fmtBRL(r.totalBruto)} strong />
          {r.descontosDetalhe.map((d) => (
            <Row key={d.nome + d.valor} label={`− ${d.nome}`} value={fmtBRL(d.valor)} muted />
          ))}
          <Row label="Líquido estimado" value={fmtBRL(r.liquido)} strong accent />
        </div>

        <div className="panel space-y-3">
          <h2 className="font-mono text-xs tracking-widest text-muted-foreground">DETALHE</h2>
          {r.faixas.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Sem plantões ou acionamentos neste ciclo. Marque o calendário e registre os
              acionamentos para ver a previsão.
            </p>
          ) : (
            <ul className="space-y-2 text-sm">
              {r.faixas.map((f) => (
                <li
                  key={f.label + f.valorHoraEfetivo}
                  className="flex items-start justify-between gap-3 border-b border-border/50 pb-2"
                >
                  <div>
                    <p className="font-medium">{f.label}</p>
                    <p className="text-muted-foreground">
                      {fmtHoras(f.horas)} · {fmtBRL(f.valorHoraEfetivo)}/h
                    </p>
                  </div>
                  <span className="font-mono tabular-nums">{fmtBRL(f.total)}</span>
                </li>
              ))}
            </ul>
          )}
          {r.horasFora > 0 && (
            <p className="text-xs text-muted-foreground">
              Inclui {fmtHoras(r.horasFora)} trabalhadas fora do plantão no ciclo.
            </p>
          )}
        </div>
      </div>

      <p className="mt-6 text-sm text-muted-foreground">
        Estimativa com base nos lançamentos locais. O sobreaviso pago é a janela do plantão menos o
        tempo acionado (sem pagar as duas coisas no mesmo minuto). Confira os percentuais com a sua
        convenção/contrato.
      </p>
    </Shell>
  );
}

function Stat({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: "primary" | "info";
}) {
  return (
    <div className="panel space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={`font-mono text-xl tabular-nums ${
          accent === "primary" ? "text-primary" : accent === "info" ? "text-info" : ""
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function Row({
  label,
  value,
  strong,
  muted,
  accent,
}: {
  label: string;
  value: string;
  strong?: boolean;
  muted?: boolean;
  accent?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <span className={muted ? "text-muted-foreground" : ""}>{label}</span>
      <span
        className={`font-mono tabular-nums ${strong ? "text-base font-semibold" : ""} ${
          accent ? "text-primary" : muted ? "text-muted-foreground" : ""
        }`}
      >
        {value}
      </span>
    </div>
  );
}
