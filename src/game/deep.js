// The Deep: endless floors below the Eighth Gate, and the affixes that elites and bosses roll. Pure data and maths;
// what each affix does on the grid is in rules.js.

// Affixes sit beside the ledger's foe abilities (rules.js merges the two tables), so the foe panel and the help list
// them the same way.
export const AFFIXES = {
  molten: { name: 'Molten', icon: '🔥', when: 'phase', text: 'The squares it walks off burn, and when it dies so do its square and those beside it, until the end of the next round. A hero who steps onto fire, or ends the round on it, takes half of one of its blows.' },
  mortar: { name: 'Mortar', icon: '☄', when: 'round', text: 'Every End round: marks the square of the farthest hero 3 or more squares away, and the squares beside it. At the next End round the marks explode for one of its blows each.' },
  teleporter: { name: 'Teleporter', icon: '✦', when: 'phase', text: 'Enemy phase: if it cannot walk into reach of its target, it blinks beside them (every other round).' },
  jailer: { name: 'Jailer', icon: '⛓', when: 'phase', text: 'A hero its blows land on is shackled: no walking next round unless they Sprint. Leaps and teleports still work.' },
  shielding: { name: 'Shielding', icon: '🛡', when: 'passive', text: 'Other foes within 2 squares of it are shielded: minions shrug off the first hit each round, elites and bosses take half damage.' },
  vampiric: { name: 'Vampiric', icon: '🩸', when: 'phase', text: 'Heals 4% of its max health for every blow that lands.' },
  swift: { name: 'Swift', icon: '»', when: 'passive', text: 'Moves 3 squares further.' },
  juggernaut: { name: 'Juggernaut', icon: '⚓', when: 'passive', text: 'Cannot be pushed, pulled or pinned.' },
};
// What a foe with the affix (or ledger ability) is called: "Molten Orc Brute".
const ADJ = {
  molten: 'Molten', mortar: 'Bombardier', teleporter: 'Blinking', jailer: 'Jailer', shielding: 'Warding', vampiric: 'Vampiric', swift: 'Swift', juggernaut: 'Unstoppable',
  enrage: 'Raging', stoneskin: 'Stonehide', horde: 'Warcalling', summoner: 'Broodcalling', regen: 'Undying', sweep: 'Sweeping', leech: 'Leeching', thickhide: 'Thick-hided',
  slam: 'Hurling', sunder: 'Sundering', drown: 'Drowning', chill: 'Frostbound', throes: 'Volatile',
};
const OLD = ['enrage', 'stoneskin', 'horde', 'summoner', 'regen', 'sweep', 'leech', 'thickhide', 'slam', 'sunder', 'drown', 'chill', 'throes'];
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

// n more affixes a foe doesn't have yet. The grid affixes are twice as likely as the ledger's abilities
// (`ledger: false` rolls only the grid ones).
export function rollAffixes(rng, n, have = [], { ledger = true } = {}) {
  const out = [];
  const pool = () => [...Object.keys(AFFIXES), ...Object.keys(AFFIXES), ...(ledger ? OLD : [])].filter(k => !have.includes(k) && !out.includes(k));
  for (let i = 0; i < n; i++) { const p = pool(); if (!p.length) break; out.push(pick(rng, p)); }
  return out;
}
export const affixedName = (name, affixes) => (ADJ[affixes[0]] ? `${ADJ[affixes[0]]} ${name}` : name);

// ------------------------------------------------------------------ floors
export const DEEP = {
  bossEvery: 5,          // every 5th floor is a boss, and the Rakshasa waits beyond it
  growth: 1.15,          // each floor's pressure is this many times the last (floor 1 is pressure 1 against the party as it entered)
  minionCap: 1.4,        // minion counts stop growing at this pressure (the map only holds so many); they hit harder instead
  rise: 3,               // Favour for the first "rise again"; it doubles each time
  lootBase: 10, lootStep: 0.5, // loot on floor n is as good as campaign scene 10 + n/2: gear keeps improving, but the floors outrun it
};
export const deepPressure = floor => Math.round(DEEP.growth ** (floor - 1) * 100) / 100;
export const isBossFloor = floor => floor % DEEP.bossEvery === 0;
// Affixes on each elite (1, then 2 from floor 4, 3 from floor 10) and boss (one more, up to 4).
export const affixCount = (floor, boss = false) => Math.min(4, (floor >= 10 ? 3 : floor >= 4 ? 2 : 1) + (boss ? 1 : 0));

const MINIONS = ['Orc Grunt', 'Orc Archer', 'Bog Slime', 'Cave Spider', 'Imp'];
const ELITES = ['Orc Brute', 'Orc Warlord', 'Broodmother', 'Loup Garou'];
const BOSSES = ['Orc Warlord', 'Loup Garou', 'Broodmother', 'Gate Demon'];
const ARENAS = ['ruins', 'hall', 'pits', 'arena', 'chasm'];
const PLACE_A = ['Ember', 'Drowned', 'Hollow', 'Silent', 'Weeping', 'Ashen', 'Sunless', 'Gnawed', 'Rimed', 'Broken', 'Whispering', 'Iron', 'Bone', 'Forgotten'];
const PLACE_N = ['Vault', 'Stair', 'Gallery', 'Cistern', 'Crypt', 'Forge', 'Warren', 'Shrine', 'Span', 'Ossuary', 'Hall', 'Pit', 'Reliquary', 'Threshold'];
const TEMPLATES = ['swarm', 'swarm', 'gauntlet', 'gauntlet', 'gauntlet', 'gauntlet', 'elitepack', 'elitepack', 'elitepack'];

// One floor of the Deep, as a scene the adventure planner can size.
export function deepScene(floor, rng) {
  const boss = isBossFloor(floor);
  const template = boss ? 'boss' : floor === 1 ? 'gauntlet' : pick(rng, TEMPLATES);
  const p = deepPressure(floor), base = Math.min(p, DEEP.minionCap);
  const first = pick(rng, MINIONS), second = pick(rng, MINIONS);
  const big = (list, isBoss) => {
    const affixes = rollAffixes(rng, affixCount(floor, isBoss));
    return { name: affixedName(pick(rng, list), affixes), abilities: affixes, ability: '' };
  };
  const elites = template === 'gauntlet' ? [big(ELITES)] : template === 'elitepack' ? [big(ELITES), big(ELITES)] : [];
  const bosses = boss ? [big(BOSSES, true)] : [];
  const place = `The ${pick(rng, PLACE_A)} ${pick(rng, PLACE_N)}`;
  return {
    name: `Floor ${floor} · ${place}`, floor, template, chests: boss ? 2 : 1, minions: second === first ? [first] : [first, second],
    arena: boss ? pick(rng, ['arena', 'chasm', 'hall']) : pick(rng, ARENAS), elites, bosses,
    pressure: base, scale: Math.round(p / base * 100) / 100, depth: p,
    ...(floor === 1 ? { intro: 'The Eighth Gate is shut, but the stair does not end at it. Below, the dark goes on: older halls, stranger wardens, and no one keeping count but the Rakshasa. Every floor is harder than the last. See how deep you can go.' } : {}),
    ...(boss ? { intro: `Something has made this floor its own: ${bosses[0].name}. Beyond it, lamplight: the Rakshasa has laid out his rug.` } : {}),
  };
}
// The Deep in the adventure planner's format: always one act holding the current floor.
export const deepAdventure = (floor, rng) => ({ name: 'The Deep', difficulty: 'normal', deep: true, acts: [{ name: 'The Deep', scenes: [deepScene(floor, rng)] }] });
