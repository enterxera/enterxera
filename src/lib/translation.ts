import { derived, writable } from 'svelte/store';
import { preferences } from './preferences';
import { phrase } from './shared/phrases';

const revision = writable(0);
export const translationState = writable<'ready'|'loading'|'failed'>('ready');
let language = 'en';
let cache = new Map<string,string>();
const waiting = new Set<string>();
const attempted = new Set<string>();
let controller: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let failed = false;
const key = () => 'enterxera:translations:v1:'+language;

function switchLanguage(next:string) {
  controller?.abort();
  controller=undefined;
  clearTimeout(timer);
  timer=undefined;
  language=next;
  cache=new Map();
  waiting.clear();
  attempted.clear();
  failed=false;
  if (typeof window !== 'undefined' && next!=='en') {
    try { cache=new Map(JSON.parse(localStorage.getItem(key()) || '[]')); } catch {}
  }
  translationState.set('ready');
}
export function retryTranslations() {
  failed=false;
  attempted.clear();
  translationState.set('ready');
  revision.update(n=>n+1);
}

function schedule() {
  if (timer || controller || !waiting.size) return;
  timer=setTimeout(()=>{timer=undefined;void flush()},60);
}
async function flush() {
  const texts:string[]=[];
  let length=0;
  for (const text of waiting) {
    if (length+text.length>3500 || texts.length===36) break;
    waiting.delete(text);
    length+=text.length;
    texts.push(text);
  }
  const request = new AbortController();
  controller=request;
  translationState.set('loading');
  try {
    const response=await fetch('/api/translate',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({texts,lang:language}),
      signal:AbortSignal.any([request.signal,AbortSignal.timeout(35000)])
    });
    if (!response.ok) throw Error();
    const {translated}=await response.json();
    if (controller!==request) return;
    if (!Array.isArray(translated)||translated.length!==texts.length||translated.some(v=>typeof v!=='string')) throw Error();
    texts.forEach((text,i)=>cache.set(text,translated[i]));
    try { localStorage.setItem(key(),JSON.stringify([...cache].slice(-1200))); } catch {}
    revision.update(n=>n+1);
  } catch {
    if (controller===request) {
      failed=true;
      waiting.clear();
    }
  } finally {
    if (controller===request) {
      controller=undefined;
      translationState.set(failed?'failed':waiting.size?'loading':'ready');
      schedule();
    }
  }
}

function translate(value:unknown, allowed:true|Set<string> = true): unknown {
  if (language==='en'||typeof value!=='string'||!/[A-Za-z]{2}/.test(value)) return value;
  const text=value.trim();
  if (!text || /^(https?:|www\.|EnterXEra$|FrameVMax$)|\S+@\S+/.test(text)) return value;
  const local=phrase(text,language);
  if (local) return value.replace(text,()=>local);
  if (allowed!==true && !allowed.has(value)) {
    const elapsed=text.match(/^(\d+)([dhm])(?: (\d+)([hm]))? ago$/);
    if (elapsed) {
      const unit={d:'day',h:'hour',m:'minute'} as const;
      return new Intl.RelativeTimeFormat(language,{style:'short'}).format(-Number(elapsed[1]),unit[elapsed[2] as keyof typeof unit]);
    }
    const numbered=text.match(/^(Episode|Season|Part|EP|Page)\s+([\d /]+)$/i);
    if (numbered) return String(translate(numbered[1]))+' '+numbered[2];
    return value;
  }
  if (text.length>3200) return text.match(/[\s\S]{1,3000}(?:\s|$)|[\s\S]{1,3000}/g)?.map(chunk=>translate(chunk)).join('') ?? value;
  const result=cache.get(text);
  if (typeof result==='string') return value.replace(text,()=>result);
  if (!failed && !attempted.has(text) && typeof window!=='undefined') {
    attempted.add(text);
    waiting.add(text);
    schedule();
  }
  return value;
}

export const uiText = derived([preferences,revision],([pref])=>{
  if (pref.lang!==language) switchLanguage(pref.lang);
  return (value:unknown, allowed:true|Set<string>=true) => translate(value,allowed) as string;
});
