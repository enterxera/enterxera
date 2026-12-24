<script lang="ts">
  import { BellRing, Bookmark, CalendarDays, ChevronRight, Compass, LogOut, Shield, X } from 'lucide-svelte';
  import type { AppView, EpisodeWatchProgressEntry, WatchStatus, WatchlistEntry } from '../../types/anilist';
  import type { GoogleAuthUser } from '../googleAuth';
  import { authStore } from '../stores/authStore.svelte';
  import { accountSummary } from '../shared/accountSummary';
  import { lockBodyScroll } from '../actions/portal';

  let {user, entries, progress, onOpenWatchlist, onSelectAnimeId, onNavigateView}: {
    user: GoogleAuthUser;
    entries: WatchlistEntry[];
    progress: Record<string,EpisodeWatchProgressEntry>;
    onOpenWatchlist: (filter?: WatchStatus)=>void;
    onSelectAnimeId: (id:number)=>void;
    onNavigateView: (view:AppView)=>void;
  } = $props();

  const categories = ['Watching','Completed','Plan to Watch'] as const;
  let dialog: HTMLDialogElement;
  let trigger: HTMLButtonElement;
  let expanded = $state(false);
  let failed = $state(false);
  let coverFailed = $state('');
  let name = $derived(user.displayName?.trim() || user.email.split('@')[0] || 'Anime Fan');
  let initials = $derived(name.split(/\s+/).slice(0,2).map(part=>Array.from(part)[0]).join('').toUpperCase());
  let summary = $derived(accountSummary(entries,progress));
  let recent = $derived(summary.latest);

  function position() {
    const rect = trigger.getBoundingClientRect();
    dialog.style.setProperty('--right', Math.max(12,window.innerWidth-rect.right)+'px');
    dialog.style.setProperty('--top', rect.bottom+12+'px');
  }
  function show() {
    position();
    dialog.showModal();
    expanded = true;
  }
  function go(action:()=>void) {
    dialog.close();
    expanded = false;
    action();
  }
  $effect(()=>{
    if (!expanded) return;
    const unlock = lockBodyScroll();
    window.addEventListener('resize',position);
    return ()=>{unlock();window.removeEventListener('resize',position)};
  });
</script>

