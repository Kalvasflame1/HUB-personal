/**
 * Estado del Contable (proyecto ~/CLAUDE CODE/FINANZAS, fuera del Hub): cada 30 min lee sus ficheros
 * de estado, solo lectura, y lo deja en job_runs (job contable_status) para que aparezca en
 * Productividad y en Finanzas, y para que el vigilante avise si su última ejecución falló.
 *
 * - data/logs/auto.log: última ejecución de `main.py auto` (bloques «=== fecha auto …»). Si terminó con
 *   «Traceback», esta tarea falla con ese error (aviso una sola vez, como el resto de tareas).
 * - data/.pendiente_excel: volcado aplazado («noche») o por reintentar («excel»).
 * - data/ultimo_informe.txt: último informe enviado por el bot (nº de dudas por contestar).
 *
 *   node --env-file=.env src/finance-status.ts     muestra el estado sin registrarlo
 */
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { JobResult } from "./jobs.ts";

const DIR = process.env.FINANZAS_DIR?.trim() || join(homedir(), "CLAUDE CODE/FINANZAS");

async function read(path: string) {
  try {
    return await readFile(join(DIR, path), "utf8");
  } catch {
    return null;
  }
}

async function tail(path: string, bytes = 200_000) {
  const text = await read(path);
  return text === null ? null : text.slice(-bytes);
}

export async function financeStatus(): Promise<JobResult> {
  const log = await tail("data/logs/auto.log");
  if (log === null) return { status: "skipped", message: `no encuentro ${DIR}/data/logs/auto.log` };

  // Última ejecución: desde la última cabecera «=== AAAA-MM-DD HH:MM:SS auto…»
  const heads = [...log.matchAll(/^=== (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) auto(.*)$/gm)];
  const last = heads.at(-1);
  const block = last ? log.slice(last.index) : "";
  const crashed = /^Traceback/m.test(block);
  const errorLine = crashed ? block.trim().split("\n").at(-1) ?? "error" : null;

  const pending = (await read("data/.pendiente_excel"))?.trim() || null;
  const informe = (await read("data/ultimo_informe.txt")) ?? "";
  const doubts = Number(informe.match(/❓ (\d+) dudosos/)?.[1] ?? 0);
  const excelFailed = /No pude escribir en el Excel/.test(informe);
  let informeAt: string | null = null;
  try {
    informeAt = (await stat(join(DIR, "data/ultimo_informe.txt"))).mtime.toISOString();
  } catch {
    /* sin informe todavía */
  }

  const details = {
    // El registro va en hora local del Mac (Madrid, igual que el TZ del worker)
    last_run: last ? new Date(last[1].replace(" ", "T")).toISOString() : null,
    last_kind: last ? last[2].trim().replace(/[()]/g, "") || "programada" : null,
    crashed,
    pending_excel: pending,
    doubts,
    excel_failed: excelFailed,
    report_at: informeAt,
  };
  if (crashed) throw new Error(`Contable: la ejecución del ${last?.[1]} falló · ${errorLine}`);
  const parts = [`última ejecución ${last?.[1] ?? "—"}`];
  if (doubts) parts.push(`${doubts} dudas por contestar`);
  if (pending) parts.push(`volcado pendiente (${pending})`);
  return { items: doubts, details, message: parts.join(" · ") };
}

if (import.meta.main) {
  console.log(JSON.stringify(await financeStatus().catch((e) => ({ error: (e as Error).message })), null, 2));
}
