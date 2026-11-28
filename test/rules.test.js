import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../src/game/rules.js';
import { rngFrom, dist, tile, key, reachable, standable } from '../src/game/grid.js';
import { generateMap } from '../src/game/mapgen.js';
import { playScene } from '../tools/bot.js';

const CLASSES = Object.keys(R.CLASSES);

test('maps are connected and keep their gates, chests and exit reachable', () => {
  for (const arena of ['ruins', 'hall', 'pits', 'arena', 'chasm']) for (let seed = 1; seed < 40; seed++) {
    const m = generateMap(arena, rngFrom(seed), { chests: 2 });
    const seen = reachable(m, m.start, 999, () => false);
    for (const s of [...m.spawns, m.exit]) assert.ok(seen.has(key(s.x, s.y)), `${arena}/${seed}: ${s.x},${s.y} unreachable`);
    for (const c of m.chests) assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => seen.has(key(c.x + dx, c.y + dy))), `${arena}/${seed}: chest closed in`);
  }
});

test('a scene starts with the first wave on the map and the hero at the entry', () => {
  const rng = rngFrom(7), G = R.newRun('Tess', 'ranger', rng);
  R.startScene(G, rng);
  assert.equal(G.stage, 'scene');
  assert.ok(R.living(G).length > 0);
  assert.deepEqual(G.pos, G.map.start);
  assert.ok(G.waves.length >= 1, 'later waves pending');
});

test('attacks bank a pool of hits, spent one at a time', () => {
  const rng = rngFrom(3), G = R.newRun('Bo', 'ironclad', rng);
  R.startScene(G, rng);
  G.foes = [];
  const place = (x, y, type) => G.foes.push({ id: type + x, name: type, type, x, y, hp: type === 'minion' ? 1 : 5000, maxHp: 5000, armor: 20, damage: 100, attacks: 1, move: 4, reach: 1, abilities: [] });
  const { x, y } = G.pos;
  place(x - 1, y, 'minion'); place(x, y - 1, 'elite');
  G.strike = { hits: 2, crits: 1, minion: 0, mult: 1 };
  G.turn.acted = 'attack';
  assert.ok(R.spend(G, 'minion' + (x - 1), rng).ok);
  assert.ok(G.foes[0].dead);
  assert.ok(R.spend(G, 'elite' + x, rng).ok); // one hit at a time: the crit goes first on a big foe
  const s = R.heroStats(G);
  assert.equal(G.foes[1].hp, 5000 - Math.round(s.damage * s.critMult * 0.8));
  assert.equal(R.strikeLeft(G), 1);
  assert.ok(R.spend(G, 'elite' + x, rng, 'hit').ok);
  assert.equal(G.foes[1].hp, 5000 - Math.round(s.damage * 0.8) - Math.round(s.damage * s.critMult * 0.8));
  assert.equal(R.strikeLeft(G), 0);
});

test('walking away from an adjacent foe draws a free blow', () => {
  const rng = rngFrom(11), G = R.newRun('Bo', 'arcanist', rng);
  R.startScene(G, rng);
  G.foes = [{ id: 'g', name: 'Grunt', type: 'minion', x: G.pos.x + 1, y: G.pos.y, hp: 1, maxHp: 1, armor: 0, damage: 60, attacks: 1, move: 4, reach: 1, abilities: [] }];
  const dest = [...R.heroMoves(G).values()].find(n => dist(n, G.foes[0]) >= 3);
  const path = []; // the path check
  R.moveHero(G, dest.x, dest.y, rng);
  assert.ok(G.fx.some(e => e.t === 'dice' && e.label === 'Free blow'));
});

test('slam hurls the hero; a chasm behind them means a fall and a climb', () => {
  const rng = rngFrom(5), G = R.newRun('Bo', 'ranger', rng);
  R.startScene(G, rng);
  const { x, y } = G.pos;
  for (let i = 1; i <= 4; i++) { const t = tile(G.map, x - i, y); Object.assign(t, { kind: i === 2 ? 'chasm' : 'floor', prop: null, e: 0 }); }
  Object.assign(tile(G.map, x + 1, y), { kind: 'floor', prop: null, e: 0 });
  G.foes = [{ id: 'b', name: 'Brute', type: 'elite', x: x + 1, y, hp: 3000, maxHp: 3000, armor: 0, damage: 100, attacks: 6, move: 4, reach: 1, abilities: ['slam'] }];
  G.hero.hp = 99999;
  R.endTurn(G, rngFrom(1));
  assert.ok(G.pit, 'fell into the chasm');
  assert.equal(tile(G.map, G.pos.x, G.pos.y).kind, 'chasm');
  let tries = 0;
  while (G.pit && tries++ < 10) { R.climb(G, rng); if (G.pit) { G.turn.acted = null; } }
  assert.ok(!G.pit, 'climbed out');
  assert.ok(standable(tile(G.map, G.pos.x, G.pos.y)));
});

