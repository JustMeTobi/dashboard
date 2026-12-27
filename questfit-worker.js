/* Runs QuestFit's own rules on a copy of the save, so the numbers match the app.
   A worker has no localStorage, so QuestFit's code cannot save anything from here.
   Never call Game.ensureToday(): that starts a new day, which only QuestFit may do. */
'use strict';
importScripts('/training-app/js/data.js', '/training-app/js/game.js');

self.onmessage = async e => {
  try {
    const { save, water, after } = e.data;
    if (!Game.replaceState(save)) throw new Error('not a QuestFit save');
    if (water) drink(water, after);
    const changed = water ? structuredClone(Game.state) : null;   // before view(), which may fill in blanks
    const out = view(Game.state);
    try { out.art = await picture(Game.state, out); } catch { out.art = ''; }   // the numbers matter more than the picture
    self.postMessage({ ok: true, view: out, save: changed });
  } catch (err) { self.postMessage({ ok: false, error: String((err && err.message) || err) }); }
};

const n = x => Number(x) || 0;   // the page puts numbers straight into the HTML

/* A tap on the water counter, by QuestFit's own rules: it ticks the water quest and pays out exactly as the app would.
   The page saves the result. "after" is when the save being changed was written; the new one must be newer. */
function drink(ml, after) {
  const d = Game.state.day;
  if (!d || d.key !== Game.todayKey()) throw new Error('day');   // starting a day is QuestFit's job
  const w = Game.waterInfo();
  // A noon attack or a timer that has run out is played by QuestFit first: finishing the quest from here could skip it.
  if (w.quest && !w.quest.done && w.ml + ml >= w.goal && (Game.noonDue() || Game.systemTick().length)) throw new Error('waiting');
  if (!Game.addWater(ml).change) throw new Error('same');
  Game.state.meta.updatedAt = Math.max(Date.now(), after + 1);
}

/* the numbers from QuestFit's Status and Progress pages */
function stats(s) {
  const t = s.stats || {};
  return {
    attrs: Object.entries(ATTRS).map(([k, a]) => [String(a.label), n(s.attrs && s.attrs[k])]),
    totals: [['Workouts', n(t.workouts)], ['Tasks', n(t.tasks)], ['Enemies beaten', n(t.enemies)], ['Bosses beaten', n(t.bosses)], ['Best streak', n(s.hero.bestStreak)], ['Best combo', n(t.maxCombo)], ['Critical hits', n(t.crits)], ['Coins earned', n(t.goldEarned)]],
    reps: Object.entries(t.reps || {}).map(([id, x]) => { const i = Game.exerciseInfo(id); return i && n(x) > 0 ? [String(i.name), n(x), String(i.unit).replace(' / leg', '')] : null; }).filter(Boolean).sort((a, b) => b[1] - a[1]).slice(0, 8),
    days: (s.history || []).slice(-20).map(h => [String(h.key), n(h.done), !!h.met]),
  };
}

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

/* Health, armor and how hard it hits, counted the way QuestFit's own enemy card does. */
function enemy(d, p) {
  const b = typeof Game.battleInfo === 'function' ? Game.battleInfo() : null, max = n(d.enemy.maxHp), tasks = d.sick || !b ? 0 : n(d.req.tasks);
  const anger = b && b.mult > 1 ? n(b.mult) : 0;
  return { name: d.enemy.name, hp: Math.round(max * (b ? b.hp : 1 - p.pct)), max, attack: Math.round(n(d.enemy.attack) * (anger || 1)), anger, armor: Math.max(0, tasks - n(p.tasks)), armorMax: tasks };
}

function view(s) {
  const info = Game.levelInfo(s.hero.totalXP), d = s.day;
  const v = {
    name: s.hero.name, level: n(info.level), xp: n(info.into), need: n(info.need), rank: Game.rankFor(info.level).title, hunter: Game.hunterRank(info.level).title,
    hp: Math.max(0, n(s.hero.hp)), maxHp: n(Game.heroMaxHP()), streak: n(s.hero.streak), coins: n(s.hero.gold), day: null, boss: null, zone: null, system: !!s.sys,
    water: null, stats: null,
  };
  try { v.stats = stats(s); } catch { /* QuestFit changed: the rest still shows */ }
  if (d) {
    const z = s.sys && s.sys.penalty;   // read before Game.quests(), which fills in a missing deadline
    if (z && !d.sick && z.day === d.key && !d.done['p:zone']) v.zone = { title: String(z.title), until: n(z.deadline) || n(z.noon) };
    const p = Game.progress();
    v.day = {
      key: d.key, rest: !!d.rest, sick: !!d.sick, met: p.met,
      goals: d.sick ? [['Recovery quests', n(p.recovery), n(p.need)]] : [['Workouts', n(p.workouts), n(d.req.workouts)], ['Tasks', n(p.tasks), n(d.req.tasks)]],
      quests: Game.quests().map(q => ({ title: q.title, detail: q.detail, kind: q.penalty || q.exam ? 'extra' : q.kind, done: q.done })),
      enemy: enemy(d, p),
    };
    if (v.stats) v.stats.days.push([String(d.key), n(p.workouts) + n(p.tasks) + n(p.recovery), !!p.met]);   // today is not in the history yet
    if (typeof Game.addWater === 'function') { const w = Game.waterInfo(); v.water = { ml: n(w.ml), goal: n(w.goal), step: n(WATER.step), glass: n(WATER.glass), linked: !!w.quest, done: !!(w.quest && w.quest.done) }; }
  }
  if (s.boss) v.boss = { name: s.boss.name, hp: n(s.boss.hp), max: n(s.boss.maxHp), week: s.boss.week, defeated: !!s.boss.defeated };
  return v;
}
