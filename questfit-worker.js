/* Runs QuestFit's own rules on a copy of the save, so the numbers match the app.
   A worker has no localStorage, so QuestFit's code cannot save anything from here.
   Never call Game.ensureToday(): that starts a new day, which only QuestFit may do. */
'use strict';
importScripts('/training-app/js/data.js', '/training-app/js/game.js');

self.onmessage = async e => {
  try {
    if (!Game.replaceState(e.data)) throw new Error('not a QuestFit save');
    const out = view(Game.state);
    try { out.art = await picture(Game.state, out); } catch { out.art = ''; }   // the numbers matter more than the picture
    self.postMessage({ ok: true, view: out });
  } catch (err) { self.postMessage({ ok: false, error: String((err && err.message) || err) }); }
};

const n = x => Number(x) || 0;   // the page puts numbers straight into the HTML

/* The character, drawn by QuestFit's own code and frozen on its first frame: one still picture. */
async function picture(s, v) {
  const canvases = [];   // QuestFit draws on canvases, which a worker makes another way
  self.document = { createElement: () => { const c = new OffscreenCanvas(1, 1); c.toDataURL = () => 'data:qf/' + (canvases.push(c) - 1) + ';'; return c; } };
  importScripts('/training-app/js/sprites.js', '/training-app/js/pixelhero.js', '/training-app/js/pets.js', '/training-app/js/shopart.js', '/training-app/js/art.js');
  const svg = Art.hero(s, v.level, { mood: v.hp < v.maxHp * 0.3 ? 'hurt' : 'normal', sick: !!(s.day && s.day.sick) })
    .replace(/<animate\b[^>]*\/>/g, '')
    .replace(/<image\b[^>]*visibility="hidden"[^>]*><\/image>/g, '')   // the other frames of the movement
    .replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
    .replace(/<image /g, '<image style="image-rendering:pixelated" ');
  const png = {};
  for (const [, i] of svg.matchAll(/data:qf\/(\d+);/g)) png[i] = png[i] || new FileReaderSync().readAsDataURL(await canvases[i].convertToBlob());
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace(/data:qf\/(\d+);/g, (all, i) => png[i]));
}

function view(s) {
  const info = Game.levelInfo(s.hero.totalXP), d = s.day;
  const v = {
    name: s.hero.name, level: n(info.level), xp: n(info.into), need: n(info.need), rank: Game.rankFor(info.level).title, hunter: Game.hunterRank(info.level).title,
    hp: Math.max(0, n(s.hero.hp)), maxHp: n(Game.heroMaxHP()), streak: n(s.hero.streak), coins: n(s.hero.gold), day: null, boss: null, zone: null, system: !!s.sys,
  };
  if (d) {
    const z = s.sys && s.sys.penalty;   // read before Game.quests(), which fills in a missing deadline
    if (z && !d.sick && z.day === d.key && !d.done['p:zone']) v.zone = { title: String(z.title), until: n(z.deadline) || n(z.noon) };
    const p = Game.progress();
    v.day = {
      key: d.key, rest: !!d.rest, sick: !!d.sick, met: p.met,
      goals: d.sick ? [['Recovery quests', n(p.recovery), n(p.need)]] : [['Workouts', n(p.workouts), n(d.req.workouts)], ['Tasks', n(p.tasks), n(d.req.tasks)]],
      quests: Game.quests().map(q => ({ title: q.title, detail: q.detail, kind: q.penalty || q.exam ? 'extra' : q.kind, done: q.done })),
      enemy: { name: d.enemy.name, hp: Math.round(n(d.enemy.maxHp) * (1 - p.pct)), max: n(d.enemy.maxHp), attack: n(d.enemy.attack) },
    };
  }
  if (s.boss) v.boss = { name: s.boss.name, hp: n(s.boss.hp), max: n(s.boss.maxHp), week: s.boss.week, defeated: !!s.boss.defeated };
  return v;
}
