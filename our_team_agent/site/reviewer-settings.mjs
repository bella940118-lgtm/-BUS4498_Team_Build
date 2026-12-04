const numericSetting=(row,fallback,min)=>{
  const value=Number(row?.decimal_value);
  return {...(row||{}),decimal_value:Number.isFinite(value)&&value>=min&&value<=1?Number(value.toFixed(3)):fallback};
};

export function normalizeReviewerSettings(settings) {
  if (!settings?.paused || !settings?.matching_enabled || !settings?.candidate_limit)
    throw new Error('Agent settings are incomplete');
  return {
    ...settings,
    review_threshold:numericSetting(settings.review_threshold,0.3,0.3),
    auto_approve_threshold:numericSetting(settings.auto_approve_threshold,0.85,0.7),
  };
}
