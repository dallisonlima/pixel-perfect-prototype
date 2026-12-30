import type { Backup } from "./backup";

// IndexedDB local (100% client-side) — stores: sobreavisos, acionamentos
export type Tipo = "dia_semana" | "sabado" | "domingo" | "feriado" | "custom";
export interface Sobreaviso {
  id: string;
  data: string;
  tipo: Tipo;
  /** Dia já lançado na plataforma oficial, mesmo sem acionamento. */
  lancado?: boolean;
  /** Início em minutos desde 00:00 do dia do plantão. Se omitido, usa o padrão do tipo. */
  inicioMin?: number;
  /** Fim em minutos desde 00:00 do dia de término (`data` + fimDiaOffset). */
  fimMin?: number;
  /** 0 = termina no mesmo dia; 1 = termina no dia seguinte (padrão dos plantões). */
  fimDiaOffset?: 0 | 1;
  /** Observação opcional (ex.: cobertura de alguém). */
  nota?: string;
}
export interface Acionamento {
  id: string;
  sobreaviso_id: string;
  inicio_acionamento: number;
  fim_acionamento: number | null;
  justificativa: string;
  /** Já lançado na plataforma oficial. Ausente nos registros antigos. */
  lancado?: boolean;
}

export interface UsuarioLocal {
  usuario: string;
  senhaHash: string;
}

const DB = "ponto-sobreaviso";
let dbp: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  if (!dbp)
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 3);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains("sobreavisos"))
          d.createObjectStore("sobreavisos", { keyPath: "id" });
        if (!d.objectStoreNames.contains("acionamentos")) {
          const a = d.createObjectStore("acionamentos", { keyPath: "id" });
          a.createIndex("sobreaviso_id", "sobreaviso_id");
        }
        if (!d.objectStoreNames.contains("usuarios"))
          d.createObjectStore("usuarios", { keyPath: "usuario" });
        if (!d.objectStoreNames.contains("config"))
          d.createObjectStore("config", { keyPath: "id" });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  return dbp;
}

