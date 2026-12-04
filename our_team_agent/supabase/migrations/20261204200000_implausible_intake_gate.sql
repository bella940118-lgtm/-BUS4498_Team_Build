-- Database backstop for the reviewer-controlled intake moderation list.
create or replace function public.itemtrace_implausible_reason(p_item_type text,p_items text)
returns text language plpgsql immutable set search_path=public as $$
declare words text[]; phrase text[]; concept text; i integer; j integer; matches boolean;
begin
  words:=regexp_split_to_array(trim(regexp_replace(lower(coalesce(p_item_type,'')),'[^a-z0-9]+',' ','g')),'[[:space:]]+');
  for concept in select trim(lower(value)) from unnest(string_to_array(coalesce(p_items,''),',')) as value loop
    if concept='' then continue; end if;
    phrase:=regexp_split_to_array(concept,'[[:space:]]+');
    if coalesce(array_length(words,1),0)<array_length(phrase,1) then continue; end if;
    for i in 1..array_length(words,1)-array_length(phrase,1)+1 loop
      matches:=true;
      for j in 1..array_length(phrase,1) loop
        if words[i+j-1]<>phrase[j] then matches:=false; exit; end if;
      end loop;
      if not matches then continue; end if;
      if coalesce(words[i-1]=any(array['toy','model','miniature','photo','picture','poster','drawing']),false)
        or coalesce(words[i+array_length(phrase,1)]=any(array[
          'key','keys','keychain','fob','remote','toy','model','photo','picture','poster',
          'drawing','book','manual','charger','part','parts','cover','case','plant',
          'helmet','cushion','magnet']),false)
        then continue; end if;
      return 'Implausible item type: '||concept;
    end loop;
  end loop;
  return null;
end; $$;
revoke all on function public.itemtrace_implausible_reason(text,text) from public,anon,authenticated;
grant execute on function public.itemtrace_implausible_reason(text,text) to service_role;

create or replace function public.itemtrace_enforce_implausible_intake()
returns trigger language plpgsql security definer set search_path=public as $$
declare reason text; items text;
begin
  select text_value into items from public.itemtrace_settings where key='implausible_items';
  reason:=public.itemtrace_implausible_reason(new.item_type,items);
  if reason is not null then
    new.status:='suspended';
    new.suspension_reason:=reason;
  else
    new.suspension_reason:='';
    if new.status='suspended' then
      new.status:=case when new.validation_status='valid' then 'validated' else 'needs_review' end;
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists itemtrace_enforce_implausible_intake on public.itemtrace_reports;
create trigger itemtrace_enforce_implausible_intake before insert on public.itemtrace_reports
for each row execute function public.itemtrace_enforce_implausible_intake();
