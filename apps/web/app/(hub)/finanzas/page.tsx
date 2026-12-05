import { Suspense } from "react";
import type { Metadata } from "next";
import { ChevronRight, LayoutDashboard, PiggyBank, TrendingUp, type LucideIcon } from "lucide-react";
import { Card, CardTitle, PageHeader, Pill } from "@/components/ui";
import { getSession } from "@/lib/supabase/server";
import { relative } from "@/lib/format";
import { ARTIFACTS } from "@/lib/knowledge";

export const metadata: Metadata = { title: "Finanzas" };

const ICONS: Record<string, LucideIcon> = {
  "Finanzas 2026 · Dashboard": LayoutDashboard,
  "Cartera 2026 · Dashboard": TrendingUp,
  "Simulador de ahorro familiar": PiggyBank,
};

const NOTES: Record<string, string> = {
  "Finanzas 2026 · Dashboard": "Gastos, ingresos, presupuesto y traspasos a la cartera",
  "Cartera 2026 · Dashboard": "Evolución de la cartera, posiciones y resultado de las ventas",
  "Simulador de ahorro familiar": "Escenarios de ahorro",
};

const LINKS = ARTIFACTS.filter((a) => a.note === "Finanzas");

export default function FinanzasPage() {
  return (
    <>
      <PageHeader title="Finanzas" subtitle="Accesos a los paneles de finanzas personales" />
      <Suspense fallback={null}>
        <ContableStatus />
      </Suspense>
      <ul className="overflow-hidden rounded-3xl border border-line bg-surface">
        {LINKS.map(({ title, href }) => {
          const Icon = ICONS[title] ?? LayoutDashboard;
          return (
            <li key={href} className="border-b border-line last:border-b-0">
              <a href={href} target="_blank" rel="noopener noreferrer" className="press flex items-center gap-3 px-5 py-4 text-[16px]">
                <Icon size={20} className="text-accent" strokeWidth={1.8} aria-hidden />
                <span className="flex-1">
                  <span className="block">{title}</span>
                  {NOTES[title] ? <span className="block text-[13px] text-ink-3">{NOTES[title]}</span> : null}
                </span>
                <ChevronRight size={18} className="text-ink-3" aria-hidden />
              </a>
            </li>
          );
        })}
      </ul>
    </>
  );
}

type StatusDetails = {
  last_run: string | null;
  last_kind: string | null;
  pending_excel: string | null;
  doubts: number;
  excel_failed: boolean;
};

/** Estado del Contable (proyecto FINANZAS) que el worker deja cada 30 min en job_runs (contable_status). */
async function ContableStatus() {
  const { supabase } = await getSession();
  const { data } = await supabase
    .from("job_runs").select("status,started_at,error,details")
    .eq("job_name", "contable_status").order("started_at", { ascending: false }).limit(1).maybeSingle();
  if (!data) return null;
  const d = (data.details ?? {}) as Partial<StatusDetails>;
  const failed = data.status === "error";
  const pending = d.pending_excel === "excel" ? "Excel sin escribir: reintenta cada 2 h"
    : d.pending_excel === "noche" ? "Aplazado a la mañana (horas tranquilas)" : null;
  return (
    <Card className="mb-4">
      <CardTitle action={failed ? <Pill tone="bad">Error</Pill> : d.doubts ? <Pill tone="warn">{d.doubts} dudas</Pill> : <Pill tone="good">Al día</Pill>}>
        Contable
      </CardTitle>
      <ul className="space-y-1 text-[14px] text-ink-2">
        <li>
          Última importación: {d.last_run ? `${relative(d.last_run)}${d.last_kind ? ` (${d.last_kind})` : ""}` : "—"}
        </li>
        {failed ? <li className="text-bad">{data.error}</li> : null}
        {d.doubts ? <li>{d.doubts} movimientos por clasificar: contesta en el bot de Contable en Telegram</li> : null}
        {pending ? <li>{pending}</li> : null}
        <li className="text-[12px] text-ink-3">Comprobado {relative(data.started_at)}</li>
      </ul>
    </Card>
  );
}
