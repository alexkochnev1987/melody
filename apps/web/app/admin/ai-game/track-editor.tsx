'use client';
import { useState } from 'react';
import { wizardTrackInputSchema, type WizardTrack } from '@/lib/ai-game/wizard-model';
import type { z } from 'zod';
import HintSourceLink from '../../components/hint-source-link';
import styles from './wizard.module.css';
import WizardVideoPreview from './video-preview';

type TrackInput=z.input<typeof wizardTrackInputSchema>;
export default function WizardTrackEditor({track,points,busy,onSave,onCancel,previewOpen,onPreviewChange}:{track?:WizardTrack;points:number;busy:boolean;onSave:(track:TrackInput)=>void;onCancel:()=>void;previewOpen:boolean;onPreviewChange:(open:boolean)=>void}){
  const [value,setValue]=useState<TrackInput>(track??{title:'',artist:'',youtubeId:'',points,startSeconds:0,hints:[],introHint:''});
  const valid=wizardTrackInputSchema.safeParse(value).success;
  function edit(update:Partial<TrackInput>){if('youtubeId' in update||'startSeconds' in update)onPreviewChange(false);setValue(v=>({...v,...update}));}
  return <div className={styles.trackEdit}>
    <label>Название песни<input maxLength={120} value={value.title} onChange={e=>edit({title:e.target.value})}/></label>
    <label>Исполнитель<input maxLength={120} value={value.artist} onChange={e=>edit({artist:e.target.value})}/></label>
    <label>YouTube ID<input maxLength={11} value={value.youtubeId} onChange={e=>edit({youtubeId:e.target.value.trim()})}/></label>
    <div className={styles.numbers}><label>Баллы<input type="number" min={0} max={100000} value={value.points} onChange={e=>edit({points:Number(e.target.value)})}/></label>
      <label>Начало, сек.<input type="number" min={0} max={86400} value={value.startSeconds??0} onChange={e=>edit({startSeconds:Number(e.target.value)})}/></label></div>
    <WizardVideoPreview youtubeId={value.youtubeId} startSeconds={value.startSeconds} title={value.title} open={previewOpen} onOpenChange={onPreviewChange}/>
    <a className="search-link" href={'https://www.youtube.com/results?search_query='+encodeURIComponent(value.artist+' '+value.title)} target="_blank" rel="noreferrer">Найти видео на YouTube</a>
    <label>Подсказка перед мелодией<textarea maxLength={220} value={value.introHint??''} onChange={e=>edit({introHint:e.target.value})}/></label>
    {track?.hints.length === 1 && value.introHint === track.hints[0] && value.title === track.title && value.artist === track.artist && <HintSourceLink url={track.hintSourceUrl} />}
    {!valid&&<p className="field-error">Проверь поля песни. YouTube ID — 11 символов или пустой.</p>}
    <div className={styles.numbers}><button type="button" disabled={busy||!valid} onClick={()=>onSave(value)}>Сохранить песню</button><button type="button" className="secondary" onClick={onCancel}>Отмена</button></div>
  </div>;
}
