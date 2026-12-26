// Rough syllable counts for sung lines. Good enough to compare a line with the melody, not a dictionary.
// Indonesian is regular: one syllable per vowel, except the diphthongs ai, au, oi at the end of a syllable.
function countWordID(w){
  w = w.toLowerCase().replace(/[^a-zé]/g, '').replace(/é/g, 'e');
  if (!w) return 0;
  w = w.replace(/(ai|au|oi|ei)(?![aiueo])(?=[^aiueo]|$)/g, 'V'); // pakai, pulau, amboi
  const m = w.match(/[aiueoV]/g);
  return m ? m.length : 1;
}
// English: vowel groups, minus a silent final e, plus a few common fixes.
function countWordEN(w){
  w = w.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;
  w = w.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const m = w.match(/[aeiouy]{1,2}/g);
  let n = m ? m.length : 1;
  if (/[^aeiou]le$/.test(w)) n++;       // "table"
  return Math.max(1, n);
}
export function countLine(text, lang){
  const words = (text || '').split(/[\s\-–—]+/).filter(Boolean);
  const f = lang === 'en' ? countWordEN : countWordID;
  return words.reduce((s, w) => s + f(w), 0);
}
