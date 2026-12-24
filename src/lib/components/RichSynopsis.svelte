<script lang="ts">
  import {uiText as synopsisText} from '../translation';
  let { publicCopy = false, content = '', class: className = '' }: { publicCopy?:boolean; content?: string | null; class?: string } = $props();

  // Translate public synopsis text only. Never parse translated text as markup.
  const original = new WeakMap<Text,string>();
  function localizeSynopsis(root:HTMLElement) {
    if (!publicCopy) return;
    const walker=root.ownerDocument.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node=walker.currentNode as Text;
      if (node.parentElement?.closest('style,script,code,pre,[translate=no]')) continue;
      if (!original.has(node)) original.set(node,node.data);
      const next=$synopsisText(original.get(node)!,true);
      if (node.data!==next) node.data=next;
    }
  }
  let inlineRoot=$state<HTMLElement>();
  $effect(()=>{
    if (!publicCopy) return;
    void inlineHtml;
    if (inlineRoot) localizeSynopsis(inlineRoot);
    if (iframeEl?.contentDocument?.body) localizeSynopsis(iframeEl.contentDocument.body);
  });

  let iframeEl = $state<HTMLIFrameElement | null>(null);
  let iframeHeight = $state(600);

  function isFullStyledHtml(raw: string): boolean {
    return /<!doctype\s+html|<html\b|<style\b/i.test(raw);
  }

  function stripScriptsOnly(raw: string): string {
    return raw
      .replace(/<\s*script[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, '')
      .replace(/<\s*script[^>]*\/?>/gi, '')
      .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  }

  function convertSpoilers(html: string): string {
    return html
      .replace(
        /\|\|([\s\S]+?)\|\|/g,
        '<span class="ex-spoiler" role="button" tabindex="0" title="Click to reveal spoiler">$1</span>'
      )
      .replace(
        /<spoiler>([\s\S]*?)<\/spoiler>/gi,
        '<span class="ex-spoiler" role="button" tabindex="0" title="Click to reveal spoiler">$1</span>'
      );
  }

  function buildFullHtmlSrcdoc(raw: string): string {
    let html = convertSpoilers(stripScriptsOnly(raw));
    const helperStyle = `<style>
      html, body {
        margin: 0 !important;
        padding: 0 !important;
        height: auto !important;
        min-height: 0 !important;
        overflow: visible !important;
        background: transparent !important;
      }
      .ex-spoiler, .spoiler {
        display: inline; padding: 0.1rem 0.4rem; border-radius: 0.35rem;
        background: #1e293b; color: transparent; filter: blur(5px);
        cursor: pointer; user-select: none; transition: all 0.2s ease;
      }
      .ex-spoiler.revealed, .spoiler.revealed {
        filter: none; color: #f8fafc; background: rgba(244, 63, 94, 0.18); user-select: text;
      }
      details.spoiler-box {
        margin: 0.9rem 0; border-radius: 0.85rem;
        border: 1px solid rgba(244, 63, 94, 0.35); background: rgba(244, 63, 94, 0.08); padding: 0.7rem 1rem;
      }
      details.spoiler-box summary { cursor: pointer; font-weight: 700; color: #fda4af; }
    </style>`;

    if (/<\/head>/i.test(html)) {
      html = html.replace(/<\/head>/i, `${helperStyle}</head>`);
    } else {
      html = `<!doctype html><html><head><meta charset="utf-8" />${helperStyle}</head><body>${html}</body></html>`;
    }
    return html;
  }

  function sanitizeInlineHtml(raw: string): string {
    if (!raw) return '';
    let html = stripScriptsOnly(raw)
      .replace(/<\s*(iframe|object|embed|form|input|button|textarea|meta|link)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
      .replace(/<\s*(iframe|object|embed|form|input|button|textarea|meta|link)[^>]*\/?>/gi, '')
      .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');

    html = convertSpoilers(html);

    if (!/<(p|div|table|ul|ol|h[1-6]|blockquote|details|br)\b/i.test(html)) {
      html = html.replace(/\r?\n/g, '<br />');
    }
    return html;
  }

  let fullMode = $derived(isFullStyledHtml(content || ''));
  let srcdocHtml = $derived(fullMode ? buildFullHtmlSrcdoc(content || '') : '');
  let inlineHtml = $derived(!fullMode ? sanitizeInlineHtml(content || '') : '');

  function syncIframeResize(iframe: HTMLIFrameElement | null) {
    try {
      const doc = iframe?.contentDocument;
      if (!doc || !doc.body) return;
      localizeSynopsis(doc.body);

      const updateHeight = () => {
        const firstChildH = doc.body?.firstElementChild?.getBoundingClientRect().height || 0;
        const lastChildBottom = doc.body?.lastElementChild?.getBoundingClientRect().bottom || 0;
        const bodyRect = doc.body?.getBoundingClientRect().height || 0;
        const h = Math.max(
          doc.body?.scrollHeight || 0,
          doc.body?.offsetHeight || 0,
          doc.documentElement?.scrollHeight || 0,
          Math.ceil(bodyRect),
          Math.ceil(firstChildH),
          Math.ceil(lastChildBottom),
          200
        );
        iframeHeight = h + 48;
      };

      updateHeight();
      setTimeout(updateHeight, 150);
      setTimeout(updateHeight, 500);
      setTimeout(updateHeight, 1200);
      if (doc.fonts && doc.fonts.ready) {
        doc.fonts.ready.then(updateHeight).catch(() => {});
      }
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(updateHeight);
        ro.observe(doc.body);
      }

      if (!(doc as unknown as { __exSpoilerBound?: boolean }).__exSpoilerBound) {
        (doc as unknown as { __exSpoilerBound?: boolean }).__exSpoilerBound = true;
        doc.addEventListener('click', (ev) => {
          const t = ev.target as HTMLElement | null;
          const sp = t?.closest('.ex-spoiler, .spoiler');
          if (sp) sp.classList.toggle('revealed');
          setTimeout(updateHeight, 50);
        });
      }
    } catch {
      // Ignore cross-origin frame access errors
    }
  }

  $effect(() => {
    // Re-sync after SSR hydration even if iframe already loaded before onload attached
    if (fullMode && iframeEl && srcdocHtml) {
      syncIframeResize(iframeEl);
    }
  });

  function handleIframeLoad(e: Event) {
    syncIframeResize(e.currentTarget as HTMLIFrameElement | null);
  }

  function handleContainerClick(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    const spoilerEl = target?.closest('.ex-spoiler, .spoiler');
    if (spoilerEl) {
      spoilerEl.classList.toggle('revealed');
    }
  }

  function handleContainerKeydown(e: KeyboardEvent) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const target = e.target as HTMLElement | null;
    const spoilerEl = target?.closest('.ex-spoiler, .spoiler');
    if (spoilerEl) {
      e.preventDefault();
      spoilerEl.classList.toggle('revealed');
    }
  }
