export function wizardEnabled(): boolean {
  return process.env.AI_GAME_WIZARD_ENABLED === 'true';
}
