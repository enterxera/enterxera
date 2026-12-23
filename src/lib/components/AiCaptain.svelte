<script lang="ts">
  import portrait from '../../assets/images/discovery-captain.jpg';
  let { busy }: { busy: boolean } = $props();
</script>

<div class="captain" class:busy aria-hidden="true">
  <div class="frame">
    <img src={portrait} alt="" width="225" height="225" draggable="false" />
  </div>
  <svg viewBox="0 0 120 120" fill="none">
    <g class="wave" stroke="#ffde83" stroke-width="3" stroke-linecap="round">
      <path d="M102 27q9 3 10 12M106 19q12 4 13 16" />
    </g>
    <path class="spark" fill="#affcff" d="M10 63l3 10 8 3-8 3-3 10-3-10-7-3 7-3z"/>
    <path class="spark second" fill="#ffe390" d="M32 3l2 7 6 2-6 2-2 7-2-7-6-2 6-2z"/>
  </svg>
</div>

<style>
  .captain{position:relative;flex:none;width:clamp(88px,10vw,132px);aspect-ratio:1;animation:float 4s ease-in-out infinite}
  .frame{isolation:isolate;position:absolute;inset:8%;overflow:hidden;background:#134469;border-radius:26%;padding:3px;box-shadow:0 8px 22px #020b1faa,0 0 15px #31d1ff32}
  .frame::before{content:"";position:absolute;inset:-30%;z-index:-1;background:conic-gradient(#f9da7c,#ff805b,#203261,#4cecff,#f9da7c);animation:spin 12s linear infinite}
  img{display:block;width:100%;height:100%;border-radius:24%;border:2px solid #071829}
  svg{position:absolute;inset:0;width:100%;pointer-events:none;overflow:visible}
  .wave{transform-origin:90px 60px;animation:wave 4s ease-in-out infinite}
  .spark{transform-box:fill-box;transform-origin:center;animation:shine 2.5s ease-in-out infinite}
  .second{animation-delay:-1.2s}
  .busy .frame::before{animation-duration:1.5s;background:conic-gradient(#fff,#40edff,#10326c,#a98fff,#fff)}
  .busy .frame{animation:pulse 1.2s ease-in-out infinite alternate}
  .busy .spark{animation-duration:.85s}
  @keyframes float{0%,100%{transform:rotate(-3deg)}50%{transform:translateY(-4px) rotate(2deg)}}
  @keyframes spin{to{transform:rotate(1turn)}}
  @keyframes wave{0%,24%,100%{opacity:0;transform:rotate(-8deg)}8%,19%{opacity:1;transform:rotate(6deg)}14%{opacity:.6;transform:rotate(-4deg)}}
  @keyframes shine{50%{transform:scale(.45) rotate(40deg);opacity:.35}}
  @keyframes pulse{to{box-shadow:0 0 22px #41d8ffaa}}
  @media(prefers-reduced-motion:reduce){.captain,.captain *,.captain *::before{animation:none!important}}
</style>