{#snippet avatar()}
  {#if user.photoURL && !failed}
    <img src={user.photoURL} referrerpolicy="no-referrer" alt="" onerror={()=>failed=true}/>
  {:else}
    <span>{initials}</span>
  {/if}
{/snippet}

<button bind:this={trigger} class="avatar trigger" aria-label={'Open account for '+name} aria-haspopup="dialog" aria-expanded={expanded} onclick={show}>
  {@render avatar()}
</button>

<dialog bind:this={dialog} aria-label="Your account" onclose={()=>expanded=false}
  onpointerdown={e=>{if(e.target===dialog)dialog.close()}}>
  <div class="panel">
    <header>
      <div class="avatar large">{@render avatar()}</div>
      <div class="identity">
        <small>{authStore.isAdmin ? 'ADMINISTRATOR' : 'MY ACCOUNT'}</small>
        <h2 title={name}>{name}</h2>
        <p title={user.email}>{user.email}</p>
      </div>
      <button class="close" aria-label="Close account" onclick={()=>dialog.close()}><X size={18}/></button>
    </header>
    <div class="content">
      <button class="row" onclick={()=>go(()=>window.dispatchEvent(new Event('enterxera:dashboard')))}><Bookmark size={18}/>My dashboard<ChevronRight size={16}/></button>
      <button class="library" onclick={()=>go(()=>onOpenWatchlist())}>
        <Bookmark size={17}/> My watchlist <span>{entries.length} titles</span><ChevronRight size={16}/>
      </button>
      <div class="counts">
        {#each categories as status}
          <button onclick={()=>go(()=>onOpenWatchlist(status))}>
            <b>{summary.counts[status]}</b>{status}
          </button>
        {/each}
      </div>
      {#if recent}
        {@const current = recent}
        <button class="recent" onclick={()=>go(()=>onSelectAnimeId(current.item.id))}>
          {#if current.item.coverImage && current.item.coverImage !== coverFailed}
            <img src={current.item.coverImage} alt="" referrerpolicy="no-referrer" onerror={()=>coverFailed=current.item.coverImage ?? ''}/>
          {/if}
          <div class="resume">
            <small>CONTINUE WATCHING</small>
            <strong>{current.item.title}</strong>
            <p>{current.watched}{current.total ? ' / '+current.total : ''} episodes watched</p>
            {#if current.total}<progress aria-label="Episodes watched" value={current.watched} max={current.total}></progress>{/if}
          </div>
          <ChevronRight size={17}/>
        </button>
      {:else}
        <button class="recent" onclick={()=>go(()=>onNavigateView('browse'))}>
          <Compass size={22}/><div class="resume"><strong>Explore anime</strong><p>Find your next series in the catalog</p></div><ChevronRight size={17}/>
        </button>
      {/if}
      <button class="row" onclick={()=>go(()=>onNavigateView('calendar'))}><CalendarDays size={18}/>Airing calendar<ChevronRight size={16}/></button>
      <button class="row" onclick={()=>go(()=>window.dispatchEvent(new Event('enterxera:open-alerts')))}><BellRing size={18}/>Airing alerts<ChevronRight size={16}/></button>
      {#if authStore.isAdmin}
        <a class="row" href="/admin" onclick={()=>dialog.close()}><Shield size={18}/>Admin dashboard<ChevronRight size={16}/></a>
      {/if}
      <button class="row exit" onclick={()=>go(()=>void authStore.signOut())}><LogOut size={17}/>Sign out</button>
    </div>
  </div>
</dialog>

<style>
  button,a{cursor:pointer;transition:background .2s,color .2s,border-color .2s}
  .avatar{position:relative;display:grid;place-items:center;width:40px;height:40px;flex:none;border-radius:50%;background:linear-gradient(145deg,#1756ba,#132244);color:white;font-weight:750;border:2px solid #55caff}
  .avatar img{width:100%;height:100%;object-fit:cover;border-radius:inherit}
  .trigger::after{content:"";position:absolute;bottom:-1px;right:-1px;width:12px;height:12px;border-radius:50%;background:#55f4bf;border:2px solid #061327}
  .trigger:hover,.trigger[aria-expanded=true]{box-shadow:0 0 0 4px #35baff30}
  dialog{position:fixed;inset:var(--top) var(--right) auto auto;margin:0;padding:0;border:0;border-radius:24px;background:#071327;color:white;width:min(384px,calc(100vw - 24px));max-width:none;max-height:calc(100dvh - var(--top) - 14px);overflow:auto;overscroll-behavior:contain;box-shadow:0 22px 90px #01081dcc}
  dialog::backdrop{background:#02071773}
  .panel{border:1px solid #83d9ff38;border-radius:inherit;overflow:hidden;font-size:14px}
  header,.row,.recent,.library{display:flex;align-items:center;gap:12px;width:100%;text-align:left}
  header{padding:22px 16px;background:radial-gradient(ellipse at 15% 0,#1761ae,transparent 78%),linear-gradient(125deg,#09335e,#111d3c);border-bottom:1px solid #62cfff3d}
  .large{width:58px;height:58px;border-color:#bceaff;font-size:19px}
  .identity,.resume{min-width:0;flex:1}
  small{color:#93eaff;font-size:10px;font-weight:750;letter-spacing:.14em}
  h2,p,strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  h2{font-size:20px;font-weight:750}
  p{color:#bfcfe8;font-size:12px}
  .close{display:grid;place-items:center;border-radius:50%;background:#04112766;width:35px;height:35px;flex:none}
  .content{padding:12px 16px 14px}
  .library,.row{padding:11px 8px;font-weight:600;border-radius:12px;min-height:44px}
  .library span,.row :global(svg:last-child){margin-left:auto;color:#abc4e5;font-size:12px}
  .counts{display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin:3px 0 14px}
  .counts button{color:#cfddf4;background:#0d203c;border:1px solid #87c9ff20;border-radius:14px;padding:9px 2px;font-size:11px}
  b{display:block;font:750 23px var(--font-display);color:#6ddcff;font-variant-numeric:tabular-nums}
  .counts button:nth-child(2) b{color:#65f1be}
  .counts button:last-child b{color:#c9b5ff}
  .recent{background:linear-gradient(115deg,#103560,#101f3f);border:1px solid #55c5ff38;border-radius:16px;padding:12px;margin-bottom:9px}
  .recent img{width:48px;height:70px;object-fit:cover;border-radius:9px}
  strong{display:block;margin:2px 0}
  progress{display:block;appearance:auto;width:100%;height:6px;accent-color:#52dfff;margin-top:7px}
  .exit{color:#ffacb8;margin-top:6px}
  button:hover,.row:hover{background:#19375c}
  .exit:hover{background:#472037}
  @media(max-width:540px){
    dialog{inset:auto 0 0;width:100%;max-height:90dvh;border-radius:26px 26px 0 0}
    .content{padding-bottom:calc(16px + env(safe-area-inset-bottom))}
  }
  @media(prefers-reduced-motion:no-preference){
    dialog[open]{animation:enter .23s ease-out}
    @keyframes enter{from{opacity:0;transform:translateY(12px)}}
  }
</style>
