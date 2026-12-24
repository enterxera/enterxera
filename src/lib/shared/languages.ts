// Living and historical ISO 639-1 codes, plus common script and regional variants.
export const languages = ('en si ta hi ja zh zh-Hant ko ar es fr de pt ru it ' +
  'aa ab ae af ak am an as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da dv dz ee el eo et eu fa ff fi fj fo fy ga gd gl gn gu gv ha he ho hr ht hu hy hz ia id ie ig ii ik io is iu jv ka kg ki kj kk kl km kn kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps qu rm rn ro rw sa sc sd se sg sk sl sm sn so sq sr ss st su sv sw te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zu ' +
  'fil yue ckb bho mai gom mni sat doi lus awa bal pcm hak haw ceb kmr sr-Latn pt-BR').split(' ');
export const isLanguage = (value: unknown): value is string => typeof value === 'string' && languages.includes(value);
export const isRTL = (code: string) => /^(ar|he|fa|ur|ps|dv|sd|ug|yi|ks|ckb|bal)$/.test(code);
export function languageName(code: string, locale = code) {
  try { return new Intl.DisplayNames([locale], {type:'language'}).of(code) ?? code; }
  catch { return code; }
}
