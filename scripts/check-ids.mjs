import fs from 'node:fs/promises';
import {catalogAudit,lookupMergedTmdbMapping} from '../src/lib/server/animeMergedMap.ts';

const audit=await catalogAudit();
if(!audit?.total)throw Error('Merged ID catalog is unavailable');
const {n}=JSON.parse(await fs.readFile('static/data/clix-index.json','utf8'));
const missingAniList=[],missingTMDB=[],conflicting=[],duplicateAniList=[];
const seen=new Map();
for(const [key,tuple] of Object.entries(n)){
  const mal=Number(key);
  if(!Number.isSafeInteger(mal)||mal<1)continue;
  const ani=Number(tuple[0])||null;
  const match=await lookupMergedTmdbMapping(mal,ani);
  if(!ani&&!match?.anilistId)missingAniList.push(mal);
  if(!match?.tmdbMovieId&&!match?.tmdbTvId)missingTMDB.push(mal);
  if((match?.malId && match.malId!==mal)||(ani && match?.anilistId && ani!==match.anilistId))conflicting.push(mal);
  if(ani){
    if(seen.has(ani))duplicateAniList.push([seen.get(ani),mal]);
    else seen.set(ani,mal);
  }
}
const checks={missingAniList,missingTMDB,conflicting,duplicateAniList};
console.log('Merged source',audit);
for(const [name,list] of Object.entries(checks))console.log(name,list.length,'sample MAL IDs',JSON.stringify(list.slice(0,20)));
if(process.env.GITHUB_STEP_SUMMARY){
  const lines=['## Catalog review','Merged records missing MAL IDs: '+audit.missingMal];
  for(const [name,list] of Object.entries(checks))lines.push('- '+name+': '+list.length+' · '+JSON.stringify(list.slice(0,20)));
  await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,lines.join('\n')+'\n');
}
