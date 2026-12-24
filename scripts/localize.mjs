import path from 'node:path';
import { parse } from 'svelte/compiler';

// Translate rendered text only. Never rewrite event handlers, form values, keys or routing data.
export const localize = {
  name: 'enterxera-localize',
  markup({ content, filename = "" }) {
    if (!filename || !filename.replaceAll('\\','/').includes('/src/') ||
        /(?:LanguagePicker|BrandLogo|PlatformLogoBadge)\.svelte$/.test(filename)) return;
    const root = parse(content, {modern:true,filename});
    const edits = [];
    const replace = (start,end,value) => edits.push({start,end,value});
    const quoted = s => JSON.stringify(s).replaceAll('<','\\u003c');
    const labels = new Set();
    function literals(n) {
      if (!n || typeof n !== 'object') return;
      if (n.type === 'Literal' && typeof n.value === 'string' &&
          /^[A-Za-z][^{}<>]{1,1200}$/.test(n.value) && !/https?:|@|\/api\//.test(n.value))
        labels.add(n.value);
      for (const [k,v] of Object.entries(n)) if (k !== 'loc') literals(v);
    }
    literals(root.instance?.content);
    function visit(n) {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach(visit);
      if (['script','style','code','pre','svg','textarea'].includes(n.name) && n.type==='RegularElement') {
        if(n.name==='textarea') attributes(n);
        return;
      }
      if (n.type==='Text') {
        if (!/[a-zA-Z]{2}/.test(n.data)) return;
        const raw = content.slice(n.start,n.end);
        const text = n.data.trim().replace(/\s+/g,' ');
        replace(n.start+raw.length-raw.trimStart().length,n.end-(raw.length-raw.trimEnd().length),
          '{$uiText('+quoted(text)+',true)}');
        return;
      }
      if (n.type==='ExpressionTag') {
        if (content[n.start]!=='{') return;
        const expr=content.slice(n.expression.start,n.expression.end);
        literals(n.expression);
        // Only explicitly public catalog fields are eligible for remote translation.
        const publicCopy=/^(?:work|currentWork|manga|rec|ep|detail)\.(?:description|overview)$/.test(expr);
        if (/displayName|email|personalNote|\.username|\.author|\.comment|\.review|\.uid|\.name$|\.title$|\.animeTitle$|\.mainSeriesTitle$|\.romajiTitle$/.test(expr)) return;
        replace(n.start,n.end,'{$uiText(('+expr+'),'+(publicCopy?'true':'__uiLabels')+')}');
        return;
      }
      if (n.type==='RegularElement') attributes(n);
      for (const [k,v] of Object.entries(n)) {
        if (['fragment','nodes','body','consequent','alternate','fallback','pending','then','catch'].includes(k)) visit(v);
      }
    }
    function attributes(n) {
      for (const attr of n.attributes ?? []) {
        if (!['placeholder','aria-label','title','alt','aria-description'].includes(attr.name)) continue;
        const val=attr.value;
        if (Array.isArray(val) && val.length===1 && val[0].type==='Text' && /[a-zA-Z]{2}/.test(val[0].data)) {
          replace(attr.start,attr.end,attr.name+'={$uiText('+quoted(val[0].data)+',true)}');
        } else if (val?.type==='ExpressionTag' && attr.start!==val.start) visit(val);
      }
    }
    visit(root.fragment);
    if (!edits.length) return;
    const modulePath = path.relative(path.dirname(filename),path.resolve('src/lib/translation')).split(path.sep).join('/');
    const setup="import { uiText } from "+quoted(modulePath.startsWith('.')?modulePath:'./'+modulePath)+";\nconst __uiLabels=new Set("+quoted([...labels])+");\n";
    const pos=root.instance?.content.start ?? 0;
    replace(pos,pos,root.instance?setup:'<script>'+setup+'</script>\n');
    for(const e of edits.sort((a,b)=>b.start-a.start)) content=content.slice(0,e.start)+e.value+content.slice(e.end);
    return {code:content};
  }
};
