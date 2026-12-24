import { isRTL } from './shared/languages';
import { writable } from 'svelte/store';
import { defaults,parsePreferences } from './shared/plus';
const KEY='enterxera:preferences:1';
export const preferences=writable({...defaults});
export function initializePreferences(){
  const read=()=>{try{preferences.set(parsePreferences(localStorage.getItem(KEY)))}catch{}};
  read();
  const unsubscribe=preferences.subscribe(pref=>{
    const root=document.documentElement;
    root.classList.toggle('amoled',pref.theme==='black');
    root.lang=pref.lang;
    root.dir=isRTL(pref.lang)?'rtl':'ltr';
    try{if(localStorage.getItem(KEY)!==JSON.stringify(pref))localStorage.setItem(KEY,JSON.stringify(pref))}catch{}
  });
  const changed=(event:StorageEvent)=>{if(event.key===KEY||event.key===null)read()};
  window.addEventListener('storage',changed);
  return ()=>{unsubscribe();window.removeEventListener('storage',changed)};
}