test('every class power resolves on a live map', () => {
  for (const cls of CLASSES) {
    const rng = rngFrom(21), G = R.newRun('T', cls, rng);
    R.startScene(G, rng);
    for (const p of R.powerList(G)) {
      G.turn.acted = null; G.hero.energy = 100;
      const targets = R.powerTargets(G, p), spec = R.powerSpec(G, p);
      let tgt = null;
      if (spec.mode === 'foe' || spec.mode === 'foes') { if (!targets.length) continue; tgt = { ids: [targets[0].id] }; }
      else if (spec.mode !== 'self') { if (!targets.length) continue; tgt = targets[targets.length - 1]; }
      const r = R.usePower(G, p.key, tgt, rng);
      assert.ok(r.ok, `${cls}/${p.key}: ${r.error}`);
      assert.ok(standable(tile(G.map, G.pos.x, G.pos.y)), `${cls}/${p.key} left the hero somewhere odd`);
      const spots = new Set(R.living(G).map(f => key(f.x, f.y)));
      assert.equal(spots.size, R.living(G).length, `${cls}/${p.key}: two foes share a square`);
      assert.ok(!spots.has(key(G.pos.x, G.pos.y)), `${cls}/${p.key}: foe on the hero`);
    }
  }
});

test('the bot can clear the opening act with every class (three retries, like a player)', () => {
  const results = {};
  for (const cls of CLASSES) {
    const rng = rngFrom(100 + cls.length), G = R.newRun('Bot', cls, rng);
    const out = [];
    let lives = 3;
    R.startScene(G, rng);
    while (G.act === 0 && out.length < 12) {
      const r = playScene(G, rng);
      out.push(r);
      if (r === 'dead' && lives-- > 0) { R.retryScene(G, rng); continue; }
      if (r !== 'clear') break;
      if (G.stage === 'camp') break;
      R.startScene(G, rng);
    }
    results[cls] = out;
  }
  const wins = Object.values(results).filter(o => o.at(-1) === 'clear').length;
  assert.ok(wins >= 4, `only ${wins} classes cleared Act I: ${JSON.stringify(results)}`);
});

test('Leaping Strike leaves the attack open; hits survive moving; a cleared scene allows free walking', () => {
  const rng = rngFrom(9), G = R.newRun('Bo', 'ironclad', rng);
  R.startScene(G, rng);
  G.hero.energy = 100;
  const leap = R.powerList(G).find(p => p.key === 'leap');
  const spot = R.powerTargets(G, leap)[0];
  assert.ok(R.usePower(G, 'leap', spot, rng).ok);
  assert.ok(R.canAttack(G), 'can still attack after leaping');
  assert.ok(!R.canAct(G), 'but not take another action');
  G.strike = { hits: 2, crits: 0, minion: 0, mult: 1 };
  const step = [...R.heroMoves(G).values()].find(n => n.cost === 1);
  R.moveHero(G, step.x, step.y, rng);
  assert.equal(R.strikeLeft(G), 2, 'hits kept while moving');
  R.endTurn(G, rng);
  assert.equal(R.strikeLeft(G), 0, 'hits gone at end of turn');
  for (const f of G.foes) f.dead = true;
  G.waves = []; G.turn.move = 0;
  R.useWare(G, G.wares[0].id, rng); // any action re-checks the scene
  assert.ok(G.cleared);
  assert.ok(R.heroMoves(G).size > 20, 'free movement once clear');
});

test('a party: each hero has their own turn; foes go for the nearest hero; ally powers reach allies', () => {
  const rng = rngFrom(31), G = R.newRun([{ cls: 'ironclad' }, { cls: 'runepriest' }, { cls: 'ranger' }], rng);
  R.startScene(G, rng);
  assert.equal(G.party.length, 3);
  const spots = new Set(G.party.map(h => key(h.pos.x, h.pos.y)));
  assert.equal(spots.size, 3, 'heroes start on separate squares');
  // one hero acting doesn't spend another's action
  R.sprint(G);
  R.selectHero(G, 1);
  assert.ok(R.canAct(G), 'the second hero can still act');
  // the Runepriest swaps with the Ironclad
  G.hero.energy = 100;
  const recall = R.powerList(G).find(p => p.key === 'recall');
  const ally = R.powerTargets(G, recall).find(t => t.ally);
  assert.ok(ally, 'an ally is a valid Rune of Recall target');
  const before = { ...G.party[0].pos }, mine = { ...G.pos };
  assert.ok(R.usePower(G, 'recall', { ids: [ally.id] }, rng).ok);
  assert.deepEqual(G.pos, before); assert.deepEqual(G.party[0].pos, mine);
  assert.ok(G.party[0].rune >= 300 && G.party[1].rune >= 300, 'both gain a rune ward');
  // downed heroes don't end the run; the whole party does
  G.party[0].hp = 1; R.selectHero(G, 0);
  G.foes = [{ id: 'z', name: 'Brute', type: 'elite', x: G.pos.x + 1, y: G.pos.y, hp: 9000, maxHp: 9000, armor: 0, damage: 5000, attacks: 20, move: 4, reach: 1, abilities: [] }];
  for (const h of G.party.slice(1)) h.pos = { x: 1, y: 1 + G.party.indexOf(h) };
  R.endTurn(G, rngFrom(2));
  assert.equal(G.party[0].hp, 0);
  assert.equal(G.stage, 'scene', 'the others fight on');
  assert.notEqual(G.active, 0, 'control moves to a standing hero');
});

