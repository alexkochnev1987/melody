import { type Team, competitors, competitorKey, sameCompetitor, teamFor, contribution } from './competitors';
/** Pure, role-specific presentation state for the mobile player screen. */
export type PlayerSnapshot = {
  status: string;
  round: number;
  totalRounds: number;
  players: { id: string; name: string; score: number; teamId?: string }[];
  teams?: Team[];
  startingPoints?: number;
  winnerId: string | null;
  playbackActive?: boolean;
  chooserId?: string | null;
  auctionEnabled?: boolean;
  skipAuction?: boolean;
  currentBid?: { playerId: string; points: number; seconds: number; commandId: string } | null;
  bidHistory?: { playerId: string; points: number; seconds: number; commandId: string }[];
  roundResult?: { playerId: string; points: number } | null;
  choiceOpen?: boolean;
  introHint?: string | null;
  remainingSeconds?: number | null;
  board?: { id: string; category: string; points: number; played: boolean; selected: boolean }[];
  revealedHints?: string[];
  blockedPlayerIds: string[];
  song: { id: string; points: number; availablePoints?: number; title?: string; artist?: string; category?: string };
};

export type PlayerView = {
  name: string;
  score: number;
  team?: Team;
  contribution: number;
  rank: number;
  playersCount: number;
  title: string;
  description: string;
  buttonLabel: string;
  buttonHint: string;
  canBuzz: boolean;
  answer: string | null;
};

