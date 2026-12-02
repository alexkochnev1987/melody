import { getAuth } from '@/lib/auth';
import { database } from '@/lib/db';
import { acquireAI, AIAdmissionError } from '@/lib/ai-game/admission';
import { suggestCategories } from '@/lib/ai-game/category-generator';
import { wizardEnabled } from '@/lib/ai-game/wizard-feature';
import { wizardActionSchema, canSuggestCategories, normalizeSuggestions } from '@/lib/ai-game/wizard-model';
import { readDraft, createDraft, requireDraft, writeDraft, deleteDraft, WizardConflict } from '@/lib/ai-game/wizard-store';

export const maxDuration = 60;
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
async function owner(req: Request) {
  if (!wizardEnabled()) throw new WizardConflict('AI-конструктор пока недоступен.', 404);
  const session = await (await getAuth()).api.getSession({ headers:req.headers });
  if (!session) throw new WizardConflict('Войди через Google, чтобы создать игру.', 401);
  return session.user.id;
}
function failure(error: unknown) {
  if (error instanceof WizardConflict || error instanceof AIAdmissionError) return json({ error:error.message },error.status);
  console.error('AI wizard request failed:',error instanceof Error ? error.name : 'UnknownError');
  return json({ error:'Не удалось выполнить действие. Сохранённый черновик не потерян.' },502);
}
export async function GET(req: Request) {
  try {
    const userId = await owner(req);
    return json({ draft:await readDraft(await database(),userId) });
  } catch (error) { return failure(error); }
}
export async function POST(req: Request) {
  let release: (() => Promise<void>) | undefined;
  try {
    const userId = await owner(req);
    const parsed = wizardActionSchema.safeParse(await req.json().catch(()=>null));
    if (!parsed.success) return json({ error:'Проверь настройки черновика.' },400);
    const action = parsed.data;
    const db = await database();
    if (action.action === 'create') return json({ draft:await createDraft(db,userId) });
    if (action.action === 'delete') {
      await deleteDraft(db,userId,action.id,action.revision);
      return json({ draft:null });
    }
    if (action.action === 'save') return json({ draft:await writeDraft(db,userId,action.id,action.revision,action.state) });
    const first = await requireDraft(db,userId,action.id,action.revision);
    if (!canSuggestCategories(first.state)) return json({ error:'Опиши музыку для всей игры (от 5 символов).' },400);
    const key = process.env.OPENAI_API_KEY;
    if (!key) return json({ error:'Не настроен OPENAI_API_KEY.' },503);
    release = await acquireAI(userId,action.id,{ wizard:true });
    const draft = await requireDraft(db,userId,action.id,action.revision);
    const result = await suggestCategories({ musicBrief:draft.state.musicBrief, count:draft.state.categoryCount, existingCategories:[] },key,req.signal);
    if (!result.categories.length) return json({ error:'Подходящих категорий не найдено. Уточни запрос.' },502);
    const state = normalizeSuggestions(draft.state,result.categories);
    const saved = await writeDraft(db,userId,draft.id,draft.revision,state);
    return json({ draft:saved, warning:result.missing ? 'Получено не все запрошенные категории: можно дополнить вручную.' : '' });
  } catch (error) { return failure(error); }
  finally { await release?.(); }
}