test('Gravity Well can be aimed into a chasm and drags foes over the edge', () => {
  const rng = rngFrom(41), G = R.newRun('Orrin', 'arcanist', rng);
  R.startScene(G, rng);
  const { x, y } = G.pos;
  // a clear strip to the west of the hero with a chasm square at x-5
  for (let i = 1; i <= 7; i++) Object.assign(tile(G.map, x - i, y), { kind: i === 5 ? 'chasm' : 'floor', prop: null, e: 0, rough: false });
  G.foes = [
    { id: 'm', name: 'Grunt', type: 'minion', x: x - 3, y, hp: 1, maxHp: 1, armor: 0, damage: 60, attacks: 1, move: 4, reach: 1, abilities: [] },
    { id: 'e', name: 'Brute', type: 'elite', x: x - 7, y, hp: 3000, maxHp: 3000, armor: 0, damage: 100, attacks: 1, move: 4, reach: 1, abilities: [] },
  ];
  G.waves = [];
  G.hero.energy = 100;
  const well = R.powerList(G).find(p => p.key === 'well');
  assert.ok(R.powerTargets(G, well).some(c => c.x === x - 5 && c.y === y), 'a chasm square is a valid Gravity Well point');
  assert.ok(R.usePower(G, 'well', { x: x - 5, y }, rng).ok);
  assert.ok(G.foes[0].dead, 'the minion was dragged into the chasm');
  assert.ok(G.foes[1].hp < 3000 && G.foes[1].pinned, 'the elite fell, clawed out hurt and is pinned');
});

test('the armory moves and swaps gear between heroes and previews what changes', () => {
  const rng = rngFrom(51), G = R.newRun([{ cls: 'ironclad' }, { cls: 'arcanist' }], rng);
  R.startScene(G, rng);
  const maul = { id: 'tf', name: 'Thunderforge Maul', base: 'Thunderforge Maul', slot: 'weapon', rarity: 'set', set: 'thunderforge', stats: { damage: 200 } };
  const rod = { id: 'eh', name: 'Emberheart Rod', base: 'Emberheart Rod', slot: 'weapon', rarity: 'set', set: 'emberheart', stats: { damage: 150 } };
  const wraps = { id: 'ew', name: 'Emberheart Wraps', base: 'Emberheart Wraps', slot: 'gloves', rarity: 'set', set: 'emberheart', stats: { damage: 50 } };
  G.party[0].gear.weapon = maul;
  G.party[1].gear.weapon = rod;
  G.bag.push(wraps);
  // previews: the wraps on the Ironclad would complete "Forge and Flame" (Thunderforge 1 + Emberheart 1)
  const pv = R.previewPlace(G, 'ew', 0);
  assert.equal(pv.length, 1);
  assert.equal(pv[0].delta.damage, 50 + 120, 'the piece plus the synergy damage');
  assert.ok(pv[0].gained.some(g => g.syn), 'a synergy would be gained');
  // swapping the weapons between heroes
  assert.ok(R.place(G, 'tf', 1).ok);
  assert.equal(G.party[1].gear.weapon.id, 'tf');
  assert.equal(G.party[0].gear.weapon.id, 'eh', 'the displaced item goes back to the giver');
  // to the satchel and back
  assert.ok(R.place(G, 'eh', -1).ok);
  assert.ok(!G.party[0].gear.weapon && G.bag.some(i => i.id === 'eh'));
  const sp = R.synergyProgress(G).find(s => s.key === 'forgeflame');
  assert.ok(sp.pool.thunderforge >= 1 && sp.pool.emberheart >= 2);
});

