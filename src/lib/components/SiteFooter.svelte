<script lang="ts">
  import {preferences} from '../preferences';
  import { ArrowUp, BellRing, Bookmark, Settings2 } from 'lucide-svelte';
  import BrandLogo from './BrandLogo.svelte';
  import type { AppView } from '../../types/anilist';

  let { navigate, genre, count, watchlist }: {
    navigate: (view: AppView, section?: string) => void;
    genre: (name: string) => void;
    count: number;
    watchlist: () => void;
  } = $props();

  const explore = [
    ['home','Trending Now','trending'], ['releases','New Releases'],
    ['home','Airing Simulcasts','simulcasts'], ['browse','Browse Catalog'],
    ['calendar','Release Calendar'], ['studios','Animation Studios']
  ] as const;
  const info = [
    ['about','About Us'], ['privacy','Privacy Policy'], ['terms','Terms of Service'],
    ['dmca','DMCA Policy'], ['contact','Contact Us']
  ] as const;
  const genres = ['Action','Adventure','Fantasy','Mystery','Sci-Fi','Drama','Romance','Supernatural'];

  function follow(event: MouseEvent, view: AppView, section?: string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    navigate(view, section);
  }

  function top() {
    document.querySelector<HTMLElement>('header a, header button, nav a, nav button')?.focus({preventScroll:true});
    window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  }
</script>

<footer>
  <div class="wrap">
    <div class="columns">
      <div class="brand">
        <a href="/" onclick={e=>follow(e,'home')}><BrandLogo variant="showcase"/></a>
        <p>Find your next anime, track episodes and see what airs next.</p>
        <div class="actions">
          <button onclick={()=>window.dispatchEvent(new Event('enterxera:dashboard'))}>{$preferences.lang==='si'?'මගේ ඇනිමේ':'My dashboard'}</button>
          <button class="saved" onclick={watchlist}><Bookmark size={16}/>Watchlist <b>{count}</b></button>
          <button onclick={()=>window.dispatchEvent(new Event('enterxera:open-alerts'))}><BellRing size={16}/>Airing alerts</button>
        </div>
      </div>
      <nav aria-label="Explore anime">
        <h2>{$preferences.lang==='si'?'සොයන්න':'Explore'}</h2>
        {#each explore as [view,label,section]}
          <a href={section ? '/#'+section : '/'+view} onclick={e=>follow(e,view,section)}>{label}</a>
        {/each}
      </nav>
      <nav aria-label="Information">
        <h2>{$preferences.lang==='si'?'තොරතුරු':'Information'}</h2>
        {#each info as [view,label]}
          <a href={'/'+view} onclick={e=>follow(e,view)}>{label}</a>
        {/each}
        <button class="cookies" onclick={()=>window.dispatchEvent(new CustomEvent('open-cookie-preferences'))}><Settings2 size={14}/>Cookie Preferences</button>
      </nav>
      <div class="genres">
        <h2>{$preferences.lang==='si'?'ජනප්‍රිය වර්ග':'Popular genres'}</h2>
        <div class="tags">
          {#each genres as name}
            <button onclick={()=>genre(name)}>{name}</button>
          {/each}
        </div>
      </div>
    </div>
    <div class="base">
      <span>&copy; {new Date().getFullYear()} EnterXEra Anime <span class="network">Part of enterxera.xyz</span></span>
      <button onclick={top}>Back to top <ArrowUp size={16}/></button>
    </div>
  </div>
</footer>

<style>
  footer{position:relative;margin-top:48px;background:radial-gradient(ellipse at 10% 0%,#11366480,transparent 52%),linear-gradient(160deg,#07162d,#040917 78%);color:#b2c7df;border-top:1px solid #203a59;font-size:14px}
  footer::before{content:'';position:absolute;inset:-1px 0 auto;height:2px;background:linear-gradient(90deg,transparent,#2977ff,#62ecff,#2977ff,transparent);background-size:160% 100%}
  .wrap{max-width:1440px;margin:auto;padding:clamp(32px,4vw,60px) clamp(18px,3vw,40px) calc(22px + env(safe-area-inset-bottom))}
  .columns{display:grid;grid-template-columns:1.6fr 1fr 1fr 1.15fr;gap:32px}
  .brand a{display:inline-block;max-width:100%}
  p{max-width:32ch;margin:16px 0 20px;line-height:1.7}
  h2{color:#85dcff;font-size:12px;text-transform:uppercase;letter-spacing:.13em;font-weight:750;margin-bottom:14px}
  nav{display:flex;flex-direction:column;align-items:flex-start}
  nav a,.cookies{display:flex;align-items:center;min-height:35px;text-align:left;gap:6px}
  .actions,.tags,.base,button{display:flex;align-items:center;gap:8px}
  .actions,.tags{flex-wrap:wrap}
  button,a{cursor:pointer}
  button:not(.cookies){border:1px solid #345476;border-radius:12px;background:#102341;padding:10px 13px;font-size:13px;font-weight:600;color:#e0efff;min-height:42px}
  .actions .saved{background:linear-gradient(115deg,#164fca,#076a9a);border-color:#378cea}
  b{background:#051a4c80;padding:1px 7px;border-radius:12px}
  .tags button{border-radius:24px;background:#0d1c34}
  .base{justify-content:space-between;margin-top:34px;padding-top:20px;border-top:1px solid #223651;font-size:12px}
  .network{margin-left:12px;color:#91abc9}
  button:hover,a:hover{color:#83eaff}
  button:not(.cookies):hover{border-color:#5bdeff;background:#174071;box-shadow:0 5px 22px #0398ff20}
  :is(a,button):focus-visible{outline:2px solid #73e9ff;outline-offset:3px}
  @media(max-width:1050px){
    .columns{grid-template-columns:1fr 1fr}
    .genres{grid-column:2;grid-row:1}
  }
  .wrap{padding-bottom:calc(96px + env(safe-area-inset-bottom,0px))}
  @media(max-width:767px){
    footer{margin-top:28px}
    .wrap{padding-inline:clamp(12px,4vw,24px)}
    .columns{gap:22px 12px;grid-template-columns:repeat(2,minmax(0,1fr))}
    .columns>*{min-width:0}
    .brand,.genres{grid-column:1/-1;grid-row:auto;text-align:center}
    p{margin:12px auto 18px}
    .actions,.tags{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
    nav,.genres{border-top:1px solid #244262;padding-top:18px}
    h2{margin-bottom:8px}
    nav a,.cookies{font-size:13px;min-height:44px;max-width:100%;line-height:1.35;overflow-wrap:anywhere}
    .network{display:block;margin:4px 0 0}
    button:not(.cookies){padding:8px 4px;font-size:12px;min-height:44px;min-width:0;justify-content:center;gap:5px;overflow-wrap:anywhere}
    .base{flex-direction:column-reverse;text-align:center;gap:18px;margin-top:22px}
    .base button{width:100%}
  }
  @media(min-width:480px) and (max-width:767px){
    .tags{grid-template-columns:repeat(4,minmax(0,1fr))}
  }
  @media(max-width:340px){
    .actions{grid-template-columns:1fr}
    .cookies :global(svg){display:none}
  }
  @media(prefers-reduced-motion:no-preference){
    footer::before{animation:glow 7s ease-in-out infinite alternate}
    button,a{transition:color .2s,background-color .2s,transform .2s,border-color .2s}
    nav a:hover{transform:translateX(4px)}
    button:hover{transform:translateY(-2px)}
  }
  @keyframes glow{to{background-position:100% 0}}
</style>
