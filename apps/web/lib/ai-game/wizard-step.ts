import 'server-only';
import { generateSongs } from './song-generator';
import { createHintReviewer } from './hint-generator';
import { runWizardStepCore, refreshWizardTrackCore } from './wizard-step-core';

const providers={generateSongs,createHintReviewer};
export const runWizardStep=(...args:Parameters<typeof runWizardStepCore> extends [...infer Rest,unknown]?Rest:never)=>runWizardStepCore(...args,providers);
export const refreshWizardTrack=(...args:Parameters<typeof refreshWizardTrackCore> extends [...infer Rest,unknown]?Rest:never)=>refreshWizardTrackCore(...args,providers);

export { runParallelTrackCore, addParallelTrackCore } from './parallel-track-core';
export const parallelTrackProviders=providers;