test('Shadowstep lands on the square beside the target that the player picks', () => {
  const rng = rngFrom(61), G = R.newRun('Vex', 'shadowblade', rng);
  R.startScene(G, rng);
  const { x, y } = G.pos;
  for (let dx = -5; dx <= 0; dx++) for (let dy = -2; dy <= 0; dy++) Object.assign(tile(G.map, x + dx, y + dy), { kind: 'floor', prop: null, e: 0 });
  G.foes = [{ id: 'f', name: 'Grunt', type: 'elite', x: x - 3, y: y - 1, hp: 3000, maxHp: 3000, armor: 0, damage: 50, attacks: 1, move: 4, reach: 1, abilities: [] }];
  G.waves = []; G.hero.energy = 100;
  const spots = R.landingSpots(G, G.foes[0]);
  assert.ok(spots.length >= 6);
  const pick = spots.find(s => s.x === x - 4 && s.y === y - 2);
  assert.ok(R.usePower(G, 'step', { ids: ['f'], x: pick.x, y: pick.y }, rng).ok);
  assert.deepEqual(G.pos, { x: x - 4, y: y - 2 });
  assert.ok(R.canAttack(G), 'and the attack is open');
});

test('every kill grants energy; Vault moves; a Shadowblade folds it into Shadowstep', () => {
  const rng = rngFrom(71), G = R.newRun([{ cls: 'arcanist' }, { cls: 'shadowblade' }], rng);
  R.startScene(G, rng);
  const { x, y } = G.pos;
  for (let i = 1; i <= 7; i++) Object.assign(tile(G.map, x - i, y), { kind: i === 5 ? 'chasm' : 'floor', prop: null, e: 0 });
  G.foes = [{ id: 'm', name: 'Grunt', type: 'minion', x: x - 3, y, hp: 1, maxHp: 1, armor: 0, damage: 60, attacks: 1, move: 4, reach: 1, abilities: [] },
    { id: 'n', name: 'Grunt', type: 'minion', x: 1, y: 1, hp: 1, maxHp: 1, armor: 0, damage: 60, attacks: 1, move: 4, reach: 1, abilities: [] }];
  G.waves = []; G.hero.energy = 60;
  R.usePower(G, 'well', { x: x - 5, y }, rng);
  assert.equal(G.hero.energy, 60 - 45 + R.heroStats(G).energyPerKill, 'the chasm kill paid energy');
  const vault = { id: 'vb', name: 'Vaultbreaker Dirks', base: 'x', slot: 'weapon', rarity: 'set', set: 'vaultbreaker', stats: { damage: 10 } };
  G.party[0].gear.weapon = vault;
  const v = R.powerList(G).find(p => p.key === 'set:vaultbreaker');
  assert.equal(v.name, 'Vault');
  G.turn.acted = null; G.hero.energy = 100;
  const spot = R.powerTargets(G, v)[0];
  assert.ok(R.usePower(G, 'set:vaultbreaker', spot, rng).ok);
  assert.deepEqual(G.pos, { x: spot.x, y: spot.y });
  assert.ok(G.hero.ward > 0 && R.canAttack(G));
  delete G.party[0].gear.weapon; G.party[1].gear.weapon = vault; R.selectHero(G, 1);
  const list = R.powerList(G);
  assert.ok(!list.some(p => p.key === 'set:vaultbreaker'), 'no separate power for the Shadowblade');
  assert.ok(list.find(p => p.key === 'step').effects.some(e => e.kind === 'ward'), 'Shadowstep gains the ward');
});

