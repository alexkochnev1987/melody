import { z } from 'zod';
import { categoryNameSchema, categoryBriefSchema, musicKey } from './categories';
import { gameMetadataSchema } from './game-metadata';
import { hintSourceUrlSchema, songInput } from '../song-input';
import { discardGeneratedHint } from '../hint-source';
import { humorStyleSchema } from '../humor-style';
import { songKey } from './song-selection';

export const MAX_WIZARD_CALLS = 40;
export const MAX_PARALLEL_TRACKS = 3;
export const MAX_STEP_ATTEMPTS = 3;
export const wizardCategorySchema = z.object({
  id: z.string().uuid().optional(),
  title: categoryNameSchema,
  musicBrief: categoryBriefSchema,
  targetCount: z.number().int().min(1).max(30),
  points: z.number().int().min(0).max(100000),
});
export const wizardConfigSchema = z.object({
  title: z.string().trim().max(100),
  musicBrief: z.string().trim().max(500),
  categoryCount: z.number().int().min(1).max(10),
  startingPoints: z.number().int().min(1).max(100000),
  categories: z.array(wizardCategorySchema).max(10),
  humorStyle: humorStyleSchema.default('conversational'),
  humorBrief: z.string().trim().max(300).default(''),
}).superRefine((state, ctx) => {
  if (!gameMetadataSchema.safeParse({ categories: state.categories }).success) {
    ctx.addIssue({ code: 'custom', path: ['categories'], message: 'Категории должны иметь разные названия.' });
  }
  const ids = state.categories.flatMap(c => c.id ? [c.id] : []);
  if (new Set(ids).size !== ids.length) ctx.addIssue({code:'custom',path:['categories'],message:'Категории не должны повторяться.'});
  if (state.categories.reduce((total, category) => total + category.targetCount, 0) > 100) {
    ctx.addIssue({ code: 'custom', path: ['categories'], message: 'Не более 100 песен в игре.' });
  }
});
export const videoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
export const wizardTrackInputSchema = songInput.omit({category:true}).extend({
  youtubeId: z.union([z.literal(''),videoIdSchema]),
});
export const wizardTrackSchema = wizardTrackInputSchema.extend({
  hintSourceUrl: hintSourceUrlSchema,
  id: z.string().uuid(),
  categoryId: z.string().uuid(),
  verification: z.enum(['verified','missing','manual']),
  hintAttempts: z.number().int().min(0).max(MAX_STEP_ATTEMPTS),
});
export const dialogueSchema = z.object({
  questions: z.array(z.string().trim().min(1).max(220)).max(4),
  answers: z.array(z.string().trim().max(300)).max(4),
});
export const qualityReviewSchema = z.object({
  summary: z.string().trim().min(1).max(1000),
  issues: z.array(z.object({
    severity: z.enum(['warning','suggestion']),
    trackId: z.string().uuid().nullable(),
    message: z.string().trim().min(1).max(350),
  })).max(30),
});
export const wizardStateSchema = wizardConfigSchema.safeExtend({
  confirmed: z.boolean().default(false),
  tracks: z.array(wizardTrackSchema).max(100).default([]),
  searchAttempts: z.record(z.string(),z.number().int().min(0).max(MAX_STEP_ATTEMPTS)).default({}),
  dialogue: dialogueSchema.nullable().default(null),
  calls: z.number().int().min(0).max(MAX_WIZARD_CALLS).default(0),
  trackCalls: z.number().int().nonnegative().default(0),
  review: qualityReviewSchema.nullable().default(null),
});
export type WizardConfig = z.input<typeof wizardConfigSchema>;
export type WizardState = z.infer<typeof wizardStateSchema>;
export type WizardTrack = z.infer<typeof wizardTrackSchema>;
export type WizardCategory = z.infer<typeof wizardCategorySchema>;
export type QualityReview = z.infer<typeof qualityReviewSchema>;
export type WizardDraft = { id: string; revision: number; state: WizardState };
export const initialWizardState: WizardState = wizardStateSchema.parse({
  title: '', musicBrief: '', categoryCount: 6, startingPoints: 300, categories: [],
});
const identity = { id: z.string().uuid(), revision: z.number().int().nonnegative() };
export const wizardActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create') }),
  z.object({ action: z.literal('save'), ...identity, state: wizardConfigSchema, discardChanged: z.boolean().default(false) }),
  z.object({ action: z.literal('dialogue'), ...identity }),
  z.object({ action: z.literal('refine'), ...identity, answers: z.array(z.string().trim().max(300)).max(4) }),
  z.object({ action: z.literal('categories'), ...identity }),
  z.object({ action: z.literal('confirm'), ...identity }),
  z.object({ action: z.literal('next'), ...identity }),
  z.object({ action: z.literal('review'), ...identity }),
  z.object({ action: z.literal('replaceTrack'), ...identity, trackId:z.string().uuid(), expectedTrack:wizardTrackSchema.optional(), requestId:z.string().uuid().optional() }),
  z.object({ action: z.literal('addAITrack'), ...identity, categoryId:z.string().uuid(), requestId:z.string().uuid() }),
  z.object({ action: z.literal('refreshHint'), ...identity, trackId:z.string().uuid(), expectedTrack:wizardTrackSchema.optional(), requestId:z.string().uuid().optional() }),
  z.object({ action: z.literal('publish'), ...identity, launch:z.boolean(), acknowledged:z.literal(true) }),
  z.object({ action: z.literal('editTrack'), ...identity, trackId:z.string().uuid(), track:wizardTrackInputSchema }),
  z.object({ action: z.literal('removeTrack'), ...identity, trackId:z.string().uuid() }),
  z.object({ action: z.literal('addTrack'), ...identity, categoryId:z.string().uuid(), track:wizardTrackInputSchema }),
  z.object({ action: z.literal('retry'), ...identity, categoryId:z.string().uuid().optional(), trackId:z.string().uuid().optional() }),
  z.object({ action: z.literal('delete'), ...identity }),
]);
export type WizardAction = z.input<typeof wizardActionSchema>;
export function canSuggestCategories(state: WizardState) {
  return state.musicBrief.trim().length >= 5;
}
export function normalizeSuggestions(state: WizardState, suggestions: { title: string; musicBrief: string }[]): WizardState {
  const prior = new Map(state.categories.map(category => [musicKey(category.title), category]));
  const next = suggestions.map(suggestion => {
    const existing = prior.get(musicKey(suggestion.title));
    return { ...suggestion, id:existing?.id ?? crypto.randomUUID(), targetCount: existing?.targetCount ?? 5, points: existing?.points ?? 10 };
  });
  // A regenerated structure may retain custom target counts, but cannot exceed 100 songs.
  let remaining=100;
  const bounded=next.map((category,index)=>{
    const targetCount=Math.min(category.targetCount,remaining-(next.length-index-1));
    remaining-=targetCount;
    return {...category,targetCount};
  });
  return wizardStateSchema.parse({ ...state, categories: bounded, confirmed:false, tracks:[], searchAttempts:{}, review:null });
}

