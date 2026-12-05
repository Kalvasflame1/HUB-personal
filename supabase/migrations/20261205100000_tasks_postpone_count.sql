-- Contador de aplazamientos (05-12-2026).
-- El cierre del día del worker (22:00, job day_close) pasa a mañana las tareas pendientes que vencen
-- hoy o antes y suma 1 a postpone_count. A partir de 3 la tarea se considera «atascada»: el informe
-- diario la lista y el cierre de Jhonson pregunta si hacerla, darle otra fecha o descartarla.
-- Si Marcos cambia la fecha a mano en la app, el contador vuelve a 0 (ya es una decisión suya).

alter table public.tasks
  add column postpone_count integer not null default 0 check (postpone_count >= 0);

comment on column public.tasks.postpone_count is
  'Veces que el cierre del día la ha pasado a mañana sin hacer; vuelve a 0 al cambiar la fecha a mano';