test('playtest rules: armour rating, crit pierce, sunder, ward layers, energy tapers, Surge, Runepriest', () => {
  assert.equal(R.armourCut(100), 0.5);
  const rng = rngFrom(81), G = R.newRun([{ cls: 'ironclad' }, { cls: 'runepriest' }], rng);
  R.startScene(G, rng);
  G.foes = []; G.waves = [];
  const I = G.party[0], P = G.party[1];
  // two ward layers never add within a layer
  I.ward = 600; I.rune = 300;
  // a crit blow pierces half the armour; the rune ward soaks first, then the ward
  const armour = R.heroStats(G).armor;
  I.hp = 5000;
  const f = { id: 'b', name: 'Brute', type: 'elite', x: I.pos.x + 1, y: I.pos.y, hp: 9000, maxHp: 9000, armor: 0, damage: 1000, attacks: 0, move: 0, reach: 1, abilities: ['sunder'] };
  G.foes.push(f);
  // energy: Energy per Round taper on gear above the class base
  I.gear.boots = { id: 'x', name: 'x', base: 'x', slot: 'boots', rarity: 'rare', stats: { energyPerRound: 38 } };
  assert.equal(R.energyPerRound(I) - R.CLASSES.ironclad.base.energyPerRound, 24);
  delete I.gear.boots;
  // regen tapers at half energy; wards halve at End round
  I.energy = 80; P.energy = 10;
  const before = { i: I.energy, p: P.energy };
  R.endTurn(G, rngFrom(3));
  assert.equal(I.energy - before.i, Math.floor(R.energyPerRound(I) / 2), 'half regen at or above half max');
  assert.equal(P.energy - before.p, R.energyPerRound(P), 'full regen below half');
  assert.equal(I.ward, 300); assert.equal(I.rune, 150);
  // Surge
  R.selectHero(G, 0); I.energy = 100; R.sprint(G);
  assert.ok(R.canSurge(G)); assert.ok(R.surge(G).ok); assert.ok(R.canAct(G)); assert.equal(I.energy, 40);
  R.sprint(G); assert.ok(!R.canSurge(G), 'once per round');
  // Runepriest reactions on the Ironclad's turn
  P.energy = 100; I.hp = 100;
  assert.ok(R.react(G, P.hid, 'mending', I.hid).ok);
  assert.ok(I.hp > 100);
  assert.ok(!R.react(G, P.hid, 'mending', I.hid).ok, 'once per round');
  assert.ok(R.react(G, P.hid, 'haste', I.hid).ok);
  assert.equal(I.buffs.bonusDice, 1);
  // minion kill energy tapers: full, half, half, quarter
  G.foes = [];
  const gains = [];
  for (let k = 0; k < 4; k++) {
    const m = { id: 'm' + k, name: 'Grunt', type: 'minion', x: I.pos.x - 1, y: I.pos.y, hp: 1, maxHp: 1, armor: 0, damage: 1, attacks: 1, move: 1, reach: 1, abilities: [] };
    G.foes.push(m, { id: 'keep' + k, name: 'Far', type: 'minion', x: 0, y: 0, hp: 1, maxHp: 1, armor: 0, damage: 1, attacks: 1, move: 1, reach: 1, abilities: [] });
    I.energy = 0; G.strike = { hits: 1, crits: 0, minion: 0, mult: 1 };
    R.spend(G, m.id, rng); gains.push(I.energy);
  }
  const k = R.heroStats(G).energyPerKill;
  assert.deepEqual(gains, [k, Math.floor(k / 2), Math.floor(k / 2), Math.floor(k / 4)]);
});

test('Emberburst bursts the target and its neighbours, then attacks with +1 die and +1 to every die', () => {
  const rng = rngFrom(91), G = R.newRun('Orrin', 'arcanist', rng);
  R.startScene(G, rng);
  const { x, y } = G.pos;
  for (let dx = -4; dx <= 0; dx++) for (let dy = -2; dy <= 0; dy++) Object.assign(tile(G.map, x + dx, y + dy), { kind: 'floor', prop: null, e: 0 });
  const M = (id, fx_, fy, type = 'minion') => ({ id, name: id, type, x: fx_, y: fy, hp: type === 'minion' ? 1 : 5000, maxHp: 5000, armor: 0, damage: 1, attacks: 1, move: 1, reach: 1, abilities: [] });
  G.foes = [M('e', x - 3, y - 1, 'elite'), M('a', x - 4, y - 1), M('b', x - 3, y - 2), M('far', 0, 0)];
  G.waves = []; G.hero.energy = 100;
  G.hero.gear.gloves = { id: 'w', name: 'Emberheart Wraps', base: 'x', slot: 'gloves', rarity: 'set', set: 'emberheart', stats: { damage: 1 } };
  const eb = R.powerList(G).find(p => p.key === 'set:emberheart');
  assert.ok(eb.attack && R.powerTargets(G, eb).some(t => t.id === 'e'));
  assert.ok(R.usePower(G, 'set:emberheart', { ids: ['e'] }, rng).ok);
  assert.ok(G.foes[1].dead && G.foes[2].dead, 'the burst killed the minions beside the target');
  assert.ok(G.foes[0].hp < 5000, 'and hit the target');
  assert.ok(!G.foes[3].dead);
  assert.equal(R.attackPool(G).total, R.heroStats(G).dice + 1);
  assert.ok(R.canAttack(G));
  R.attack(G, rng);
  const roll = G.fx.filter(e => e.t === 'dice').pop();
  assert.equal(roll.hitOn, 3); assert.equal(roll.critOn, 5);
});

