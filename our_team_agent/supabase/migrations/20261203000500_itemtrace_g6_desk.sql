-- Campus pickup counter details. Existing processing settings retain their shape.
alter table public.itemtrace_settings add column if not exists text_value text;
alter table public.itemtrace_settings drop constraint if exists itemtrace_setting_shape_check;
alter table public.itemtrace_settings add constraint itemtrace_setting_shape_check check (
  (key in ('paused','matching_enabled') and enabled is not null and number_value is null and decimal_value is null and text_value is null)
  or (key = 'candidate_limit' and enabled is null and number_value between 1 and 10 and decimal_value is null and text_value is null)
  or (key = 'review_threshold' and enabled is null and number_value is null and decimal_value between 0.300 and 1.000 and text_value is null)
  or (key in ('desk_location','desk_phone','desk_hours') and enabled is null and number_value is null and decimal_value is null
    and text_value is not null and length(trim(text_value)) between 1 and 240)
);
insert into public.itemtrace_settings(key,enabled,number_value,decimal_value,text_value,reason)
values
  ('desk_location',null,null,null,'Cal Poly Lost & Found, Building 70','Campus pickup counter information'),
  ('desk_phone',null,null,null,'805-756-5555','Campus pickup counter information'),
  ('desk_hours',null,null,null,'Monday–Friday, 7:30 AM – 4:30 PM','Campus pickup counter information')
on conflict (key) do update set text_value=excluded.text_value,reason=excluded.reason,changed_at=now();