export function getPlayerView(state: PlayerSnapshot, playerId: string, connected: boolean, busy: boolean): PlayerView {
  const ranking = competitors(state).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'ru'));
  const self = state.players.find(player => player.id === playerId);
  const group = ranking.find(p => p.id === competitorKey(state, playerId));
  const rank = ranking.findIndex(p => p.id === group?.id) + 1;
  const team = teamFor(state, playerId);
  const leading = sameCompetitor(state, state.currentBid?.playerId, playerId);
  const blocked = state.blockedPlayerIds.includes(playerId);
  const canBuzz = connected && !busy && !blocked && state.playbackActive === true &&
    (state.auctionEnabled
      ? (state.status === 'openAnswer' && !leading || state.status === 'playing' && !!team && leading)
      : state.status === 'playing');
  const answer = ['revealed', 'finished'].includes(state.status) && state.song.artist && state.song.title
    ? `${state.song.artist} — ${state.song.title}`
    : null;

  const base = {
    name: self?.name ?? 'Игрок',
    score: group?.score ?? 0,
    team, contribution: self ? contribution(state, self) : 0,
    rank,
    playersCount: ranking.length,
    canBuzz,
    answer,
  };

  if (!connected) return {
    ...base, title: 'Нет соединения', description: 'Проверяем подключение. Кнопка временно недоступна.',
    buttonLabel: 'ОФЛАЙН', buttonHint: 'Ждём подключения',
  };
  if (busy && (state.status === 'playing' || state.status === 'openAnswer')) return {
    ...base, title: 'Отправляем сигнал…', description: 'Ждём ответа сервера — первенство ещё не подтверждено.',
    buttonLabel: 'ОТПРАВКА', buttonHint: 'Не нажимай повторно',
  };
  if (state.status === 'lobby') return {
    ...base, title: 'Скоро начнём!', description: 'Ведущий готовит музыку. Держи телефон под рукой.',
    buttonLabel: 'ЖДЁМ', buttonHint: 'Ожидаем ведущего',
  };
  if (state.status === 'bidding') return {
    ...base, title: leading ? 'Ты лидируешь!' : 'Аукцион открыт!',
    description: leading
      ? (team ? 'Ставка команды принята. Перебить её может только другой участник соревнования.' : 'Твоя ставка принята. Перебить её может только другой игрок.')
      : 'Перебей ставку баллами или меньшим временем.',
    buttonLabel: 'СТАВКИ', buttonHint: 'Торги идут',
  };
  if (state.status === 'awaitingJudgment') {
    const responding = state.winnerId === playerId || (!state.winnerId && leading);
    return {
    ...base, title: responding ? 'Назови свой ответ!' : team && leading ? 'Отвечает твоя команда' : 'Ведущий оценивает ответ',
    description: responding
      ? (team ? 'Скажи ведущему исполнителя и название.' : 'Фрагмент закончился. Скажи ведущему исполнителя и название.')
      : 'Фрагмент закончился. Ждём решения ведущего.',
    buttonLabel: 'ЖДЁМ', buttonHint: 'Ответ оценивает ведущий',
    };
  }
  if (state.status === 'openAnswer') {
    if (!state.currentBid) return {
      ...base,
      title: blocked ? 'В этот раз не угадал' : state.playbackActive ? 'Узнал мелодию?' : 'Раунд без торгов',
      description: blocked ? 'Остальные ещё могут ответить.' : state.playbackActive
        ? 'Нажми «Ответить» первым и назови ведущему исполнителя и название.'
        : 'Как только ведущий включит музыку, ответить сможет любой игрок.',
      buttonLabel: blocked ? 'ЖДЁМ' : state.playbackActive ? 'ОТВЕТИТЬ' : 'ЖДЁМ',
      buttonHint: blocked ? 'До следующей песни' : state.playbackActive ? 'Я знаю ответ!' : 'Ожидаем мелодию',
    };
    if (leading || blocked) return {
      ...base, title: 'Теперь отвечают остальные',
      description: 'Ты уже сделал ставку. Жди, пока кто-нибудь угадает мелодию.',
      buttonLabel: 'ЖДЁМ', buttonHint: 'Второй шанс у других игроков',
    };
    return {
      ...base,
      title: state.playbackActive ? 'Узнал мелодию?' : 'Ждём повтора',
      description: state.playbackActive
        ? 'Нажми STOP, чтобы первым назвать ответ ведущему.'
        : 'Ведущий может повторно включить мелодию. STOP станет доступен во время воспроизведения.',
      buttonLabel: state.playbackActive ? 'STOP' : 'ЖДЁМ',
      buttonHint: state.playbackActive ? 'Я знаю ответ!' : 'Ожидаем мелодию',
    };
  }
  if (state.status === 'playing' && state.auctionEnabled && team && leading && state.playbackActive) return {
    ...base, title: 'Слушает твоя команда', description: 'Узнал мелодию? Нажми STOP и назови ответ ведущему.', buttonLabel: 'STOP', buttonHint: 'Я знаю ответ!',
  };
  if (state.status === 'playing' && state.auctionEnabled) return {
    ...base,
    title: leading ? 'Слушай свой фрагмент' : 'Слушает победитель торгов',
    description: leading
      ? 'Когда музыка остановится, назови ведущему исполнителя и название.'
      : 'Победитель прослушивает свою ставку. Жди решения ведущего.',
    buttonLabel: 'ЖДЁМ', buttonHint: 'До окончания фрагмента',
  };
  if (state.status === 'playing' && blocked) return {
    ...base, title: 'В этот раз не угадал', description: 'Остальные могут отвечать. Твой шанс вернётся в следующем раунде.',
    buttonLabel: 'ПАУЗА', buttonHint: 'До следующей песни',
  };
  if (state.status === 'playing' && !state.playbackActive) return {
    ...base, title: 'Ждём музыку', description: 'Как только ведущий включит песню, кнопка STOP станет доступной.',
    buttonLabel: 'ЖДЁМ', buttonHint: 'Песня пока не играет',
  };
  if (state.status === 'playing') return {
    ...base, title: 'Узнал мелодию?', description: 'Жми первым, если знаешь исполнителя и название!',
    buttonLabel: 'STOP', buttonHint: 'Я знаю!',
  };
  if (state.status === 'buzzed' || state.status === 'secondBuzzed') return state.winnerId === playerId
    ? { ...base, title: 'Ты первый!', description: 'Музыка остановлена. Назови свой ответ ведущему.',
        buttonLabel: 'ТВОЙ ХОД', buttonHint: 'Отвечай вслух' }
    : { ...base, title: 'Отвечает другой игрок', description: 'Жди решения ведущего. Раунд ещё может продолжиться.',
        buttonLabel: 'ЖДЁМ', buttonHint: 'Сейчас не твой ход' };
  if (state.status === 'selected' && state.skipAuction && !state.currentBid) return {
    ...base, title: 'Раунд без торгов', description: 'Когда заиграет музыка, первым нажми «Ответить».',
    buttonLabel: 'СКОРО', buttonHint: 'Ожидаем ведущего',
  };
  if (state.status === 'selected') return {
    ...base, title: 'Торги завершены!', description: 'Ведущий готовит музыку. Время и очки победителя зафиксированы.',
    buttonLabel: 'СКОРО', buttonHint: 'Ожидаем ведущего',
  };
  if (state.status === 'revealed' && sameCompetitor(state, state.chooserId, playerId) && state.choiceOpen !== false) return {
    ...base, title: 'Теперь твой выбор!', description: 'Выбери категорию и стоимость следующей песни.',
    buttonLabel: 'ВЫБОР', buttonHint: 'Выбирай следующую песню',
  };
  if (state.status === 'revealed') return {
    ...base, title: state.roundResult ? 'Правильный ответ!' : 'Ответ открыт!',
    description: 'Посмотри название и исполнителя. Ведущий откроет выбор следующей песни.',
    buttonLabel: 'ГОТОВО', buttonHint: 'Ожидаем следующий раунд',
  };
  if (state.status === 'finished') return {
    ...base, title: 'Игра окончена!', description: 'Спасибо за игру. Итоговое место уже в твоём рейтинге.',
    buttonLabel: 'ФИНИШ', buttonHint: 'До следующей игры!',
  };
  return { ...base, title: 'Обновляем игру', description: 'Подождём команду ведущего.',
    buttonLabel: 'ЖДЁМ', buttonHint: 'Ожидание' };
}