</script>

{#if fullMode}
  <iframe
    bind:this={iframeEl}
    title="Anime Synopsis"
    srcdoc={srcdocHtml}
    scrolling="no"
    onload={handleIframeLoad}
    style="height: {iframeHeight}px;"
    class="w-full overflow-hidden rounded-2xl border-0 bg-transparent {className}"
  ></iframe>
{:else}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    bind:this={inlineRoot}
    class="ex-rich-synopsis {className}"
    onclick={handleContainerClick}
    onkeydown={handleContainerKeydown}
  >
    {@html inlineHtml}
  </div>
{/if}

<style>
  .ex-rich-synopsis :global(p) {
    margin-top: 0.5rem;
    margin-bottom: 0.75rem;
    line-height: 1.8;
  }
  .ex-rich-synopsis :global(p:first-child) {
    margin-top: 0;
  }
  .ex-rich-synopsis :global(h1),
  .ex-rich-synopsis :global(h2),
  .ex-rich-synopsis :global(h3),
  .ex-rich-synopsis :global(h4) {
    color: #f8fafc;
    font-weight: 700;
    margin-top: 1.1rem;
    margin-bottom: 0.5rem;
  }
  .ex-rich-synopsis :global(h2) { font-size: 1.15rem; }
  .ex-rich-synopsis :global(h3) { font-size: 1.02rem; color: #7dd3fc; }
  .ex-rich-synopsis :global(a) {
    color: #38bdf8;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .ex-rich-synopsis :global(ul),
  .ex-rich-synopsis :global(ol) {
    margin: 0.6rem 0 0.85rem 1.25rem;
    padding-left: 0.5rem;
  }
  .ex-rich-synopsis :global(ul) { list-style-type: disc; }
  .ex-rich-synopsis :global(ol) { list-style-type: decimal; }
  .ex-rich-synopsis :global(li) { margin: 0.25rem 0; }
  .ex-rich-synopsis :global(blockquote) {
    margin: 0.85rem 0;
    padding: 0.75rem 1rem;
    border-left: 3px solid #38bdf8;
    background: rgba(14, 165, 233, 0.08);
    border-radius: 0 0.75rem 0.75rem 0;
    color: #e2e8f0;
  }
  .ex-rich-synopsis :global(table) {
    width: 100%;
    border-collapse: collapse;
    margin: 1rem 0;
    font-size: 0.85rem;
    overflow: hidden;
    border-radius: 0.75rem;
    border: 1px solid rgba(56, 189, 248, 0.22);
    background: rgba(5, 13, 34, 0.75);
  }
  .ex-rich-synopsis :global(th) {
    background: rgba(14, 165, 233, 0.16);
    color: #bae6fd;
    font-weight: 700;
    text-align: left;
    padding: 0.6rem 0.85rem;
    border-bottom: 1px solid rgba(56, 189, 248, 0.25);
  }
  .ex-rich-synopsis :global(td) {
    padding: 0.55rem 0.85rem;
    border-bottom: 1px solid rgba(148, 163, 184, 0.12);
    color: #e2e8f0;
  }
  .ex-rich-synopsis :global(tr:last-child td) {
    border-bottom: none;
  }
  .ex-rich-synopsis :global(.box),
  .ex-rich-synopsis :global(.box-info),
  .ex-rich-synopsis :global(.box-warn),
  .ex-rich-synopsis :global(.box-tip) {
    margin: 0.9rem 0;
    padding: 0.85rem 1rem;
    border-radius: 0.85rem;
    border: 1px solid rgba(56, 189, 248, 0.28);
    background: rgba(14, 165, 233, 0.09);
  }
  .ex-rich-synopsis :global(.box-warn) {
    border-color: rgba(245, 158, 11, 0.38);
    background: rgba(245, 158, 11, 0.1);
    color: #fef3c7;
  }
  .ex-rich-synopsis :global(.box-tip) {
    border-color: rgba(16, 185, 129, 0.35);
    background: rgba(16, 185, 129, 0.1);
    color: #d1fae5;
  }
  .ex-rich-synopsis :global(.ex-spoiler),
  .ex-rich-synopsis :global(.spoiler) {
    display: inline;
    padding: 0.1rem 0.4rem;
    border-radius: 0.35rem;
    background: #1e293b;
    color: transparent;
    filter: blur(5px);
    cursor: pointer;
    user-select: none;
    transition: filter 0.2s ease, color 0.2s ease, background 0.2s ease;
  }
  .ex-rich-synopsis :global(.ex-spoiler:hover),
  .ex-rich-synopsis :global(.spoiler:hover) {
    background: #334155;
  }
  .ex-rich-synopsis :global(.ex-spoiler.revealed),
  .ex-rich-synopsis :global(.spoiler.revealed) {
    filter: none;
    color: #f8fafc;
    background: rgba(244, 63, 94, 0.16);
    user-select: text;
  }
  .ex-rich-synopsis :global(details.spoiler-box),
  .ex-rich-synopsis :global(details) {
    margin: 0.9rem 0;
    border-radius: 0.85rem;
    border: 1px solid rgba(244, 63, 94, 0.32);
    background: rgba(244, 63, 94, 0.08);
    padding: 0.7rem 1rem;
  }
  .ex-rich-synopsis :global(details summary) {
    cursor: pointer;
    font-weight: 700;
    color: #fda4af;
    user-select: none;
  }
  .ex-rich-synopsis :global(details[open] summary) {
    margin-bottom: 0.55rem;
  }
</style>
