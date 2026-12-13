export type FinalPlayer = { id: string; name: string; score: number };

export function finalRanking(players: readonly FinalPlayer[]) {
  const sorted = [...players].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id));
  let rank = 0;
  return sorted.map((player, index) => {
    if (index === 0 || player.score !== sorted[index - 1].score) rank = index + 1;
    return { ...player, rank };
  });
}
