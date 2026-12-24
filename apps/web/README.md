# Melody

Music guessing game with a Next.js host dashboard, player rooms, Google sign-in, and song generation.

## Configuration

Copy `.env.example` to `.env` and fill in the credentials for Google sign-in, OpenAI, and YouTube as needed. Keep `.env` outside Git. The development server and the local migration use `LOCAL_DATABASE_URL`, which Docker Compose sets to its PostgreSQL service. Vercel deployments use `DATABASE_URL`.

The Google OAuth client needs this redirect URI for each deployed hostname:

    https://<your-hostname>/api/auth/callback/google

For local Google sign-in, register `http://localhost:3000/api/auth/callback/google`. Locally, `BETTER_AUTH_URL` defaults to `http://localhost:3000`. On Vercel, the app uses the production or preview deployment URL automatically. Set `BETTER_AUTH_URL` explicitly if you use a custom domain. Use a long random `BETTER_AUTH_SECRET`. The AI and YouTube keys are server-side only.

## Run locally

From the repository root, run `docker compose up -d` and open [localhost:3000](http://localhost:3000). Run `docker compose logs -f web` to follow startup. Use `docker compose down` to stop the services. The PostgreSQL volume persists across restarts.

By default both ports are bound to loopback. For optional multi-device testing on a trusted local network, set the computer's actual LAN IP (example below) before starting Compose:

```bash
MELODY_WEB_BIND=0.0.0.0 MELODY_PUBLIC_ORIGIN=http://192.168.1.10:3000 docker compose up -d
```

Sign in on the host at localhost, then share the player or TV link using the configured LAN origin. The database port remains bound to loopback. Google sign-in from a different LAN address may require separate OAuth configuration; production testing still uses Vercel.

To run Next.js on the host with PostgreSQL in Docker, start only the database with `docker compose up -d --wait db`. Then run these commands from `apps/web`:

```bash
npm ci
npm run db:migrate
npm run dev
```

Both commands default to the `melody_dev` database on `127.0.0.1:55432`. To use another local PostgreSQL instance, export `LOCAL_DATABASE_URL` in the shell before running them.

## Deploy

The Vercel project's Root Directory is apps/web and its runtime is Node.js 24. Connect a PostgreSQL database in Vercel Storage for Production and Preview, configure the environment variables above, and deploy the repository. Update the Google OAuth redirect URI to match the final HTTPS domain.

To initialize an empty remote database, set `DATABASE_URL` in your shell and run `npm run db:migrate -- --remote`. To import data from the old embedded PGlite database into an empty remote target, stop the old development server and run `npm run db:copy-local` with that target's `DATABASE_URL` set.

### Каталог песен (по флагу)

1. Выполните `npm run db:migrate` для локального PostgreSQL или `npm run db:migrate -- --remote` для явно выбранной тестовой базы. Не включайте интерфейс до миграции.
2. Установите `SONG_LIBRARY_ENABLED=true` и настройте `YOUTUBE_API_KEY`. Для проверки сначала используйте тестовую БД. Миграция добавляет таблицу, не меняет сохранённые комнаты.
3. Сохраните ручную подборку или опубликуйте подборку из AI-мастера. Каталог заполняется после сохранения только публичными обработанными роликами, у которых разрешено встраивание. Защита по YouTube ID предотвращает дубли. Уже сохранённые подборки нужно пересохранить; автоматического обхода старых игр нет. Сбой YouTube не отменяет сохранение игры. Содержимое видео не скачивается.
4. В редакторе нажмите «Из каталога», найдите песню и добавьте в подборку; затем создайте комнату обычным способом. Для давно проверенных записей доступность проверяется повторно. YouTube может ограничить воспроизведение в зависимости от региона и устройства.
5. Необязательный флаг `SONG_LIBRARY_ENRICHMENT_ENABLED=true`, вместе с `OPENAI_API_KEY`, добавляет один ограниченный фоновый запрос для метаданных первых 12 недавно проверенных песен. AI не ищет и не воспроизводит видео, не меняет пользовательский баланс. Результаты приблизительны; при сбое базовый поиск продолжит работать. Фоновая работа best effort: повторное сохранение позволяет повторить проверку.

#### Одноразовое заполнение каталога из сохранённых игр

Из `apps/web`, с явно выбранным `DATABASE_URL` и `YOUTUBE_API_KEY` в окружении:

- `npm run db:import-song-library` — пробный проход до 100 наборов в read-only транзакции. Проверяет только новые ID, сверяет песню и исполнителя по заголовку видео и каналу, выводит счётчики.
- `npm run db:import-song-library -- --apply` — записывает прошедшие записи, не меняет подборки, комнаты или существующие строки каталога.
- Если выводит `nextAfter`, следующий проход того же режима: `npm run db:import-song-library -- --after=<nextAfter>` (добавить `--apply` для записи). Размер страницы команды ограничен `--limit=1..200`; повторный запуск не создаёт дубли.
- Не запускается на Vercel при деплое. Никакого AI, поиска или загрузки аудио; только метаданные YouTube. Временный сбой откатывает запись текущей страницы.