async function hashSenha(senha: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(senha));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
function req<T>(r: IDBRequest<T>) {
  return new Promise<T>((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function store(name: string, mode: IDBTransactionMode = "readonly") {
  return (await open()).transaction(name, mode).objectStore(name);
}

export const db = {
  allSobreavisos: async () => req<Sobreaviso[]>((await store("sobreavisos")).getAll()),
  allAcionamentos: async () => req<Acionamento[]>((await store("acionamentos")).getAll()),
  getSobreaviso: async (data: string) =>
    req<Sobreaviso | undefined>((await store("sobreavisos")).get(data)),
  toggleSobreaviso: async (data: string) => {
    const s = await store("sobreavisos", "readwrite");
    const existing = await req<Sobreaviso | undefined>(s.get(data));
    if (existing) await req(s.delete(data));
    else await req(s.put(sobreavisoPadrao(data)));
  },
  putSobreaviso: async (item: Sobreaviso) =>
    req((await store("sobreavisos", "readwrite")).put(item)),
  deleteSobreaviso: async (data: string) =>
    req((await store("sobreavisos", "readwrite")).delete(data)),
  /** Marca vários dias com o mesmo horário (cobertura / período). Sobrescreve existentes. */
  marcarPeriodo: async (de: string, ate: string, modelo: Omit<Sobreaviso, "id" | "data">) => {
    const inicio = parseDate(de);
    const fim = parseDate(ate);
    if (fim < inicio) throw new Error("A data final deve ser depois da inicial.");
    const s = await store("sobreavisos", "readwrite");
    for (let d = new Date(inicio); d <= fim; d.setDate(d.getDate() + 1)) {
      const data = toISO(d);
      const existing = await req<Sobreaviso | undefined>(s.get(data));
      const tipo =
        modelo.tipo === "feriado" || modelo.tipo === "custom" ? modelo.tipo : tipoDe(data);
      await req(
        s.put({
          id: data,
          data,
          tipo,
          inicioMin: modelo.inicioMin,
          fimMin: modelo.fimMin,
          fimDiaOffset: modelo.fimDiaOffset,
          nota: modelo.nota,
          lancado: existing?.lancado,
        }),
      );
    }
  },
  marcarSobreavisoLancado: async (data: string) => {
    const s = await store("sobreavisos", "readwrite");
    const existing = await req<Sobreaviso | undefined>(s.get(data));
    if (!existing) return;
    await req(s.put({ ...existing, lancado: !existing.lancado }));
  },
  putAcionamento: async (a: Acionamento) => req((await store("acionamentos", "readwrite")).put(a)),
  deleteAcionamento: async (id: string) =>
    req((await store("acionamentos", "readwrite")).delete(id)),
  getUsuario: async () => {
    const all = await req<UsuarioLocal[]>((await store("usuarios")).getAll());
    return all[0] ?? null;
  },
  criarUsuario: async (usuario: string, senha: string) => {
    const nome = usuario.trim();
    if (!nome || !senha) throw new Error("Informe usuário e senha.");
    if (await db.getUsuario()) throw new Error("Já existe um usuário neste navegador.");
    const senhaHash = await hashSenha(senha);
    await req((await store("usuarios", "readwrite")).put({ usuario: nome, senhaHash }));
  },
  verificarLogin: async (usuario: string, senha: string) => {
    const salvo = await db.getUsuario();
    if (!salvo || salvo.usuario !== usuario.trim()) return false;
    return salvo.senhaHash === (await hashSenha(senha));
  },
  getConfig: async <T extends { id: string }>(id: string) =>
    req<T | undefined>((await store("config")).get(id)),
  putConfig: async <T extends { id: string }>(item: T) =>
    req((await store("config", "readwrite")).put(item)),
  exportar: async (): Promise<Backup> => ({
    app: "ponto-sobreaviso",
    versao: 2,
    exportadoEm: new Date().toISOString(),
    sobreavisos: await db.allSobreavisos(),
    acionamentos: await db.allAcionamentos(),
    usuario: await db.getUsuario(),
    config: (await db.getConfig("calculadora")) ?? null,
  }),
  importar: async (backup: Backup) => {
    const t = (await open()).transaction(
      ["sobreavisos", "acionamentos", "usuarios", "config"],
      "readwrite",
    );
    const sobreavisos = t.objectStore("sobreavisos");
    const acionamentos = t.objectStore("acionamentos");
    const usuarios = t.objectStore("usuarios");
    const config = t.objectStore("config");
    await req(sobreavisos.clear());
    await req(acionamentos.clear());
    await req(usuarios.clear());
    await req(config.clear());
    for (const item of backup.sobreavisos) await req(sobreavisos.put(item));
    for (const item of backup.acionamentos) await req(acionamentos.put(item));
    if (backup.usuario) await req(usuarios.put(backup.usuario));
    if (backup.config) await req(config.put(backup.config));
    await new Promise<void>((res, rej) => {
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    });
  },
};

// Descobre a qual dia de sobreaviso um horário pertence (antes das 08h → plantão do dia anterior)
export function diaDoPlantao(ms: number) {
  const d = new Date(ms);
  if (d.getHours() < 8) d.setDate(d.getDate() - 1);
  return toISO(d);
}

// ---------- Regras de horário ----------
export function parseDate(iso: string) {
  const [y = 1970, m = 1, d = 1] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}
export function toISO(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function tipoDe(iso: string): Tipo {
  const w = parseDate(iso).getDay();
  return w === 6 ? "sabado" : w === 0 ? "domingo" : "dia_semana";
}

export function minParaHora(min: number) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return { h: Math.floor(m / 60), m: m % 60 };
}

export function horaParaMin(h: number, m = 0) {
  return h * 60 + m;
}

export function fmtMinClock(min: number) {
  const { h, m } = minParaHora(min);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Horário padrão conforme o tipo (ou o dia da semana se não for especial). */
export function horarioPadrao(iso: string, tipo: Tipo = tipoDe(iso)) {
  const integral = tipo === "sabado" || tipo === "domingo" || tipo === "feriado";
  return {
    inicioMin: horaParaMin(integral ? 8 : 19),
    fimMin: horaParaMin(8),
    fimDiaOffset: 1 as const,
  };
}

export function sobreavisoPadrao(data: string): Sobreaviso {
  return { id: data, data, tipo: tipoDe(data) };
}

export function resolucaoHorario(s: Pick<Sobreaviso, "data" | "tipo" | "inicioMin" | "fimMin" | "fimDiaOffset">) {
  if (s.inicioMin != null && s.fimMin != null) {
    return {
      inicioMin: s.inicioMin,
      fimMin: s.fimMin,
      fimDiaOffset: (s.fimDiaOffset ?? 1) as 0 | 1,
    };
  }
  const tipo = s.tipo === "custom" ? tipoDe(s.data) : s.tipo;
  return horarioPadrao(s.data, tipo);
}

/** Aceita o plantão completo (respeita horário custom) ou só a data ISO (padrão do dia). */
export function janela(s: Sobreaviso | string) {
  const plantao: Pick<Sobreaviso, "data" | "tipo" | "inicioMin" | "fimMin" | "fimDiaOffset"> =
    typeof s === "string" ? { data: s, tipo: tipoDe(s) } : s;
  const { inicioMin, fimMin, fimDiaOffset } = resolucaoHorario(plantao);
  const si = minParaHora(inicioMin);
  const sf = minParaHora(fimMin);
  const inicio = parseDate(plantao.data);
  inicio.setHours(si.h, si.m, 0, 0);
  const fim = parseDate(plantao.data);
  fim.setDate(fim.getDate() + fimDiaOffset);
  fim.setHours(sf.h, sf.m, 0, 0);
  if (fim <= inicio) {
    // Mesmo horário no mesmo dia (ex.: 08→08 com offset 0) não é válido — empurra 1 dia.
    fim.setDate(fim.getDate() + 1);
  }
  return { inicio, fim, horas: (fim.getTime() - inicio.getTime()) / 3.6e6 };
}

export function badgeHorario(s: Sobreaviso) {
  const { inicioMin, fimMin, fimDiaOffset } = resolucaoHorario(s);
  const j = janela(s);
  if (j.horas === 24 && inicioMin === horaParaMin(8) && fimMin === horaParaMin(8) && fimDiaOffset === 1) {
    return "24h";
  }
  const ini = fmtMinClock(inicioMin);
  const fim = fmtMinClock(fimMin);
  return fimDiaOffset === 0 ? `${ini}–${fim}` : `${ini}→${fim}`;
}

export function rotuloPlantao(s: Sobreaviso) {
  const base = TIPO_LABEL[s.tipo] ?? TIPO_LABEL.custom;
  if (s.tipo === "custom" || (s.inicioMin != null && s.fimMin != null)) {
    const { inicioMin, fimMin, fimDiaOffset } = resolucaoHorario(s);
    const faixa = fimDiaOffset === 0
      ? `${fmtMinClock(inicioMin)}–${fmtMinClock(fimMin)}`
      : `${fmtMinClock(inicioMin)}→${fmtMinClock(fimMin)} (+1)`;
    return s.tipo === "custom" ? `Personalizado · ${faixa}` : `${base} · ${faixa}`;
  }
  return base;
}

export function sobreavisoAtivo(list: Sobreaviso[], now = new Date()) {
  return list.find((s) => {
    const j = janela(s);
    return now >= j.inicio && now < j.fim;
  });
}
// Acionamentos que começam fora de qualquer plantão marcado são trabalho avulso (ex: agendado)
export function plantaoDoAcionamento(
  list: Sobreaviso[],
  a: Pick<Acionamento, "inicio_acionamento">,
) {
  return sobreavisoAtivo(list, new Date(a.inicio_acionamento));
}
export function diaDoAcionamento(list: Sobreaviso[], a: Pick<Acionamento, "inicio_acionamento">) {
  return plantaoDoAcionamento(list, a)?.data ?? toISO(new Date(a.inicio_acionamento));
}
export function fmtDur(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60),
    sec = s % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}
export const fmtHoras = (h: number) =>
  `${Math.floor(h)}h ${String(Math.round((h % 1) * 60)).padStart(2, "0")}m`;
export const TIPO_LABEL: Record<Tipo, string> = {
  dia_semana: "Dia útil · 19h→08h",
  sabado: "Sábado · 24h",
  domingo: "Domingo · 24h",
  feriado: "Feriado · 24h",
  custom: "Horário personalizado",
};
