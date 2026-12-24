import {isLanguage} from './languages.ts';
export type Preferences = {theme:'blue'|'black'; lang:string; shield:boolean; hideThumbnails?:boolean; region:string};
export const defaults:Preferences={theme:'blue',lang:'en',shield:false,region:'LK'};
export function parsePreferences(raw:string|null):Preferences{
  try{
    const p=JSON.parse(raw||'{}');
    return {theme:p.theme==='black'?'black':'blue',lang:isLanguage(p.lang)?p.lang:'en',shield:p.shield===true,
      ...(p.hideThumbnails === true ? {hideThumbnails:true} : {}),
      region:typeof p.region==='string' && /^[A-Z]{2}$/.test(p.region)?p.region:'LK'};
  }catch{return {...defaults}}
}

export type Log=Record<string,string>;
export function updateLog(log:Log,id:number,previous:number[],current:number[],date:string){
  const before=new Set(previous), now=new Set(current);
  for(const ep of before)if(!now.has(ep))delete log[id+'/'+ep];
  for(const ep of now)if(!before.has(ep))log[id+'/'+ep]=date;
  return log;
}
export function wrapped(log:Log,period:string){
  const counts=new Map<number,number>();
  for(const [key,day] of Object.entries(log)){
    if(typeof day!=='string'||!day.startsWith(period+'-')||!/^\d+\/\d+$/.test(key))continue;
    const id=Number(key.split('/')[0]);
    counts.set(id,(counts.get(id)??0)+1);
  }
  return {episodes:[...counts.values()].reduce((a,b)=>a+b,0),series:counts.size,top:[...counts].sort((a,b)=>b[1]-a[1])};
}
export function choose<T extends {id:number}>(pool:T[],last:number,random=Math.random){
  const options=pool.length>1?pool.filter(x=>x.id!==last):pool;
  return options[Math.floor(random()*options.length)]??null;
}
export function providerGroups(row:Record<string,unknown>){
  const groups:Record<string,string[]>={};
  for(const key of ['flatrate','free','ads','rent','buy']){
    const providers=row[key];
    if(!Array.isArray(providers))continue;
    const names=[...new Set<string>(providers.map(x=>x?.provider_name).filter(x=>typeof x==='string'&&x.trim()))];
    if(names.length)groups[key==='flatrate'?'Subscription':key==='ads'?'With ads':key]=names;
  }
  return groups;
}
