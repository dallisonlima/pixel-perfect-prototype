import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { Shell } from "@/components/Shell";
import {
  badgeHorario,
  db,
  diaDoAcionamento,
  fmtMinClock,
  horaParaMin,
  horarioPadrao,
  plantaoDoAcionamento,
  resolucaoHorario,
  toISO,
  tipoDe,
  type Sobreaviso,
  type Tipo,
} from "@/lib/db";

export const Route = createFileRoute("/calendario")({
  head: () => ({
    meta: [
      { title: "Calendário — Ponto de Sobreaviso" },
      { name: "description", content: "Marque os dias em que você estará de sobreaviso." },
      { property: "og:title", content: "Calendário — Ponto de Sobreaviso" },
      { property: "og:description", content: "Marque os dias em que você estará de sobreaviso." },
    ],
  }),
  component: Calendario,
});

const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

type Preset = "padrao" | "feriado" | "custom";

export function Calendario() {
  const [ref, setRef] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [plantoes, setPlantoes] = useState<Map<string, Sobreaviso>>(new Map());
  const [avulsos, setAvulsos] = useState<Set<string>>(new Set());
  const [lancados, setLancados] = useState<Set<string>>(new Set());
  const [editando, setEditando] = useState<string | null>(null);
  const [periodo, setPeriodo] = useState(false);

  const load = async () => {
    const [s, a] = await Promise.all([db.allSobreavisos(), db.allAcionamentos()]);
    setPlantoes(new Map(s.map((x) => [x.data, x])));
    setAvulsos(
      new Set(a.filter((x) => !plantaoDoAcionamento(s, x)).map((x) => diaDoAcionamento(s, x))),
    );
    const dias = new Set(s.filter((x) => x.lancado).map((x) => x.data));
    const porDia = new Map<string, boolean>();
    for (const x of a) {
      if (!x.fim_acionamento) continue;
      const dia = diaDoAcionamento(s, x);
      if (s.some((p) => p.data === dia)) continue;
      porDia.set(dia, (porDia.get(dia) ?? true) && !!x.lancado);
    }
    for (const [dia, ok] of porDia) if (ok) dias.add(dia);
    setLancados(dias);
  };
  useEffect(() => {
    load();
  }, []);

  const first = ref.getDay();
  const total = new Date(ref.getFullYear(), ref.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [
    ...Array(first).fill(null),
    ...Array.from({ length: total }, (_, i) => new Date(ref.getFullYear(), ref.getMonth(), i + 1)),
  ];
  const hoje = toISO(new Date());
  const shift = (n: number) => setRef(new Date(ref.getFullYear(), ref.getMonth() + n, 1));

  return (
    <Shell>
      <div className="mb-6 flex items-center justify-between">
        <button className="btn-ghost" onClick={() => shift(-1)}>
          ←
        </button>
        <h1 className="text-2xl font-semibold capitalize">
          {ref.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}
        </h1>
        <button className="btn-ghost" onClick={() => shift(1)}>
          →
        </button>
      </div>
      <div className="mb-4 flex justify-end">
        <button className="btn-ghost" onClick={() => setPeriodo(true)}>
          Marcar período
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
        {DIAS.map((d) => (
          <div key={d} className="pb-1 text-center font-mono text-xs text-muted-foreground">
            {d}
          </div>
        ))}
        {cells.map((d, i) => {
          if (!d) return <div key={i} />;
          const iso = toISO(d);
          const plantao = plantoes.get(iso);
          const on = !!plantao;
          const avulso = avulsos.has(iso);
          const lancado = lancados.has(iso);
          const dicas = [
            plantao?.nota,
            avulso && "Horas registradas fora do plantão",
            lancado && "Lançado na plataforma oficial",
          ].filter(Boolean);
          return (
            <button
              key={iso}
              onClick={() => setEditando(iso)}
              title={dicas.length ? dicas.join(" · ") : "Editar plantão do dia"}
              className={`day ${on ? "day-on" : avulso ? "day-extra" : ""} ${iso === hoje ? "day-today" : ""}`}
            >
              {lancado && (
                <span className="day-lancado" aria-label="Lançado na plataforma oficial">
                  <Check className="h-2.5 w-2.5" strokeWidth={3.5} />
                </span>
              )}
              <span className="font-mono">{d.getDate()}</span>
              {on && plantao ? (
                <span className="text-[10px] opacity-80">
                  {badgeHorario(plantao)}
                  {avulso && <span className="ml-1 text-info">●</span>}
                </span>
              ) : (
                avulso && <span className="text-[10px] opacity-80">extra</span>
              )}
            </button>
          );
        })}
      </div>
      <p className="mt-6 text-sm text-muted-foreground">
        Toque em um dia para marcar ou editar o horário. Padrão: dias úteis 19h→08h; sábado e
        domingo 08h→08h (24h). Use feriado, horário personalizado ou “Marcar período” para
        coberturas.
      </p>
      <div className="panel mt-4 space-y-3">
        <h2 className="font-mono text-xs tracking-widest text-muted-foreground">LEGENDA</h2>
        <ul className="grid gap-2.5 text-sm sm:grid-cols-2">
          <li className="flex items-center gap-2.5">
            <span className="h-4 w-4 shrink-0 rounded bg-primary" />
            Plantão marcado
          </li>
          <li className="flex items-center gap-2.5">
            <span className="h-4 w-4 shrink-0 rounded bg-info" />
            Horas fora do plantão (ex: trabalho agendado)
          </li>
          <li className="flex items-center gap-2.5">
            <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-success text-background">
              <Check className="h-2.5 w-2.5" strokeWidth={3.5} />
            </span>
            Dia lançado na plataforma oficial, inclusive plantão sem acionamento
          </li>
          <li className="flex items-center gap-2.5">
            <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-primary">
              <span className="h-1.5 w-1.5 rounded-full bg-info" />
            </span>
            Plantão com horas fora do plantão no mesmo dia
          </li>
          <li className="flex items-center gap-2.5">
            <span className="h-4 w-4 shrink-0 rounded ring-2 ring-ring/50" />
            Hoje
          </li>
        </ul>
      </div>

      {editando && (
        <DiaEditor
          data={editando}
          existente={plantoes.get(editando)}
          onClose={() => setEditando(null)}
          onSaved={async () => {
            setEditando(null);
            await load();
          }}
        />
      )}
      {periodo && (
        <PeriodoEditor
          mesRef={ref}
          onClose={() => setPeriodo(false)}
          onSaved={async () => {
            setPeriodo(false);
            await load();
          }}
        />
      )}
    </Shell>
  );
}

function presetDe(s: Sobreaviso | undefined): Preset {
  if (!s) return "padrao";
  if (s.tipo === "feriado") return "feriado";
  if (s.tipo === "custom" || (s.inicioMin != null && s.fimMin != null)) return "custom";
  return "padrao";
}

function DiaEditor({
  data,
  existente,
  onClose,
  onSaved,
}: {
  data: string;
  existente?: Sobreaviso;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [preset, setPreset] = useState<Preset>(() => presetDe(existente));
  const inicial = existente ? resolucaoHorario(existente) : horarioPadrao(data);
  const [inicio, setInicio] = useState(fmtMinClock(inicial.inicioMin));
  const [fim, setFim] = useState(fmtMinClock(inicial.fimMin));
  const [proximoDia, setProximoDia] = useState(inicial.fimDiaOffset === 1);
  const [nota, setNota] = useState(existente?.nota ?? "");
  const [erro, setErro] = useState("");

  const aplicarPreset = (p: Preset) => {
    setPreset(p);
    if (p === "padrao") {
      const h = horarioPadrao(data);
      setInicio(fmtMinClock(h.inicioMin));
      setFim(fmtMinClock(h.fimMin));
      setProximoDia(true);
    } else if (p === "feriado") {
      const h = horarioPadrao(data, "feriado");
      setInicio(fmtMinClock(h.inicioMin));
      setFim(fmtMinClock(h.fimMin));
      setProximoDia(true);
    }
  };

  const parseHora = (v: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h > 23 || min > 59) return null;
    return horaParaMin(h, min);
  };

  const salvar = async () => {
    const inicioMin = parseHora(inicio);
    const fimMin = parseHora(fim);
    if (inicioMin == null || fimMin == null) {
      setErro("Use horários no formato HH:MM.");
      return;
    }
    const fimDiaOffset: 0 | 1 = proximoDia ? 1 : 0;
    if (fimDiaOffset === 0 && fimMin <= inicioMin) {
      setErro("No mesmo dia, o fim precisa ser depois do início.");
      return;
    }

    let tipo: Tipo;
    let storeInicio: number | undefined;
    let storeFim: number | undefined;
    let storeOffset: 0 | 1 | undefined;

    if (preset === "feriado") {
      tipo = "feriado";
    } else if (preset === "padrao") {
      tipo = tipoDe(data);
    } else {
      tipo = "custom";
      storeInicio = inicioMin;
      storeFim = fimMin;
      storeOffset = fimDiaOffset;
    }

    // Feriado e padrão não precisam gravar minutos (janela deriva do tipo),
    // mas se o usuário mexeu nos campos em "personalizado", gravamos tudo.
    if (preset === "custom") {
      /* already set */
    } else if (preset === "feriado") {
      const h = horarioPadrao(data, "feriado");
      if (inicioMin !== h.inicioMin || fimMin !== h.fimMin || fimDiaOffset !== 1) {
        tipo = "custom";
        storeInicio = inicioMin;
        storeFim = fimMin;
        storeOffset = fimDiaOffset;
      }
    }

    const salvo: Sobreaviso = { id: data, data, tipo };
    if (storeInicio != null && storeFim != null) {
      salvo.inicioMin = storeInicio;
      salvo.fimMin = storeFim;
      salvo.fimDiaOffset = storeOffset;
    }
    if (nota.trim()) salvo.nota = nota.trim();
    if (existente?.lancado) salvo.lancado = true;
    await db.putSobreaviso(salvo);
    onSaved();
  };

  const remover = async () => {
    if (!existente) {
      onClose();
      return;
    }
    await db.deleteSobreaviso(data);
    onSaved();
  };

  const quando = new Date(`${data}T12:00`).toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur">
      <div className="panel max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto">
        <div>
          <h2 className="text-xl font-semibold capitalize">{quando}</h2>
          <p className="text-sm text-muted-foreground">Defina o plantão deste dia.</p>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm text-muted-foreground">Tipo</legend>
          {(
            [
              ["padrao", "Padrão do dia"],
              ["feriado", "Feriado / integral (08h→08h)"],
              ["custom", "Horário personalizado"],
            ] as const
          ).map(([id, label]) => (
            <label key={id} className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                name="preset"
                checked={preset === id}
                onChange={() => aplicarPreset(id)}
              />
              {label}
            </label>
          ))}
        </fieldset>

        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1 text-sm">
            <span className="text-muted-foreground">Início</span>
            <input
              className="field"
              type="time"
              value={inicio}
              disabled={preset !== "custom"}
              onChange={(e) => {
                setInicio(e.target.value);
                setPreset("custom");
              }}
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="text-muted-foreground">Fim</span>
            <input
              className="field"
              type="time"
              value={fim}
              disabled={preset !== "custom"}
              onChange={(e) => {
                setFim(e.target.value);
                setPreset("custom");
              }}
            />
          </label>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={proximoDia}
            disabled={preset !== "custom"}
            onChange={(e) => {
              setProximoDia(e.target.checked);
              setPreset("custom");
            }}
          />
          Termina no dia seguinte
        </label>

        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">Nota (opcional)</span>
          <input
            className="field"
            value={nota}
            onChange={(e) => setNota(e.target.value)}
            placeholder="Ex.: cobertura do João"
          />
        </label>

        {erro && <p className="text-sm text-destructive">{erro}</p>}

        <div className="flex flex-wrap justify-between gap-2">
          <button className="btn-ghost text-destructive" onClick={remover}>
            {existente ? "Remover plantão" : "Cancelar"}
          </button>
          <div className="flex gap-2">
            {existente && (
              <button className="btn-ghost" onClick={onClose}>
                Fechar
              </button>
            )}
            {!existente && (
              <button className="btn-ghost" onClick={onClose}>
                Cancelar
              </button>
            )}
            <button className="btn-primary" onClick={salvar}>
              Salvar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function PeriodoEditor({
  mesRef,
  onClose,
  onSaved,
}: {
  mesRef: Date;
  onClose: () => void;
  onSaved: () => void;
}) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const mesIso = `${mesRef.getFullYear()}-${pad(mesRef.getMonth() + 1)}`;
  const [de, setDe] = useState(`${mesIso}-01`);
  const [ate, setAte] = useState(
    `${mesIso}-${pad(new Date(mesRef.getFullYear(), mesRef.getMonth() + 1, 0).getDate())}`,
  );
  const [preset, setPreset] = useState<Preset>("padrao");
  const [inicio, setInicio] = useState("19:00");
  const [fim, setFim] = useState("08:00");
  const [proximoDia, setProximoDia] = useState(true);
  const [nota, setNota] = useState("");
  const [erro, setErro] = useState("");

  const aplicarPreset = (p: Preset) => {
    setPreset(p);
    if (p === "padrao") {
      setInicio("19:00");
      setFim("08:00");
      setProximoDia(true);
    } else if (p === "feriado") {
      setInicio("08:00");
      setFim("08:00");
      setProximoDia(true);
    }
  };

  const parseHora = (v: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h > 23 || min > 59) return null;
    return horaParaMin(h, min);
  };

  const salvar = async () => {
    if (ate < de) {
      setErro("A data final deve ser depois da inicial.");
      return;
    }
    const inicioMin = parseHora(inicio);
    const fimMin = parseHora(fim);
    if (inicioMin == null || fimMin == null) {
      setErro("Use horários no formato HH:MM.");
      return;
    }
    const fimDiaOffset: 0 | 1 = proximoDia ? 1 : 0;
    if (fimDiaOffset === 0 && fimMin <= inicioMin) {
      setErro("No mesmo dia, o fim precisa ser depois do início.");
      return;
    }

    const modelo: Omit<Sobreaviso, "id" | "data"> =
      preset === "feriado"
        ? { tipo: "feriado", nota: nota.trim() || undefined }
        : preset === "padrao"
          ? { tipo: "dia_semana", nota: nota.trim() || undefined }
          : {
              tipo: "custom",
              inicioMin,
              fimMin,
              fimDiaOffset,
              nota: nota.trim() || undefined,
            };

    try {
      await db.marcarPeriodo(de, ate, modelo);
      onSaved();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível marcar o período.");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur">
      <div className="panel max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto">
        <div>
          <h2 className="text-xl font-semibold">Marcar período</h2>
          <p className="text-sm text-muted-foreground">
            Útil para coberturas ou vários dias seguidos com o mesmo horário.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1 text-sm">
            <span className="text-muted-foreground">De</span>
            <input className="field" type="date" value={de} onChange={(e) => setDe(e.target.value)} />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="text-muted-foreground">Até</span>
            <input
              className="field"
              type="date"
              value={ate}
              onChange={(e) => setAte(e.target.value)}
            />
          </label>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm text-muted-foreground">Horário</legend>
          {(
            [
              ["padrao", "Padrão de cada dia"],
              ["feriado", "Integral / feriado (08h→08h)"],
              ["custom", "Horário personalizado"],
            ] as const
          ).map(([id, label]) => (
            <label key={id} className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                name="periodo-preset"
                checked={preset === id}
                onChange={() => aplicarPreset(id)}
              />
              {label}
            </label>
          ))}
        </fieldset>

        {preset === "custom" && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1 text-sm">
                <span className="text-muted-foreground">Início</span>
                <input
                  className="field"
                  type="time"
                  value={inicio}
                  onChange={(e) => setInicio(e.target.value)}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="text-muted-foreground">Fim</span>
                <input
                  className="field"
                  type="time"
                  value={fim}
                  onChange={(e) => setFim(e.target.value)}
                />
              </label>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={proximoDia}
                onChange={(e) => setProximoDia(e.target.checked)}
              />
              Termina no dia seguinte
            </label>
          </>
        )}

        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">Nota (opcional)</span>
          <input
            className="field"
            value={nota}
            onChange={(e) => setNota(e.target.value)}
            placeholder="Ex.: cobertura férias"
          />
        </label>

        {erro && <p className="text-sm text-destructive">{erro}</p>}

        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn-primary" onClick={salvar}>
            Marcar dias
          </button>
        </div>
      </div>
    </div>
  );
}
