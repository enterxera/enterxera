<script lang="ts">
  import { Languages, X } from 'lucide-svelte';
  import { preferences } from '../preferences';
  import { languages, languageName } from '../shared/languages';
  import { uiText, translationState, retryTranslations } from '../translation';
  import { portal } from '../actions/portal';
  let { compact = false }: { compact?: boolean } = $props();
  let dialog: HTMLDialogElement;
  let search: HTMLInputElement;
  let query = $state('');
  const choices = languages.map(code => ({code, native: languageName(code), english: languageName(code,'en')}));
  let results = $derived(choices.filter(l => [l.native,l.english,l.code].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
  function open() {
    query = '';
    dialog.showModal();
    search.focus();
  }
</script>
<button class="switch" type="button" onclick={open} title={$uiText('Language',true)} aria-label={$uiText('Language',true)} aria-haspopup="dialog">
  <Languages size={18}/><bdi>{compact ? $preferences.lang.split('-')[0].toUpperCase() : languageName($preferences.lang)}</bdi>
  {#if $translationState==='failed'}<span aria-label="Translation unavailable">!</span>{/if}
</button>
<dialog use:portal bind:this={dialog} aria-label={$uiText('Language',true)}>
  <header><strong>{$uiText('Language',true)}</strong><button type="button" onclick={()=>dialog.close()} aria-label={$uiText('Close',true)}><X size={20}/></button></header>
  <input bind:this={search} type="search" bind:value={query} placeholder={$uiText('Search languages',true)} aria-label={$uiText('Search languages',true)}/>
  {#if $translationState==='failed'}
    <p role="status">{$uiText('Some translations are unavailable.',true)} <button type="button" onclick={retryTranslations}>{$uiText('Retry',true)}</button></p>
  {/if}
  <section>
    {#each results as l (l.code)}
      <button type="button" aria-pressed={$preferences.lang===l.code} onclick={()=>{$preferences.lang=l.code;dialog.close()}}>
        <bdi lang={l.code}>{l.native}</bdi><small>{l.english}</small>
      </button>
    {:else}<p>{$uiText('No results',true)}</p>{/each}
  </section>
</dialog>
<style>
  button{cursor:pointer}
  .switch,header{display:flex;align-items:center;gap:.4rem}
  .switch{font-size:.77rem;padding:.45rem;border:1px solid #35557c;border-radius:.7rem;color:#dcf6ff;background:#0b1934;min-height:36px}
  .switch span,p{color:#fcd34d}
  dialog{margin:auto;background:#08152c;color:#edf6ff;border:1px solid #35557c;border-radius:1.2rem;padding:1.15rem;width:min(94vw,32rem);max-height:85dvh}
  dialog::backdrop{background:#010817c9}
  header{justify-content:space-between;font-size:1.15rem}
  input{width:100%;padding:.75rem;border:1px solid #3e5678;border-radius:.6rem;margin:.9rem 0}
  section{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.35rem;max-height:52dvh;overflow:auto}
  section button{text-align:start;padding:.6rem;border-radius:.6rem;overflow-wrap:anywhere}
  section button:hover,button[aria-pressed=true]{background:#124071;color:#67e8f9}
  small{display:block;color:#adc4df}
  @media(max-width:640px){.switch bdi{display:none}}
</style>