export function changedCategoryIds(previous:WizardState, config:WizardConfig): Set<string> {
  const next = new Map(config.categories.map(c=>[c.id,c]));
  return new Set(previous.categories.flatMap(c=>{
    if (!c.id) return [];
    const candidate=next.get(c.id);
    // Display label and points are independent of musical semantics.
    return !candidate || candidate.musicBrief!==c.musicBrief || config.musicBrief!==previous.musicBrief
      || candidate.targetCount<previous.tracks.filter(t=>t.categoryId===c.id).length ? [c.id] : [];
  }));
}
export function applyWizardConfig(previous:WizardState, input:WizardConfig, discardChanged:boolean):WizardState {
  const config=wizardConfigSchema.parse(input);
  const oldIds=new Set(previous.categories.map(c=>c.id));
  const categories=config.categories.map(c=>({...c,id:c.id && oldIds.has(c.id)?c.id:crypto.randomUUID()}));
  const next={...config,categories};
  const removed=changedCategoryIds(previous,next);
  if (!discardChanged && previous.tracks.some(t=>removed.has(t.categoryId))) {
    throw new Error('Изменение затронет готовые песни. Подтверди замену затронутых категорий.');
  }
  const validIds=new Set(categories.map(c=>c.id));
  const tracks=previous.tracks.filter(t=>validIds.has(t.categoryId)&&!removed.has(t.categoryId));
  const searchAttempts=Object.fromEntries(Object.entries(previous.searchAttempts).filter(([id])=>validIds.has(id)&&!removed.has(id)));
  for(const category of categories){
    const old=previous.categories.find(c=>c.id===category.id);
    if(old&&category.targetCount>old.targetCount)delete searchAttempts[category.id];
  }
  const changed=JSON.stringify(wizardConfigSchema.parse(previous))!==JSON.stringify(next);
  const humorChanged=previous.humorStyle!==next.humorStyle||previous.humorBrief!==next.humorBrief;
  return wizardStateSchema.parse({...previous,...next,
    tracks:humorChanged?tracks.map(t=>({...t,...discardGeneratedHint(t),hintAttempts:0})):tracks,
    searchAttempts,confirmed:changed?false:previous.confirmed,review:changed?null:previous.review,
    dialogue:previous.musicBrief!==next.musicBrief?null:previous.dialogue});
}
export type WizardStep = {kind:'songs'; categoryId:string; count:number} | {kind:'hints'; trackIds:string[]};
export function nextWizardStep(state:WizardState):WizardStep|null {
  if (!state.confirmed || state.calls>=MAX_WIZARD_CALLS-1) return null;
  for (const c of state.categories) {
    if (!c.id) continue;
    const count=c.targetCount-state.tracks.filter(t=>t.categoryId===c.id).length;
    if (count>0 && (state.searchAttempts[c.id]??0)<MAX_STEP_ATTEMPTS) return {kind:'songs',categoryId:c.id,count:Math.min(count,15)};
  }
  const trackIds=state.tracks.filter(t=>videoIdSchema.safeParse(t.youtubeId).success && !t.introHint && t.hintAttempts<MAX_STEP_ATTEMPTS).slice(0,30).map(t=>t.id);
  return trackIds.length?{kind:'hints',trackIds}:null;
}
// Publication requires a playable game, not a fully completed AI generation.
export function wizardPublicationStatus(state:WizardState) {
  const problems:string[]=[];
  const warnings:string[]=[];
  const tracks=state.tracks.filter(t=>videoIdSchema.safeParse(t.youtubeId).success);
  const missingVideos=state.tracks.length-tracks.length;
  if (!state.confirmed) problems.push('Подтверди структуру игры.');
  if (!state.title.trim()) problems.push('Укажи название игры.');
  if (!canSuggestCategories(state)) problems.push('Укажи музыкальный запрос.');
  if (!state.categories.length || state.categories.some(c=>!c.id)) problems.push('Добавь категории.');
  if (!tracks.length) problems.push('Добавь хотя бы одну песню с корректным YouTube ID.');
  for(const category of state.categories) {
    const actual=state.tracks.filter(t=>t.categoryId===category.id).length;
    const playable=tracks.filter(t=>t.categoryId===category.id).length;
    if(actual>category.targetCount) problems.push(category.title+': превышено количество песен.');
    if(playable<category.targetCount) warnings.push(category.title+': '+playable+' из '+category.targetCount+' песен будут сохранены.');
  }
  if(missingVideos) warnings.push('Песни без корректного YouTube ID ('+missingVideos+') не попадут в игру. Добавь видео до сохранения, чтобы не потерять эти песни.');
  const missingHints=tracks.filter(t=>!t.introHint.trim()).length;
  if(missingHints) warnings.push('Не выбраны подсказки для '+missingHints+' песен. Играть можно и без них.');
  if(new Set(state.tracks.map(songKey)).size!==state.tracks.length) problems.push('Есть повторяющиеся песни.');
  const ids=state.tracks.map(t=>t.youtubeId).filter(Boolean);
  if(new Set(ids).size!==ids.length) problems.push('Есть повторяющиеся YouTube-видео.');
  if(state.tracks.some(t=>!state.categories.some(c=>c.id===t.categoryId))) problems.push('Есть песни без категории.');
  return {problems,warnings,tracks,missingVideos};
}

// The optional AI quality review still checks a complete generation.
export function generationProblems(state: WizardState):string[] {
  const {problems,warnings}=wizardPublicationStatus(state);
  return [...problems,...warnings];
}
