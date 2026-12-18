-- Panel Muse en el widget (18-12-2026, pendiente 8 de Scarlet autorizado por Marcos).
--
-- Scarlet (agente de Marcos en Muse) manda cada mañana, después de las 7:00, un panel corto por el
-- puente: lo que necesita una decisión de Marcos y lo que está en seguimiento. Jhonson lo vuelca
-- aquí con «AGENTE Jhonson/scripts/panel-muse.mjs» (conexión del worker), reemplazando el del día
-- anterior. Solo títulos cortos: sin cifras de finanzas ni detalle de trabajo.
--
-- La tabla tiene RLS y ninguna política: ni la clave publicable ni la sesión de la app pueden
-- leerla directamente. Solo se lee a través de widget_summary(token), con la clave del widget.

create table public.muse_panel_items (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users on delete cascade,
  panel_date  date not null,
  kind        text not null check (kind in ('decision', 'seguimiento')),
  title       text not null check (length(title) between 1 and 120),
  due_date    date,
  position    int not null default 0,
  created_at  timestamptz not null default now()
);
create index muse_panel_items_user_idx on public.muse_panel_items (user_id, kind, position);
alter table public.muse_panel_items enable row level security;
revoke all on public.muse_panel_items from anon, authenticated;

-- widget_summary: añade «muse» (fecha del panel, decisiones y seguimientos, máx. 5 de cada).
-- El resto es igual que en 20261123100000_widget_summary.sql, pero usando private.widget_user.
create or replace function public.widget_summary(token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.widget_user(token);
  today date := (now() at time zone 'Europe/Madrid')::date;
  week_start date := date_trunc('week', (now() at time zone 'Europe/Madrid'))::date;
  ctl double precision := 0;
  atl double precision := 0;
  d date;
  v_load double precision;
  tsb double precision;
  ready int;
  result jsonb;
begin
  -- Forma, fatiga y frescura
  for d, v_load in
    select g.dd::date, coalesce(l.total, 0)
      from generate_series(today - 545, today, interval '1 day') as g(dd)
      left join (select a.start_date_local::date as dd, sum(a.suffer_score)::double precision as total
                   from public.strava_activities a
                  where a.user_id = uid and a.suffer_score is not null and a.start_date_local::date >= today - 545
                  group by 1) l on l.dd = g.dd::date
     order by g.dd
  loop
    ctl := ctl + (v_load - ctl) / 42;
    atl := atl + (v_load - atl) / 7;
  end loop;
  tsb := round((ctl - atl)::numeric, 1);
  ready := round(least(100, greatest(0, ((tsb + 30) / 45) * 100)));

  select jsonb_build_object(
    'date', today,
    'generated_at', now(),
    'tasks', (
      select jsonb_build_object(
        'pending', count(*),
        'overdue', count(*) filter (where t.due_date < today),
        'today', count(*) filter (where t.due_date = today),
        'top', coalesce((select jsonb_agg(x.title) from (
            select t2.title from public.tasks t2
             where t2.user_id = uid and not t2.is_demo and t2.status in ('todo', 'doing')
             order by t2.due_date nulls last, t2.priority, t2.position limit 3) x), '[]'::jsonb))
        from public.tasks t where t.user_id = uid and not t.is_demo and t.status in ('todo', 'doing')),
    'tracking', (
      select jsonb_build_object(
        'active', count(*),
        'due_soon', count(*) filter (where c.due_date between today and today + 7),
        'next', (select jsonb_build_object('title', left(c2.title, 80), 'due', c2.due_date)
                   from public.craft_tracking c2
                  where c2.user_id = uid and c2.status_key in ('open', 'in_progress', 'watching') and c2.due_date >= today
                  order by c2.due_date limit 1))
        from public.craft_tracking c where c.user_id = uid and c.status_key in ('open', 'in_progress', 'watching')),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('date', e.event_date, 'label', e.label,
               'items', (select coalesce(jsonb_agg(left(i->>'text', 60)), '[]'::jsonb)
                           from jsonb_array_elements(e.items) i)) order by e.event_date, e.position)
        from (select * from public.craft_events where user_id = uid and event_date between today and today + 2
               order by event_date, position limit 3) e), '[]'::jsonb),
    'running', jsonb_build_object(
      'week_km', (select round(coalesce(sum(a.distance_m), 0) / 1000.0, 1) from public.strava_activities a
                   where a.user_id = uid and not a.is_demo and a.sport_type in ('Run', 'TrailRun', 'VirtualRun')
                     and a.start_date_local::date between week_start and today),
      'month_km', (select round(coalesce(sum(a.distance_m), 0) / 1000.0, 1) from public.strava_activities a
                    where a.user_id = uid and not a.is_demo and a.sport_type in ('Run', 'TrailRun', 'VirtualRun')
                      and a.start_date_local::date between date_trunc('month', today::timestamp)::date and today),
      'last', (select jsonb_build_object('date', a.start_date_local::date, 'name', left(a.name, 60),
                        'km', round(a.distance_m / 1000.0, 1),
                        'pace_s_km', case when a.distance_m > 0 then round(a.moving_time_s / (a.distance_m / 1000.0)) end)
                 from public.strava_activities a
                where a.user_id = uid and not a.is_demo and a.sport_type in ('Run', 'TrailRun', 'VirtualRun')
                order by a.start_date desc limit 1),
      'tsb', tsb,
      'readiness', ready),
    'podcast', (select jsonb_build_object('date', p.episode_date, 'duration_s', p.duration_s, 'today', p.episode_date = today)
                  from public.podcast_episodes p where p.user_id = uid order by p.episode_date desc limit 1),
    'muse', (
      select jsonb_build_object(
        'date', max(m.panel_date),
        'decisions', coalesce((select jsonb_agg(jsonb_build_object('title', x.title, 'due', x.due_date) order by x.position)
                                 from (select * from public.muse_panel_items
                                        where user_id = uid and kind = 'decision' order by position limit 5) x), '[]'::jsonb),
        'followups', coalesce((select jsonb_agg(jsonb_build_object('title', x.title, 'due', x.due_date) order by x.position)
                                 from (select * from public.muse_panel_items
                                        where user_id = uid and kind = 'seguimiento' order by position limit 5) x), '[]'::jsonb))
        from public.muse_panel_items m where m.user_id = uid)
  ) into result;

  return result;
