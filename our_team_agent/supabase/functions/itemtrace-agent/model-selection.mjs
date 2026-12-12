export function selectModel(body) {
  if (body.model === undefined) return {ok:true,model:'gpt-4.1-mini'};
  if (body.dry_run !== true) return {ok:false,reason:'Model override requires test mode'};
  if (body.model !== 'gpt-4.1-mini' && body.model !== 'gpt-6-sol')
    return {ok:false,reason:'Model not allowed'};
  return {ok:true,model:body.model};
}
