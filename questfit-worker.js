/* Runs QuestFit's own rules on a copy of the save, so the numbers match the app.
   A worker has no localStorage, so QuestFit's code cannot save anything from here.
   Never call Game.ensureToday(): that starts a new day, which only QuestFit may do. */
'use strict';
importScripts('/training-app/js/data.js', '/training-app/js/game.js');

self.onmessage = e => {
  try {
    if (!Game.replaceState(e.data)) throw new Error('not a QuestFit save');
    self.postMessage({ ok: true, view: view(Game.state) });
  } catch (err) { self.postMessage({ ok: false, error: String((err && err.message) || err) }); }
};

const n = x => Number(x) || 0;   // the page puts numbers straight into the HTML

function view(s) {
  const info = Game.levelInfo(s.hero.totalXP), d = s.day;
  const v = {
    name: s.hero.name, level: n(info.level), xp: n(info.into), need: n(info.need), rank: Game.rankFor(info.level).title, hunter: Game.hunterRank(info.level).title,
    hp: Math.max(0, n(s.hero.hp)), maxHp: n(Game.heroMaxHP()), streak: n(s.hero.streak), coins: n(s.hero.gold), day: null, boss: null,
  };
  if (d) {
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