test('Hammer of the Deep: slam hits all beside, throw sends hits through foes (no two in a row), Recall bursts', () => {
  const rng = rngFrom(92), G = R.newRun('Hild', 'runepriest', rng);
  R.startScene(G, rng);
  const { x, y } = G.pos;
  for (let dx = -4; dx <= 0; dx++) for (let dy = -3; dy <= 0; dy++) Object.assign(tile(G.map, x + dx, y + dy), { kind: 'floor', prop: null, e: 0 });
  const E_ = (id, fx_, fy) => ({ id, name: id, type: 'elite', x: fx_, y: fy, hp: 9000, maxHp: 9000, armor: 0, damage: 1, attacks: 1, move: 1, reach: 1, abilities: [] });
  G.foes = [E_('a', x - 1, y), E_('b', x, y - 1), E_('c', x - 3, y - 3)];
  G.waves = []; G.hero.energy = 100;
  assert.ok(R.usePower(G, 'hammer', { mode: 'slam' }, rng).ok);
  assert.ok(G.foes[0].hp < 9000 && G.foes[1].hp < 9000 && G.foes[2].hp === 9000, 'slam hits only foes beside Hild');
  // throw
  G.turn.acted = null; G.hero.energy = 100;
  let seed = 1;
  do { G.turn.acted = null; G.hero.energy = 100; R.usePower(G, 'hammer', { mode: 'throw' }, rngFrom(seed++)); } while (!R.throwPending(G) || G.throw.hits + G.throw.crits < 3);
  assert.ok(!R.throwHammer(G, ['a', 'a'], rng).ok, 'not the same foe twice in a row');
  const hp = G.foes.map(f => f.hp);
  assert.ok(R.throwHammer(G, ['a', 'c', 'a'], rng).ok);
  assert.ok(G.foes[0].hp < hp[0] && G.foes[2].hp < hp[2]);
  assert.ok(!R.throwPending(G));
  // Rune of Recall bursts where Hild lands
  const R2 = rngFrom(93), H = R.newRun([{ cls: 'runepriest' }, { cls: 'ironclad' }], R2);
  R.startScene(H, R2);
  const me = H.party[0], ally = H.party[1];
  for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) { const t = tile(H.map, me.pos.x + dx, me.pos.y + dy); if (t) Object.assign(t, { kind: 'floor', prop: null, e: 0 }); }
  ally.pos = { x: me.pos.x - 2, y: me.pos.y };
  H.foes = [E_('z', ally.pos.x - 1, ally.pos.y)]; H.waves = []; me.energy = 100;
  assert.ok(R.usePower(H, 'recall', { ids: [ally.hid] }, R2).ok);
  assert.ok(H.foes[0].hp < 9000, 'the rune burst hit the foe beside the new square');
});

// ------------------------------------------------------------------ the Deep and elite affixes
import { deepScene, deepPressure, affixCount, rollAffixes, AFFIXES } from '../src/game/deep.js';
import { rosterFor } from '../src/game/content.js';

// A bare arena for affix tests: the hero at the start, no foes but the ones placed.
function bare(cls = 'ironclad', seed = 5) {
  const rng = rngFrom(seed), G = R.newRun('Bo', cls, rng);
  R.startScene(G, rng);
  G.foes = []; G.waves = [{ due: 99, spawns: [] }]; // a pending wave keeps the scene from clearing
  for (const t of G.map.tiles) Object.assign(t, { e: 0, kind: 'floor', rough: false, prop: null });
  G.pos = { x: 8, y: 8 };
  const foe = (x, y, abilities = [], extra = {}) => { const f = { id: `t${G.foes.length}`, name: 'Orc Brute', type: 'elite', x, y, hp: 50000, maxHp: 50000, armor: 0, damage: 200, attacks: 2, move: 4, reach: 1, abilities, ...extra }; G.foes.push(f); return f; };
  return { G, rng, foe };
}