end;
$$;

-- widget_text: añade una frase con las decisiones pendientes del Panel Muse (para Siri y el reloj).
create or replace function public.widget_text(token text)
returns public."text/plain"
language plpgsql
security definer
set search_path = ''
as $$
declare
  s jsonb := public.widget_summary(token);
  r jsonb := s->'running';
  t jsonb := s->'tasks';
  ev jsonb := s->'events'->0;
  mu jsonb := s->'muse';
  parts text[] := '{}';
  km text;
  n int;
begin
  parts := array_append(parts, format('Preparación %s %%.', r->>'readiness'));
  km := replace(regexp_replace(r->>'week_km', '\.0$', ''), '.', ',');
  if (r->'last') is not null and (r->'last') <> 'null'::jsonb then
    parts := array_append(parts, format('Esta semana %s km; último rodaje de %s km el %s.', km,
      replace(r->'last'->>'km', '.', ','), to_char((r->'last'->>'date')::date, 'DD-MM')));
  else
    parts := array_append(parts, format('Esta semana %s km.', km));
  end if;
  parts := array_append(parts, case (t->>'pending')::int
    when 0 then 'Sin tareas pendientes.'
    when 1 then '1 tarea pendiente.'
    else format('%s tareas pendientes%s.', t->>'pending',
      case when (t->>'overdue')::int > 0 then format(', %s atrasadas', t->>'overdue') else '' end) end);
  if (s->'tracking'->>'due_soon')::int > 0 then
    parts := array_append(parts, format('%s asuntos de seguimiento vencen en 7 días.', s->'tracking'->>'due_soon'));
  end if;
  n := coalesce(jsonb_array_length(mu->'decisions'), 0);
  if n = 1 then
    parts := array_append(parts, format('Scarlet necesita una decisión: %s.', mu->'decisions'->0->>'title'));
  elsif n > 1 then
    parts := array_append(parts, format('Scarlet necesita %s decisiones; la primera: %s.', n, mu->'decisions'->0->>'title'));
  end if;
  if ev is not null and (ev->>'date')::date = (s->>'date')::date then
    parts := array_append(parts, format('Hoy: %s.', (select string_agg(x, ', ') from jsonb_array_elements_text(ev->'items') x)));
  end if;
  if coalesce((s->'podcast'->>'today')::boolean, false) then
    parts := array_append(parts, 'El podcast de hoy está listo.');
  end if;
  return array_to_string(parts, ' ');
end;
$$;

revoke all on function public.widget_summary(text), public.widget_text(text) from public;
grant execute on function public.widget_summary(text), public.widget_text(text) to anon, authenticated;
