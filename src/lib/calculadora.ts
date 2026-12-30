import {
  janela,
  parseDate,
  plantaoDoAcionamento,
  toISO,
  type Acionamento,
  type Sobreaviso,
} from "./db";

export interface DescontoConfig {
  id: string;
  nome: string;
  /** valor em R$ (fixo) ou percentual sobre (salário + variáveis) */
  tipo: "fixo" | "percentual";
  valor: number;
}

export interface ConfigCalculadora {
  id: "calculadora";
  salarioBruto: number;
  /** Divisor do salário para valor da hora (ex.: 220). */
  horasMes: number;
  /** Fração da hora paga em sobreaviso puro (padrão 1/3). */
  fatorSobreaviso: number;
  /** Adicional de HE em dia comum (0.5 = +50%). */
  he50: number;
  /** Adicional de HE em domingo/feriado (1 = +100%). */
  he100: number;
  /** Adicional noturno (0.2 = +20%). */
  adicionalNoturno: number;
  /** Início do período noturno em minutos desde 00:00 (padrão 22:00). */
  inicioNoturnoMin: number;
  /** Fim do período noturno em minutos desde 00:00 (padrão 05:00). */
  fimNoturnoMin: number;
  /** Se true, também aplica AN sobre as horas de sobreaviso noturnas. */
  anSobreaviso: boolean;
  descontos: DescontoConfig[];
}

export const CONFIG_ID = "calculadora" as const;

export function configPadrao(): ConfigCalculadora {
  return {
    id: CONFIG_ID,
    salarioBruto: 0,
    horasMes: 220,
    fatorSobreaviso: 1 / 3,
    he50: 0.5,
    he100: 1,
    adicionalNoturno: 0.2,
    inicioNoturnoMin: 22 * 60,
    fimNoturnoMin: 5 * 60,
    anSobreaviso: false,
    descontos: [],
  };
}