test('the Deep: floors follow the Gate, grow harder, bosses every fifth floor with a camp, rising costs Favour', () => {
  const rng = rngFrom(11), G = R.newRun([{ cls: 'ironclad' }, { cls: 'ranger' }], rng);
  assert.ok(!R.enterDeep(G).ok, 'not before the Gate is shut');
  G.stage = 'victory';
  assert.ok(R.enterDeep(G).ok);
  R.startScene(G, rng);
  assert.equal(R.deepFloor(G), 1);
  assert.match(R.sceneDef(G).name, /^Floor 1 · /);
  assert.ok(G.foes.some(f => f.type === 'elite' && f.abilities.length === 1), 'floor 1 has an elite with one affix');
  // walk the floors: each is a scene of its own, the fifth is a boss and the Rakshasa follows it
  for (let floor = 1; floor <= 5; floor++) {
    if (floor > 1) R.startScene(G, rng);
    assert.equal(G.pressure, deepPressure(floor));
    if (floor === 5) assert.ok(G.foes.some(f => f.type === 'boss' && f.abilities.length === affixCount(5, true)));
    G.foes = []; G.waves = []; G.cleared = true; G.pos = { ...G.map.exit };
    assert.ok(R.takeExit(G).ok);
    assert.equal(G.stage, floor === 5 ? 'camp' : 'next');
  }
  assert.equal(R.deepCleared(G), 5);
  const anchor = G.anchor;
  R.leaveCamp(G);
  assert.equal(G.anchor, anchor, 'the Deep stays sized against the party that entered it');
  // rising again: 3 Favour, then 6; nothing when the purse is empty
  R.startScene(G, rng);
  G.favour = 10;
  assert.equal(R.riseCost(G), 3);
  R.startScene(G, rng); // the checkpoint holds the purse as the floor began
  assert.ok(R.retryScene(G, rng));
  assert.equal(G.favour, 7); assert.equal(R.riseCost(G), 6); assert.equal(R.deepFloor(G), 6);
  R.retryScene(G, rng);
  assert.equal(G.favour, 1);
  assert.ok(!R.canRise(G));
  assert.equal(R.retryScene(G, rng).ok, false);
  // deeper floors: more affixes, bigger foes, the same number of minions
  assert.equal(affixCount(3), 1); assert.equal(affixCount(4), 2); assert.equal(affixCount(10), 3); assert.equal(affixCount(20, true), 4);
  const sc = deepScene(20, rngFrom(3));
  assert.ok(sc.pressure <= R.DEEP.minionCap && sc.scale > 1 && sc.bosses.length === 1);
  assert.equal(rosterFor(sc.bosses[0].name).sprite, rosterFor(sc.bosses[0].name.split(' ').slice(1).join(' ')).sprite, 'an affixed name keeps its sprite');
  assert.equal(new Set(rollAffixes(rngFrom(1), 8, [], { ledger: false })).size, Object.keys(AFFIXES).length);
});

test('the bot can play floors of the Deep with every affix in the mix', () => {
  for (const seed of [21, 22, 23]) {
    const rng = rngFrom(seed), G = R.newRun([{ cls: 'ironclad' }, { cls: 'ranger' }, { cls: 'runepriest' }], rng);
    G.stage = 'victory'; R.enterDeep(G);
    for (let n = 0; n < 8; n++) {
      R.startScene(G, rng);
      const r = playScene(G, rng);
      assert.ok(['clear', 'dead'].includes(r), `seed ${seed} floor ${R.deepFloor(G)}: ${r}`);
      if (r !== 'clear') break;
      if (G.stage === 'camp') R.leaveCamp(G);
    }
    assert.ok(R.deepCleared(G) >= 1, `seed ${seed}: cleared a floor`);
  }
});

test('campaign elites roll a grid affix from Act II on', () => {
  const rng = rngFrom(9), G = R.newRun('Bo', 'ironclad', rng);
  G.act = 1; G.scene = 1; // The Den: two elites
  R.startScene(G, rng);
  const elites = G.foes.filter(f => f.type === 'elite');
  assert.equal(elites.length, 2);
  for (const f of elites) assert.ok(f.abilities.some(k => AFFIXES[k]), `${f.name} has an affix`);
  G.act = 0; G.scene = 1;
  R.startScene(G, rng);
  assert.ok(G.foes.filter(f => f.type === 'elite').every(f => !f.abilities.some(k => AFFIXES[k])), 'Act I is as written');
});

test('affixes: Molten trails and bursts, fire burns on entering and at End round', () => {
  const { G, rng, foe } = bare();
  const f = foe(2, 8, ['molten']);
  R.endTurn(G, rng); // it walks 4 squares toward the hero, leaving fire behind
  assert.equal(f.x, 6);
  assert.ok(R.hazardAt(G, 2, 8, 'fire') && R.hazardAt(G, 5, 8, 'fire') && !R.hazardAt(G, 6, 8, 'fire'));
  G.foes = []; foe(1, 1, []); // out of the way
  G.pos = { x: 4, y: 7 }; G.hero.hp = R.heroStats(G).maxHp; G.hero.ward = 0;
  const hp = G.hero.hp;
  assert.equal(R.fireOn(G, [{ x: 4, y: 7 }, { x: 4, y: 8 }]), 1);
  R.moveHero(G, 4, 8, rng);
  assert.ok(G.hero.hp < hp, 'stepping into fire burns');
  const hp2 = G.hero.hp;
  R.endTurn(G, rng); // round 2 ends: still standing in it, and the fire (laid in round 1) goes out
  assert.ok(G.hero.hp < hp2, 'ending the round in fire burns');
  assert.ok(!R.hazardAt(G, 4, 8, 'fire'));
  // death burst
  const m = foe(8, 9, ['molten'], { hp: 1 });
  G.pos = { x: 8, y: 8 }; G.strike = { hits: 1, crits: 0, minion: 0, mult: 1 }; G.turn.acted = 'attack';
  R.spend(G, m.id, rng);
  assert.ok(m.dead && R.hazardAt(G, 8, 8, 'fire') && R.hazardAt(G, 9, 10, 'fire'));
});

