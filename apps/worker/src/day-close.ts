/**
 * Cierre del día (22:00): pasa a mañana las tareas pendientes que vencen ese día o antes y suma 1
 * a su contador de aplazamientos (tasks.postpone_count). Con 3 o más, la tarea está «atascada».
 *
 * Antes lo hacía Jhonson con un aviso que se reprogramaba él mismo; ahora es una tarea del
 * planificador, con registro en job_runs y puesta al día si el Mac estaba dormido. Jhonson sigue
 * escribiendo la nota en el «Cierre del día» de Craft y avisando por Telegram, leyendo el resultado
 * de esta tarea (job_runs.details) con `cierre/cierre-hub.mjs`.
 *
 * Si se ejecuta antes de las 12:00 (el Mac durmió a las 22:00), cierra el día anterior: las tareas
 * van al día siguiente a ese, no a mañana.
 *
 *   npm run day:close --workspace apps/worker               como lo haría el planificador
 *   npm run day:close --workspace apps/worker -- --dry-run  solo muestra qué haría
 */
import type pg from "pg";
import { USER_ID } from "./db.ts";
import { runJob, type JobResult } from "./jobs.ts";

export const STUCK_AFTER = 3;
const TZ = "Europe/Madrid";

function madridNow() {
  const d = new Date();
  return {
    date: d.toLocaleDateString("sv-SE", { timeZone: TZ }),
    hour: Number(d.toLocaleString("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" })),
  };
}

function addDays(isoDate: string, n: number) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export async function closeDay(db: pg.Client, opts: { dryRun?: boolean } = {}): Promise<JobResult> {
  const uid = USER_ID();
  const now = madridNow();
  const day = now.hour < 12 ? addDays(now.date, -1) : now.date;
  const next = addDays(day, 1);

  const done = (await db.query<{ title: string; hora: string }>(
    `select title, to_char(coalesce(completed_at, updated_at) at time zone '${TZ}', 'HH24:MI') hora
       from public.tasks
      where user_id = $1 and not is_demo and status = 'done'
        and (coalesce(completed_at, updated_at) at time zone '${TZ}')::date = $2::date
      order by coalesce(completed_at, updated_at)`,
    [uid, day],
  )).rows;

  const pending = (await db.query<{ id: string; title: string; due_date: string; postpone_count: number }>(
    `select id, title, due_date::text, postpone_count
       from public.tasks
      where user_id = $1 and not is_demo and status in ('todo', 'doing')
        and due_date is not null and due_date <= $2::date
      order by due_date, priority desc nulls last, position`,
    [uid, day],
  )).rows;

  let moved = pending.map((t) => ({ title: t.title, from: t.due_date, count: t.postpone_count + 1 }));
  if (!opts.dryRun && pending.length) {
    moved = (await db.query<{ title: string; from: string; count: number }>(
      `update public.tasks t set due_date = $2::date, postpone_count = t.postpone_count + 1, updated_at = now()
         from (select id, due_date from public.tasks where id = any($1::uuid[])) o
        where t.id = o.id
        returning t.title, o.due_date::text as "from", t.postpone_count as count`,
      [pending.map((t) => t.id), next],
    )).rows;
  }
  const stuck = moved.filter((m) => m.count >= STUCK_AFTER);

  const details = { day, next, done, moved, stuck, dry_run: !!opts.dryRun };
  const message = `${day}: ${done.length} hechas, ${moved.length} pasadas a ${next}` +
    (stuck.length ? `, ${stuck.length} atascadas (${stuck.map((s) => s.title).join(" | ")})` : "");
  return { items: moved.length, details, message };
}

if (import.meta.main) {
  const dryRun = process.argv.includes("--dry-run");
  if (dryRun) {
    const { connect } = await import("./db.ts");
    const db = await connect();
    try {
      const r = await closeDay(db, { dryRun: true });
      console.log(r.message);
      console.log(JSON.stringify(r.details, null, 2));
    } finally {
      await db.end();
    }
  } else {
    const r = await runJob("day_close", (db) => closeDay(db));
    process.exitCode = r.ok ? 0 : 1;
  }
}
