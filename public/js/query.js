// Rule-based Mongolian query parser, shared by the server (server/ai.js) and the static GitHub Pages build.
// findRef(text) -> {id,title,genres:[slug]} | null resolves "X шиг" ("like X").
const GENRE_WORDS = [
  [/дайн|дайны|war/i, 'war'], [/инээд|хошин|comedy/i, 'comedy'], [/аймш|horror|айдас/i, 'horror'], [/триллер|thriller|сэтгэл түгш/i, 'thriller'],
  [/сансар|огторгу|шинжлэх ухаан|sci|ирээдүй|робот/i, 'scifi'], [/хайр|романт|romance/i, 'romance'], [/адал|adventure|аялал/i, 'adventure'],
  [/тулаан|экшн|action/i, 'action'], [/баримтат|documentary/i, 'documentary'], [/хүүхэлдэй|анимэйшн|animation|хүүхд/i, 'animation'],
  [/нууц|mystery|мистери/i, 'mystery'], [/гэмт|мафи|crime|мөрдөг/i, 'crime'], [/түүх|history|эзэнт/i, 'history'], [/уран зөгнөл|фэнтэз|fantasy|ид шид|луу/i, 'fantasy'],
  [/драма|drama|сэтгэл хөдөлг/i, 'drama'],
];
export function parseQuery(q, findRef = () => null) {
  const s = String(q || '').toLowerCase(), f = { genres: [], notes: [] };
  for (const [re, g] of GENRE_WORDS) if (re.test(s)) f.genres.push(g);
  const hours = s.match(/(\d+(?:[.,]\d+)?)\s*цаг(?:аас)?\s*(?:хүрэхгүй|бага|доош)/);
  if (hours) { f.maxDur = Math.round(parseFloat(hours[1].replace(',', '.')) * 60); f.notes.push(`${f.maxDur} минутаас богино`); }
  else if (/богино/.test(s)) { f.maxDur = 95; f.notes.push('богино хугацаатай'); }
  if (/гэр бүл|хүүхэдтэй|хүүхэд/.test(s)) { f.family = true; f.notes.push('гэр бүлээрээ үзэхэд тохиромжтой'); }
  if (/монгол/.test(s)) { f.mongolian = true; f.notes.push('Монгол'); }
  if (/\bai\b|хиймэл оюун/.test(s)) { f.ai = true; f.notes.push('AI бүтээл'); }
  if (/цуврал|series/.test(s)) f.kind = 'series';
  if (/шинэ|сүүлийн үе|сүүлд/.test(s)) { f.sort = 'new'; f.notes.push('шинэ'); }
  if (/шилдэг|сайн|өндөр үнэлгээ/.test(s)) f.sort = 'rating';
  const yr = s.match(/\b(19|20)\d\d\b/); if (yr) f.year = Number(yr[0]);
  const like = s.match(/(.+?)\s+шиг/);
  if (like) {
    const t = like[1].split(/\s+/).slice(-3).join(' ').trim();
    const ref = findRef(t);
    if (ref) { f.similar = ref; ref.genres.forEach((g) => f.genres.push(g)); }
    else f.similarMissing = t;
  }
  f.genres = [...new Set(f.genres)];
  return f;
}
export function ruleReply(f, items, genreNames) {
  const crit = [...genreNames, ...f.notes].join(', ');
  let reply;
  if (items.length) reply = `${f.similar ? `«${f.similar.title}»-тэй төстэй ` : ''}${crit ? `(${crit}) ` : ''}шалгуурт тохирох ${items.length} бүтээл манай сангаас олдлоо.`;
  else reply = `Уучлаарай, ${crit ? `«${crit}» шалгуурт` : 'энэ хүсэлтэд'} тохирох кино манай санд одоогоор алга. Өөр үгээр хайгаад үзээрэй.`;
  if (f.similarMissing) reply += ` («${f.similarMissing}» манай санд бүртгэлгүй тул жанраар нь хайж чадсангүй.)`;
  return reply;
}
