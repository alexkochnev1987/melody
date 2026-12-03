export function wizardEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const override = env.AI_GAME_WIZARD_ENABLED;
  if (override !== undefined) return override === 'true';
  return env.VERCEL_ENV === 'production';
}
