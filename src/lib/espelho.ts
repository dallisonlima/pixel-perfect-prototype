import {
  parseDate,
  toISO,
  janela,
  plantaoDoAcionamento,
  type Sobreaviso,
  type Acionamento,
} from "./db";

export interface LinhaEspelho {
  inicio: string; // "19:00"
  fim: string; // "18:50"
  descricao: string; // "Sobreaviso" ou justificativa
  tipo: "sobreaviso" | "acionamento";
  texto: string; // "08/10/2026 19:00 -> 19:50 = Sobreaviso" (data antes do horário)
}

export interface DiaEspelho {
  data: string; // "YYYY-MM-DD"
  dataFormatada: string; // "08/10/2026"
  diaSemana: string; // "Quinta-feira"
  linhas: LinhaEspelho[];
}

export interface PlantaoEspelho {
  id: string;
  dataPlantao: string; // "2026-10-08"
  dataInicioFormatada: string; // "08/10/2026"
  dataFimFormatada: string; // "09/10/2026"
  titulo: string; // "Plantão de 08/10/2026 a 09/10/2026"
  dias: DiaEspelho[];
  linhas: LinhaEspelho[];
  textoFormatado: string;
  foraDoPlantao: boolean;
}

export function fmtMinute(m: number): string {
  const h = Math.floor(m / 60);
  const min = m % 60;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export function gerarIntervalosDoDia(
  dayStartMin: number,
  dayEndMin: number,
  acionamentos: Array<{ start: number; end: number; desc: string }>,
  dataFormatada?: string,
): LinhaEspelho[] {
  const comData = (inicio: string, fim: string, descricao: string) =>
    `${dataFormatada ? `${dataFormatada} ` : ""}${inicio} -> ${fim} = ${descricao}`;
  const result: LinhaEspelho[] = [];
  let cursor = dayStartMin;

  const ordenados = [...acionamentos].sort((a, b) => a.start - b.start);

  for (const act of ordenados) {
    const actStart = Math.max(act.start, cursor);
    const actEnd = Math.min(act.end, dayEndMin);
    if (actStart > actEnd) continue;

    // Se há espaço antes do acionamento, cria faixa de Sobreaviso
    if (actStart > cursor) {
      const inicio = fmtMinute(cursor);
      const fim = fmtMinute(actStart - 1);
      const descricao = "Sobreaviso";
      result.push({
        inicio,
        fim,
        descricao,
        tipo: "sobreaviso",
        texto: comData(inicio, fim, descricao),
      });
    }

    // Faixa do acionamento
    const inicio = fmtMinute(actStart);
    const fim = fmtMinute(actEnd);
    const descricao = act.desc.trim() || "Acionamento";
    result.push({
      inicio,
      fim,
      descricao,
      tipo: "acionamento",
      texto: comData(inicio, fim, descricao),
    });

    cursor = actEnd + 1;
    if (cursor > dayEndMin) break;
  }

  // Faixa restante de Sobreaviso até o final do período do dia
  if (cursor <= dayEndMin) {
    const inicio = fmtMinute(cursor);
    const fim = fmtMinute(dayEndMin);
    const descricao = "Sobreaviso";
    result.push({
      inicio,
      fim,
      descricao,
      tipo: "sobreaviso",
      texto: comData(inicio, fim, descricao),
    });
  }

  return result;
}

const DIAS_SEMANA = [
  "Domingo",
  "Segunda-feira",
  "Terça-feira",
  "Quarta-feira",
  "Quinta-feira",
  "Sexta-feira",
  "Sábado",
];

function formatarDataBR(d: Date): string {
  const dia = String(d.getDate()).padStart(2, "0");
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const ano = d.getFullYear();
  return `${dia}/${mes}/${ano}`;
}

function minutosNoDia(ms: number) {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
}

/** Quebra a janela [inicio, fim) em segmentos civis (meia-noite), com fim exclusivo → último minuto = fim−1. */
function segmentosDaJanela(inicio: Date, fim: Date) {
  const segs: { data: Date; startMin: number; endMin: number }[] = [];
  let cursor = new Date(inicio);
  while (cursor < fim) {
    const virada = new Date(cursor);
    virada.setDate(virada.getDate() + 1);
    virada.setHours(0, 0, 0, 0);
    const ate = fim < virada ? new Date(fim) : virada;
    const startMin = minutosNoDia(cursor.getTime());
    // fim exclusivo: se o segmento termina na virada/fim exato, o último minuto exibido é o anterior
    const endExclusive = minutosNoDia(ate.getTime());
    const endMin =
      ate.getTime() === virada.getTime() || (ate.getHours() === 0 && ate.getMinutes() === 0 && ate > cursor)
        ? 23 * 60 + 59
        : Math.max(startMin, endExclusive - 1);
    if (endMin >= startMin) segs.push({ data: new Date(cursor), startMin, endMin });
    cursor = ate;
  }
  return segs;
}

export function gerarEspelhoPlantao(
  sobreaviso: Sobreaviso,
  todosAcionamentos: Acionamento[],
): PlantaoEspelho {
  const { inicio: janelaInicio, fim: janelaFim } = janela(sobreaviso);
  const segmentos = segmentosDaJanela(janelaInicio, janelaFim);

  // Só acionamentos que começam dentro deste plantão. Os demais vão para o bloco fora do plantão.
  const acs = todosAcionamentos.filter(
    (a) =>
      a.fim_acionamento !== null &&
      a.inicio_acionamento >= janelaInicio.getTime() &&
      a.inicio_acionamento < janelaFim.getTime(),
  );

  const dias: DiaEspelho[] = segmentos.map((seg) => {
    const diaIni = new Date(seg.data);
    diaIni.setHours(0, 0, 0, 0);
    const diaFim = new Date(diaIni);
    diaFim.setDate(diaFim.getDate() + 1);

    const segStartMs = diaIni.getTime() + seg.startMin * 60_000;
    const segEndMs = diaIni.getTime() + (seg.endMin + 1) * 60_000; // exclusivo após o último minuto

    const dayAcs: Array<{ start: number; end: number; desc: string }> = [];
    for (const ac of acs) {
      const acIni = ac.inicio_acionamento;
      const acFim = ac.fim_acionamento!;
      if (acIni >= segEndMs || acFim <= segStartMs) continue;

      const startMin =
        acIni <= segStartMs ? seg.startMin : minutosNoDia(Math.max(acIni, segStartMs));
      const clippedEnd = Math.min(acFim, segEndMs);
      const endMin =
        clippedEnd >= segEndMs
          ? seg.endMin
          : minutosNoDia(clippedEnd);

      dayAcs.push({ start: startMin, end: endMin, desc: ac.justificativa });
    }

    return {
      data: toISO(seg.data),
      dataFormatada: formatarDataBR(seg.data),
      diaSemana: DIAS_SEMANA[seg.data.getDay()] ?? "",
      linhas: gerarIntervalosDoDia(
        seg.startMin,
        seg.endMin,
        dayAcs,
        formatarDataBR(seg.data),
      ),
    };
  });

  const todasLinhas = dias.flatMap((d) => d.linhas);
  const textoFormatado = todasLinhas.map((l) => l.texto).join("\n");
  const d1 = segmentos[0]?.data ?? parseDate(sobreaviso.data);
  const dUltimo = segmentos[segmentos.length - 1]?.data ?? d1;

  return {
    id: sobreaviso.id,
    dataPlantao: sobreaviso.data,
    dataInicioFormatada: formatarDataBR(d1),
    dataFimFormatada: formatarDataBR(dUltimo),
    titulo:
      toISO(d1) === toISO(dUltimo)
        ? `Plantão de ${formatarDataBR(d1)}`
        : `Plantão de ${formatarDataBR(d1)} a ${formatarDataBR(dUltimo)}`,
    dias,
    linhas: todasLinhas,
    textoFormatado,
    foraDoPlantao: false,
  };
}

function linhaTrabalhada(inicio: Date, fim: Date, desc: string): LinhaEspelho {
  const ini = fmtMinute(inicio.getHours() * 60 + inicio.getMinutes());
  const acabouNaVirada =
    fim.getHours() === 0 && fim.getMinutes() === 0 && fim.getSeconds() === 0 && fim > inicio;
  const fimMin = acabouNaVirada ? 23 * 60 + 59 : fim.getHours() * 60 + fim.getMinutes();
  const horaFim = fmtMinute(fimMin);
  const descricao = desc.trim() || "Acionamento";
  return {
    inicio: ini,
    fim: horaFim,
    descricao,
    tipo: "acionamento",
    texto: `${formatarDataBR(inicio)} ${ini} -> ${horaFim} = ${descricao}`,
  };
}

// Quebra na meia-noite no mesmo formato do plantão (23:59 e continua 00:00), sem faixas de sobreaviso.
function trechosTrabalhados(inicioMs: number, fimMs: number, desc: string) {
  const partes: { data: string; linha: LinhaEspelho }[] = [];
  let cursor = new Date(inicioMs);
  const fim = new Date(fimMs);
  while (cursor < fim) {
    const virada = new Date(cursor);
    virada.setDate(virada.getDate() + 1);
    virada.setHours(0, 0, 0, 0);
    const ate = fim < virada ? fim : virada;
    partes.push({ data: toISO(cursor), linha: linhaTrabalhada(cursor, ate, desc) });
    cursor = ate;
  }
  return partes;
}

export function gerarEspelhoForaDoPlantao(
  sobreavisos: Sobreaviso[],
  todosAcionamentos: Acionamento[],
): PlantaoEspelho[] {
  const grupos = new Map<
    string,
    { ordem: number; partes: { data: string; linha: LinhaEspelho }[] }
  >();

  const avulsos = todosAcionamentos
    .filter((ac) => ac.fim_acionamento && !plantaoDoAcionamento(sobreavisos, ac))
    .sort((a, b) => a.inicio_acionamento - b.inicio_acionamento);

  for (const ac of avulsos) {
    const dia = toISO(new Date(ac.inicio_acionamento));
    const grupo = grupos.get(dia) ?? { ordem: ac.inicio_acionamento, partes: [] };
    grupo.ordem = Math.min(grupo.ordem, ac.inicio_acionamento);
    grupo.partes.push(
      ...trechosTrabalhados(ac.inicio_acionamento, ac.fim_acionamento!, ac.justificativa),
    );
    grupos.set(dia, grupo);
  }

  return [...grupos.entries()]
    .sort(([, a], [, b]) => a.ordem - b.ordem)
    .map(([dia, grupo]) => {
      const datas = [...new Set(grupo.partes.map((p) => p.data))].sort();
      const dias: DiaEspelho[] = datas.map((data) => {
        const d = parseDate(data);
        return {
          data,
          dataFormatada: formatarDataBR(d),
          diaSemana: DIAS_SEMANA[d.getDay()] ?? "",
          linhas: grupo.partes.filter((p) => p.data === data).map((p) => p.linha),
        };
      });
      const linhas = dias.flatMap((d) => d.linhas);
      const inicio = dias[0]!;
      const ultimo = dias[dias.length - 1]!;
      const titulo =
        datas.length > 1
          ? `Fora do plantão de ${inicio.dataFormatada} a ${ultimo.dataFormatada}`
          : `Fora do plantão · ${inicio.dataFormatada}`;
      return {
        id: `fora-${dia}`,
        dataPlantao: dia,
        dataInicioFormatada: inicio.dataFormatada,
        dataFimFormatada: ultimo.dataFormatada,
        titulo,
        dias,
        linhas,
        textoFormatado: linhas.map((l) => l.texto).join("\n"),
        foraDoPlantao: true,
      };
    });
}

// `mes` ("YYYY-MM") limita os plantões e o trabalho fora do plantão ao mês do relatório.
// A classificação usa todos os plantões, para não confundir a madrugada de um plantão do mês anterior.
export function gerarEspelhoMes(
  sobreavisos: Sobreaviso[],
  todosAcionamentos: Acionamento[],
  mes?: string,
): PlantaoEspelho[] {
  const doMes = (iso: string) => !mes || iso.startsWith(mes);
  const plantoes = [...sobreavisos]
    .filter((s) => doMes(s.data))
    .sort((a, b) => a.data.localeCompare(b.data))
    .map((s) => ({
      ordem: janela(s).inicio.getTime(),
      espelho: gerarEspelhoPlantao(s, todosAcionamentos),
    }));
  const fora = gerarEspelhoForaDoPlantao(sobreavisos, todosAcionamentos)
    .filter((espelho) => doMes(espelho.dataPlantao))
    .map((espelho) => ({
      ordem: parseDate(espelho.dataPlantao).getTime(),
      espelho,
    }));
  // Fora do plantão no mesmo dia civil vem antes do plantão, que começa à noite.
  return [...plantoes, ...fora].sort((a, b) => a.ordem - b.ordem).map((x) => x.espelho);
}
