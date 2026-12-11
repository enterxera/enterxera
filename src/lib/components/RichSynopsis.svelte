<script lang="ts">
  let { content = '', class: className = '' }: { content?: string | null; class?: string } = $props();

  function sanitizeRichHtml(raw: string): string {
    if (!raw) return '';
    let html = String(raw);

    // Strip dangerous tags and their contents
    html = html
      .replace(/<\s*(script|style|iframe|object|embed|form|input|button|textarea|meta|link)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
      .replace(/<\s*(script|style|iframe|object|embed|form|input|button|textarea|meta|link)[^>]*\/?>/gi, '');

    // Strip inline event handlers (onclick=, onerror=, etc.) and javascript: URLs
    html = html
      .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');

    // Convert Discord-style ||spoiler text|| into clickable inline spoiler spans
    html = html.replace(/\|\|([\s\S]+?)\|\|/g, '<span class="ex-spoiler" role="button" tabindex="0" title="Click to reveal spoiler">$1</span>');

    // Normalize <spoiler>...</spoiler> custom tag
    html = html.replace(/<spoiler>([\s\S]*?)<\/spoiler>/gi, '<span class="ex-spoiler" role="button" tabindex="0" title="Click to reveal spoiler">$1</span>');

    // If plain text (no block HTML tags), preserve line breaks cleanly
    if (!/<(p|div|table|ul|ol|h[1-6]|blockquote|details|br)\b/i.test(html)) {
      html = html.replace(/\r?\n/g, '<br />');
    }

    return html;
  }

  let renderedHtml = $derived(sanitizeRichHtml(content || ''));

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

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="ex-rich-synopsis {className}"
  onclick={handleContainerClick}
  onkeydown={handleContainerKeydown}
>
  {@html renderedHtml}
</div>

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

  /* Tables */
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

  /* Callout Boxes */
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

  /* Inline Spoilers */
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

  /* Expandable Spoiler Boxes */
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