test('affixes: Mortar marks the far hero and explodes a round later; walking off avoids it', () => {
  const { G, rng, foe } = bare();
  const f = foe(1, 8, ['mortar'], { pinned: true, move: 0 });
  R.endTurn(G, rng);
  assert.ok(R.hazardAt(G, 8, 8, 'mortar') && R.hazardAt(G, 9, 9, 'mortar') && !R.hazardAt(G, 10, 8, 'mortar'));
  const hp = G.hero.hp;
  R.moveHero(G, 11, 8, rng);
  f.move = 0;
  R.endTurn(G, rng);
  assert.equal(G.hero.hp, hp, 'out of the blast');
  assert.ok(!R.hazardAt(G, 8, 8, 'mortar'), 'the old marks are spent');
  assert.ok(R.hazardAt(G, 11, 8, 'mortar'), 'and new ones follow the hero');
  R.endTurn(G, rng);
  assert.ok(G.hero.hp < hp, 'standing on the marks is not');
});

test('affixes: Jailer shackles, Vampiric heals, Teleporter blinks, Swift runs', () => {
  const { G, rng, foe } = bare();
  const f = foe(8, 7, ['jailer', 'vampiric'], { attacks: 8, damage: 40, hp: 20000 });
  R.endTurn(G, rng);
  assert.equal(G.hero.shackled, G.round);
  assert.equal(G.turn.move, 0, 'no walking');
  assert.ok(f.hp > 20000, 'healed by its blows');
  R.sprint(G);
  assert.ok(G.turn.move > 0, 'Sprint breaks the shackles');
  R.endTurn(G, rng);
  G.foes = [];
  const t = foe(0, 0, ['teleporter'], { move: 1 });
  G.pos = { x: 12, y: 12 };
  R.endTurn(G, rng);
  assert.equal(dist(t, G.pos), 1, 'it blinked beside the hero');
  G.pos = { x: 2, y: 2 }; t.x = 14; t.y = 14;
  R.endTurn(G, rng);
  assert.ok(dist(t, G.pos) > 1, 'but not two rounds running');
  const rng2 = rngFrom(4), G2 = R.newRun('Bo', 'ironclad', rng2);
  G2.stage = 'victory'; R.enterDeep(G2);
  for (let i = 0; i < 40 && !G2.foes?.some(q => q.abilities.includes('swift')); i++) { G2.deep.built = 0; R.startScene(G2, rng2); }
  const sw = G2.foes.find(q => q.abilities.includes('swift'));
  assert.equal(sw.move, rosterFor(sw.name).move + 3);
});

test('affixes: Shielding covers its neighbours, Juggernaut will not be moved or pinned', () => {
  const { G, rng, foe } = bare('ironclad');
  foe(9, 9, ['shielding']);
  const big = foe(9, 8, []), far = foe(8, 5, []);
  G.foes.push({ id: 'm1', name: 'Orc Grunt', type: 'minion', x: 8, y: 9, hp: 1, maxHp: 1, armor: 0, damage: 60, attacks: 1, move: 4, reach: 1, abilities: [] });
  G.strike = { hits: 4, crits: 0, minion: 0, mult: 1 }; G.turn.acted = 'attack';
  const dmg = R.heroStats(G).damage;
  R.spend(G, 'm1', rng);
  assert.ok(!G.foes.find(f => f.id === 'm1').dead, 'the first hit is shrugged off');
  R.spend(G, 'm1', rng);
  assert.ok(G.foes.find(f => f.id === 'm1').dead, 'the second lands');
  R.spend(G, big.id, rng);
  assert.equal(big.hp, 50000 - Math.round(dmg / 2), 'a shielded elite takes half');
  far.x = 8; far.y = 7; // 2 from the shielder is covered; move it out to 3
  far.x = 7; far.y = 7; far.y = 6; G.pos = { x: 7, y: 7 };
  R.spend(G, far.id, rng);
  assert.equal(far.hp, 50000 - dmg, 'out of the aura: full damage');
  // Juggernaut: Hammer of the Deep (strike) knocks back and pins; not this one
  const P = bare('runepriest');
  const j = P.foe(8, 7, ['juggernaut']), n = P.foe(9, 8, []);
  P.G.hero.energy = 200;
  const hammer = R.powerList(P.G).find(p => p.key === 'hammer');
  assert.ok(R.usePower(P.G, hammer.key, { ids: [j.id] }, P.rng).ok);
  assert.deepEqual([j.x, j.y, !!j.pinned], [8, 7, false]);
  P.G.turn.acted = null;
  assert.ok(R.usePower(P.G, hammer.key, { ids: [n.id] }, P.rng).ok);
  assert.ok(n.x > 9 && n.pinned, 'an ordinary elite flies');
});
