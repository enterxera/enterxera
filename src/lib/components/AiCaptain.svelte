<script lang="ts">
  let {busy}: {busy:boolean} = $props();
</script>

<svg class:busy viewBox="0 0 150 132" aria-hidden="true" fill="none">
  <circle cx="74" cy="68" r="55" fill="#092444" stroke="#3baed9"/>
  <g class="orbit" stroke="#51eaff" stroke-width="2">
    <circle cx="74" cy="68" r="60" stroke-dasharray="36 18 2 10"/>
    <path d="M132 52v16m-8-8h16M13 78v10m-5-5h10"/>
  </g>
  <g class="captain" stroke="#061529" stroke-width="3" stroke-linejoin="round">
    <path fill="#155995" d="M35 125Q36 93 73 91Q113 89 117 125L78 130Z"/>
    <path fill="#ffe4a0" d="M49 101l-5 13 16-9m41-4 5 13-16-9"/>
    <path fill="#ef635b" d="M54 95L17 91 4 75Q27 80 49 75L74 94Z"/>
    <path fill="#32c7c9" d="M38 58Q26 76 39 95L31 102 57 104 74 86 93 104 116 97 109 90Q123 60 102 38Z"/>
    <path fill="#f9bd8c" d="M41 61Q27 54 31 73L42 81Q47 98 74 101Q101 99 106 81Q122 69 111 61L103 62 90 36 44 44Z"/>
    <path fill="#51ecdf" d="M39 80L44 63 58 51 54 65 78 49 75 60 95 50 108 74 110 44 68 27 35 45Z"/>
    <path fill="#142e5a" d="M31 55L15 22 43 28Q70-6 102 26L132 18 115 55Q75 41 31 55Z"/>
    <path fill="#ffcb66" d="M29 49Q72 31 117 46L114 54Q73 43 32 57Z"/>
    <path fill="#85fff8" d="M73 13L78 25 90 29 78 33 73 45 68 33 56 29 68 25Z"/>
    <g class="eyes" fill="#14213d">
      <ellipse cx="57" cy="73" rx="5" ry="8"/><ellipse cx="91" cy="73" rx="5" ry="8"/>
      <path stroke="white" stroke-linecap="round" d="M56 69h1m33 0h1"/>
    </g>
    <path fill="#fff" d="M65 84Q74 87 85 82Q77 98 65 84Z"/>
    <path stroke="#ed806b" stroke-linecap="round" d="M46 81l5 1m45 0 5-1"/>
    <path fill="#ff7965" d="M47 96Q76 107 99 96L97 108 75 116 50 108Z"/>
    <path fill="#ffd66e" d="M75 104L83 112 75 121 67 112Z"/>
    <g class="wave">
      <path fill="#f9bd8c" d="M115 115Q99 105 105 94L109 81Q114 77 115 94L120 72Q126 68 125 93L132 78Q139 75 132 99L139 92Q147 92 136 109L130 116Z"/>
      <path fill="#226aa9" d="M109 109L136 113 130 128 103 124Z"/>
    </g>
  </g>
</svg>
<style>
  svg{width:clamp(86px,10vw,130px);flex:none;overflow:visible}
  .orbit{transform-origin:74px 68px;animation:spin 26s linear infinite}
  .wave{transform-origin:119px 117px;animation:wave 5s ease-in-out infinite}
  .captain{animation:bob 3s ease-in-out infinite}
  .eyes{transform-origin:74px 73px;animation:blink 4s infinite}
  .busy .orbit{animation-duration:1.7s}
  .busy .wave{animation-duration:1.35s}
  @keyframes wave{0%,28%,100%{transform:rotate(0)}7%,21%{transform:rotate(14deg)}14%{transform:rotate(-12deg)}}
  @keyframes spin{to{transform:rotate(360deg)}}
  @keyframes blink{0%,92%,98%,100%{transform:scaleY(1)}95%{transform:scaleY(.06)}}
  @keyframes bob{50%{transform:translateY(-4px)}}
  @media(prefers-reduced-motion:reduce){svg *{animation:none!important}}
</style>
