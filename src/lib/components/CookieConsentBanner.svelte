<script lang="ts">
  import { onMount } from 'svelte';
  import { ShieldCheck, X, Settings2 } from 'lucide-svelte';
  import { consentKey, readConsent, type Consent } from '../shared/consent';
  import { lockBodyScroll } from '../actions/portal';

  let { onNavigatePrivacy }: { onNavigatePrivacy?: () => void } = $props();
  let saved = $state<Consent | null>(null);
  let visible = $state(false);
  let editing = $state(false);
  let analytics = $state(false);
  let marketing = $state(false);
  let warning = $state(false);
  let dialog: HTMLDialogElement;
  let timer: ReturnType<typeof setTimeout>;

  function customize() {
    clearTimeout(timer);
    analytics = saved?.analytics ?? false;
    marketing = saved?.marketing ?? false;
    editing = true;
    if (!dialog.open) dialog.showModal();
  }

  function dismiss() {
    if (dialog.open) dialog.close();
    editing = false;
    visible = !saved;
  }

  function save(allowAnalytics:boolean, allowMarketing:boolean) {
    saved = { essential:true, consentGiven:true, analytics:allowAnalytics,
      marketing:allowMarketing, timestamp:Date.now() };
    warning = false;
    try {
      localStorage.setItem(consentKey, JSON.stringify(saved));
    } catch {
      warning = true;
    }
    dismiss();
    window.dispatchEvent(new CustomEvent('enterxera:consent-changed', {detail:{...saved}}));
  }

  $effect(()=>{
    if (editing) return lockBodyScroll();
  });

  onMount(()=>{
    saved = readConsent();
    if (!saved) timer = setTimeout(()=>visible = true, 600);
    function sync(event:StorageEvent) {
      if (event.storageArea !== localStorage || (event.key !== null && event.key !== consentKey)) return;
      clearTimeout(timer);
      saved = readConsent();
      warning = false;
      dismiss();
      window.dispatchEvent(new CustomEvent('enterxera:consent-changed', {detail:saved ? {...saved} : null}));
    }
    window.addEventListener('storage',sync);
    window.addEventListener('open-cookie-preferences',customize);
    return ()=>{
      clearTimeout(timer);
      window.removeEventListener('storage',sync);
      window.removeEventListener('open-cookie-preferences',customize);
    };
  });
</script>

{#if visible && !editing}
  <aside aria-label="Cookie preferences">
    <div>
      <h2><ShieldCheck size={22}/> Your privacy choices</h2>
      <p>We use browser storage for your watchlist and settings. Optional analytics and marketing are off until you allow them.
        <a href="/privacy" onclick={e=>{
          if (onNavigatePrivacy && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
            e.preventDefault();
            onNavigatePrivacy();
          }
        }}>Privacy policy</a>
      </p>
    </div>
    <div class="actions">
      <button class="settings" onclick={customize}><Settings2 size={16}/>Customize</button>
      <button onclick={()=>save(false,false)}>Reject all</button>
      <button onclick={()=>save(true,true)}>Accept all</button>
    </div>
  </aside>
{/if}

<dialog bind:this={dialog} aria-labelledby="cookie-title" oncancel={dismiss}>
  <div class="sheet">
    <header>
      <h2 id="cookie-title"><ShieldCheck size={22}/> Cookie preferences</h2>
      <button class="close" aria-label="Cancel changes" onclick={dismiss}><X size={18}/></button>
    </header>
    <p>Change these settings anytime from Cookie Preferences in the footer.</p>
    <div class="row">
      <div><strong>Essential</strong><p>Sign-in, saved lists and privacy choices.</p></div>
      <small>Always on</small>
    </div>
    <label class="row">
      <span><strong>Analytics</strong><span class="note">Allow usage and performance measurement.</span></span>
      <input type="checkbox" role="switch" aria-label="Analytics" bind:checked={analytics}/>
    </label>
    <label class="row">
      <span><strong>Marketing</strong><span class="note">Allow personalized advertising.</span></span>
      <input type="checkbox" role="switch" aria-label="Marketing" bind:checked={marketing}/>
    </label>
    <div class="choices">
      <button onclick={()=>save(false,false)}>Reject all</button>
      <button onclick={()=>save(true,true)}>Accept all</button>
      <button class="primary" onclick={()=>save(analytics,marketing)}>Save preferences</button>
    </div>
  </div>
</dialog>
{#if warning}
  <aside role="status">
    <p>Browser storage is unavailable. Your choice applies to this page only.</p>
    <button onclick={()=>warning=false}>Dismiss</button>
  </aside>
{/if}

<style>
  aside,dialog{color:#f4f9ff;background:radial-gradient(ellipse at top left,#11365b,transparent 70%),#08152b;border:1px solid #365779;border-radius:22px;box-shadow:0 18px 60px #0009;font-size:14px}
  aside{position:fixed;z-index:65;inset:auto 0 calc(14px + env(safe-area-inset-bottom));width:min(920px,calc(100% - 24px));margin:auto;padding:20px;display:flex;align-items:center;gap:20px;max-height:80dvh;overflow:auto;overscroll-behavior:contain}
  h2,button,header,.row{display:flex;align-items:center;gap:10px}
  h2{font-weight:750;font-size:17px;line-height:1.25}
  h2 :global(svg){color:#69dcff;flex:none}
  p,.note{display:block;font-size:13px;line-height:1.55;color:#bed0e6;margin-top:5px}
  a,small{color:#83e5ff;font-weight:650}
  a{text-decoration:underline;text-underline-offset:3px}
  .actions,.choices{display:grid;gap:8px;grid-template-columns:repeat(2,minmax(0,1fr))}
  .actions{min-width:244px}
  button{cursor:pointer;justify-content:center;min-height:44px;background:#122c4b;color:white;border:1px solid #42648a;border-radius:12px;font-weight:650;font-size:13px;padding:8px}
  .settings,.primary{grid-column:1/-1}
  .settings{color:#abdeff;border-color:transparent;background:transparent}
  .primary{background:linear-gradient(110deg,#175ac6,#026993);border-color:#3aa8ff}
  button:hover{border-color:#75dfff;background:#1a4169}
  :is(button,input,a):focus-visible{outline:2px solid #66e5ff;outline-offset:2px}
  dialog{position:fixed;inset:0;margin:auto;width:min(460px,calc(100% - 24px));max-height:90dvh;overscroll-behavior:contain;padding:0}
  dialog::backdrop{background:#01091bcc}
  .sheet{padding:22px}
  header,.row{justify-content:space-between}
  .close{width:44px;flex:none}
  .row{padding:16px 0;border-bottom:1px solid #304462}
  small{white-space:nowrap}
  label,input{cursor:pointer}
  input{appearance:none;width:46px;height:26px;flex:none;background:#344960;border:1px solid #64809f;border-radius:20px;padding:3px}
  input:checked{background:#067da3;border-color:#67dbff}
  input::before{content:'';display:block;width:18px;height:18px;background:white;border-radius:50%}
  input:checked::before{transform:translateX(20px)}
  .choices{margin-top:18px}
  @media(max-width:720px){
    aside{display:grid;padding:16px;gap:10px}
    .actions{min-width:0}
    .sheet{padding:16px 16px calc(16px + env(safe-area-inset-bottom))}
    dialog{inset:auto 0 0;width:100%;max-width:none;border-radius:22px 22px 0 0}
  }
  @media(prefers-reduced-motion:no-preference){
    aside,dialog[open]{animation:enter .25s ease-out}
    input::before{transition:transform .18s}
    @keyframes enter{from{opacity:0;transform:translateY(14px)}}
  }
</style>