/** Mês de pagamento "YYYY-MM" → ciclo 16 do mês anterior até 15 do mês informado. */
export function cicloPagamento(mesPagamento: string) {
  const [y = 1970, m = 1] = mesPagamento.split("-").map(Number);
  const ate = `${y}-${String(m).padStart(2, "0")}-15`;
  const deDate = new Date(y, m - 2, 16);
  const de = toISO(deDate);
  const fmt = (iso: string) =>
    parseDate(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
  return {
    de,
    ate,
    label: `${fmt(de)} → ${fmt(ate)}`,
  };
}

export function mesPagamentoAtual(agora = new Date()) {
  // Até o dia 15, o ciclo ainda está aberto para o mês corrente; após 15, a previsão típica é o próximo.
  const y = agora.getFullYear();
  const m = agora.getMonth() + 1;
  if (agora.getDate() <= 15) return `${y}-${String(m).padStart(2, "0")}`;
  const prox = new Date(y, m, 1); // month m is next (0-based m = current month index + 1 → next)
  return `${prox.getFullYear()}-${String(prox.getMonth() + 1).padStart(2, "0")}`;
}

function overlapMs(a0: number, a1: number, b0: number, b1: number) {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

function isNoturno(ms: number, inicioNoturnoMin: number, fimNoturnoMin: number) {
  const d = new Date(ms);
  const min = d.getHours() * 60 + d.getMinutes();
  return min >= inicioNoturnoMin || min < fimNoturnoMin;
}

function proximaFronteiraNoturna(ms: number, inicioNoturnoMin: number, fimNoturnoMin: number) {
  const d = new Date(ms);
  const day0 = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const candidatos = [
    day0.getTime() + fimNoturnoMin * 60_000,
    day0.getTime() + inicioNoturnoMin * 60_000,
    day0.getTime() + 86_400_000 + fimNoturnoMin * 60_000,
    day0.getTime() + 86_400_000 + inicioNoturnoMin * 60_000,
  ].filter((x) => x > ms);
  return Math.min(...candidatos);
}

export function splitDiurnoNoturno(
  inicioMs: number,
  fimMs: number,
  inicioNoturnoMin: number,
  fimNoturnoMin: number,
) {
  let diurno = 0;
  let noturno = 0;
  let t = inicioMs;
  while (t < fimMs) {
    const night = isNoturno(t, inicioNoturnoMin, fimNoturnoMin);
    const end = Math.min(fimMs, proximaFronteiraNoturna(t, inicioNoturnoMin, fimNoturnoMin));
    const horas = (end - t) / 3.6e6;
    if (night) noturno += horas;
    else diurno += horas;
    t = end;
  }
  return { diurno, noturno };
}

function heFatorNoInstante(ms: number, sobreavisos: Sobreaviso[], cfg: ConfigCalculadora) {
  const iso = toISO(new Date(ms));
  if (parseDate(iso).getDay() === 0) return cfg.he100;
  const doDia = sobreavisos.find((s) => s.data === iso);
  if (doDia?.tipo === "feriado") return cfg.he100;
  const ativo = plantaoDoAcionamento(sobreavisos, { inicio_acionamento: ms });
  if (ativo?.tipo === "feriado") return cfg.he100;
  return cfg.he50;
}

/** Divide o intervalo em pedaços com o mesmo fator de HE (muda na meia-noite / tipo). */
function splitPorHe(
  inicioMs: number,
  fimMs: number,
  sobreavisos: Sobreaviso[],
  cfg: ConfigCalculadora,
) {
  const partes: { inicio: number; fim: number; he: number }[] = [];
  let t = inicioMs;
  while (t < fimMs) {
    const he = heFatorNoInstante(t, sobreavisos, cfg);
    const virada = new Date(t);
    virada.setDate(virada.getDate() + 1);
    virada.setHours(0, 0, 0, 0);
    const end = Math.min(fimMs, virada.getTime());
    partes.push({ inicio: t, fim: end, he });
    t = end;
  }
  return partes;
}

export interface FaixaPaga {
  label: string;
  horas: number;
  valorHoraEfetivo: number;
  total: number;
}

export interface ResultadoCalculadora {
  ciclo: { de: string; ate: string; label: string };
  valorHora: number;
  diasPlantao: number;
  horasSobreavisoBrutas: number;
  horasSobreavisoPagas: number;
  horasSobreavisoNoturnas: number;
  horasTrabalho: number;
  horasTrabalhoNoturnas: number;
  horasFora: number;
  faixas: FaixaPaga[];
  totalSobreaviso: number;
  totalTrabalho: number;
  totalVariaveis: number;
  salarioBruto: number;
  totalBruto: number;
  totalDescontos: number;
  descontosDetalhe: { nome: string; valor: number }[];
  liquido: number;
}

export function calcularPrevisao(
  mesPagamento: string,
  sobreavisos: Sobreaviso[],
  acionamentos: Acionamento[],
  cfg: ConfigCalculadora,
  agora = Date.now(),
): ResultadoCalculadora {
  const ciclo = cicloPagamento(mesPagamento);
  const plantoes = sobreavisos.filter((s) => s.data >= ciclo.de && s.data <= ciclo.ate);
  const valorHora = cfg.horasMes > 0 ? cfg.salarioBruto / cfg.horasMes : 0;

  const acsFechados = acionamentos
    .map((a) => ({
      ...a,
      fim_acionamento: a.fim_acionamento ?? (a.inicio_acionamento <= agora ? agora : null),
    }))
    .filter((a) => a.fim_acionamento && a.fim_acionamento > a.inicio_acionamento) as Array<
    Acionamento & { fim_acionamento: number }
  >;

  let horasSobreavisoBrutas = 0;
  let horasSobreavisoPagas = 0;
  let horasSobreavisoNoturnas = 0;
  let totalSobreaviso = 0;

  for (const p of plantoes) {
    const j = janela(p);
    const brutoMs = j.fim.getTime() - j.inicio.getTime();
    horasSobreavisoBrutas += brutoMs / 3.6e6;

    let livreMs = brutoMs;
    for (const a of acsFechados) {
      livreMs -= overlapMs(
        j.inicio.getTime(),
        j.fim.getTime(),
        a.inicio_acionamento,
        a.fim_acionamento,
      );
    }
    livreMs = Math.max(0, livreMs);
    const livres = livreMs / 3.6e6;
    horasSobreavisoPagas += livres;

    // Para AN no sobreaviso, estima a fração noturna do tempo livre (aproxima pelo split da janela cheia)
    const splitJanela = splitDiurnoNoturno(
      j.inicio.getTime(),
      j.fim.getTime(),
      cfg.inicioNoturnoMin,
      cfg.fimNoturnoMin,
    );
    const fracNot = j.horas > 0 ? splitJanela.noturno / j.horas : 0;
    const notLivres = livres * fracNot;
    horasSobreavisoNoturnas += notLivres;

    const baseSob = livres * valorHora * cfg.fatorSobreaviso;
    if (cfg.anSobreaviso && notLivres > 0) {
      const diurnas = livres - notLivres;
      totalSobreaviso +=
        diurnas * valorHora * cfg.fatorSobreaviso +
        notLivres * valorHora * cfg.fatorSobreaviso * (1 + cfg.adicionalNoturno);
    } else {
      totalSobreaviso += baseSob;
    }
  }

  const faixas: FaixaPaga[] = [];
  const addFaixa = (label: string, horas: number, multiplicador: number) => {
    if (horas <= 0.0001) return;
    const valorHoraEfetivo = valorHora * multiplicador;
    const existing = faixas.find((f) => f.label === label && Math.abs(f.valorHoraEfetivo - valorHoraEfetivo) < 0.001);
    if (existing) {
      existing.horas += horas;
      existing.total += horas * valorHoraEfetivo;
      return;
    }
    faixas.push({ label, horas, valorHoraEfetivo, total: horas * valorHoraEfetivo });
  };

  let horasTrabalho = 0;
  let horasTrabalhoNoturnas = 0;
  let horasFora = 0;
  let totalTrabalho = 0;

  for (const a of acsFechados) {
    const plantao = plantaoDoAcionamento(sobreavisos, a);
    const dia = plantao?.data ?? toISO(new Date(a.inicio_acionamento));
    // Inclui se o dia do plantão/calendário está no ciclo, ou se há sobreposição com algum plantão do ciclo
    const noCicloPorDia = dia >= ciclo.de && dia <= ciclo.ate;
    const noCicloPorPlantao = plantao ? plantao.data >= ciclo.de && plantao.data <= ciclo.ate : false;
    if (!noCicloPorDia && !noCicloPorPlantao) continue;

    const fora = !plantao;
    if (fora) horasFora += (a.fim_acionamento - a.inicio_acionamento) / 3.6e6;

    for (const parte of splitPorHe(a.inicio_acionamento, a.fim_acionamento, sobreavisos, cfg)) {
      const { diurno, noturno } = splitDiurnoNoturno(
        parte.inicio,
        parte.fim,
        cfg.inicioNoturnoMin,
        cfg.fimNoturnoMin,
      );
      horasTrabalho += diurno + noturno;
      horasTrabalhoNoturnas += noturno;

      const hePct = Math.round(parte.he * 100);
      const origem = fora ? "fora do plantão" : "acionamento";
      const multDia = 1 + parte.he;
      const multNoite = (1 + parte.he) * (1 + cfg.adicionalNoturno);

      addFaixa(`HE +${hePct}% · ${origem}`, diurno, multDia);
      addFaixa(`HE +${hePct}% + AN · ${origem}`, noturno, multNoite);

      totalTrabalho += diurno * valorHora * multDia + noturno * valorHora * multNoite;
    }
  }

  if (horasSobreavisoPagas > 0.0001) {
    faixas.unshift({
      label: cfg.anSobreaviso ? "Sobreaviso (com AN noturno)" : "Sobreaviso",
      horas: horasSobreavisoPagas,
      valorHoraEfetivo:
        horasSobreavisoPagas > 0 ? totalSobreaviso / horasSobreavisoPagas : valorHora * cfg.fatorSobreaviso,
      total: totalSobreaviso,
    });
  }

  const totalVariaveis = totalSobreaviso + totalTrabalho;
  const salarioBruto = cfg.salarioBruto;
  const totalBruto = salarioBruto + totalVariaveis;

  const descontosDetalhe = cfg.descontos.map((d) => ({
    nome: d.nome || (d.tipo === "percentual" ? "Desconto %" : "Desconto"),
    valor:
      d.tipo === "percentual" ? (totalBruto * Math.max(0, d.valor)) / 100 : Math.max(0, d.valor),
  }));
  const totalDescontos = descontosDetalhe.reduce((s, d) => s + d.valor, 0);
  const liquido = totalBruto - totalDescontos;

  return {
    ciclo,
    valorHora,
    diasPlantao: plantoes.length,
    horasSobreavisoBrutas,
    horasSobreavisoPagas,
    horasSobreavisoNoturnas,
    horasTrabalho,
    horasTrabalhoNoturnas,
    horasFora,
    faixas: faixas.filter((f) => f.horas > 0.0001),
    totalSobreaviso,
    totalTrabalho,
    totalVariaveis,
    salarioBruto,
    totalBruto,
    totalDescontos,
    descontosDetalhe,
    liquido,
  };
}

export const fmtBRL = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
