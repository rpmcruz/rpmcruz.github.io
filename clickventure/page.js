// The page: shows the picture of the room the game says the player is in, and turns
// clicks into commands. All rules of the game stay in the game.
// All this is in a plain function, not in an async one. For older televisions that becomes a generator, and in one of
// those the browser of webOS 4 reads variables wrongly: what it has optimised goes on with the value from then, and
// all circles were where the things of the room before are.
GameEngine.load().then(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const data = window.DATA; // see openGame() in src/lg/app/store.js
  const rooms = new Map(data.rooms.map((room) => [room.id, room]));
  const story = fromBase64(data.story);
  const DIRECTIONS = ['north', 'south', 'east', 'west', 'northeast', 'northwest',
    'southeast', 'southwest', 'up', 'down', 'in', 'out'];
  const SHORT = { n: 'north', s: 'south', e: 'east', w: 'west', ne: 'northeast',
    nw: 'northwest', se: 'southeast', sw: 'southwest', u: 'up', d: 'down',
    enter: 'in', exit: 'out' };
  const WAYS = data.ways.length ? data.ways : DIRECTIONS;
  // Drawn like the direction they stand for.
  const SIDE = { fore: 'north', forward: 'north', ahead: 'north', aft: 'south', back: 'south', port: 'west', left: 'west',
    starboard: 'east', right: 'east' };
  const sideOf = (direction) => SIDE[direction] || direction;
  const SHOWN_TURNS = 60;
  // The state of the game is kept for the last turns, and for the first one in every room
  // as long as they need less memory than this; the very last ones (KEPT_ALWAYS) in any case.
  // Going back to another one plays all again. src/lg/build.py sets smaller numbers for a television.
  const KEPT_STATES = 20, KEPT_ALWAYS = 20, KEPT_BYTES = 120e6;

  // ---- what is remembered between visits (never required: storage may be blocked)

  const KEY = `story2html:${data.id}`;
  const saved = (() => {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
  })();
  const state = {
    seed: Number.isInteger(saved.seed) ? saved.seed : newSeed(),
    history: Array.isArray(saved.history) ? saved.history.map(String) : [],
    ahead: Array.isArray(saved.ahead) ? saved.ahead.map(String) : [], // commands after going back
    highlight: saved.highlight === true,
    text: saved.text === true, // the story as text, without pictures
    voice: saved.voice !== false, // messages are read aloud
    sounds: saved.sounds !== false, // and music
    music: saved.music !== false, // a television has a key for it
    progress: (saved.history || []).length ? Number(saved.progress) || 0 : 0,
    by: saved.by, // what the progress was counted by
  };
  function save() {
    let kept = true;
    unsaved = false;
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { kept = false; }
    $('kept').textContent = kept ? 'Saved in this browser after every move: close the page and go on at any time.'
      : 'This browser does not let the page save your game.';
  }
  let unsaved = false;
  function saveSoon() {
    unsaved = true;
    afterPaint(() => { if (unsaved) save(); });
  }
  addEventListener('pagehide', () => { if (unsaved) save(); });
  function newSeed() { return 1000 + Math.floor(Math.random() * 1e6); }

  // A television (see lg/) takes ten times as long for everything, has a place for buttons on the things
  // in the picture and has no text mode. There the player sees what a key did before the rest is done.
  const tv = document.documentElement.classList.contains('tv');
  const afterPaint = (run) => requestAnimationFrame(() => setTimeout(run, 0));
  let touched = 0; // when the player last did something
  let moving = 0; // until when somebody in the picture moves, which would stop meanwhile
  for (const kind of ['focusin', 'click']) addEventListener(kind, () => { touched = performance.now(); }, true);
  // What can wait until the player sees what has happened. In a game that takes a television long, also until
  // no key was pressed for a moment. wanted(): whether it still matters.
  let pace = 0; // milliseconds that the game took for the last command that was only tried
  function whenIdle(run, wanted) {
    const left = () => (pace > 40 ? Math.max(touched + 400, moving) - performance.now() : 0);
    setTimeout(() => {
      if (!wanted()) return;
      if (left() > 0) whenIdle(run, wanted); else run();
    }, Math.max(0, left()));
  }
  const afterwards = (run, wanted) => (tv ? afterPaint(() => whenIdle(run, wanted)) : whenIdle(run, wanted));
  function attempt(command, view) {
    const start = performance.now(), reply = engine.attempt(command, view);
    pace = performance.now() - start;
    return reply;
  }

  // ---- the game, and what follows from the commands so far

  const refusals = new Refusals(data.refusals || { common: '$.', lines: [] });
  let engine, turns, seen, visited, learned, here;
  let later = []; // the turns that were there before going back

  function begin() {
    if (engine) engine.start(state.seed);
    else engine = new GameEngine(story, { player: data.player, playerAt: data.playerAt, roomsParent: data.roomsParent, seed: state.seed, data: data.engine });
    remember([]);
    note('', engine.takeOutput());
  }

  // Everything the game has said, to know which things have been named.
  const allSeen = () => [...seen.values()].join('\n');

  // What the game would say now. steadily(): as long as nobody and nothing has moved, see calm().
  const replies = new Map(), steady = new Map();
  function ask(command) {
    if (!replies.has(command)) replies.set(command, attempt(command));
    return replies.get(command);
  }
  function steadily(command) {
    if (!steady.has(command)) steady.set(command, ask(command));
    return steady.get(command);
  }

  // A turn has happened.
  function note(command, output, keep = true) {
    const place = engine.location();
    add({ command, output, grid: engine.statusText(), room: place,
      after: keep || !turns.length || place !== here ? engine.save() : null });
    unlit = false;
    const turn = turns[turns.length - 1], room = rooms.get(here), changes = changesOf(room);
    Object.assign(turn, { changes, dark: isDark(room), lying: lyingHere(room, changes, seen.get(here)) });
    let left = KEPT_BYTES;
    for (let i = turns.length - 1; i >= 0; i--) {
      const { after } = turns[i];
      if (!after) continue;
      left -= [after.memory].flat().reduce((sum, part) => sum + part.byteLength, 0);
      if ((left < 0 && i < turns.length - KEPT_ALWAYS) || (i < turns.length - KEPT_STATES && !comesIn(turns, i))) turns[i].after = null;
    }
  }
  // Whether the player comes into a room in this turn.
  const comesIn = (all, i) => i === 0 || all[i].room !== all[i - 1].room;

  // What is known after these turns.
  function remember(all) {
    turns = [];
    seen = new Map(); // room -> all text shown there, in lower case
    visited = new Set();
    learned = new Map(); // room -> {direction: room}, exits found by using them
    here = 0;
    all.forEach(add);
  }

  function add(turn) {
    replies.clear();
    const { command } = turn, before = turns.length ? here : turn.room;
    here = turn.room;
    const text = plainText(turn.output);
    const word = command.trim().toLowerCase(), direction = SHORT[word] || word;
    if (here !== before && WAYS.includes(direction)) {
      if (!learned.has(before)) learned.set(before, {});
      learned.get(before)[direction] = here;
    }
    if (rooms.has(here)) visited.add(here);
    // "Drop bottle" is answered with "Dropped.", but now the bottle has been spoken of here.
    const put = here === before && /^(drop|put|place|insert|throw|leave|give) /.test(word) ? `\n${word}` : '';
    seen.set(here, `${seen.get(here) || ''}${put}\n${text.toLowerCase()}`);
    turns.push(turn);
  }

  // The first commands may have been lost to a "press any key"; send() copes.
  function replay() {
    begin();
    state.history.forEach((command, i, { length }) => note(command, engine.send(command), i >= length - KEPT_STATES));
  }

  // The same when the page opens, without stopping the browser in a long game.
  async function resume() {
    begin();
    let last = performance.now();
    const now = state.history.length, all = [...state.history, ...state.ahead];
    for (const [i, command] of all.entries()) {
      note(command, engine.send(command), i >= now - KEPT_STATES);
      if (performance.now() - last < 150) continue;
      $('said').textContent =
        `Going back to where you were… ${Math.round((100 * i) / all.length)}%`;
      showBox(true);
      await new Promise((done) => { setTimeout(done, 0); });
      last = performance.now();
    }
    if (state.ahead.length) {
      Object.assign(state, { history: all, ahead: [] });
      goTo(now);
    }
  }

  // To the turn after so many commands. What came later can still be returned to, until
  // something else is done.
  function goTo(count) {
    const all = [...state.history, ...state.ahead], path = [...turns, ...later], { after } = path[count];
    Object.assign(state, { history: all.slice(0, count), ahead: all.slice(count) });
    later = path.slice(count + 1);
    if (after) {
      engine.restore(after);
      remember(path.slice(0, count + 1));
    } else replay();
  }

  let acting = false;
  function act(command) {
    if (!tv || !engine.waiting) { carryOut(command); return; }
    if (acting) return;
    acting = true;
    closeMenu(); // at once, whatever the game takes
    openPouch(false);
    afterPaint(() => { acting = false; carryOut(command); });
  }

  // Where everything is, or '' if the game waits for an answer.
  function whereAll() {
    if (engine.waiting !== 'line' || question() || yesOrNo() || atTheEnd() || choices().length) return '';
    const room = rooms.get(here);
    return [here, changesOf(room).map((change) => room.changes.indexOf(change)), ...everyObject.map((object) => engine.parent(object))].join();
  }

  function carryOut(command) {
    if (!engine.waiting) return;
    closeMenu();
    sentence = null;
    unanswered = false;
    const room = here, near = [...things, ...bag], before = whereabouts();
    const under = asking && told && asking.box === told && !$('box').hidden ? asking : null;
    asking = null;
    const was = tv && whereAll(), silence = heard();
    remind();
    if (state.ahead[0] === command) {
      state.ahead.shift();
      later.shift();
    } else {
      state.ahead = [];
      later = [];
    }
    state.history.push(command);
    const exits = exitsHere();
    openPouch(false);
    note(command, engine.send(command));
    // Mostly only the box is new: "It is already open."
    const calm = Boolean(was) && whereAll() === was;
    const leaving = here !== room && leave(command, exits);
    if (calm) {
      turns[turns.length - 1].lying = turns[turns.length - 2].lying;
      clearBox();
      lookAround();
      showStatus();
    } else show(here !== room);
    if (leaving) walk(leaving);
    tell(command, near, room, under);
    if (calm) lookAgain();
    if (typing) openLine(false);
    if (tv) saveSoon(); else save();
    // The box opens when all that can be seen has happened.
    const moved = Math.max(calm ? 0 : moveThings(before), leaving ? 480 : 0);
    sound(silence, moved);
    const acted = motions(plainText(turns[turns.length - 1].output));
    fear(here !== room, acted);
    followStory();
    const wait = perform(acted, moved);
    $('box').classList.toggle('waits', wait > 0);
    $('box').style.setProperty('--wait', `${wait}ms`);
    lookForNews();
  }

  // "Press any key": Enter, unless the game asks for the space bar or Enter did nothing.
  function anyKey() {
    if (choices().length) return; // it matters which
    const last = turns[turns.length - 1], text = `${plainText(last.output)}\n${last.grid}`;
    const space = /\b(press|hit|push|tap|strike|use)\b[^.\n]{0,40}\bspace|[([<]space( ?bar)?[)\]>]/i.test(text) && !/\b(enter|return)\b/i.test(text);
    const silent = state.history.at(-1) === '' && !plainText(last.output).trim();
    act(space || silent ? ' ' : '');
  }

  // One move back or, after that, forward again.
  function undo(by = -1) {
    const count = moveFrom(state.history.length, by);
    if (count >= 0 && count <= state.history.length + state.ahead.length) turnTo(count);
  }
  // To where the player could give a new command: "Wave", "Who do you want to wave to?" and the answer are one move, and
  // so is everything until the last "Continue".
  function moveFrom(count, by) {
    const path = [...turns, ...later];
    const between = (i) => i > 0 && i < path.length - 1 && (asksWhich(textOf(path[i])) || !path[i + 1].command.trim());
    do count += by; while (between(count));
    return count;
  }

  function turnTo(count) {
    closeMenu();
    sentence = null;
    unanswered = false;
    const room = here;
    offered.clear();
    goTo(count);
    feared = 0;
    show(here !== room);
    if (engine.waiting !== 'line') tell('', []);
    followStory();
    save();
  }

  function restart() {
    closeMenu();
    sentence = null;
    unanswered = false;
    Object.assign(state, { seed: newSeed(), history: [], ahead: [], progress: 0, called: [] });
    called.clear();
    offered.clear();
    later = [];
    counted = 0;
    inCorner = null;
    replay();
    feared = 0;
    show(true);
    tell('', []);
    followStory();
    save();
  }

  // ---- what can be clicked now

  const nounTests = new Map(); // noun: the expression that finds it
  const nounSeen = (noun, text) => {
    if (!nounTests.has(noun)) {
      const last = noun.toLowerCase().split(/\s+/).pop().replace(/(es|s)$/, '');
      nounTests.set(noun, new RegExp(`(^|[^a-z])${last.replace(/[^a-z0-9']/g, '.')}(s|es)?([^a-z]|$)`));
    }
    return nounTests.get(noun).test(text);
  };

  // A room whose name has not been shown yet is one the player cannot see: it is dark. So it
  // is again if LOOK says so and does not name the room, as after the lamp went out.
  let unlit = false;
  function isDark(room) {
    return Boolean(room && room.titled && (unlit || !(seen.get(here) || '').includes(room.name.toLowerCase())));
  }

  function thingsHere() {
    const room = rooms.get(here);
    if (!room || isDark(room)) return [];
    const text = `${seen.get(here) || ''}\n${description.toLowerCase()}`;
    // What a change has revealed may belong to no room: a grating between two of them.
    const revealed = new Set(changesOf(room).flatMap((change) => change.shows));
    const between = (object) => revealed.has(object) && !engine.isCarried(object) &&
      !data.rooms.some((one) => engine.contains(one.id, object));
    const present = (thing) => (noticed.has(thing.object) || nounSeen(thing.noun, text) || nounSeen(thing.name, text)) &&
      (!thing.object || engine.isInRoom(thing.object, here) || between(thing.object));
    // "A wooden door" must not give away the trap door under the rug: a thing whose full
    // name was not mentioned only counts if nothing else here explains the word.
    const mentioned = (thing) => {
      const words = thing.name.toLowerCase().match(/[a-z']{3,}/g) || [];
      return words.length < 2 || noticed.has(thing.object) || words.slice(0, -1).some((word) => nounSeen(word, text));
    };
    // Two rooms may have swapped their mirrors: then the other one hangs in its place.
    const things = room.things.map((thing) => {
      const twin = thing.object && !engine.isInRoom(thing.object, here) && data.objects.find((one) =>
        one.object !== thing.object && one.name === thing.name && engine.isInRoom(one.object, here));
      return twin ? { ...thing, object: twin.object } : thing;
    });
    // Things of this room, then those that were found, dropped or appeared here later.
    const known = new Set(things.map((thing) => thing.object));
    const near = data.objects.map(asCalled).filter((thing) => !known.has(thing.object) && present(thing));
    const sure = [...things.filter(present), ...near.filter(mentioned)];
    const last = (thing) => thing.name.toLowerCase().split(/\s+/).pop();
    const explained = new Set(sure.map(last));
    return [...sure, ...near.filter((thing) => !mentioned(thing) && !explained.has(last(thing)))];
  }

  const everyThing = [...data.rooms.flatMap((room) => room.things), ...data.objects];
  const thingOf = new Map([...everyThing].reverse().map((thing) => [thing.object, thing]));
  const everyObject = [...new Set(everyThing.map((thing) => thing.object).filter(Boolean))];
  // The game may call a thing something else than its author did: "little metal thing", when nobody knows yet that
  // it is a whistle, and then "tube". So what is carried without a name is looked for in the inventory: which line
  // is which thing shows when that is dropped, which is then taken back.
  const called = new Map(saved.called || []); // object: what the game calls it
  let calling = ''; // for what `called` was found
  const asCalled = (thing) => {
    const name = called.get(thing.object);
    return !name ? thing : { ...thing, name, noun: name, actions: thing.noun ? thing.actions.map((action) => action.replace(thing.noun, name)) : [`examine ${name}`] };
  };
  function callThings(nameless, others) {
    const list = steadily('inventory'), key = JSON.stringify([list, nameless.map((thing) => thing.object)]);
    if (key === calling) return;
    calling = key;
    for (const { object } of nameless) called.delete(object);
    const lines = list.toLowerCase().replace(/\([^()]*\)/g, '').split(/\n|[,;:.]|\band\b/)
      .map((line) => line.replace(/^[^a-z0-9]*((an?|the|some|your|my) )?/, '').trim()).filter((line) => line && line.split(/\s+/).length < 6);
    // Of a red and a new battery only the red one may be known: that is the line with most of its words.
    for (const thing of others) {
      const words = thing.name.toLowerCase().split(/\s+/);
      const match = (line) => (nounSeen(thing.noun, line) || nounSeen(thing.name, line) ? words.filter((word) => nounSeen(word, line)).length + 1 : 0);
      const best = lines.reduce((most, line) => (match(line) > match(most) ? line : most), '');
      if (best) lines.splice(lines.indexOf(best), 1);
    }
    const parents = new Map(nameless.map(({ object }) => [object, engine.parent(object)]));
    for (const line of lines.slice(0, 12)) {
      for (const name of new Set([line, line.split(/\s+/).pop()])) {
        let which = null;
        attempt(`drop ${name}`, () => {
          which = nameless.find(({ object }) => !called.has(object) && engine.parent(object) !== parents.get(object));
          return '';
        });
        if (which) { called.set(which.object, name); break; }
      }
      if (nameless.every(({ object }) => called.has(object))) break;
    }
    state.called = [...called];
  }
  // A telegram in a handbag that is closed: the player may have read of it, but the game shows it only once that is open.
  function shutAway({ object, noun }) {
    if (engine.waiting !== 'line' || engine.parent(object) === engine.player) return false;
    const command = `examine ${noun}`;
    return refusals.refused(command, ask(command));
  }
  function carried() {
    const found = new Map(), text = allSeen();
    const held = everyThing.filter((thing) => thing.object && engine.isCarried(thing.object) && !shutAway(thing));
    const add = (text) => held.filter((thing) => !found.has(thing.object) &&
      (nounSeen(thing.noun, text) || nounSeen(thing.name, text))).forEach((thing) => found.has(thing.object) || found.set(thing.object, thing));
    add(text);
    // The story may not have named what the player has from the start; the inventory does.
    if (held.some((thing) => !found.has(thing.object))) add(steadily('inventory').toLowerCase());
    const nameless = [...new Map(held.filter(({ object }) => !found.has(object) && spriteOf.has(object)).map((thing) => [thing.object, thing])).values(),
      // What came into being after the build looked for it, such as a stick that turns into a wand.
      ...(data.unknown || []).filter((object) => engine.isCarried(object)).map((object) => ({ object, name: '', noun: '', actions: [] }))];
    if (nameless.length) callThings(nameless, [...found.values()]);
    for (const thing of nameless) if (called.has(thing.object)) found.set(thing.object, asCalled(thing));
    // What is in the hand can be dropped; what is in a bag can be taken out.
    return [...found.values()].map((thing) => (engine.parent(thing.object) !== engine.player ? thing : {
      ...thing,
      actions: [...thing.actions.filter((a) => !/^(take|get) /.test(a)), `drop ${thing.noun}`],
    }));
  }

  // What a command can be about now. Two knives need their full names.
  let things = [], bag = [];
  function lookAround() {
    const near = thingsHere(), held = carried(), all = [...near, ...held];
    const distinct = (thing) => {
      const name = thing.name.toLowerCase();
      const twin = all.some((other) => other.object !== thing.object && other.name.toLowerCase() !== name &&
        (other.noun === thing.noun || other.name.toLowerCase().endsWith(` ${thing.noun}`)));
      if (!twin || refusals.refused(`examine ${name}`, steadily(`examine ${name}`))) return thing;
      return { ...thing, noun: name, short: thing.noun, actions: thing.actions.map((a) => a.replace(thing.noun, name)) };
    };
    // Of twenty tennis balls, one is enough: the game picks one of them.
    const once = (list) => [...new Map(list.map((thing) => [thing.name.toLowerCase(), thing])).values()];
    things = once(near.map(distinct));
    bag = once(held.map(distinct));
  }

  // Ways that are open now but were not when the page was built, such as the one through a
  // trap door: every direction is tried, and the game put back as it was.
  let opened = [], search = {}; // {room, found, shut}
  // And the other way round: into a dark forest there is a way only when one knows where to. Until then the
  // game says there what it says in a direction that is none, and in others something else. (If it says the same
  // everywhere, the player sits on a chair, and should know.) The arrow comes when the way does.
  const shutIn = new Map(); // room: its exits that are no ways yet
  const COMPASS = new Set(DIRECTIONS.slice(0, 8));
  function findWays() {
    const room = rooms.get(here), mine = { room: here, found: [], shut: new Set() }, walls = new Set();
    // A television takes a while: until then the ways that were open a moment ago stay there.
    if (!tv || search.room !== here) opened = [];
    search = mine;
    delete document.body.dataset.ways;
    const known = new Set([...(room ? room.exits : []), ...exitsHere([])].map((exit) => exit.direction));
    const left = !room || isDark(room) || engine.waiting !== 'line' || question() || yesOrNo() || atTheEnd() || choices().length ? [] : WAYS.filter((way) => !known.has(way));
    if (carriedOff) left.length = 0; // "You flee in terror" is not a way
    const exits = left.length ? room.exits.filter((exit) => !exit.hidden).map((exit) => exit.direction) : [];
    const alike = (reply, direction) => refusals.shape(reply.trim(), direction);
    // "Sue fires": where the game is over whatever one does, no direction is a way out.
    let lost = null;
    const hopeless = () => {
      if (lost === null) {
        const reply = attempt('wait', () => { lost = !engine.waiting; return ''; });
        lost = lost || asksToRestart(reply);
      }
      return lost;
    };
    const go = (first) => { // a few at a time: some games are slow
      if (search !== mine) return;
      for (const until = performance.now() + 30; (left.length || (walls.size > 1 && exits.length)) && performance.now() < until;) {
        if (!left.length) {
          const direction = exits.shift();
          let still = false;
          const reply = attempt(direction, () => { still = engine.location() === here && Boolean(engine.waiting); return ''; });
          if (still && walls.has(alike(reply, direction))) mine.shut.add(direction);
          continue;
        }
        const direction = left.shift();
        let to = 0, ends = false;
        const reply = attempt(direction, () => { to = engine.location(); ends = !engine.waiting; return ''; });
        ends = ends || asksToRestart(reply);
        // These four are in every other sentence, whether or not one can go there.
        const small = /^(in|out|up|down)$/.test(direction);
        // "Are you really sure you want to give up studying?" With a yes one goes, so it is a way.
        const asks = to === here && !ends && !small && Boolean(asksYesOrNo(reply.replace(/[\s>]+$/, '')));
        if (asks) {
          const before = engine.save();
          engine.send(direction);
          let answer = engine.waiting === 'line' ? plainText(engine.send('yes')) : '';
          for (let keys = 0; keys < 9 && engine.waiting === 'char'; keys++) answer = plainText(engine.send(' '));
          to = engine.location();
          ends = !engine.waiting || asksToRestart(answer);
          engine.restore(before);
        }
        if (to === here && !ends && !asks && COMPASS.has(direction)) walls.add(alike(reply, direction));
        // A deadly way is offered only if the room's text names it, and without its goal: that is
        // just where the player would wake up again.
        const deadly = /\byou((’|')re| are| have| were)? (now )?(died?|dead|killed)\b/i.test(reply);
        // "Back" and "ahead" are often another word for a way that is there already.
        const again = SIDE[direction] && exitsHere(mine.found).some((exit) => exit.to === to);
        if (again || (ends && hopeless())) continue;
        if (deadly ? !small && new RegExp(`\\b${direction}\\b`, 'i').test(seen.get(here) || '') : ends || (to !== here && rooms.has(to))) {
          mine.found.push({ direction, to: deadly || ends ? 0 : to, map: 0 }); // the last step of a game leads to no room
        }
      }
      if (left.length || (walls.size > 1 && exits.length)) { whenIdle(go, () => search === mine); return; }
      document.body.dataset.ways = 'found';
      tryVerbs();
      const other = !shutIn.has(here) || JSON.stringify(mine.found) !== JSON.stringify(opened);
      const before = shutIn.get(here) || new Set(), turned = [...before].join() !== [...mine.shut].join();
      opened = mine.found;
      shutIn.set(here, mine.shut);
      if (first) return;
      if (turned) showRoom(false); // the way itself, in the picture, is no longer or now to be clicked
      else if (other) showArrows();
      lookForNews();
    };
    if (tv) afterwards(go, () => search === mine); else go(true);
  }

  function exitsHere(ways = opened) {
    const room = rooms.get(here);
    const found = room ? room.exits.filter((e) => !e.hidden).map((e) => ({ ...e })) : [];
    if (!room) { // a place that the build did not find: offer the directions its text mentions
      const text = seen.get(here) || '';
      for (const direction of DIRECTIONS.slice(0, 10)) {
        if (new RegExp(`\\b${direction}\\b`).test(text)) found.push({ direction, map: 0 });
      }
    }
    for (const [direction, to] of Object.entries(learned.get(here) || {})) {
      if (!found.some((e) => e.direction === direction)) {
        found.push({ direction, to, map: 0 });
      }
    }
    for (const exit of ways) if (!found.some((e) => e.direction === exit.direction)) found.push(exit);
    const shut = shutIn.get(here) || new Set();
    return found.filter((e) => !shut.has(e.direction)).sort((a, b) => WAYS.indexOf(a.direction) - WAYS.indexOf(b.direction));
  }

  const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
  function exitName(exit) {
    const name = exit.to && visited.has(exit.to) && rooms.get(exit.to).name;
    return capital(exit.direction) + (name ? ` to ${name}` : '');
  }

  // ---- the picture and its object map

  const surfaces = [$('stage')], stage = $('stage'), picture = $('picture'), glow = $('glow');
  let scene = null; // {room, map, width, height, targets: Map(index -> target)}
  let hovered = 0, chosen = 0; // under the mouse; the one whose menu is open
  let part = 0; // which one, where the picture has several of a kind
  const views = new Map(); // room: {shown: the changes in its picture, map, added}

  // Things that were taken, opened or moved look different: patches for that lie on the
  // picture. The game's memory tells which of them are true now.
  const holds = (when) => when.every(([object, index, values, is]) =>
    values.includes(index < 0 ? engine.parent(object) : engine.mark(object, index)) === is);
  const changesOf = (room) => ((room && room.image && room.changes) || [])
    .filter((change) => holds(change.when) && !change.unless.some(holds));
  function showChanges(room) {
    const changes = (room && room.image && room.changes) || [], layer = $('changes'), shown = changesOf(room);
    if (layer.dataset.room !== String(here)) {
      layer.dataset.room = here;
      layer.classList.add('at-once');
      layer.replaceChildren(...changes.map((change) => {
        const image = new Image(), [left, top, right, bottom] = change.box;
        image.src = change.image;
        image.alt = '';
        image.style.cssText = `left:${(left / data.width) * 100}%;top:${(top / data.height) * 100}%;` +
          `width:${((right - left) / data.width) * 100}%;height:${((bottom - top) / data.height) * 100}%`;
        return image;
      }));
    } else layer.classList.remove('at-once');
    [...layer.children].forEach((image, i) => image.classList.toggle('shown', shown.includes(changes[i])));
    return shown;
  }

  function setScene(arrived) {
    const room = rooms.get(here);
    const dark = isDark(room);
    const hasPicture = Boolean(room && room.image);
    stage.classList.toggle('dark', dark);
    picture.hidden = !hasPicture;
    $('noPicture').hidden = hasPicture;
    $('around').hidden = !hasPicture;
    if (hasPicture && picture.dataset.room !== String(here)) {
      picture.src = room.image;
      picture.dataset.room = here;
      // Beside it, the same picture out of focus.
      const image = picture;
      image.decode().then(() => $('around').getContext('2d').drawImage(image, 0, 0, 48, 33)).catch(() => {});
    } else if (!hasPicture) {
      picture.dataset.room = '';
      $('noPicture').textContent = placeName();
    }
    const shown = showChanges(room);
    picture.alt = hasPicture ? `Picture of ${room.name}` : '';
    if (arrived) {
      stage.classList.remove('arriving');
      void stage.offsetWidth; // restarts the animation
      stage.classList.add('arriving');
    }
    scene = null;
    if (hasPicture && !dark) {
      const lying = lyingHere(room, shown, (description || seen.get(here) || '').toLowerCase());
      turns[turns.length - 1].lying = lying;
      const view = viewOf(room, shown, lying);
      if (view !== views.get(here)) {
        views.set(here, view);
        partsOf.clear();
        glows.clear();
      }
      const { map, added } = view, targets = new Map();
      const exits = exitsHere();
      for (const thing of things) {
        // An exit that is a thing itself, such as a window, is in that thing's menu.
        const ways = exits.filter((exit) => exit.via && exit.via === (thing.short || thing.noun))
          .map((exit) => exit.direction);
        const index = placeOf(thing, added);
        if (index) targets.set(index, { ...thing, actions: [...thing.actions, ...ways] });
      }
      for (const exit of exits) {
        if (exit.map) targets.set(exit.map, { name: exitName(exit), direction: exit.direction });
      }
      scene = { map, width: room.mapWidth, height: room.mapHeight, targets };
    }
    showLying(scene ? views.get(here).placed : []);
    if (scene) (room.poses || []).forEach(pictureOf);
    hover(0);
    drawGlow();
    showNames();
    showSpots();
  }

  // The number of a thing in an object map.
  const placeOf = (thing, added) => added.get(thing.object) || thing.map || 0;

  // ---- things with a picture of their own: they lie where the player puts them

  // sprites: {image, width, height, size: the longest side in centimetres, picture: <img>}
  const sprites = data.sprites ? data.sprites.list : [];
  const spriteOf = new Map(data.sprites ? data.sprites.objects.map(([object, i]) => [object, sprites[i]]) : []);
  // What burns or shines has two drawings: light: {when, lit, out}. One of them may be the usual one.
  const isLit = ({ light }) => (light ? holds(light.when) : null);
  const drawnNow = (sprite) => ({ ...sprite, ...(sprite.light ? sprite.light[isLit(sprite) ? 'lit' : 'out'] : null) });
  async function loadSprites() {
    await Promise.all(sprites.flatMap((sprite) => [sprite, ...Object.values(sprite.poses || {}), ...['lit', 'out'].map((one) => (sprite.light || {})[one]).filter(Boolean)]).map((sprite) => {
      sprite.picture = new Image();
      sprite.picture.src = sprite.image;
      return sprite.picture.decode().catch(() => {});
    }));
  }

  // What is here now and can be seen, although the text may call it something else: "Someone carrying a large bag is
  // leaning against the wall." room.seen are the things that the text of a room shows (src/sight.py), when one comes there
  // first. Somebody who comes later must be named: games also have beings that one can only smell or talk about.
  let noticed = new Set();
  function lookForBeings() {
    noticed = new Set((rooms.has(here) ? rooms.get(here).seen || [] : []).filter((object) => engine.isInRoom(object, here) && !engine.isCarried(object)));
    const text = `${seen.get(here) || ''}\n${description.toLowerCase()}`;
    for (const [object, { being }] of spriteOf) {
      const thing = being && engine.parent(object) === here && !noticed.has(object) && thingOf.get(object);
      if (thing && spokenOf(asCalled(thing), text) && !refusals.refused(`examine ${thing.noun}`, steadily(`examine ${thing.noun}`))) noticed.add(object);
    }
  }

  // What is in this room but not in its picture, because it came here later or the painter
  // forgot it: [object, what it is in, or 0 for the floor]. text: what LOOK says now, which does
  // not speak of what is hidden or in a closed box, or what was said here so far.
  function lyingHere(room, shown, text = '') {
    if (!room || !room.image || !room.ground) return [];
    const gone = new Set(shown.flatMap((change) => change.gone)), shows = new Set(shown.flatMap((change) => change.shows));
    const found = [];
    for (const object of spriteOf.keys()) {
      const holder = engine.parent(object);
      const inside = holder !== room.id, { being } = spriteOf.get(object);
      if (inside && (being || !engine.contains(room.id, object) || !room.things.some((thing) => thing.map && thing.object === holder && !gone.has(holder)))) continue;
      // Somebody may be two objects for the game, one after the other, but is painted only once.
      const same = (other) => other === object || (being && spriteOf.get(other) === spriteOf.get(object));
      if (!gone.has(object) && (shows.has(object) || room.things.some((thing) => thing.map && same(thing.object)))) continue;
      // What the player stands on is not always mentioned.
      if (thingOf.has(object) && (noticed.has(object) || object === engine.parent(engine.player) || spokenOf(asCalled(thingOf.get(object)), text))) found.push([object, inside ? holder : 0, isLit(spriteOf.get(object))]);
    }
    return found;
  }

  // Of a brass and a broken lantern, "lantern" may be either: then the text must say which.
  const lastWord = (thing) => thing.name.toLowerCase().split(/\s+/).pop();
  const alike = new Map(); // last word -> names
  for (const thing of thingOf.values()) alike.set(lastWord(thing), (alike.get(lastWord(thing)) || new Set()).add(thing.name.toLowerCase()));
  const spokenOf = (thing, text) => ((alike.get(lastWord(thing)) || new Set()).size > 1 ? text.replace(/\s+/g, ' ').includes(thing.name.toLowerCase())
    : nounSeen(thing.noun, text) || nounSeen(thing.name, text));

  // The object map of a room with all that lies there, and where that is.
  const viewsMade = new Map();
  function viewOf(room, shown, lying) {
    const key = JSON.stringify([room.id, shown.map((change) => room.changes.indexOf(change)), lying]);
    if (!viewsMade.has(key)) {
      if (viewsMade.size > 60) viewsMade.clear();
      const { map, added } = changedMap(room, shown), placed = arrange(room, lying, map, added);
      let number = Math.max(0, ...added.values(), ...[...room.things, ...room.exits].map((one) => one.map));
      for (const one of placed) {
        if (number >= 254) break;
        added.set(one.object, ++number);
        stamp(map, room, one, number);
      }
      viewsMade.set(key, { shown, map, added, placed });
    }
    return viewsMade.get(key);
  }

  // Where each of them lies: {object, sprite, left, top, width, height} in pixels of the picture.
  // Things on the floor are as large as the perspective makes them there: at the height of the
  // painter's eyes is the horizon, so a metre at a place is the way up to it / 1.5 m.
  const keptSpots = new Map(); // it stays where it is while others come and go
  function arrange(room, lying, map, added) {
    const { spots, horizon } = room.ground, placed = [], { mapWidth: across, mapHeight: down } = room;
    const cell = data.width / across, things = new Set(room.things.map((thing) => thing.map).filter(Boolean));
    for (const number of added.values()) things.add(number);
    const boxAt = ({ sprite, x, y }, limit = Infinity) => {
      // Small things are drawn larger than they are, or nobody would find them.
      const metres = sprite.being ? sprite.size / 100 : .45 * (sprite.size / 30) ** .7;
      const scale = Math.max(40, (y - horizon / 1000) * data.height / 1.5);
      const side = Math.min(limit, sprite.being ? data.height * .7 : data.width * .3, Math.max(46, metres * scale));
      const part = side / Math.max(sprite.width, sprite.height);
      const width = sprite.width * part, height = sprite.height * part;
      // A window of another shape may cut off a little of the picture (see #view in page.css).
      const [aside, above] = [data.width * .055, data.height * .055];
      return { left: Math.max(aside, Math.min(data.width - width - aside, x * data.width - width / 2)),
        top: Math.max(above, Math.min(data.height - height - above, y * data.height - height * (sprite.being ? 1 : .8))), width, height };
    };
    // How bad a place is: on another thing, or in front of one.
    const cost = (box, holder) => {
      let hidden = 0, all = 0;
      for (let j = Math.floor(box.top / cell); j < (box.top + box.height) / cell; j += 2) {
        for (let i = Math.floor(box.left / cell); i < (box.left + box.width) / cell; i += 2) {
          const number = map[Math.min(down - 1, Math.max(0, j)) * across + Math.min(across - 1, Math.max(0, i))];
          all++;
          if (things.has(number) && number !== holder) hidden++;
        }
      }
      const shared = placed.reduce((sum, one) => {
        const wide = Math.min(box.left + box.width, one.left + one.width) - Math.max(box.left, one.left);
        const high = Math.min(box.top + box.height, one.top + one.height) - Math.max(box.top, one.top);
        return sum + (wide > 0 && high > 0 ? (wide * high) / Math.min(box.width * box.height, one.width * one.height) : 0);
      }, 0);
      return 2 * (hidden / Math.max(1, all)) + 3 * shared;
    };
    for (const [object, holder] of lying) {
      const sprite = drawnNow(spriteOf.get(object)), key = `${room.id}:${object}:${holder}`;
      const thing = holder && room.things.find((one) => one.object === holder);
      let places = spots.map(([x, y]) => ({ x: x / 1000, y: y / 1000 })), limit = Infinity;
      if (sprite.being) places = places.filter(({ y }) => y < .8).concat(places.filter(({ y }) => y >= .8));
      if (thing) { // in a case or on a table: three rows on it
        const box = regionBox(map, across, down, thing.map);
        if (!box) continue;
        limit = Math.max(34, Math.min(box.width * .5, box.height * .6) * cell);
        places = [.45, .66, .87].flatMap((v) => [.5, .32, .68, .16, .84, .06, .94].map((u) => (
          { x: (box.left + u * box.width) / across, y: (box.top + v * box.height) / down })));
      }
      if (!places.length) continue;
      const start = thing ? 0 : (object * 7) % Math.min(places.length, 9);
      const order = places.map((_, i) => (i + start) % places.length);
      const rated = order.map((i, rank) => ({ i, box: boxAt({ sprite, ...places[i] }, limit), rank }));
      const kept = rated.find(({ i }) => keptSpots.get(key) === i);
      let best = kept && cost(kept.box, thing && thing.map) < .5 ? kept : null, least = Infinity;
      for (const one of best ? [] : rated) {
        const bad = cost(one.box, thing && thing.map) + one.rank * .012;
        if (bad < least) { least = bad; best = one; }
      }
      keptSpots.set(key, best.i);
      placed.push({ object, sprite, ...best.box });
    }
    return placed.sort((a, b) => a.top + a.height - b.top - b.height); // the nearest one in front
  }
  function regionBox(map, across, down, number) {
    let left = across, right = -1, top = down, bottom = -1;
    map.forEach((value, i) => {
      if (value !== number) return;
      const x = i % across, y = (i - x) / across;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    });
    return right < 0 ? null : { left, top, width: right - left + 1, height: bottom - top + 1 };
  }

  // Marks the pixels of a sprite in an object map, and a few around it.
  function stamp(map, room, { sprite, left, top, width, height }, number) {
    const cell = data.width / room.mapWidth, across = Math.max(1, Math.round(width / cell)), down = Math.max(1, Math.round(height / cell));
    let solid = () => true;
    try {
      const canvas = document.createElement('canvas');
      Object.assign(canvas, { width: across, height: down });
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(sprite.picture, 0, 0, across, down);
      const { data: pixels } = context.getImageData(0, 0, across, down);
      solid = (x, y) => x >= 0 && y >= 0 && x < across && y < down && pixels[4 * (y * across + x) + 3] > 110;
    } catch { /* then all of its box */ }
    const x0 = Math.round(left / cell), y0 = Math.round(top / cell);
    for (let y = -1; y <= down; y++) {
      for (let x = -1; x <= across; x++) {
        const near = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([i, j]) => solid(x + i, y + j));
        if (near && x + x0 >= 0 && y + y0 >= 0 && x + x0 < room.mapWidth && y + y0 < room.mapHeight) {
          map[(y + y0) * room.mapWidth + x + x0] = number;
        }
      }
    }
  }

  // A sprite in the light of the place where it lies.
  function litSprite(room, { sprite, left, top, width, height }) {
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
    Object.assign(canvas, { width: sprite.width, height: sprite.height });
    if (!sprite.picture.naturalWidth) return canvas;
    const [across, down] = data.sprites.light, { light } = room.ground;
    const at = (value, all, count) => Math.max(0, Math.min(count - 1, Math.floor((value / all) * count)));
    const first = 3 * (at(top + height, data.height, down) * across + at(left + width / 2, data.width, across));
    const part = light.slice(first, first + 3).map((value) => Math.round(255 * Math.min(1, Math.max(.3, .25 + .75 * (value / 165)))));
    context.drawImage(sprite.picture, 0, 0, sprite.width, sprite.height);
    context.globalCompositeOperation = 'multiply';
    context.fillStyle = `rgb(${part})`;
    context.fillRect(0, 0, sprite.width, sprite.height);
    context.globalCompositeOperation = 'destination-in';
    context.drawImage(sprite.picture, 0, 0, sprite.width, sprite.height);
    return canvas;
  }

  function showLying(placed) {
    const layer = $('lying'), room = rooms.get(here), before = new Map([...layer.children].map((one) => [one.dataset.key, one]));
    layer.replaceChildren(...placed.map((one) => {
      const key = [here, one.object, one.left, one.top, isLit(spriteOf.get(one.object))].join();
      if (before.has(key)) return before.get(key);
      const canvas = litSprite(room, one);
      Object.assign(canvas.dataset, { key, object: one.object });
      canvas.style.cssText = `left:${(one.left / data.width) * 100}%;top:${(one.top / data.height) * 100}%;` +
        `width:${(one.width / data.width) * 100}%;height:${(one.height / data.height) * 100}%`;
      return canvas;
    }));
  }

  // ---- sounds. They are computed here, so there are no files to load.

  const Sound = window.AudioContext || window.webkitAudioContext;
  let audio = null, hiss = null;
  // One for everything, also for the voice of a television (src/lg/app/voice.js): with a second one open, even a silent
  // one, a move took 1.2 to 3.3 seconds there while the voice was made, instead of half a second.
  function openAudio() { audio = window.AUDIO = window.AUDIO || new Sound(); }
  const LOUD = { effects: 2, music: 1.3 }; // as loud as it gets without a crack: the loudest effect just fits
  const soft = (at, length, loud) => { // begins and ends without a click
    const level = audio.createGain();
    level.gain.setValueAtTime(.0001, at);
    level.gain.exponentialRampToValueAtTime(loud * LOUD.effects, at + .008);
    level.gain.exponentialRampToValueAtTime(.0001, at + length);
    level.connect(audio.destination);
    return level;
  };
  const tone = (at, from, to, length, loud, type = 'sine') => {
    const source = audio.createOscillator();
    source.type = type;
    source.frequency.setValueAtTime(from, at);
    source.frequency.exponentialRampToValueAtTime(to, at + length);
    source.connect(soft(at, length, loud));
    source.start(at);
    source.stop(at + length);
  };
  const noise = (at, length, loud, type, frequency) => {
    if (!hiss) {
      hiss = audio.createBuffer(1, audio.sampleRate * 1.5, audio.sampleRate);
      const samples = hiss.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const source = audio.createBufferSource(), filter = audio.createBiquadFilter();
    source.buffer = hiss;
    Object.assign(filter, { type });
    filter.frequency.value = frequency;
    source.connect(filter);
    filter.connect(soft(at, length, loud));
    source.start(at, Math.random() * .3);
    source.stop(at + length);
  };
  // "Ha": breath, and then a voice, which is a buzz through the resonances of an open mouth.
  const ha = (at, pitch, loud) => {
    noise(at, .06, loud * .5, 'bandpass', 1500);
    for (const [resonance, share] of [[780, 1], [1200, .6], [2600, .2]]) {
      const source = audio.createOscillator(), filter = audio.createBiquadFilter();
      source.type = 'sawtooth';
      source.frequency.setValueAtTime(pitch, at);
      source.frequency.exponentialRampToValueAtTime(pitch * .8, at + .14);
      filter.type = 'bandpass';
      filter.frequency.value = resonance;
      filter.Q.value = 7;
      source.connect(filter);
      filter.connect(soft(at + .025, .115, loud * share));
      source.start(at);
      source.stop(at + .15);
    }
  };
  // Those of what is acted out are as long as it takes: see LASTS.
  const SOUNDS = {
    take: (at) => { tone(at, 420, 640, .1, .16, 'triangle'); tone(at + .08, 640, 980, .18, .16, 'triangle'); },
    drop: (at) => { tone(at, 300, 100, .17, .26); noise(at + .05, .09, .2, 'lowpass', 700); },
    go: (at) => [0, .2, .4].forEach((after, i) => { noise(at + after, .1, .42 - i * .1, 'lowpass', i % 2 ? 560 : 430); tone(at + after, 120, 60, .1, .2 - i * .05); }),
    change: (at) => [0, .11].forEach((after) => { noise(at + after, .05, .28, 'bandpass', 900); tone(at + after, 240, 160, .09, .16, 'triangle'); }),
    sparkle: (at) => [1568, 2093, 1760, 2349, 2637, 3136].forEach((note, i) => tone(at + i * .085, note, note, .5, .07)),
    score: (at) => [523, 659, 784].forEach((note, i) => tone(at + i * .12, note, note, i === 2 ? .5 : .2, .13, 'triangle')),
    strike: (at) => { noise(at + .42, .14, .36, 'lowpass', 1300); tone(at + .42, 160, 45, .24, .3); },
    quake: (at) => { noise(at, 1.1, 1, 'lowpass', 120); tone(at, 58, 34, 1.1, .4); },
    shake: (at) => [0, .1, .2, .3, .4, .5, .6].forEach((after) => noise(at + after, .06, .8, 'bandpass', 480)),
    clap: (at) => [.1, .48, .86].forEach((after) => noise(at + after, .07, .9, 'bandpass', 1500)),
    laugh: (at, voice) => [0, .15, .3, .45, .6].forEach((after, i) => ha(at + after, (235 - i * 16) * voice, .42 - i * .05)),
    growl: (at, voice) => { noise(at, .8, .8, 'lowpass', 420 * voice); [0, .07, .14, .21, .28, .35, .42, .49, .56, .63].forEach((after, i) => tone(at + after, (92 - i * 3) * voice, 60 * voice, .085, .42, 'sawtooth')); },
    hop: (at) => { tone(at + .06, 200, 480, .17, .16); tone(at + .42, 200, 420, .15, .12); },
    fall: (at) => { tone(at, 520, 130, .5, .12); noise(at + .5, .12, .45, 'lowpass', 500); },
    // Somebody comes in, suddenly; and somebody the player has never seen. In the key of the music: eerie or cheerful like it.
    appear: (at) => { noise(at, .3, .1, 'bandpass', 700); chord(4).forEach((note, i) => tone(at + .2 + i * .055, note, note, i === 3 ? .9 : .25, .15, 'triangle')); },
    meet: (at) => chord(3).forEach((note, i) => tone(at + i * .2, note, note, i === 2 ? 1.1 : .45, .1, 'triangle')),
  };
  const chord = (many) => { // the notes of the music, as frequencies
    const [first, ...others] = Music.chordOf(data.genre, feel);
    return [first, ...others, first + 12].slice(0, many).map((note) => 440 * Math.pow(2, (note + 12 - 69) / 12));
  };
  const PITCH = { deep: .75, high: 1.6 }; // of somebody's voice
  function play(name, wait = 0, voice = '') {
    if (!state.sounds || !Sound || !SOUNDS[name]) return;
    openAudio();
    const asked = performance.now(), begin = () => {
      const late = performance.now() - asked;
      if (late > 400 + wait) return; // the browser waits for the first click: not everything at once then
      document.body.dataset.sound = name;
      SOUNDS[name](audio.currentTime + .01 + Math.max(0, wait - late) / 1000, PITCH[voice] || 1);
    };
    if (audio.state === 'running') begin(); else audio.resume().then(begin, () => {});
  }
  // What a command has done, as far as it can be heard.
  const points = (turn) => Number((score(turn.grid).match(/-?\d+/) || [0])[0]);
  const heard = () => ({ room: here, carried: new Set(everyObject.filter((object) => engine.isCarried(object))), people: new Set([...noticed].map((object) => spriteOf.get(object)).filter((sprite) => sprite && sprite.being)),
    changes: rooms.has(here) ? changesOf(rooms.get(here)).map((change) => rooms.get(here).changes.indexOf(change)).join() : '', points: points(turns[turns.length - 1]) });
  const met = new Set(); // who was seen before; somebody may be two objects, but has one drawing
  function sound(before, wait) {
    const now = heard(), moved = now.room !== before.room, taken = [...now.carried].some((object) => !before.carried.has(object)), left = [...before.carried].some((object) => !now.carried.has(object));
    if (moved) play('go');
    if (taken || left) play(taken ? 'take' : 'drop', moved ? 600 : Math.max(0, wait - 60));
    else if (!moved && now.changes !== before.changes) play('change');
    if (now.points > before.points) play('score', wait + 150);
    for (const one of before.people) met.add(one);
    const others = [...now.people].filter((one) => !before.people.has(one));
    if (!moved && others.length) play('appear', wait);
    else if (others.some((one) => !met.has(one))) play('meet', 700);
    for (const one of others) met.add(one);
  }

  // ---- music, which web/music.js composes: this tells it how the story stands

  const LOST = /\b(died?|dead|death|kill(s|ed)?|murdered|perish(ed)?|failed|defeat(ed)?|game over|lost)\b/i;
  let music = null, feared = 0;
  // The music follows what the area feels like, so that it does not change with every room. A room that is in no
  // area has a feeling of its own, which counts from the third move there. Those who stay hear one more instrument.
  const areaOf = new Map((data.areas || []).flatMap((area) => area.rooms.map((id) => [id, area])));
  const LONG = 4, SETTLED = 2;
  let feltAt = null, stayed = 0, feel = '';
  function feeling() {
    const now = areaOf.get(here) || rooms.get(here);
    if (now !== feltAt) { feltAt = now; stayed = 0; }
    if (now && now.feel && (!feel || areaOf.has(here) || stayed >= SETTLED)) feel = now.feel;
    return feel || 'plain';
  }
  function moodNow() {
    if (!state.sounds || !state.music || document.hidden) return '';
    const text = turns.length ? plainText(turns[turns.length - 1].output) : '', stars = text.match(/\*\*\*\*?\s*([^*]+?)\s*\*\*\*/);
    if (stars && /\byou (have died|are dead)\b/i.test(stars[1])) return 'lost'; // some games go on after that
    if (atTheEnd()) { // "*** You have won ***", or the player has just left
      if (LOST.test(stars ? stars[1] : text.slice(-400))) return 'lost';
      return stars || /\b(you(['’]ve| have)? w[io]n|congratulations|the end)\b/i.test(text) ? 'won' : '';
    }
    if (isDark(rooms.get(here))) return 'dark';
    return feared >= turns.length ? 'danger' : 'story';
  }
  function followStory() {
    const mood = moodNow(), felt = feeling();
    document.body.dataset.mood = mood;
    document.body.dataset.feel = felt;
    if (!Sound || (!music && !mood)) return;
    openAudio();
    if (audio.state !== 'running') { // until the first click
      if (audio.state === 'suspended') audio.resume().then(() => { if (audio.state === 'running') followStory(); }, () => {});
      return;
    }
    if (!music) music = Music.start(audio, data.genre, { loud: LOUD.music });
    const reading = !$('box').hidden;
    // A television first shows what has happened: another music begins when the box is closed. The last one stays open.
    if (!tv || !reading || !mood || atTheEnd()) { music.mood(mood, felt); music.deep(stayed >= LONG); }
    music.loud(reading && state.voice && !state.text ? .55 : 1);
  }
  function fear(moved, acted) {
    stayed++;
    if (moved) feared = 0;
    if (acted.some((one) => one.threat)) feared = turns.length + 2; // for a few moves
  }
  for (const kind of ['click', 'keyup']) addEventListener(kind, () => { if (!music) followStory(); });
  document.addEventListener('visibilitychange', followStory);
  document.addEventListener('music', () => {
    state.music = !state.music;
    followStory();
    save();
  });

  // ---- what is new sparkles: a way that is open now, or a thing that came to light

  const offered = new Map(); // room: what could be clicked there when the last command was given
  let had = new Set(), fresh = new Set(); // what the player carried then; what is new and has not sparkled yet
  const offers = () => (!scene || engine.waiting !== 'line' ? null : new Set([...exitsHere().map((exit) => `way ${exit.direction}`),
    ...[...scene.targets.values()].filter((target) => target.object).map((target) => `thing ${target.object}`)]));
  function remind() {
    const now = offers();
    fresh = new Set();
    had = new Set(bag.map((thing) => `thing ${thing.object}`));
    if (now && document.body.dataset.ways === 'found') offered.set(here, now); // else some ways are not known yet
  }
  function lookForNews() {
    const before = offered.get(here), now = offers(); // in a new place everything is new
    fresh = new Set(before && now ? [...now].filter((one) => !before.has(one) && !had.has(one)) : []);
    glitter();
  }
  // Only when nothing is in front of it: see closeBox().
  function glitter() {
    if (!fresh.size || still.matches || !scene || state.text || !$('box').hidden) return;
    const view = $('view').getBoundingClientRect(), { map, width, height, targets } = scene;
    if ([...fresh].some((one) => !(spriteOf.get(Number(one.split(' ')[1])) || {}).being)) play('sparkle'); // who comes in was heard already
    for (const one of fresh) {
      offered.get(here).add(one); // once is enough
      const [kind, name] = one.split(' '), places = [];
      const arrow = kind === 'way' && [...$('arrows').children].find((other) => other.dataset.way === name);
      const lies = kind === 'thing' && [...$('lying').children].find((other) => other.dataset.object === name);
      if (arrow || lies) {
        const box = (arrow || lies).getBoundingClientRect(), wide = arrow ? 1.7 : 1;
        for (let i = 0; i < 18; i++) {
          places.push([(box.left + box.width * (.5 + (Math.random() - .5) * wide) - view.left) / view.width,
            (box.top + box.height * (.5 + (Math.random() - .5) * wide) - view.top) / view.height]);
        }
        if (arrow) {
          arrow.animate([1, 2.1, .9, 1.7, .95, 1.35, 1].map((large) => ({ transform: `translate(-50%, -50%) scale(${large})` })), { duration: 2200, easing: 'ease-in-out' });
        }
      } else if (kind === 'thing') { // where it is in the picture
        const index = ([...targets].find(([, target]) => String(target.object) === name) || [])[0], extent = extentsOf(map, width).get(index);
        for (let i = 0; extent && i < 200 && places.length < 18; i++) {
          const x = extent.left + Math.floor(Math.random() * (extent.right + 1 - extent.left)), y = extent.top + Math.floor(Math.random() * (extent.bottom + 1 - extent.top));
          if (map[y * width + x] === index) places.push([x / width, y / height]);
        }
      }
      places.forEach(([x, y], i) => sparkle(x, y, view.width * (.04 + .04 * Math.random()), i * 90));
    }
    fresh = new Set();
  }
  function sparkle(x, y, size, delay) {
    const star = document.createElement('div');
    star.className = 'spark';
    star.style.cssText = `left:${x * 100}%;top:${y * 100}%;width:${size}px;height:${size}px;margin:${-size / 2}px 0 0 ${-size / 2}px`;
    star.innerHTML = '<svg viewBox="-11 -11 22 22" aria-hidden="true"><path d="M0-10Q1.4-1.4 10 0 1.4 1.4 0 10-1.4 1.4-10 0-1.4-1.4 0-10z"/></svg>';
    $('sparks').append(star);
    const shining = star.animate([{ opacity: 0, transform: 'scale(0) rotate(0deg)' }, { opacity: 1, transform: 'scale(1.15) rotate(50deg)', offset: .4 },
      { opacity: 0, transform: 'scale(0) rotate(110deg)' }], { duration: 1150, delay, fill: 'both', easing: 'ease-out' });
    shining.onfinish = shining.oncancel = () => star.remove();
  }

  // ---- things that move: from the picture to the inventory, back, or to somebody

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  // Where everything can be seen now, on the screen: object -> {box, kind, element}.
  function whereabouts() {
    if (still.matches || state.text || !spriteOf.size) return null;
    const places = new Map(), frame = $('view').getBoundingClientRect();
    const sack = $('pouch').hidden && $('sack').getBoundingClientRect();
    if (scene) {
      const { map, width, height } = scene, boxes = extentsOf(map, width);
      for (const [index, target] of scene.targets) {
        const box = target.object && boxes.get(index);
        if (!box) continue;
        const { left, top, right, bottom } = box;
        places.set(target.object, { kind: 'picture', box: new DOMRect(frame.left + (left / width) * frame.width,
          frame.top + (top / height) * frame.height, ((right - left + 1) / width) * frame.width, ((bottom - top + 1) / height) * frame.height) });
      }
    }
    for (const element of $('lying').children) {
      places.set(Number(element.dataset.object), { kind: 'lying', element, box: element.getBoundingClientRect() });
    }
    for (const element of $('bag').querySelectorAll('[data-object]')) {
      places.set(Number(element.dataset.object), { kind: 'bag', element: sack ? $('sack') : element, box: sack || element.getBoundingClientRect() });
    }
    return { room: here, places, shown: changesOf(rooms.get(here)), parents: new Map([...spriteOf.keys()].map((object) => [object, engine.parent(object)])) };
  }

  function moveThings(before) {
    const after = before && whereabouts();
    if (!after) return 0;
    const moved = [...spriteOf.keys()].filter((object) => before.parents.get(object) !== after.parents.get(object));
    let count = 0, wait = 0;
    for (const object of moved) {
      let from = before.places.get(object), to = after.places.get(object);
      if (before.room !== after.room && [from, to].some((one) => one && one.kind !== 'bag')) continue;
      // What was in the mailbox comes out of it; what is put into the sack goes there.
      if (!from && to) from = around(before, object);
      if (!to && from) to = around(after, object);
      if (count > 11 || !(from || to) || (from && to && from.kind === 'bag' && to.kind === 'bag' && from.element.dataset.object === to.element.dataset.object)) continue;
      if (spriteOf.get(object).being && !(to && to.kind === 'bag')) wait = Math.max(wait, comeOrGo(object, from, to, before, after));
      else {
        wait = Math.max(wait, FLIGHT - 40 + count * 70);
        fly(object, from, to, before, after, count++ * 70);
      }
    }
    return wait; // milliseconds until most of it is over
  }
  // The place of the nearest thing around an object.
  function around({ places, parents }, object) {
    for (let i = 0, at = parents.get(object); at && i < 9; i++, at = parents.has(at) ? parents.get(at) : engine.parent(at)) {
      if (places.has(at)) return { ...places.get(at), kind: 'holder' };
    }
    return null;
  }

  const FLIGHT = 520;
  function fly(object, from, to, before, after, delay) { // from, to: see whereabouts(), or null
    const sprite = drawnNow(spriteOf.get(object)), center = ({ box }) => [box.left + box.width / 2, box.top + box.height / 2];
    const goal = to && to.element && to.kind !== 'holder' ? to.element : null;
    if (!from) { // it comes from nowhere
      if (goal) goal.animate([{ opacity: 0, transform: 'scale(.4)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'ease-out' });
      return;
    }
    const cut = from.kind === 'picture' ? lifted(object, before, after) : null;
    // The size on the screen: of the sprite at both ends, and of what is cut out of the picture.
    const fit = ({ box, kind }) => (kind === 'holder' ? .5 : 1) * Math.min(box.width / sprite.width, box.height / sprite.height);
    const start = cut ? [cut.box.left + cut.box.width / 2, cut.box.top + cut.box.height / 2] : center(from);
    const end = to ? center(to) : [start[0], start[1] - 26], small = fit(from), large = to ? fit(to) : small * .9;
    const wide = document.createElement('div'), high = document.createElement('div');
    wide.className = 'flying';
    wide.append(high);
    const timing = { duration: to ? FLIGHT : 380, delay, fill: 'both' };
    const layer = (source, width, height, scales, opacity) => {
      source.style.cssText = `width:${width}px;height:${height}px;margin:${-height / 2}px 0 0 ${-width / 2}px`;
      source.className = '';
      high.append(source);
      source.animate([{ transform: `scale(${scales[0]})` }, { transform: `scale(${scales[1]})` }], { ...timing, easing: 'ease-in-out' });
      source.animate(opacity, timing);
    };
    const flying = document.createElement('canvas');
    Object.assign(flying, { width: sprite.width, height: sprite.height });
    flying.getContext('2d').drawImage(from.kind === 'lying' ? from.element : sprite.picture, 0, 0, sprite.width, sprite.height);
    const last = to && to.kind !== 'holder' ? 1 : 0;
    if (cut) {
      const shrink = (large * Math.max(sprite.width, sprite.height)) / Math.max(cut.box.width, cut.box.height);
      layer(cut.canvas, cut.box.width, cut.box.height, [1, shrink], [{ opacity: 1 }, { opacity: 1, offset: .35 }, { opacity: 0, offset: .8 }, { opacity: 0 }]);
      layer(flying, sprite.width, sprite.height, [large / shrink, large], [{ opacity: 0 }, { opacity: 0, offset: .3 }, { opacity: 1, offset: .7 }, { opacity: last }]);
    } else {
      layer(flying, sprite.width, sprite.height, [small, large], [{ opacity: from.kind === 'holder' ? 0 : 1 }, { opacity: 1, offset: .3 }, { opacity: 1, offset: .75 }, { opacity: last }]);
    }
    wide.animate([{ transform: `translateX(${start[0]}px)` }, { transform: `translateX(${end[0]}px)` }], { ...timing, easing: 'cubic-bezier(.45, 0, .55, 1)' });
    // Up a little first, so that it goes in a curve.
    const top = Math.min(start[1], end[1]) - 34;
    high.animate(to ? [{ transform: `translateY(${start[1]}px)`, easing: 'ease-out' }, { transform: `translateY(${start[1] + (top - start[1]) * .8}px)`, offset: .35, easing: 'ease-in' },
      { transform: `translateY(${end[1]}px)` }] : [{ transform: `translateY(${start[1]}px)` }, { transform: `translateY(${end[1]}px)` }], timing);
    document.body.append(wide);
    if (goal) goal.classList.add('coming');
    const landed = () => {
      wide.remove();
      if (!goal) return;
      goal.classList.remove('coming');
      if (to.kind === 'bag') goal.animate([{ transform: 'scale(1.16)' }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
    };
    setTimeout(landed, timing.duration + delay);
  }

  // People and animals do not fly. Who comes from the next room or goes there moves to that side.
  // Others appear and grow, and who dies or vanishes shrinks and fades.
  function comeOrGo(object, from, to, before, after) {
    const side = (place) => {
      const exit = exitsHere().find((one) => one.to && one.to === place), [across, down] = exit ? STEPS[sideOf(exit.direction)] || [0, 0] : [0, 0];
      return exit ? `translate(${across * 160}px, ${down * 120}px)` : '';
    };
    if (to && to.element && to.kind === 'lying' && !(from && from.kind === 'lying')) {
      const way = side(before.parents.get(object));
      to.element.animate([{ opacity: 0, transform: way || 'scale(.5)' }, { opacity: 1, transform: 'none' }], { duration: 650, easing: 'ease-out' });
      return 550;
    }
    if (!from || from.kind === 'holder' || (to && to.kind !== 'holder')) return 0;
    const cut = from.kind === 'picture' ? lifted(object, before, after) : { canvas: from.element, box: from.box };
    if (!cut) return 0;
    const way = side(after.parents.get(object)), { canvas, box } = cut;
    canvas.className = 'flying parting';
    canvas.style.cssText = `left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px`;
    document.body.append(canvas);
    // Who is somewhere else now only leaves. Who is nowhere any more is dead, or has vanished.
    const flash = after.parents.get(object) ? [] : [{ opacity: 1, filter: 'brightness(1.5)', offset: .15 }];
    const gone = canvas.animate(way ? [{ opacity: 1 }, { opacity: 0, transform: way }]
      : [{ opacity: 1, filter: 'brightness(1)' }, ...flash, { opacity: 0, filter: 'brightness(1)', transform: 'scale(.55)' }],
    { duration: 850, easing: 'ease-in', fill: 'forwards' });
    gone.onfinish = () => canvas.remove();
    setTimeout(() => canvas.remove(), 1000);
    return 800;
  }

  // ---- walking: the old picture leaves on one side while the new one comes from the other

  // To the right, downwards, and into the picture: north is ahead.
  const STEPS = { north: [0, 0, 1], northeast: [.4, 0, .7], east: [1, 0, 0], southeast: [.4, 0, -.7], south: [0, 0, -1], southwest: [-.4, 0, -.7],
    west: [-1, 0, 0], northwest: [-.4, 0, .7], up: [0, -1, 0], down: [0, 1, 0], in: [0, 0, 1], out: [0, 0, -1] };
  let walking = null; // ends the walk that is still going on
  // The picture as it is, before the next one is shown, and which way the player goes.
  function leave(command, exits) {
    if (walking) walking();
    if (still.matches || state.text || picture.hidden || !picture.complete || !picture.naturalWidth) return null;
    const word = command.trim().toLowerCase(), said = SHORT[word] || word.replace(/^(go|walk|run) /, '');
    const exit = exits.find((one) => one.direction === said) || exits.find((one) => one.to === here);
    const step = STEPS[STEPS[sideOf(said)] ? sideOf(said) : exit && sideOf(exit.direction)];
    if (!step) return null; // carried off by something else: it fades
    const old = document.createElement('canvas'), context = old.getContext('2d');
    Object.assign(old, { width: data.width, height: data.height, className: stage.classList.contains('dark') ? 'leaving dark' : 'leaving' });
    context.drawImage(picture, 0, 0, data.width, data.height);
    const room = rooms.get(Number(picture.dataset.room));
    [...$('changes').children].forEach((image, i) => {
      if (!image.classList.contains('shown') || !image.complete || !room.changes[i]) return;
      const [left, top, right, bottom] = room.changes[i].box;
      context.drawImage(image, left, top, right - left, bottom - top);
    });
    for (const one of $('lying').children) {
      const [left, top, width, height] = ['left', 'top', 'width', 'height'].map((side) => parseFloat(one.style[side]) / 100);
      context.drawImage(one, left * data.width, top * data.height, width * data.width, height * data.height);
    }
    // Through the door, not through the wall next to it.
    const doorOf = (one) => one.map || (things.find((thing) => thing.map && one.via && one.via === (thing.short || thing.noun)) || {}).map;
    const door = [exit, ...exits.filter((one) => one.to === here)].map((one) => one && doorOf(one)).find(Boolean);
    const middle = scene && door ? middleOf(door) : -1;
    if (middle >= 0) {
      old.style.transformOrigin = `${((middle % scene.width) / scene.width) * 100}% ${(middle / scene.width / scene.height) * 100}%`;
    }
    // Going back is the same the other way round: the new picture is in front.
    if (step[2] < 0) old.style.zIndex = -1;
    $('view').append(old);
    return { old, step };
  }
  function walk({ old, step: [across, down, ahead] }) {
    const timing = { duration: ahead ? 560 : 480, easing: ahead ? 'ease-in-out' : 'cubic-bezier(.45, .05, .35, 1)' };
    // Until it is out of the window, which may be wider than the picture.
    const beyond = (side) => (1 + Math.max(1, stage[side] / $('view')[side])) / 2;
    const shift = (part) => `translate(${across * part * beyond('offsetWidth')}%, ${down * part * beyond('offsetHeight')}%)`;
    const layers = [picture, $('changes'), $('lying'), $('noPicture')], running = [];
    let over = false;
    stage.classList.remove('arriving');
    walking = () => {
      over = true;
      walking = null;
      old.remove();
      running.forEach((one) => one.cancel());
    };
    const end = walking, go = () => {
      if (over) return;
      const near = (part) => ({ transform: `${shift(part)} scale(${1 + .9 * Math.abs(ahead)})`, opacity: ahead ? 0 : 1 });
      const far = (part) => ({ transform: `${shift(part)} scale(${1 - .1 * Math.abs(ahead)})` });
      const rest = { transform: 'none', opacity: 1 }, half = ahead ? [{ opacity: .7, offset: .5 }] : [];
      running.push(old.animate(ahead < 0 ? [rest, far(-100)] : [rest, ...half, near(-100)], { ...timing, fill: 'forwards' }));
      for (const layer of layers) {
        running.push(layer.animate(ahead < 0 ? [near(100), ...half, rest] : [far(100), { transform: 'none' }], timing));
      }
      for (const layer of [$('arrows'), $('names'), $('glow')]) {
        running.push(layer.animate([{ opacity: 0 }, { opacity: 0, offset: .75 }, { opacity: 1 }], { duration: timing.duration + 120 }));
      }
      setTimeout(() => { if (!over) end(); }, timing.duration + 130);
    };
    // Not before the new picture is there.
    Promise.race([picture.hidden ? null : picture.decode().catch(() => {}), new Promise((done) => { setTimeout(done, 500); })]).then(go);
  }

  // ---- what the story says that somebody does: "The troll swings his axe" is also seen
  // Which verbs count, and how that looks and sounds, src/acts.py has found out for each character.

  const QUAKE = /\b(room|ground|earth|floor|cave|cavern|building|house|walls?|ship|whole place|everything|station)\b[^.!?]*\b(shakes?|shaking|trembles?|trembling|shudders?|quakes?|rumbles?|lurch(es)?|vibrates?)\b|\b(earthquake|explosion|explodes)\b/i;
  // [{object, kind, pose, sound, voice, threat}], and object 0 for the whole place, in the order of the text.
  function motions(text) {
    const actsOf = (object) => (spriteOf.get(object) || {}).acts || ((rooms.get(here) || { things: [] }).things.find((thing) => thing.object === object) || {}).acts || [];
    const present = (object) => engine.isInRoom(object, here) && !engine.isCarried(object);
    const beings = [...spriteOf.keys()].filter((object) => spriteOf.get(object).being && present(object));
    const names = beings.map((object) => ({ object, word: (thingOf.get(object) || { name: spriteOf.get(object).name || '' }).name.toLowerCase().split(/\s+/).pop() }));
    // An axe that sweeps past is swung by who has it.
    for (const object of everyObject) {
      const by = engine.parent(object);
      if (beings.includes(by)) names.push({ object: by, word: thingOf.get(object).name.toLowerCase().split(/\s+/).pop() });
      else if (!beings.includes(object) && actsOf(object).length && present(object)) names.push({ object, word: thingOf.get(object).name.toLowerCase().split(/\s+/).pop() });
    }
    const found = [];
    let last = beings.length === 1 ? beings[0] : 0;
    for (const sentence of text.replace(/["“][^"”]*["”]/g, ' ').replace(/\s+/g, ' ').split(/(?<=[.!?;:])\s/)) {
      if (QUAKE.test(sentence)) { found.push({ object: 0, kind: 'quake', sound: 'quake' }); continue; }
      const words = sentence.toLowerCase().match(/[a-z']+/g) || [];
      // Who does it stands before the verb, and nobody else in between: "the thief slowly approaches".
      let who = 0;
      for (const [i, word] of words.entries()) {
        const named = names.find((one) => one.word === word || `${one.word}'s` === word);
        if (named) { who = last = named.object; continue; }
        if (/^(he|she|it|they)$/.test(word)) { who = last; continue; }
        if (/^(you|your|i|we|to|not|never|if|when|would|could|can|may|cannot)$/.test(word) || /n't$/.test(word)) { who = 0; continue; }
        const act = who && i && actsOf(who).find((one) => one.verbs.includes(word));
        if (act) { found.push({ ...act, object: who }); break; }
      }
    }
    return found.filter((one, i) => found.findIndex((other) => other.object === one.object && other.kind === one.kind && other.pose === one.pose) === i).slice(0, 3);
  }

  const trembling = (far) => [0, -1, 1, -1, 1, -1, 1, -.8, .8, -.5, .5, 0].map((x) => ({ transform: `translateX(${x * far}%) rotate(${x * far * .35}deg)` }));
  const MOVES = {
    // The blow comes with its sound, 0.42 s after the beginning; the rest is to see who it was.
    strike: [{ transform: 'none' }, { transform: 'translateY(-2%) scale(.97)', offset: .13 }, { transform: 'translateY(6%) scale(1.2)', offset: .26 }, { transform: 'none', offset: .52 }, { transform: 'none' }],
    shake: trembling(4.5),
    hop: [{ transform: 'none' }, { transform: 'scale(1.03, .95)', offset: .12 }, { transform: 'translateY(-7%) scale(.99, 1.02)', offset: .3 }, { transform: 'none', offset: .5 },
      { transform: 'translateY(-5%)', offset: .7 }, { transform: 'none' }],
    nod: [{ transform: 'none' }, { transform: 'rotate(2deg) scale(1.01, .975)', offset: .25 }, { transform: 'none', offset: .5 }, { transform: 'rotate(2deg) scale(1.01, .975)', offset: .75 }, { transform: 'none' }],
    fall: [{ transform: 'none' }, { transform: 'rotate(-7deg)', offset: .35 }, { transform: 'rotate(5deg)', offset: .65 }, { transform: 'none' }],
  };
  Object.assign(MOVES, { shout: trembling(2.8), clap: [{ transform: 'none' }, { transform: 'none' }], talk: [0, -1.4, 0, -1.1, 0, -1.4, 0, -.8, 0].map((y) => ({ transform: `translateY(${y}%)` })),
    wave: [0, 1.6, -1.6, 1.6, -1.6, 1.6, -1.6, 0].map((turn) => ({ transform: `rotate(${turn}deg)` })), other: [{ transform: 'none' }, { transform: 'none' }] });
  const GROWS = [1, 1.05, 1, 1.05, 1].map((size) => ({ transform: `scale(${size})` }));
  const LASTS = { strike: 1400, shake: 800, shout: 1800, clap: 1200, wave: 2800, hop: 760, nod: 1900, fall: 900, quake: 1100, talk: 1800, other: 2800 };
  // When the other pose is to be seen, as shares of that time. A blow comes only once, what else people do is seen twice.
  // A movement that goes back and forth is a film of seven frames: the pose, its other end, the pose ... If there is only one
  // pose, that and the usual picture. [[from, to, which pose], ...]
  const film = (count) => [0, 1, 2, 3, 4, 5, 6].map((i) => [.03 + i * .134, .03 + (i + 1) * .134, i % 2]).filter(([, , which]) => which < count);
  const POSED = { strike: [[.09, .92]], clap: [[.06, .24], [.38, .56], [.7, .88]], hop: [[.08, .92]], fall: [[.08, .92]], shake: [[.08, .92]] }, TWICE = [[.03, .46], [.56, .97]];
  // Runs something when a picture that is in the page already, but cannot be seen, is loaded and painted: a television
  // needs so long for it that a gesture would be over.
  function whenPainted(picture, run) {
    picture.style.opacity = .01; // with 0 it would not be painted
    const soon = () => afterPaint(() => requestAnimationFrame(() => requestAnimationFrame(run)));
    if (picture.tagName !== 'IMG' || picture.complete) soon();
    else picture.onload = picture.onerror = soon;
  }
  // Plays them one after the other. Returns the milliseconds until the last one is over.
  function perform(list, wait) {
    if (still.matches) return wait;
    let time = wait;
    const own = getComputedStyle($('view')).transform; // which puts it in the middle
    const shifted = (x, y) => ({ transform: `translate(${x}px, ${y}px) ${own === 'none' ? '' : own}` });
    for (const { object, kind, pose, again, sound: heardAs, voice } of list) {
      const start = time, turn = turns.length;
      if (object && !(scene && [...scene.targets.values()].some((target) => target.object === object))) continue;
      setTimeout(() => {
        if (turns.length !== turn || walking) return;
        if (state.text) { play(heardAs, 0, voice); return; }
        if (kind === 'quake') {
          play(heardAs, 0, voice);
          $('view').animate([0, -24, 22, -20, 20, -18, 16, -12, 9, -5, 3, 0].map((x, i) => shifted(x, (i % 2 ? .45 : -.4) * Math.abs(x))), { duration: LASTS.quake });
          return;
        }
        const own = [...$('lying').children].find((one) => Number(one.dataset.object) === object), duration = LASTS[kind];
        const frames = [pose, `${pose}2`].map((name) => (own ? poseOf(own, object, name) : poseHere(object, name))).filter(Boolean);
        const begin = () => {
          if (turns.length !== turn) { frames.forEach((frame) => frame.remove()); return; }
          play(heardAs, 0, voice);
          if (kind === 'strike') { // it is felt
            $('view').animate([0, 0, -13, 10, -5, 0, 0].map((x, i) => ({ ...shifted(x, i % 2 && x ? 5 : 0), offset: [0, .32, .36, .41, .46, .52, 1][i] })), { duration });
          }
          if (frames.length) {
            const times = again ? film(frames.length) : (POSED[kind] || TWICE).map(([from, to]) => [from, to, 0]);
            const blink = (some, on) => [[0, 0], ...some.flatMap(([from, to]) => [[from, 0], [from + .02, 1], [to - .02, 1], [to, 0]]), [1, 0]]
              .map(([offset, seen]) => ({ offset, opacity: seen === on ? 1 : 0 }));
            frames.forEach((frame, i) => {
              // One frame stays until the next one is there: no gap between them.
              const mine = times.filter(([, , which]) => which === i).map(([from, to]) => [from, again && frames.length > 1 ? Math.min(to + .02, .99) : to]);
              const shown = frame.animate(blink(mine, 1), { duration, fill: 'both' });
              shown.onfinish = shown.oncancel = () => frame.remove(); // not by the clock: the animation may begin late
              if (own) frame.animate(MOVES[kind], { duration, easing: 'ease-in-out' });
            });
            if (own) own.animate(blink(again && frames.length > 1 ? [[times[0][0], times[times.length - 1][1]]] : times, 0), { duration });
            if (!own) return; // painted in its place: the rest of the picture stays still
          }
          const figure = own || standIn(object);
          if (!figure) return;
          // Without a picture of what is behind them, they are still in the picture: then they only grow, which covers that.
          const done = figure.animate(own || figure.behind ? MOVES[kind] : GROWS, { duration, easing: 'ease-in-out' });
          if (!own) done.onfinish = done.oncancel = () => figure.leave();
        };
        let waiting = frames.length;
        frames.forEach((frame) => whenPainted(frame, () => { waiting -= 1; if (!waiting) begin(); }));
        if (!frames.length) begin();
      }, start);
      time += LASTS[kind] + (tv ? 260 : 60);
    }
    if (time > wait) moving = performance.now() + time;
    return time;
  }
  // The other pose of somebody with a picture of their own, at the same place, or null.
  function poseOf(own, object, name) {
    const pose = (spriteOf.get(object).poses || {})[name];
    if (!pose || !pose.picture.naturalWidth) return null;
    const [left, top, width, height] = ['left', 'top', 'width', 'height'].map((side) => parseFloat(own.style[side]) / 100);
    const [x, y, across, down] = pose.box, place = { left: (left + x * width) * data.width, top: (top + y * height) * data.height,
      width: across * width * data.width, height: down * height * data.height };
    const canvas = litSprite(rooms.get(here), { sprite: pose, ...place });
    canvas.className = 'acting';
    put(canvas, [place.left, place.top, place.left + place.width, place.top + place.height]);
    $('lying').before(canvas);
    return canvas;
  }
  // Loaded when the player comes in, not when it is to be seen: that may take as long as the gesture.
  function pictureOf(pose) {
    if (!pose.picture) pose.picture = Object.assign(new Image(), { src: pose.image, alt: '', className: 'acting' });
    return pose.picture;
  }
  // The other pose of somebody who is painted in the picture, or null. Not if that part of the
  // picture looks different now.
  function poseHere(object, name) {
    const room = rooms.get(here), pose = (room.poses || []).find((one) => one.pose === name && one.objects.includes(object));
    if (!pose || changesOf(room).some(({ box }) => box[0] < pose.box[2] && box[2] > pose.box[0] && box[1] < pose.box[3] && box[3] > pose.box[1])) return null;
    const image = pictureOf(pose);
    put(image, pose.box);
    $('lying').before(image);
    return image;
  }
  function put(element, [left, top, right, bottom]) {
    element.style.cssText = `left:${(left / data.width) * 100}%;top:${(top / data.height) * 100}%;` +
      `width:${((right - left) / data.width) * 100}%;height:${((bottom - top) / data.height) * 100}%`;
  }

  // Somebody who is painted in the picture, cut out so that they can move. Behind them comes
  // the picture without them, where there is one. null if nothing of them can be seen.
  function standIn(object) {
    const room = rooms.get(here), index = [...scene.targets].find(([, target]) => target.object === object)[0];
    const at = (room.changes || []).findIndex((change) => change.gone.includes(object)), patch = at >= 0 && $('changes').children[at];
    const figure = document.createElement('canvas'), shown = changesOf(room);
    let box;
    if (patch && patch.complete && patch.naturalWidth) box = room.changes[at].box;
    else {
      const region = regionBox(scene.map, scene.width, scene.height, index), scale = data.width / scene.width;
      if (!region) return null; // others stand before them
      const { left, top, width, height } = region;
      box = [left - 2, top - 2, left + width + 2, top + height + 2].map((v) => v * scale);
    }
    const [left, top, right, bottom] = box, width = right - left, height = bottom - top;
    Object.assign(figure, { width, height, className: 'acting' });
    const context = figure.getContext('2d');
    if (patch) context.drawImage(patch, 0, 0, width, height);
    else {
      const { soft } = glowOf(index), mask = document.createElement('canvas'), image = new ImageData(scene.width, scene.height);
      for (let i = 0; i < soft.length; i++) image.data[4 * i + 3] = Math.min(255, 330 * soft[i]);
      Object.assign(mask, { width: scene.width, height: scene.height });
      mask.getContext('2d').putImageData(image, 0, 0);
      context.drawImage(mask, -left, -top, data.width, data.height);
    }
    context.globalCompositeOperation = 'source-in';
    const now = document.createElement('canvas');
    Object.assign(now, { width, height });
    drawNow(now.getContext('2d'), room, shown, left, top);
    context.drawImage(now, 0, 0);
    put(figure, box);
    $('lying').before(figure);
    if (patch) patch.classList.add('behind');
    figure.behind = patch;
    figure.leave = () => {
      figure.remove();
      // Who does one thing after the other still needs it: the next figure may be there before this one leaves.
      if (!patch || [...$('view').querySelectorAll('.acting')].some((one) => one.behind === patch)) return;
      patch.style.transition = 'none'; // at once, not in a slow fade
      patch.classList.remove('behind');
      void patch.offsetWidth;
      patch.style.transition = '';
    };
    return figure;
  }

  // The picture with these changes, as far as it is loaded, from a point on.
  function drawNow(context, room, shown, left, top) {
    context.drawImage(picture, -left, -top, data.width, data.height);
    for (const one of shown) {
      const image = $('changes').children[room.changes.indexOf(one)], [x, y, x2, y2] = one.box;
      if (image && image.complete) context.drawImage(image, x - left, y - top, x2 - x, y2 - y);
    }
  }

  // What was taken, exactly as it was in the picture: {canvas, box on the screen}, or null. The
  // patch that shows the place without it says where it was.
  function lifted(object, before, after) {
    const room = rooms.get(before.room), layer = $('changes');
    const change = after.shown.find((one) => one.gone.includes(object) && !before.shown.includes(one));
    const patch = change && layer.children[room.changes.indexOf(change)];
    if (!patch || !patch.complete || !patch.naturalWidth || !picture.complete) return null;
    const [left, top, right, bottom] = change.box, width = right - left, height = bottom - top;
    const canvas = document.createElement('canvas'), old = document.createElement('canvas');
    for (const one of [canvas, old]) Object.assign(one, { width, height });
    const below = old.getContext('2d'), context = canvas.getContext('2d');
    drawNow(below, room, before.shown, left, top);
    context.drawImage(patch, 0, 0, width, height);
    context.globalCompositeOperation = 'source-in';
    context.drawImage(old, 0, 0);
    patch.style.transition = 'none'; // it is under what flies away, so nobody sees it come
    setTimeout(() => { patch.style.transition = ''; }, 50);
    const frame = $('view').getBoundingClientRect(), scale = frame.width / data.width;
    return { canvas, box: new DOMRect(frame.left + left * scale, frame.top + top * scale, width * scale, height * scale) };
  }

  function placeName() {
    const room = rooms.get(here);
    if (room) return room.name;
    const bold = turns[turns.length - 1].output.map((p) => p.text).join('').split('\n')
      .map((line) => line.replace(/^[\s<>[\]-]+|[\s<>[\]-]+$/g, '')).filter(Boolean)[0] || '';
    return bold.length < 50 ? bold : '';
  }

  // The thing under a point of the screen, 0 if none.
  function targetAt(event, reach) {
    if (!scene) return 0;
    const box = $('view').getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) return 0;
    return lookUp(scene.map, scene.width, scene.height, (event.clientX - box.left) / box.width,
      (event.clientY - box.top) / box.height, reach, (index) => scene.targets.has(index));
  }

  // The separate things in a region, such as two mailboxes: a number for every pixel. Gaps
  // of a few pixels do not separate, such as those from a branch in front.
  const partsOf = new Map();
  function partAt(index, event) {
    const { map, width, height } = scene, key = `${here}:${index}`;
    if (!partsOf.has(key)) {
      const parts = new Uint8Array(map.length);
      for (let start = 0, count = 0; start < map.length; start++) {
        if (map[start] !== index || parts[start]) continue;
        const todo = [start];
        parts[start] = count = Math.min(count + 1, 255);
        while (todo.length) {
          const at = todo.pop(), x = at % width, y = (at - x) / width;
          for (let j = Math.max(0, y - 3); j <= Math.min(height - 1, y + 3); j++) {
            for (let i = Math.max(0, x - 3); i <= Math.min(width - 1, x + 3); i++) {
              const next = j * width + i;
              if (map[next] === index && !parts[next]) { parts[next] = count; todo.push(next); }
            }
          }
        }
      }
      partsOf.set(key, parts);
    }
    const parts = partsOf.get(key), box = $('view').getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * width, y = ((event.clientY - box.top) / box.height) * height;
    const exact = parts[Math.min(height - 1, Math.max(0, Math.floor(y))) * width + Math.min(width - 1, Math.max(0, Math.floor(x)))];
    if (exact) return exact;
    let best = 0, nearest = Infinity; // a finger, or an arrow, may be next to it
    for (let i = 0; i < parts.length; i++) {
      const far = parts[i] ? (i % width - x) ** 2 + (Math.floor(i / width) - y) ** 2 : Infinity;
      if (far < nearest) { nearest = far; best = parts[i]; }
    }
    return best;
  }

  function hover(index, event) {
    const label = $('label'), one = index && event && !tv ? partAt(index, event) : 0;
    if (index !== hovered || (index && one !== part)) {
      hovered = index;
      if (index) part = one;
      for (const element of surfaces) element.style.cursor = index ? 'pointer' : 'default';
      label.textContent = index ? labelOf(scene.targets.get(index)) : '';
      if (sentence) $('sentenceText').textContent = index ? label.textContent : sentenceSoFar();
      drawGlow();
    }
    // Not a second time if all names are shown.
    label.hidden = !index || !event || !$('menu').hidden || (state.highlight && !sentence);
    if (!label.hidden) place(label, event.clientX + 16, event.clientY + 20);
  }

  // Put a floating element at a point, but inside the window.
  function place(element, x, y) {
    const box = element.getBoundingClientRect();
    element.style.left = `${Math.max(6, Math.min(x, innerWidth - box.width - 6))}px`;
    element.style.top = `${Math.max(6, Math.min(y, innerHeight - box.height - 6))}px`;
  }

  // The menu of a word: below it, or beside it where there is no room for that.
  function placeBelow({ left, right, bottom }) {
    const { width, height } = $('menu').getBoundingClientRect();
    const fits = bottom + height + 10 < innerHeight;
    place($('menu'), fits ? left : right + width + 14 < innerWidth ? right + 8 : left - width - 8, bottom + 4);
  }

  // The menu of a thing in the bag: beside the bag, also when it grows; above the thing where there is no room for that.
  function placeBeside({ right, bottom }, x, y) {
    const { width, height } = $('menu').getBoundingClientRect();
    if (right + width + 14 < innerWidth) place($('menu'), right + 8, bottom - height); else place($('menu'), x, y - height);
  }

  // A region with a soft edge; the glow is strongest where that is 1/2. `middle` is the
  // point deepest inside, for its name.
  const glows = new Map(), extents = new WeakMap();
  function glowOf(index, one = 0) { // one: only this part of it
    const key = `${here}:${index}:${one}`;
    if (!glows.has(key)) {
      const { map, width, height } = scene, parts = one && partsOf.get(`${here}:${index}`);
      const soft = new Float32Array(map.length), extent = extentsOf(map, width).get(index);
      let middle = -1;
      if (extent) {
        // Only as far around it as the soft edge can reach: a television needs seconds for whole pictures.
        const REACH = 3 * 2 + 2 * 12 + 1;
        const left = Math.max(0, extent.left - REACH), across = Math.min(width, extent.right + REACH + 1) - left;
        const top = Math.max(0, extent.top - REACH), down = Math.min(height, extent.bottom + REACH + 1) - top;
        let near = new Float32Array(across * down);
        const each = (run) => {
          for (let y = 0, i = 0; y < down; y++) for (let x = 0, at = (top + y) * width + left; x < across; x++, i++, at++) run(i, at);
        };
        each((i, at) => { if (map[at] === index && (!one || parts[at] === one)) near[i] = 1; });
        for (let i = 0; i < 3; i++) near = blur(near, across, down, 2);
        const deep = blur(blur(near, across, down, 12), across, down, 12);
        let most = -1;
        each((i, at) => {
          soft[at] = near[i];
          if (map[at] === index && deep[i] > most) { most = deep[i]; middle = at; }
        });
      }
      glows.set(key, { soft, middle });
    }
    return glows.get(key);
  }
  // The point of a thing for its light: near its centre, but well inside it, and only of what
  // the window shows. The ends of rows and columns count as the thing's edge. Of several pieces, such as two
  // doors, it is the thickest.
  // Not from glowOf(), which takes a television long.
  const WHOLE = { across: 1, down: 1, left: 0, highest: 0, lowest: 1 };
  const middleOf = (index, seen = WHOLE) => (tv ? centreOf(index, seen) : glowOf(index).middle);
  const centres = new WeakMap(); // object map: {index and window: point}
  function centreOf(index, seen) {
    const { across, down, left, highest, lowest, corners = [] } = seen;
    const { map, width, height } = scene, extent = extentsOf(map, width).get(index);
    if (!extent) return -1;
    const x0 = Math.max(extent.left, Math.ceil((left / across) * width)), x1 = Math.min(extent.right + 1, Math.floor((1 - left / across) * width));
    const y0 = Math.max(extent.top, Math.ceil((highest / down) * height)), y1 = Math.min(extent.bottom + 1, Math.floor((lowest / down) * height));
    // What lies under the buttons in the corners cannot be clicked; the light keeps a little away from them.
    const under = corners.map((one) => [(one.x - 10) / across * width, (one.x + one.width + 10) / across * width,
      (one.y - 10) / down * height, (one.y + one.height + 10) / down * height].map(Math.round));
    const covered = (x, y) => under.some(([from, to, top, bottom]) => x > from && x < to && y > top && y < bottom);
    const key = [index, x0, x1, y0, y1, ...under].join();
    if (!centres.has(map)) centres.set(map, {});
    if (key in centres.get(map)) return centres.get(map)[key];
    let centre = -1;
    // Of something large not every point is looked at, unless it is too thin for that.
    for (let step = Math.max(1, Math.floor(Math.sqrt((x1 - x0) * (y1 - y0) / 900))); centre < 0 && step; step = step > 1 ? 1 : 0) {
      const w = Math.ceil((x1 - x0) / step) + 2, h = Math.ceil((y1 - y0) / step) + 2; // with an empty border
      if (w <= 2 || h <= 2) break;
      const deep = new Uint16Array(w * h);
      let sumX = 0, sumY = 0, most = 0, first = 0;
      for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1, at = (y0 + (y - 1) * step) * width + x0; x < w - 1; x++, i++, at += step) {
        if (map[at] !== index || covered(x0 + (x - 1) * step, y0 + (y - 1) * step)) continue;
        deep[i] = 1 + Math.min(deep[i - 1], deep[i - w]);
      }
      for (let i = deep.length - w - 1; i > w; i--) {
        if (!deep[i]) continue;
        deep[i] = Math.min(deep[i], 1 + Math.min(deep[i + 1], deep[i + w]));
        if (deep[i] > most) { most = deep[i]; first = i; }
      }
      if (!most || (most < 2 && step > 1)) continue;
      const piece = [first], met = new Uint8Array(w * h);
      met[first] = 1;
      for (let n = 0; n < piece.length; n++) {
        const i = piece[n];
        sumX += i % w; sumY += Math.floor(i / w);
        for (const next of [i - 1, i + 1, i - w, i + w]) if (deep[next] && !met[next]) { met[next] = 1; piece.push(next); }
      }
      let nearest = Infinity;
      for (const i of piece) {
        if (deep[i] < most * .6) continue;
        const x = i % w, y = Math.floor(i / w), far = (x - sumX / piece.length) ** 2 + (y - sumY / piece.length) ** 2;
        if (far < nearest) { nearest = far; centre = (y0 + (y - 1) * step) * width + x0 + (x - 1) * step; }
      }
    }
    if (centre < 0 && seen !== WHOLE) centre = centreOf(index, WHOLE); // it is outside the window
    centres.get(map)[key] = centre;
    return centre;
  }
  // Between which columns and rows each thing of an object map is, and how many points it has.
  function extentsOf(map, width) {
    if (!extents.has(map)) {
      const found = new Map();
      for (let i = 0, x = 0, y = 0, last = -1, one = null; i < map.length; i++) {
        if (map[i] !== last || !one) {
          last = map[i];
          one = found.get(last);
          if (!one) found.set(last, one = { left: x, right: x, top: y, bottom: y, count: 0 });
        }
        if (x < one.left) one.left = x;
        if (x > one.right) one.right = x;
        one.bottom = y;
        one.count++;
        if (++x === width) { x = 0; y++; }
      }
      extents.set(map, found);
    }
    return extents.get(map);
  }
  function blur(from, width, height, radius) {
    const pass = (source, across, along, step, jump) => {
      const out = new Float32Array(source.length), count = 2 * radius + 1;
      for (let j = 0; j < across; j++) {
        const first = j * jump, last = first + (along - 1) * step;
        let sum = 0;
        for (let i = -radius; i <= radius; i++) sum += source[Math.max(first, Math.min(last, first + i * step))];
        for (let i = first, next = first + (radius + 1) * step, gone = first - radius * step; i <= last; i += step, next += step, gone += step) {
          out[i] = sum / count;
          sum += source[next < last ? next : last] - source[gone > first ? gone : first];
        }
      }
      return out;
    };
    return pass(pass(from, height, width, 1, width), width, height, width, 1);
  }
  // A white glow that the picture shines through, a little stronger under the mouse.
  function drawGlow() {
    for (const spot of $('spots').children) spot.classList.toggle('lit', [hovered, chosen].includes(Number(spot.dataset.index)));
    if (tv) return; // the glow takes it too long: the light on the thing turns red
    const context = glow.getContext('2d');
    const shown = scene ? [...scene.targets.keys()].filter((index) =>
      state.highlight || index === hovered || index === chosen) : [];
    if (!shown.length) { context.clearRect(0, 0, glow.width, glow.height); return; }
    glow.width = scene.width;
    glow.height = scene.height;
    const image = context.createImageData(scene.width, scene.height), { data: pixels } = image;
    pixels.fill(255);
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 0;
    const lit = shown.flatMap((index) => {
      const strong = index === hovered || index === chosen;
      return [...(state.highlight || !strong ? [[index, 0, false]] : []), ...(strong ? [[index, part, true]] : [])];
    });
    for (const [index, one, strong] of lit) {
      const { soft } = glowOf(index, one);
      const edge = strong ? 105 : 60, inside = strong ? 42 : 16;
      for (let i = 0; i < soft.length; i++) {
        const v = soft[i];
        if (v) pixels[4 * i + 3] = Math.max(pixels[4 * i + 3], edge * 4 * v * (1 - v) + inside * v);
      }
    }
    context.putImageData(image, 0, 0);
  }

  // The part of the picture that can be seen: its edges are cut off in some windows.
  function visible() {
    const box = $('view').getBoundingClientRect(), seen = stage.getBoundingClientRect();
    const corner = (element, share = 1) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return { x: left - box.left, y: top - box.top, width: width * share, height };
    };
    return { across: box.width, down: box.height, left: Math.max(0, seen.left - box.left), highest: Math.max(0, seen.top - box.top),
      lowest: Math.min(box.height, seen.bottom - box.top) - 2, size: Math.max(36, Math.min(80, Math.min(box.width, seen.width) * .068)),
      // The place of "Go back" is kept free.
      corners: [corner($('corner'), $('past').hidden ? 1.5 : 1), corner($('tools'))].filter((one) => one.width) };
  }

  // A red arrow for every exit: on its region, else where that direction is in a picture
  // (north is ahead, south towards the viewer). They lie on the ground, except up and down.
  const ANGLE = { north: 0, northeast: 48, east: 90, southeast: 132, south: 180, southwest: -132, west: -90,
    northwest: -48, up: 0, down: 180, in: 0, out: 180 };
  const SPOTS = { north: [.5, .52], northeast: [.72, .5], east: [.94, .62], southeast: [.8, .86], south: [.5, .95],
    southwest: [.2, .86], west: [.06, .62], northwest: [.28, .5], up: [.5, .1], down: [.64, .8], in: [.5, .6], out: [.36, .92] };
  const arrowShape = () => {
    const drawing = document.createElement('template');
    drawing.innerHTML = '<svg viewBox="0 0 100 100"><path d="M50 8 90 50H67V92H33V50H10Z"/></svg>';
    return drawing.content.firstChild;
  };
  function showArrows() {
    $('arrows').replaceChildren();
    if (!engine || engine.waiting !== 'line' || atTheEnd() || choices().length) return;
    const seen = visible(), { across, down, left, highest, lowest, size, corners } = seen, taken = [];
    const inside = (x, y) => [Math.max(left + size * .6, Math.min(across - left - size * .6, x)),
      Math.max(highest + size * .5, Math.min(lowest - size * .6, y))];
    const clear = ([x, y]) => corners.every((one) => x + size / 2 < one.x || x - size / 2 > one.x + one.width || y + size / 2 < one.y || y - size / 2 > one.y + one.height);
    const free = ([x, y]) => clear([x, y]) && taken.every((one) => Math.hypot(one[0] - x, (one[1] - y) * 1.3) > size * 1.12);
    // How much of a thing an arrow would cover: the largest share, from 0 to 1, and 1 more for its light (showSpots).
    const solid = scene ? [...scene.targets].filter(([, target]) => !target.direction).map(([index]) => index) : [];
    const lights = solid.map((index) => centreOf(index, seen)).filter((one) => one >= 0)
      .map((one) => [((one % scene.width) / scene.width) * across, (one / scene.width / scene.height) * down]);
    const covers = ([x, y]) => {
      if (!solid.length) return 0; // also if there is no picture, or it is dark
      const { map, width, height } = scene, under = new Uint32Array(256);
      const at = (from, all, count) => Math.max(0, Math.min(count, Math.round((from / all) * count)));
      const right = at(x + size / 2, across, width), low = at(y + size / 2, down, height), first = at(x - size / 2, across, width);
      for (let j = at(y - size / 2, down, height); j < low; j++) {
        for (let i = j * width + first; i < j * width + right; i++) under[map[i]]++;
      }
      const light = lights.some((one) => Math.max(Math.abs(one[0] - x), Math.abs(one[1] - y)) < size / 2 + 4) ? 1 : 0;
      return light + Math.max(...solid.map((index) => (under[index] ? under[index] / extentsOf(map, width).get(index).count : 0)));
    };
    // Many games begin with something to do before one can go: no arrow that then disappears again.
    const placed = (state.history.length || shutIn.has(here) ? exitsHere() : []).map((exit) => {
      if (!scene) return { exit, index: 0, middle: -1 };
      const through = exit.via && things.find((thing) => thing.map && exit.via === (thing.short || thing.noun));
      const index = exit.map || (through ? through.map : 0), middle = index ? middleOf(index, seen) : -1;
      return { exit, index: middle < 0 ? 0 : index, middle };
    }).sort((a, b) => (b.index > 0) - (a.index > 0));
    for (const { exit, index, middle } of placed) {
      const [spotX, spotY] = SPOTS[sideOf(exit.direction)] || [.5, .7];
      const start = index
        ? inside(((middle % scene.width) / scene.width) * across,
          (middle / scene.width / scene.height) * down + (exit.map ? 0 : size * .4))
        : inside(left + spotX * (across - 2 * left), highest + spotY * (lowest - highest));
      const around = [[0, 0], [0, 1], [1.15, 0], [-1.15, 0], [0, -1], [1.15, 1], [-1.15, 1], [2.3, 0], [-2.3, 0], [0, 2], [0, -2],
        [3.45, 0], [-3.45, 0]].map(([x, y]) => inside(start[0] + x * size, start[1] + y * size)).filter(free);
      const spot = around.find((one) => covers(one) < .25) ||
        around.map((one) => [covers(one), one]).sort((a, b) => a[0] - b[0]).map((one) => one[1])[0] || start;
      taken.push(spot);
      const arrow = button('', () => act(exit.direction)), upright = /^(up|down)$/.test(exit.direction);
      arrow.className = `arrow${upright ? ' upright' : ''}`;
      arrow.setAttribute('aria-label', exitName(exit));
      Object.assign(arrow.dataset, { way: exit.direction, name: exitName(exit) });
      arrow.style.cssText = `left:${spot[0]}px;top:${spot[1]}px;width:${size}px;height:${size}px;--turn:${ANGLE[sideOf(exit.direction)] || 0}deg`;
      arrow.append(arrowShape());
      if (upright || /^(in|out)$/.test(exit.direction)) {
        const word = document.createElement('span');
        word.textContent = capital(exit.direction);
        arrow.append(word);
      }
      $('arrows').append(arrow);
    }
  }

  // The names of all things in the picture, each on its thing, but not on another name.
  function showNames() {
    const names = $('names'), taken = [];
    names.replaceChildren();
    if (!scene || !state.highlight) return;
    const found = [...scene.targets].map(([index, target]) => ({ target, ...glowOf(index) }))
      .filter(({ middle }) => middle >= 0).sort((a, b) => a.middle - b.middle);
    const { across, left, down, highest, lowest, size } = visible();
    for (const { target, middle } of found) {
      const element = document.createElement('span');
      element.textContent = target.name;
      names.append(element);
      const width = element.offsetWidth, height = element.offsetHeight;
      const x = Math.max(left + 4, Math.min(across - left - width - 4,
        ((middle % scene.width) / scene.width) * across - width / 2));
      let y = Math.max(highest + 4, Math.min(lowest - height,
        (middle / scene.width / scene.height) * down + (target.direction ? size * .6 : -height / 2)));
      const clash = () => taken.find((one) => x < one.x + one.width + 4 && one.x < x + width + 4 &&
        y < one.y + height + 2 && one.y < y + height + 2);
      for (let i = 0; i < 12 && clash(); i++) y = clash().y + height + 3;
      if (y + height > lowest) y = Math.min(...taken.map((one) => one.y)) - height - 3;
      taken.push({ x, y, width });
      element.style.left = `${x}px`;
      element.style.top = `${y}px`;
    }
  }

  // A small light on everything in the picture that can be clicked; the mouse goes through it. Each is a button: on a
  // television the focus goes from one to the next with the arrow keys (see lg/), on a computer with Tab.
  function showSpots() {
    $('spots').replaceChildren();
    if (!scene || (state.highlight && !tv)) return; // then each has its name
    const seen = visible(), { across, down, left, highest, lowest } = seen;
    for (const [index, target] of scene.targets) {
      const middle = target.direction ? -1 : centreOf(index, seen); // an exit has an arrow
      if (middle < 0) continue;
      const point = () => {
        const { left: x, top: y } = spot.getBoundingClientRect();
        return { clientX: x, clientY: y };
      };
      const spot = button('', () => press(index, point()));
      spot.dataset.spot = `${target.object}:${target.name}`;
      spot.dataset.index = index;
      spot.setAttribute('aria-label', target.name);
      spot.style.left = `${Math.max(left + 8, Math.min(across - left - 8, ((middle % scene.width + .5) / scene.width) * across))}px`;
      spot.style.top = `${Math.max(highest + 8, Math.min(lowest - 8, ((Math.floor(middle / scene.width) + .5) / scene.height) * down))}px`;
      spot.addEventListener('focus', () => hover(index, point()));
      spot.addEventListener('blur', () => hover(0));
      $('spots').append(spot);
    }
  }

  const onSurface = (kind, run) => surfaces.forEach((element) => element.addEventListener(kind, run));
  onSurface('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    const arrow = event.target.closest('.arrow');
    hover(event.target.closest('button') ? 0 : targetAt(event, 0), event); // an arrow lights up alone, not the passage under it
    if (arrow && $('menu').hidden) {
      $('label').textContent = arrow.dataset.name;
      $('label').hidden = false;
      place($('label'), event.clientX + 16, event.clientY + 20);
    }
  });
  onSurface('pointerleave', () => hover(0));
  onSurface('click', (event) => {
    if (event.target.closest('button')) return;
    if (!$('menu').hidden) { closeMenu(); return; }
    if (engine.waiting === 'char') { anyKey(); return; }
    const closed = closeBox() || dismissed, touch = event.pointerType === 'touch';
    const index = targetAt(event, touch ? 8 : 0);
    if (!index) { // the place itself, unless the click only closed something
      hover(0);
      if (!closed && !sentence && !question() && engine.waiting && !choices().length) openMenu(roomItself(), event.clientX + 4, event.clientY + 4);
      return;
    }
    press(index, event);
  });
  function press(index, event) {
    part = tv ? 0 : partAt(index, event);
    const target = scene.targets.get(index);
    if (target.direction) act(target.direction);
    else pick(target, event.clientX + 4, event.clientY + 4);
    if (!$('menu').hidden) { chosen = index; drawGlow(); }
  }

  // ---- commands from a verb and one or two things

  // A verb is a pattern such as "examine {}", "put {} in {}" or "ask {} about …", where the
  // player types what "…" stands for.
  let sentence = null; // the verb chosen so far: {verb, chosen: [things]}
  let unanswered = false; // the player does not want to answer the game's question
  const USE = 'use {} with {}'; // no command: a menu then offers what the two can do
  const places = (verb) => verb.split('{}').length - 1;
  function filled(verb, words, empty = '') {
    let i = 0;
    return verb.replace(/\{\}/g, () => (i < words.length ? words[i++] : empty))
      .replace(/\s+/g, ' ').trim();
  }
  const verbLabel = (verb) => capital(verb.replace(/\{\} ?/g, '').replace(/\s*…$/, ' …').trim());
  const textOf = (turn) => plainText(turn.output).replace(/[\s>]+$/, '');
  const lastText = () => textOf(turns[turns.length - 1]);

  // A question that the build has met, with its answers, or a riddle: see questions.py. squash() is the same there.
  const squash = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  let foresaw = [null, null];
  function foreseen() {
    const last = turns[turns.length - 1];
    if (foresaw[0] !== last) {
      const text = data.questions && data.questions.length ? squash(textOf(last)) : '';
      foresaw = [last, (text && data.questions.find((one) => text.endsWith(one.text))) || null];
    }
    return foresaw[1];
  }
  const yesNo = (told) => told.answers.length === 2 && told.answers.every(({ say }) => /^(yes|no)$/i.test(say));

  // "What do you want to attack the troll with?" can be answered by clicking a thing.
  function question() {
    if (unanswered || engine.waiting !== 'line') return '';
    return asksWhich(lastText());
  }
  function asksWhich(reply) {
    // The game itself asks at the end; "What do you mean?" in quotes is what somebody says.
    const text = reply.replace(/[\s>]+$/, '').replace(/["“][^"”]*(["”]|$)/g, ' "" ').replace(/\s+/g, ' ').trim();
    const asked = text.match(/\b(what|which|whom?|where)\b[^.?!]*\bdo you (want|mean|wish)\b[^.?!]*\?\)?$/i);
    return asked && !/ to do\b/i.test(asked[0]) ? asked[0] : '';
  }
  // "Do you want to (R)ESTART, R(E)STORE a saved game, (U)NDO your last turn, or (Q)UIT?"
  function atTheEnd() {
    return !engine.waiting || (turns.length > 0 && asksToRestart(lastText()));
  }
  // "Would you like to RESTART, RESTORE a saved game or QUIT?"
  function asksToRestart(reply) {
    const text = reply.replace(/\s+/g, ' ').trim().slice(-300).replace(/\((\w)\)/g, '$1');
    return (/\brestart\b/i.test(text) && /\b(restore|undo)\b/i.test(text) && /[?:>.]\)?$/.test(text) &&
      /\b(quit|end|undo|exit)\b/i.test(text));
  }
  // "Would you like to stop here?" and "Please answer yes or no." get the buttons Yes and No.
  function yesOrNo() {
    if (unanswered || engine.waiting !== 'line' || question() || atTheEnd()) return '';
    const told = foreseen();
    if (told) return told.kind === 'simple' && yesNo(told) ? lastText().split(/[.!\n]\s/).pop().trim() : '';
    return asksYesOrNo(lastText());
  }
  function asksYesOrNo(reply) {
    const text = reply.replace(/\s+/g, ' ');
    const told = text.match(/[^.!?]*\b(answer|say|type|enter)\b[^.!?]*\byes\b[^.!?]*\bno\b[^.!?]*[.!?]?["'”’)]*$/i);
    if (told) return told[0].trim();
    const last = text.match(/[^.!?]*\?["'”’)]*(\s*\([^)]*\))?\s*:?$/);
    // Not "I've known strange people, but fighting a carpet?"
    const verb = 'do|does|did|are|is|am|was|were|will|would|can|could|may|shall|should|have|has';
    return last && last[0].length < 160 &&
      !/^\W*(\w+ )?(what|who|whom|whose|which|where|when|why|how)\b/i.test(last[0]) &&
      (new RegExp(`^\\W*((so|and|but|now|well|then|ok|okay|please),? )*(${verb}|want|ready|really|sure|quit|restart|stop|continue|save)\\b`, 'i')
        .test(last[0]) || new RegExp(`\\b(${verb}) (you|i|we)\\b`, 'i').test(last[0])) ? last[0].trim() : '';
  }
  // "[1] Ask about the job  [2] ..." gets a button for every line.
  function choices() {
    if (!engine.waiting) return [];
    const told = foreseen();
    if (told && told.kind === 'simple' && !yesNo(told) && !unanswered) return told.answers.map(({ say, label }) => ({ key: say, text: capital(label) }));
    // "Select an option": the game still means the list before that.
    let at = turns.length - 1;
    while (at > 0 && textOf(turns[at]).length < 120 && /\b(select|choose|option|number)\b/i.test(textOf(turns[at])) &&
      !/^\W*1\W/m.test(textOf(turns[at]))) at--;
    const text = textOf(turns[at]), found = [];
    for (const line of text.matchAll(/^[ \t]*[[(]?(\d{1,2})[\]).:][ \t]+(\S.*)$/gm)) {
      if (Number(line[1]) === found.length + 1) found.push({ key: line[1], text: line[2].replace(/^>\s*/, '') });
    }
    if (found.length < 2) { // "Which do you mean, the red button or the blue button?"
      const which = text.replace(/\s+/g, ' ').match(/\bwhich\b[^.?!]*\bmean\b[,:]? ([^?]+)\?$/i);
      if (!which || unanswered) return [];
      const names = which[1].split(/, or |, | or /).map((name) => name.trim()).filter(Boolean);
      return names.length < 2 ? [] : names.map((name) => ({ key: name.replace(/^(the|an?|your) /i, ''), text: capital(name) }));
    }
    const none = text.match(/\b0 (?:to|for) ([^.>\n]+)$/);
    return none ? [...found, { key: '0', text: capital(none[1]) }] : found;
  }
  const answer = (thing) => (/^which/i.test(question()) ? thing.name.toLowerCase() : thing.noun);

  // x, y: where the menu goes; `up`: above that point.
  function pick(thing, x, y, up = false) {
    if (sentence) {
      if (thing.room && /^(examine|look|search)\b/.test(sentence.verb)) { act('look'); return; }
      sentence.chosen.push(thing);
      if (sentence.chosen.length < places(sentence.verb)) showStrip();
      else finish(sentence.verb, sentence.chosen, x, y);
    } else if (question()) {
      act(answer(thing));
    } else {
      openMenu(thing, x, y);
      if (up) placeBeside($('pouch').getBoundingClientRect(), x, y);
    }
  }

  function finish(verb, chosen, x, y) {
    if (verb === USE) {
      const [first, second] = chosen, held = (thing) => Boolean(thing.object) && engine.isCarried(thing.object);
      sentence = null;
      showStrip();
      if (first.noun !== second.noun) openPair(...(held(first) || !held(second) ? [second, first] : [first, second]), !held(first) && !held(second), x, y);
      return;
    }
    const command = filled(verb, chosen.map((one) => one.noun));
    const gap = command.indexOf('…');
    if (gap < 0) { act(command); return; }
    sentence = null;
    showStrip();
    openWords(command, capital(filled(verb, chosen.map((one) => one.name.toLowerCase()))), x, y);
  }
  function typeIn(command) {
    const gap = command.indexOf('…');
    closeMenu();
    type();
    $('typed').value = command.replace('…', '') + (gap === command.length - 1 ? '' : ' ');
    $('typed').focus();
    $('typed').setSelectionRange(gap, gap);
  }

  // ---- words to choose from, where a game wants one: nobody has to type

  const NONSENSE = 'xyzzyqq';
  // What the player has read about, the last first: things, people, names, and what the build has found that somebody
  // has an answer to. Nothing else, that would tell too much.
  function wordsRead() {
    const text = turns.map((turn) => plainText(turn.output)).join('\n').replace(/\s+/g, ' '), low = text.toLowerCase(), found = new Map();
    const add = (word, at) => { if (at >= 0 && !(found.get(word) > at)) found.set(word, at); };
    for (const thing of everyThing) {
      const name = (thing.noun || '').toLowerCase();
      if (name && !/ (in|on|of|that) /.test(name)) add(name, low.lastIndexOf(name));
    }
    for (const topic of data.topics || []) add(topic, ` ${low}`.lastIndexOf(` ${topic}`));
    for (const one of text.matchAll(/[a-z,;] ([A-Z][a-z]{2,})\b/g)) if (!low.includes(` ${one[1]} `)) add(one[1].toLowerCase(), one.index);
    return [...found].sort((a, b) => b[1] - a[1]).map(([word]) => word).slice(0, 60);
  }
  // Does it take a number? Then it is likely a puzzle, and the player types it.
  function takesNumbers(command) {
    const kind = (word) => { const whole = command.replace('…', word), reply = ask(whole); return refusals.refused(whole, reply) ? '' : refusals.shape(firstLine(reply), whole); };
    return Boolean(kind('3')) && kind('3') !== kind(NONSENSE) && kind('3') !== kind('time');
  }
  // First the words that get an answer of their own, then all others: "ask guard about …".
  let wording = null;
  function openWords(command, title, x = innerWidth / 2 - 160, y = innerHeight / 3) {
    if (takesNumbers(command)) { typeIn(command); return; }
    const words = wordsRead(), mine = wording = {}, plain = new Map(), often = new Map(), until = performance.now() + (tv ? 1200 : 3000);
    const whole = (word) => command.replace('…', word), left = [NONSENSE, 'time', ...words];
    const count = (kind) => often.set(kind, (often.get(kind) || 0) + 1);
    const show = () => {
      // The usual answer is the same for many words, or the same but for the word.
      const own = (word) => plain.get(word) && often.get(plain.get(word)) < 3 && often.get(`* ${refusals.shape(plain.get(word), word)}`) < 3;
      const option = (word) => button(capital(word), () => act(whole(word)));
      const good = words.filter(own), rest = words.filter((word) => !own(word)), first = good.length ? good : rest.splice(0, 12);
      if (!words.length) { typeIn(command); return; }
      fillMenu(title.replace(/ ?…$/, '…'), [], first.map(option), rest.map(option));
      place($('menu'), x, y);
    };
    const go = () => {
      for (const slice = performance.now() + 30; left.length && performance.now() < Math.min(slice, until);) {
        const word = left.shift(), reply = ask(whole(word)), line = !reply || refusals.refused(whole(word), reply) ? '' : firstLine(reply);
        plain.set(word, line);
        count(line);
        count(`* ${refusals.shape(line, word)}`);
      }
      if (left.length && performance.now() < until) setTimeout(() => { if (wording === mine) go(); }, 0);
      else show();
    };
    go();
  }

  // The game itself wants something that the player has to find out: a riddle, or a question that the build has not
  // met. Then a word that does not exist gets the same answer as LOOK, which at other times it never does.
  function riddle() {
    if (unanswered || engine.waiting !== 'line' || atTheEnd() || question() || yesOrNo() || choices().length) return false;
    if (!/[?:]["'”’)]*$/.test(lastText())) return false; // a dream that goes on whatever one does asks nothing
    if (foreseen()) return true;
    const reply = firstLine(steadily(NONSENSE));
    return Boolean(reply) && !refusals.refused(NONSENSE, reply) && firstLine(steadily('look')) === reply;
  }

  function choose(verb, chosen = []) {
    closeMenu();
    openPouch(false);
    if (chosen.length >= places(verb)) { finish(verb, chosen); return; }
    const again = sentence && sentence.verb === verb && !chosen.length;
    sentence = again ? null : { verb, chosen };
    showStrip();
  }

  const sentenceSoFar = () =>
    capital(filled(sentence.verb, sentence.chosen.map((one) => one.name), '…'));

  // What a click on a target would do, in words.
  function labelOf(target) {
    if (target.direction || !sentence) return target.name;
    return capital(filled(sentence.verb, [...sentence.chosen, target].map((one) => one.name), '…'));
  }

  // Verbs of this game that are not in the list join the menus once the player has typed
  // them with success, such as "note" or "unscrew".
  function ownVerbs() {
    const listed = new Set([...data.verbs.map((verb) => verb.split(' ')[0]), ...WAYS, ...Object.keys(SHORT),
      'x', 'l', 'i', 'z', 'g', 'get', 'again', 'undo', 'save', 'restore', 'restart', 'quit']);
    const own = new Set();
    for (const { command, output } of turns) {
      const words = command.toLowerCase().match(/^([a-z]{2,}) [a-z][a-z ]*$/);
      if (words && !listed.has(words[1]) && !own.has(words[1]) &&
        !refusals.refused(command, plainText(output))) own.add(words[1]);
    }
    return [...own].slice(-6).map((word) => `${word} {}`);
  }

  // What the game wants to know, the sentence so far, and the bag.
  function showStrip() {
    const options = choices(), idle = engine.waiting !== 'line' && !options.length;
    const asked = question(), closed = sentence ? '' : yesOrNo();
    $('choices').replaceChildren(...options.map(({ key, text }) => (key.trim() ? withKey(button(text, () => act(key)), key.toLowerCase()) : button(text, () => act(key)))),
      ...(closed && !options.length ? ['yes', 'no'].map((word) =>
        withKey(button(capital(word), () => act(word)), word[0])) : []),
      ...(!sentence && !idle && riddle() ? [button('Answer…', () => typeIn('…'))] : []));
    $('choices').hidden = !$('choices').children.length;
    $('sentenceText').textContent = idle ? '' : sentence
      ? sentenceSoFar()
      : closed && !options.length ? closed : asked && !options.length ? `${asked} Click a thing to answer.` : '';
    $('sentence').classList.toggle('active', Boolean($('sentenceText').textContent));
    $('sentence').classList.toggle('closed', Boolean(closed));
    $('cancel').hidden = idle || !(sentence || asked);
    $('bag').replaceChildren(...bag.map((thing) => bagButton(thing, (element, x, y) => pick(thing, x, y, true))));
    $('bag').classList.toggle('empty', !bag.length);
    $('count').textContent = bag.length;
    $('sack').setAttribute('aria-label', `What you carry: ${bag.length || 'nothing'}`);
    $('sack').disabled = $('look').disabled = idle || options.length > 0;
    hover(0);
  }
  // The drawing of a thing that can be carried, or null.
  function drawingOf(thing) {
    const sprite = spriteOf.get(thing.object);
    if (!sprite) return null;
    const element = new Image();
    Object.assign(element, { src: drawnNow(sprite).image, alt: '', draggable: false, className: 'drawing' });
    return element;
  }
  // The drawing of something open, with what is in it: they are all in one picture.
  function sheetPiece(at) {
    const element = document.createElement('span'), { across, down } = data.opened;
    const x = at % across, y = Math.floor(at / across);
    element.className = 'drawing piece';
    element.style.backgroundSize = `${100 * across}% ${100 * down}%`;
    element.style.backgroundPosition = `${across > 1 ? (100 * x) / (across - 1) : 0}% ${down > 1 ? (100 * y) / (down - 1) : 0}%`;
    return element;
  }
  function bagButton(thing, run) { // run(element, x, y)
    const element = button(capital(thing.name), () => {
      const box = element.getBoundingClientRect();
      run(element, box.left, box.top - 6);
    });
    const drawing = state.text ? null : drawingOf(thing);
    element.dataset.noun = thing.noun;
    if (thing.object) element.dataset.object = thing.object;
    if (drawing) element.replaceChildren(drawing);
    element.classList.toggle('undrawn', !drawing);
    element.setAttribute('aria-label', capital(thing.name));
    return tip(element, () => labelOf(thing), true);
  }
  // The name of a small drawing, above it, while the mouse is on it.
  function tip(element, text, inSentence = false) {
    element.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch' || !$('menu').hidden) return;
      const box = element.getBoundingClientRect(), label = $('label');
      label.textContent = text();
      if (sentence && inSentence) $('sentenceText').textContent = label.textContent;
      label.hidden = false;
      place(label, box.left, box.top - label.offsetHeight - 6);
    });
    element.addEventListener('pointerleave', () => {
      $('label').hidden = true;
      if (sentence) $('sentenceText').textContent = sentenceSoFar();
    });
    return element;
  }
  const verbButton = (verb, chosen) => {
    const element = button(verbLabel(verb), () => choose(verb, chosen));
    element.dataset.verb = verb;
    element.classList.toggle('long', element.textContent.length > 8);
    return KEYS.get(verb[0]) === verb ? withKey(element, verb[0]) : element;
  };
  const common = data.verbs.slice(0, data.verbsShown), others = data.verbs.slice(data.verbsShown);
  // The first letter of a verb is its key; of verbs with the same letter, the first has it.
  const KEYS = new Map(common.filter((verb) => places(verb) < 2).reverse().map((verb) => [verb[0], verb]));
  function withKey(element, key) {
    if (key.length > 1) return element;
    element.dataset.key = key;
    element.setAttribute('aria-keyshortcuts', key);
    const text = element.textContent;
    if (text[0].toLowerCase() === key) {
      const letter = document.createElement('b');
      letter.textContent = text[0];
      element.replaceChildren(letter, text.slice(1));
    }
    return element;
  }
  $('cancel').addEventListener('click', () => {
    if (!sentence) unanswered = true;
    sentence = null;
    showStrip();
  });

  // ---- the bag: an icon in the corner, and what is in it

  function openPouch(open) {
    $('pouch').hidden = !open;
    $('sack').setAttribute('aria-expanded', open);
    $('label').hidden = true;
  }
  $('sack').addEventListener('click', () => {
    closeMenu();
    if ($('pouch').hidden) closeBox();
    openPouch($('pouch').hidden);
  });
  tip($('sack'), () => 'What you carry');
  $('look').addEventListener('click', () => { // as a click where nothing is
    const box = $('look').getBoundingClientRect();
    if (engine.waiting !== 'line' || choices().length) return;
    openMenu(roomItself(), box.left, box.top);
    place($('menu'), box.left, box.top - $('menu').offsetHeight - 8);
  });
  tip($('look'), () => 'Look around');
  tip($('past'), () => 'Go back to a place you were in');

  // ---- what does something: the menus show nothing else

  const worked = new Map(); // command: whether it did something when tried, and after which turn that was
  let workedIn = 0;
  const tried = (verb, noun) => filled(verb.replace('…', noun), [noun]); // "ask guard about guard": a word that it knows
  // Not if the game does not know what is meant, nor if it says what it says about everything: "That's hardly
  // portable." The build learned these answers for each verb, with * for the thing. Without the time to try: as
  // before the last turn, or yes.
  const usual = new Map(Object.keys(data.usual || {}).map((verb) => [verb, data.usual[verb].map((line) =>
    new RegExp(`^${line.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.{0,50}')}$`))]));
  const straight = (text) => text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();
  function works(verb, thing, until = Infinity, command = tried(verb, thing.noun)) {
    if (workedIn !== here) { worked.clear(); workedIn = here; }
    const turn = turns[turns.length - 1], last = worked.get(command);
    if (last && (last.turn === turn || performance.now() > until)) return last.well;
    if (performance.now() > until) return true;
    const reply = ask(command), line = straight(firstLine(reply));
    // "What do you want to unlock the door with?" is no refusal if there is something in the bag. People answer some
    // questions only.
    const asks = Boolean(asksWhich(reply)) && (bag.length > 0 || !/\bwith\b[^.!]*\?/i.test(reply));
    const well = !reply || asks || !(refusals.refused(command, reply) || !(/…/.test(verb) && isBeing(thing)) &&
      (usual.get(verb) || []).some((one) => one.test(line)));
    worked.set(command, { turn, well, said: line });
    return well;
  }
  // "Moon too high up" is said to every verb, and "enter", "sit on" and "go through" do the same to a forest: each
  // answer of a thing (its first line) is offered once, with the first verb that gets it.
  function onlyNew(actions) {
    const heard = new Set(actions.map((action) => straight(firstLine(ask(action)))));
    return (verb, thing) => {
      const { said } = worked.get(tried(verb, thing.noun)) || {};
      if (!said || (/…/.test(verb) && isBeing(thing))) return true;
      return !heard.has(said) && Boolean(heard.add(said));
    };
  }
  // The verbs are tried while nobody does anything, so that no menu has to wait.
  function tryVerbs() {
    if (engine.waiting !== 'line' || atTheEnd()) return;
    const left = [], place = here, turn = turns.length;
    for (const thing of [...things, ...bag]) for (const verb of data.verbs) if (thing.noun && places(verb) === 1) left.push([verb, thing]);
    const wanted = () => here === place && turns.length === turn && engine.waiting === 'line';
    const go = () => {
      const until = performance.now() + (tv ? 30 : 12);
      while (left.length && performance.now() < until) works(...left.shift());
      if (left.length) whenIdle(go, wanted);
    };
    whenIdle(go, wanted);
  }

  // ---- the menu of a thing: suggested commands, then the verbs

  function openMenu(thing, x, y) {
    // "Take" is not repeated when "take lamp" is suggested.
    const inHand = Boolean(thing.object) && engine.parent(thing.object) === engine.player;
    const until = performance.now() + (tv ? 150 : 1000);
    const fresh = onlyNew(thing.actions);
    const useful = (verb) => places(verb) === 1 && works(verb, thing, until) && !(inHand && verb === 'take {}') &&
      !(verb === 'drop {}' && thing.object && !engine.isCarried(thing.object)) &&
      !thing.actions.some((action) => action.startsWith(filled(verb, []) + ' ')) && fresh(verb, thing);
    const chip = (verb) => verbButton(verb, [thing]);
    // "Shoot man" with the pistol in the bag: many games only understand it with the pistol in it.
    const armed = (action) => {
      const kind = !thing.room && TOOLS[action.split(' ')[0]];
      if (!kind || action !== `${action.split(' ')[0]} ${thing.noun}`) return null;
      return bag.filter((one) => one.noun !== thing.noun && kind.test(one.name.toLowerCase()))
        .flatMap((one) => pairs(thing, one, true)).find((pair) => pair.command.startsWith(`${action} with `));
    };
    // A trap door opens without the knife, too.
    const understood = (action) => {
      const reply = ask(action);
      return reply && !refusals.refused(action, reply) && !/\bwith\b[^.!]*\?/i.test(reply);
    };
    const helps = (action) => { // "look" and "examine lamp" always do, and with a tool it may be another matter
      const verb = action.replace(thing.noun, '{}');
      return !usual.has(verb) || Boolean(armed(action)) || works(verb, thing, until, action);
    };
    const suggested = [].concat(...thing.actions.filter(helps).map((action) => {
      const pair = armed(action), verb = KEYS.get(action[0]);
      const tool = pair && button(pair.text, () => act(pair.command));
      if (tool && !understood(action)) return [tool];
      const element = button(capital(action), () => act(action));
      if (verb && action.startsWith(filled(verb, []))) withKey(element, action[0]);
      return !tool ? [element] : /^(attack|shoot|cut) /.test(action) ? [tool, element] : [element, tool];
    }));
    if (thing.room) { // the place: verbs that need no thing; its exits are the arrows
      const alone = data.verbs.filter((verb) => !places(verb) && !['look', 'inventory'].includes(verb) && works(verb, thing, until));
      fillMenu(thing.name, suggested, alone.map((verb) => verbButton(verb)), []);
    } else {
      fillMenu(thing.name, suggested, [...(obeys(thing) ? orders(thing) : []), ...[...common.filter(useful), ...ownVerbs()].map(chip)],
        [...others.filter(useful).map(chip), ...(obeys(thing) ? [] : orders(thing))]);
      if (thing.object && engine.isCarried(thing.object)) showClosely(thing);
      showTools(thing);
    }
    place($('menu'), x, y);
  }

  // Commands with a direction, or for somebody else, at the end of "More…". data.moves: whether anything ever moved
  // when the build tried them.
  const SELF = /^(point|aim|pour|rub|spray) \{\} (at|on) \{\}$/;
  const ROSE = ['northwest', 'north', 'northeast', 'west', 'east', 'southwest', 'south', 'southeast', 'up', 'down'];
  const isBeing = (thing) => Boolean((spriteOf.get(thing.object) || {}).being);
  const obeys = (thing) => Boolean((data.moves || {}).orders) && isBeing(thing); // then this is the first thing to try
  function orders(thing) {
    const { pushes, orders: obeyed } = data.moves || {}, carried = Boolean(thing.object) && engine.isCarried(thing.object);
    const being = isBeing(thing), found = [];
    const heard = () => { // the hole, once the mouse is in it
      const command = `${thing.noun}, north`, reply = ask(command);
      return reply && !refusals.refused(command, reply) && !/\b(talk|speak)\b/i.test(reply);
    };
    if (being || (obeyed && !carried && heard())) found.push(button('Order…', (event) => openOrder(thing, event.currentTarget)));
    if (pushes && !being && !carried) found.push(button('Push to…', (event) => openPush(thing, event.currentTarget)));
    if (carried) {
      for (const verb of data.verbs.filter((one) => SELF.test(one))) {
        found.push(button(`${capital(verb.replace(/ \{\}/, '').replace('{}', 'yourself'))}`, () => act(filled(verb, [thing.noun, 'me']))));
      }
    }
    return found;
  }
  const ORDERED = ['take', 'drop', 'open', 'close', 'push', 'pull', 'raise', 'lift', 'turn', 'read', 'attack', 'shoot'];
  const wayButtons = (command) => ROSE.map((way) => button(capital(way), () => act(command(way))));
  function openOrder(thing, from) {
    const { left, top } = from.getBoundingClientRect(), tell = (words) => `${thing.noun}, ${words}`;
    const plain = ['follow me', 'wait', 'help me'].map((words) => button(capital(words), () => act(tell(words))));
    // "Robot, lift cage": a click on the second thing completes it.
    const verbs = ORDERED.filter((verb) => data.verbs.includes(`${verb} {}`)).map((verb) =>
      button(`${capital(verb)}…`, () => choose(`{}, ${verb} {}`, [thing])));
    fillMenu(`${thing.name}, …`, plain, [...wayButtons(tell), ...verbs], []);
    place($('menu'), left, top);
  }
  function openPush(thing, from) {
    const { left, top } = from.getBoundingClientRect(), command = (way) => `push ${thing.noun} ${way}`;
    fillMenu(`Push ${thing.name.toLowerCase()} to…`, [], wayButtons(command), []);
    place($('menu'), left, top);
  }

  // At the end of the menu of a thing: what the player carries, to use it with the thing.
  function showTools(thing) {
    const held = bag.filter((one) => one.noun !== thing.noun);
    if (!held.length) {
      const chip = button('Use with…', () => choose(USE, [thing])), chips = $('menu').querySelector('.chips');
      chip.setAttribute('role', 'menuitem');
      if (chips) chips.append(chip);
      return;
    }
    const tools = document.createElement('div'), title = document.createElement('p');
    title.textContent = 'Use with';
    tools.className = 'tools';
    tools.append(...held.map((one) =>
      bagButton(one, (element, x, y) => openPair(thing, one, false, x, y))));
    const other = button('…', () => choose(USE, [thing]));
    other.className = 'other';
    other.setAttribute('aria-label', 'Something in the picture');
    tools.append(tip(other, () => 'Something in the picture'));
    for (const item of tools.children) item.setAttribute('role', 'menuitem');
    $('menu').append(title, tools);
    tryTools(thing, held);
  }
  // What can be tried with two things. The game must know the words; whether it does any good
  // is not told. First what such a tool is for, or what one does with a person; the rest
  // comes after "More…".
  const TOOLS = { attack: /sword|knife|axe|dagger|stiletto|club|sceptre|spear|gun|pistol|stick|hammer|bat$/, shoot: /gun|pistol|rifle|revolver|blaster|^bow$/, unlock: /key|card|pick/, open: /key|card|crowbar|opener|knife/,
    lock: /key/, turn: /wrench|screwdriver|spanner|pliers/, cut: /sword|knife|axe|scissors|saw|blade|dagger/, break: /hammer|axe|crowbar|rock|stone|club/,
    dig: /shovel|spade|trowel/, light: /match|lighter|torch|candle|fire|flame/, burn: /match|lighter|torch|candle|fire|flame/, fill: /water|bottle|jug|bucket|can$/,
    cover: /rug|blanket|cloth|sheet|lid|tarp/, clean: /cloth|rag|sponge|brush|water|towel|soap/, inflate: /pump/, fix: /glue|tape|gunk|putty|screwdriver|wrench/, push: /stick|pole/, move: /crowbar|pole|lever/,
    take: /stick|pole|rod$|net$|hook|tongs|tweezers|magnet/, touch: /stick|pole|rod$|magnet/ };
  // usual: only what such a tool is for. The likely ones are the first.
  function candidates(target, tool, usual = false) {
    const who = spriteOf.get(target.object), being = Boolean(who && who.being), name = tool.name.toLowerCase();
    const first = being ? /^(attack|give|show|throw) / : /^put /;
    const all = [...data.verbs.filter((verb) => places(verb) === 2 && !/ from /.test(verb)).map((verb) => [verb, first.test(verb), tool, target]),
      ...Object.entries(TOOLS).map(([verb, kind]) => [`${verb} {} with {}`, kind.test(name) || first.test(`${verb} `), target, tool])]
      .filter(([verb, main]) => !usual || (main && / with /.test(verb)))
      .map(([verb, main, ...two]) => ({ main: main + (main && / with /.test(verb)), command: filled(verb, two.map((one) => one.noun)),
        text: capital(filled(verb, two.map((one) => one.name.toLowerCase()))) }));
    return [2, 1, 0].flatMap((main) => all.filter((one) => Number(one.main) === main));
  }
  const fits = ({ command }) => { const reply = ask(command); return Boolean(reply) && !refusals.refused(command, reply); };
  const pairs = (target, tool, usual) => candidates(target, tool, usual).filter(fits);
  // Also the other way round: a hat can be put in water, or filled with it.
  function bothWays(target, tool, both) {
    const all = [...candidates(target, tool), ...candidates(tool, target, !both)];
    return [...all.filter((one) => one.main), ...all.filter((one) => !one.main)];
  }
  // Tried before one of the tools is chosen: a television needs seconds for all of them.
  function tryTools(thing, held) {
    const all = held.map((tool) => bothWays(thing, tool, false)), left = [true, false].flatMap((main) => all.flatMap((some) => some.filter((one) => Boolean(one.main) === main)));
    inMenu(() => { const pair = left.shift(); if (pair) fits(pair); return left.length > 0; });
  }
  // Goes on in quiet moments, a little at a time, as long as this menu is there. step(): whether there is more.
  function inMenu(step, after = () => {}) {
    const menu = $('menu'), mine = menu.firstChild, turn = turns.length;
    const wanted = () => !menu.hidden && menu.contains(mine) && turns.length === turn;
    const go = () => {
      let more = true;
      for (const until = performance.now() + 30; more && performance.now() < until;) more = step();
      after(!more);
      if (more) whenIdle(go, wanted);
    };
    whenIdle(go, wanted);
  }
  // The first ones that the game understands are shown at once, and the others below them as they are found.
  function openPair(target, tool, both, x, y) {
    const left = bothWays(target, tool, both), found = [], later = [], until = performance.now() + (tv ? 150 : 300);
    let likely = false;
    const add = ({ main, command, text }) => {
      const element = button(text, () => act(command));
      element.dataset.command = command;
      if (!found.length) likely = Boolean(main);
      (Boolean(main) === likely ? found : later).push(element);
    };
    const step = () => { const pair = left.shift(); if (pair && fits(pair)) add(pair); return left.length > 0; };
    while (left.length && (!found.length || performance.now() < until)) step();
    if (!found.length) {
      add({ main: 1, command: `put ${tool.noun} in ${target.noun}`, text: `Put ${tool.name.toLowerCase()} in ${target.name.toLowerCase()}` });
    }
    let shown = found.length;
    fillMenu(`${tool.name} + ${target.name.toLowerCase()}`, [...found], [], left.length ? [] : later);
    place($('menu'), x, y);
    if (left.length) inMenu(step, (done) => {
      const more = [...found.slice(shown), ...(done && later.length ? [chipsOf([], later)] : [])];
      shown = found.length;
      if (!more.length) return;
      $('menu').append(...more);
      for (const item of $('menu').querySelectorAll('button')) item.setAttribute('role', 'menuitem');
      place($('menu'), x, y);
    });
  }

  // A thing in the hand, large, and what the game says about it. Looking takes no turn.
  function showClosely(thing) {
    const drawing = state.text ? null : drawingOf(thing), command = `examine ${thing.noun}`;
    // Not if this would bring something to light: it is only a look, nothing happens.
    const around = () => everyObject.filter((object) => engine.contains(here, object))
      .map((object) => `${object} in ${engine.parent(object)}`).join();
    const reply = engine.attempt(command, around);
    const text = !reply || refusals.refused(command, reply) ? '' : cleaned(engine.describe(command)).trim();
    const title = $('menu').firstChild;
    if (text) {
      const said = document.createElement('p');
      said.className = 'told';
      said.textContent = text;
      title.after(said);
    }
    if (drawing) title.before(drawing);
  }
  function chipsOf(chips, later) {
    const menu = $('menu'), group = document.createElement('div');
    group.className = 'chips';
    group.append(...chips, ...(later.length ? [button('More…', () => {
      group.replaceChildren(...chips, ...later);
      later.forEach((item) => item.setAttribute('role', 'menuitem'));
      const box = menu.getBoundingClientRect();
      place(menu, box.left, box.top);
      later[0].focus({ preventScroll: true });
    })] : []));
    return group;
  }
  function fillMenu(name, suggested, chips, later) {
    const menu = $('menu');
    const title = document.createElement('p');
    title.textContent = capital(name);
    menu.replaceChildren(title, ...suggested, ...(chips.length || later.length ? [chipsOf(chips, later)] : []));
    for (const item of menu.querySelectorAll('button')) item.setAttribute('role', 'menuitem');
    menu.hidden = false;
    $('label').hidden = true;
    menu.querySelector('button').focus({ preventScroll: true });
  }
  function closeMenu() {
    $('menu').hidden = true;
    if (chosen) { chosen = 0; drawGlow(); }
  }
  $('menu').addEventListener('keydown', (event) => {
    const items = [...$('menu').querySelectorAll('button')];
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
  });
  document.addEventListener('keydown', (event) => {
    const { key, target } = event, menu = !$('menu').hidden;
    if ($('saves').open) return;
    if (key === 'Escape') {
      if (!menu && !closeBox()) {
        if (!$('pouch').hidden) openPouch(false);
        else if (sentence) { sentence = null; showStrip(); } else openLine(false);
      }
      if (target === $('typed')) target.blur();
      closeMenu();
      asking = null;
      return;
    }
    if (key.toLowerCase() === 'z' && (event.ctrlKey || event.metaKey) && !(target === $('typed') && target.value)) {
      event.preventDefault();
      undo(event.shiftKey ? 1 : -1);
      return;
    }
    if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
    if (target === $('typed')) {
      if (state.text && engine.waiting === 'char' && !target.value && key.length === 1) { // there the line always has the focus
        event.preventDefault();
        act(key);
      }
      return;
    }
    const own = target.closest('#panel, #menu, #box, #tools'); // Enter is for what has the focus there
    if (!menu && engine.waiting === 'char') { // "press any key"
      if ((key.length === 1 || key === 'Enter') && !own) {
        event.preventDefault();
        act(key === 'Enter' ? '' : key);
      }
      return;
    }
    if (state.text && !menu && key.length === 1 && key !== ' ') { $('typed').focus(); return; } // which gets the letter
    if (!own && (key === 'Enter' || key === ' ') && closeBox()) { event.preventDefault(); return; }
    const arrow = { ArrowUp: 'north', ArrowDown: 'south', ArrowLeft: 'west', ArrowRight: 'east' }[key];
    if (arrow && !menu && !own && engine.waiting === 'line' && !choices().length) {
      event.preventDefault();
      act((exitsHere().find((exit) => sideOf(exit.direction) === arrow) || { direction: arrow }).direction);
      return;
    }
    const letter = key.toLowerCase();
    const found = [...$(menu ? 'menu' : 'choices').querySelectorAll('[data-key]')].find((element) =>
      element.dataset.key === letter && element.getClientRects().length);
    if (found) {
      event.preventDefault();
      found.click();
    } else if (!menu && !own && engine.waiting === 'line' && !choices().length && (letter === 'i' || KEYS.has(letter))) {
      event.preventDefault();
      if (letter === 'i') $('sack').click(); else choose(KEYS.get(letter));
    } else if (key === 'Enter' && target === document.body && engine.waiting) {
      event.preventDefault();
      type();
    }
  });
  let dismissed = false; // this click has closed something
  document.addEventListener('pointerdown', (event) => {
    dismissed = document.body.classList.contains('open') || !$('pouch').hidden;
    if (![$('pouch'), $('sack'), $('menu')].some((one) => one.contains(event.target))) openPouch(false);
    if (!$('menu').contains(event.target) && !surfaces.some((one) => one.contains(event.target))) closeMenu();
    if (typing && ![$('panel'), $('menu')].some((one) => one.contains(event.target))) openLine(false);
  });
  addEventListener('resize', () => { closeMenu(); hover(0); });
  new ResizeObserver(() => { showNames(); showSpots(); showArrows(); }).observe(stage);

  // ---- words of the story as links

  // Words of the text since the player came here that name something the game knows, as
  // far as it was found out: word -> its reply to "examine WORD", or '' if it means nothing.
  let known = new Map(), finding = null;
  let present = null; // see isHere(), for this turn
  const nouns = new Set(data.nouns), everywhere = new Set(data.everywhere);
  const WORD = /[A-Za-z][A-Za-z'’-]*[A-Za-z]/g;

  function turnsHere() {
    let from = turns.length - 1;
    while (from > 0 && turns[from - 1].room === here) from--;
    return turns.slice(from);
  }

  // Whether the reply to "examine WORD" shows that the thing is in this room or in the bag.
  function isHere() {
    // "Please answer yes or no.": now even a word that does not exist gets this answer.
    const nonsense = 'examine xyzzyqq', always = refusals.shape(firstLine(steadily(nonsense)), nonsense);
    const last = (name) => single(name.split(/\s+/).pop()), near = [...things, ...bag];
    const names = new Set(near.flatMap((thing) => [last(thing.name), last(thing.noun)]));
    let known = null; // the replies to the names of what is here: the pistol is also a "gun"
    return (word, command, reply) => {
      const line = firstLine(reply);
      if (refusals.shape(line, command) === always) return false;
      // The same answer in nearly every room says nothing about this one.
      if (!everywhere.has(line) || names.has(single(word))) return true;
      known = known || near.map((thing) => firstLine(steadily(`examine ${thing.noun}`)));
      return known.filter((one) => one === line).length === 1;
    };
  }

  // The words of a text that may be links.
  const wordsIn = (text) => [...new Set(text.toLowerCase().match(WORD) || [])]
    // "contains" is "container" for a game that reads six letters
    .filter((word) => word !== 'contains' && nouns.has(word.slice(0, data.wordLength)));
  const wordsWork = () => Boolean(engine.waiting === 'line' && data.refusals && !isDark(rooms.get(here)));
  function tryWord(word) {
    const command = `examine ${word}`, reply = ask(command).trim();
    const understood = /\bwhich\b.*\bmean\b/i.test(reply) || !refusals.refused(command, reply);
    present = present || (understood && isHere());
    known.set(word, understood && present(word, command, reply) ? reply : '');
  }
  // Those of the box, before it opens; unless the game is so slow that the player would wait too long.
  function tryWordsOf(text) {
    const until = performance.now() + (tv ? 900 : 200);
    if (wordsWork()) for (const word of wordsIn(text)) if (!known.get(word) && performance.now() < until) tryWord(word);
  }

  // Try all words that were said here, a few at a time, so that the page never stops for it.
  // again: nothing has moved, so those that are known stay so.
  function findWords(again = false) {
    const mine = finding = {};
    if (!again) known = new Map();
    present = null;
    delete document.body.dataset.words; // tells tests when the words are known
    if (!wordsWork()) {
      document.body.dataset.words = 0;
      return;
    }
    const words = wordsIn([description, ...turnsHere().reverse().map((turn) => plainText(turn.output))].join('\n')).slice(0, 80);
    const some = () => {
      const start = performance.now();
      while (words.length && performance.now() - start < 12) {
        const word = words.shift();
        if (!known.has(word)) tryWord(word);
      }
      if (words.length) { whenIdle(some, () => finding === mine); return; }
      document.body.dataset.words = [...known.values()].filter(Boolean).length;
      showLog();
      if (told && linksIn(told) !== told.links) showSaid();
      if (tv) prepare([...things, ...bag]);
    };
    // What isHere() may need for the next box.
    const prepare = (left) => whenIdle(() => {
      steadily(`examine ${left.shift().noun}`);
      if (left.length) prepare(left);
    }, () => finding === mine && left.length);
    afterwards(some, () => finding === mine);
  }
  const linksIn = ({ lines }) => wordsIn(lines.map((line) => line.map((piece) => piece.text).join('')).join('\n')).filter((word) => known.get(word)).join();

  // The thing that some words of the story name.
  function named(words) {
    const all = words.toLowerCase().split(/\s+/), last = all[all.length - 1];
    const parts = (thing) => `${thing.name} ${thing.noun}`.toLowerCase().split(/[^a-z'-]+/);
    const score = (thing) => (parts(thing).includes(last) ? all.filter((w) => parts(thing).includes(w)).length : 0);
    const best = [...things, ...bag].sort((a, b) => score(b) - score(a))[0];
    return best && score(best) ? best : { name: words.toLowerCase(), noun: words.toLowerCase(), actions: [] };
  }

  // Whether some words of a reply name what the command was about: that is no link there.
  const single = (word) => word.toLowerCase().replace(/(es|s)$/, '');
  function ownWords(command, near = [...things, ...bag]) {
    const own = (command.match(WORD) || []).map(single), text = command.toLowerCase();
    const subjects = near.filter((thing) => [thing.noun, thing.short].some((noun) => noun &&
      (` ${text} `).includes(` ${noun.toLowerCase()} `))).map((thing) => thing.object || thing.noun);
    // "doorway" in the description of a door: the game says the same of both.
    const replies = () => (text.match(WORD) || []).map((word) => known.get(word)).filter(Boolean);
    return (words) => {
      const thing = named(words), last = words.split(' ').pop();
      return own.includes(single(last)) || subjects.includes(thing.object || thing.noun) || replies().includes(known.get(last.toLowerCase()));
    };
  }

  // The room, when its name is clicked: what can be done with a room is to look and to leave.
  function roomItself() {
    const words = (placeName().match(WORD) || []).reverse();
    const word = words.find((one) => known.get(one.toLowerCase())), noun = (word || words[0] || 'here').toLowerCase();
    return { name: placeName(), noun, room: true,
      actions: ['look', ...(word ? [`examine ${noun}`] : [])] };
  }
  // Whether words at a place in a text only name the room: "You are in the living room."
  function namesRoom(text) {
    const name = placeName().toLowerCase(), low = text.toLowerCase(), found = [];
    if (!name) return () => false;
    for (let at = low.indexOf(name); at >= 0; at = low.indexOf(name, at + 1)) found.push(at);
    // "Forest Path" is a path, but "West of House" is not a house.
    const kind = /\b(of|near|behind|in|on|at|by|to|under|above|below|inside|outside|before|beside)\b/.test(name) ? ''
      : single((name.match(WORD) || ['']).pop());
    return (words, from) => single(words.split(' ').pop()) === kind ||
      found.some((at) => from >= at && from + words.length <= at + name.length);
  }

  // Put text into an element, with the known words as links, except where skip(words).
  function putText(element, text, skip = () => false) {
    const ofRoom = namesRoom(text);
    let done = 0;
    const found = [...text.matchAll(WORD)].map((m) => ({ from: m.index, to: m.index + m[0].length,
      reply: known.get(m[0].toLowerCase()) })).filter((m) => m.reply);
    for (let i = 0; i < found.length; i++) {
      let last = i; // "trophy case" is one thing: both words get the same reply
      while (last + 1 < found.length && found[last + 1].reply === found[i].reply &&
        text.slice(found[last].to, found[last + 1].from) === ' ') last++;
      const words = text.slice(found[i].from, found[last].to);
      if (skip(words) || ofRoom(words, found[i].from)) { i = last; continue; }
      const link = button(words, () => {
        const box = link.getClientRects()[0]; // not where the click was: a remote control has no such point
        asking = link.closest('#box') ? { box: told, words } : null;
        pick(named(words), box.left, box.bottom + 4);
        if (!$('menu').hidden) placeBelow(box);
      });
      link.className = 'word';
      link.tabIndex = -1; // there may be many: the buttons and the typed command do the same
      element.append(text.slice(done, found[i].from), link);
      done = found[last].to;
      i = last;
    }
    element.append(text.slice(done));
  }

  // ---- the text, the buttons and the status line

  function button(text, run) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.addEventListener('click', run);
    return element;
  }

  // Glk styles, see style_mappings in ifvms.js: bold, italic and fixed width.
  const STYLES = { 1: 'italic', 2: 'mono', 4: 'bold', 5: 'bold italic', 6: 'bold italic mono',
    9: 'bold mono', 10: 'italic mono' };
  const cleaned = (text) => text.replace(/\n>+\s*$/, '\n').replace(/\n{3,}/g, '\n\n');

  function turnElement(turn, current) {
    const element = document.createElement('div'), own = ownWords(turn.command);
    element.className = 'turn';
    if (turn.command) {
      const said = document.createElement('span');
      said.className = 'said';
      said.textContent = capital(turn.command);
      element.append(said);
    }
    turn.output.forEach((part, i) => {
      let text = i === turn.output.length - 1 ? cleaned(part.text).trimEnd() : cleaned(part.text);
      if (i === 0) text = text.replace(/^\s+/, '');
      if (!text) return;
      const span = document.createElement('span');
      span.className = STYLES[part.style] || '';
      // Text only: nothing in a game can become markup.
      if (current) putText(span, text, own);
      else span.textContent = text;
      element.append(span);
    });
    return element;
  }

  // ---- on the picture: a box with what just happened

  let description = saved.description || '', told = null; // told: {lines, icon} in the box
  const bare = (line) => line.replace(/^[<\s[]+|[>\s\]]+$/g, '').toLowerCase();
  function isTitle(line) {
    const name = placeName().toLowerCase(), text = bare(line);
    return Boolean(name) && text.startsWith(name) && /^($|,| \(| -|:)/.test(text.slice(name.length));
  }

  // What is to be seen here now; as the game told it on arrival if it does not say now.
  let described = saved.described || null; // the room that `description` is about
  let carriedOff = false; // whether the game takes the player away who only looks
  function describeRoom() {
    const room = rooms.get(here), after = (lines) => {
      const at = lines.findIndex(isTitle);
      return at < 0 ? '' : lines.slice(at + 1).join('\n');
    };
    const text = engine.describe();
    carriedOff = engine.strayed;
    unlit = Boolean(room && room.titled) && !text.toLowerCase().includes(room.name.toLowerCase()) &&
      /\b(dark(ness)?|pitch[ -]?black|(can('|no)?t|unable to) see)\b/i.test(text);
    // Some games open with a scene and do not say where that is; LOOK does.
    if (room && room.titled && !unlit && isDark(room) && text.toLowerCase().includes(room.name.toLowerCase())) {
      seen.set(here, `${seen.get(here) || ''}\n${text.toLowerCase()}`);
    }
    turns[turns.length - 1].dark = isDark(room);
    const now = after(text.split('\n')) ||
      (isDark(room) || (!(room && room.titled) && text.trim().length > 40 && !refusals.refused('look', text)) ? text : '');
    if (!now && described === here && description) return; // it does not say it now, as in a conversation
    described = here;
    description = cleaned(now || turnsHere().map((turn) => after(plainText(turn.output).split('\n')))
      .filter((lines) => lines.trim()).pop() || '').replace(/[\s>]+$/, '').replace(/^\s*\n/, '');
    Object.assign(state, { description, described });
  }

  // The lines of a reply as [{text, style}]. all: also the description of the room, with its
  // name in front; otherwise the picture shows it, and "look" tells it.
  function news(turn, arrived, all) {
    const lines = [[]];
    for (const { text, style } of turn.output) {
      text.split('\n').forEach((piece, i) => {
        if (i) lines.push([]);
        if (piece) lines[lines.length - 1].push({ text: piece, style });
      });
    }
    const whole = (line) => line.map((piece) => piece.text).join('').trim();
    if (all) {
      const at = lines.findIndex((line) => isTitle(whole(line)));
      const next = at < 0 ? null : lines.slice(at + 1).find((line) => whole(line));
      if (next) {
        lines.splice(at, lines.indexOf(next) - at);
        next.unshift({ text: '', place: true });
      }
    }
    const known = all ? new Set() : arrived || lines.some((line) => isTitle(whole(line)))
      ? new Set(description.split('\n').map((line) => line.trim())) : new Set();
    const left = lines.filter((line) => !whole(line) || !(known.size && (known.has(whole(line)) || isTitle(whole(line)))));
    const empty = (line) => !line || /^>?$/.test(whole(line));
    while (left.length && empty(left[left.length - 1])) left.pop();
    const end = left.length && left[left.length - 1]; // "... (Y is affirmative): >"
    if (end) end[end.length - 1] = { ...end[end.length - 1], text: end[end.length - 1].text.replace(/\s*>+\s*$/, '') };
    return left.filter((line, i) => !empty(line) || (i && !empty(left[i - 1])));
  }

  // A deep male voice reads the box: see web/voice.js. Browsers stay silent until the first click or key: then the
  // opening text is read. A television does not.
  let unread = '';
  const hush = () => narrator.cancel();
  function speak(text) {
    hush();
    unread = '';
    if (!state.voice || state.text) return;
    unread = !tv && navigator.userActivation && !navigator.userActivation.hasBeenActive ? text : '';
    if (unread) return;
    const plain = text.replace(/\(c\)/gi, '').replace(/[<>\[\]*_=|~^#]+/g, ' ').replace(/-{2,}/g, ', ');
    // One sentence or two at a time, so that the first is heard soon.
    for (const piece of plain.split(/\n\s*\n/).flatMap((part) => part.replace(/\s+/g, ' ').match(/.{1,220}(?=[.!?:;]["'”’)]*\s|$)\S*|.{1,220}(\s|$)/g) || [])) {
      if (/[a-z0-9]/i.test(piece)) narrator.speak(piece.trim());
    }
  }
  function showVoice() {
    const none = !narrator.works();
    $('voice').disabled = none;
    $('voice').checked = state.voice && !none;
    $('voiceLabel').title = none ? 'Nothing is read aloud: the voice could not be loaded' : 'Read the messages aloud';
  }
  document.addEventListener('narrator', showVoice);
  addEventListener('pagehide', hush);
  for (const kind of ['click', 'keyup']) addEventListener(kind, () => { if (unread) speak(unread); });
  $('sounds').checked = state.sounds;
  $('sounds').addEventListener('change', () => {
    state.sounds = $('sounds').checked;
    play('take');
    followStory();
    save();
  });
  $('voice').addEventListener('change', () => {
    state.voice = $('voice').checked;
    if (state.voice) speak('I will read to you.'); else hush();
    save();
  });

  // The turn that has just happened. near: the things that were there before it.
  function tell(command, near, from = here, under = null) { // under: the box to go back to, see closeBox()
    const turn = turns[turns.length - 1], arrived = turns.length === 1 || here !== from;
    const look = /^l(ook)?$/i.test(command.trim()), room = rooms.get(here);
    // At the end of a game one cannot look around any more.
    const lines = news(turn, arrived, look || atTheEnd() || (arrived && turns.length > 1 && (!(room && room.image) || isDark(room)))), text = lines.map((line) => line.map((piece) => piece.text).join('')).join('\n');
    const all = [...near, ...things, ...bag];
    if (!$('grid').hidden) { // a menu, or a title card such as "RED"
      const card = $('grid').textContent.split('\n').map((line) => [{ text: line, style: text ? 2 : 0 }]);
      lines.unshift(...card, ...(text ? [[]] : []));
    }
    tryWordsOf(text);
    told = { lines, own: ownWords(command, all), icon: turns.length === 1 || !text ? null : iconFor(command.toLowerCase(), text, all, from),
      under: arrived || atTheEnd() ? null : under };
    showSaid();
    if ($('box').hidden && told.under) { backTo(told.under); return; }
    // After "look" its name belongs to what is read.
    const mine = told, read = () => { if (told === mine) speak(`${$('name').querySelector('button') ? `${$('name').textContent}: ` : ''}${$('said').textContent}`); };
    if ($('box').hidden) hush(); else if (tv) afterPaint(read); else read();
  }
  function showSaid() {
    if (!told) return;
    told.links = linksIn(told);
    const asksKey = engine.waiting === 'char', over = atTheEnd();
    $('said').replaceChildren();
    $('name').textContent = engine.error || isDark(rooms.get(here)) ? '' : placeName().trim();
    told.lines.forEach((line, i) => {
      if (i) $('said').append('\n');
      for (const { text, style, place } of line) {
        if (place) { // it is on the frame, and opens the menu of the place
          const name = button(placeName().trim(), () => {
            const box = name.getBoundingClientRect();
            pick(roomItself(), box.left, box.bottom + 4);
          });
          name.className = 'word place';
          $('name').replaceChildren(name);
          continue;
        }
        const span = document.createElement('span');
        span.className = STYLES[style] || '';
        putText(span, text, told.own);
        $('said').append(span);
      }
    });
    if (engine.error) $('said').textContent = `The game stopped: ${engine.error}.`;
    if ($('icon').firstChild !== told.icon) $('icon').replaceChildren(...(told.icon ? [told.icon] : []));
    $('box').classList.toggle('long', $('said').textContent.length > 260);
    showBox(told.lines.length || asksKey || over);
  }
  // First what has happened, then where to go: the arrows come when the box is closed.
  function showBox(open) {
    $('box').hidden = !open;
    $('arrows').classList.toggle('later', Boolean(open));
  }
  // Whether there was one to close.
  function closeBox() {
    const open = !$('box').hidden && !state.text && engine.waiting === 'line';
    if (open) {
      const under = told && told.under;
      showBox(false);
      told = null;
      hush();
      if (under) backTo(under); else glitter();
      followStory();
    }
    return open;
  }
  // Who clicks a word in a box and "Examine" reads what is said about that, and then goes on reading.
  let asking = null; // {box: what `told` was, words: the link in it}
  function backTo({ box, words }) {
    told = box;
    $('box').classList.remove('waits');
    showSaid();
    const link = [...$('said').querySelectorAll('button')].find((one) => one.textContent === words);
    if (tv && link) link.focus();
  }
  $('box').addEventListener('click', (event) => {
    if (event.target.closest('button')) return;
    if (engine.waiting === 'char') anyKey();
    else closeBox();
  });
  for (const element of document.querySelectorAll('.ended')) {
    element.addEventListener('click', () => (element.dataset.does !== 'undo' ? restart() : state.text ? undo() : showSaves()));
  }

  // The picture for the box: of the thing in the command, else of the first one in the reply.
  function iconFor(command, text, near, from) {
    if (/^(i|inventory|l|look)$/.test(command.trim())) return null;
    // In a reply only the full name counts: a trap door is not the wooden door.
    const at = (where, thing) => {
      const names = where === command ? [thing.name, thing.noun, thing.short].filter(Boolean) : [thing.name];
      const found = names.map((name) => where.search(new RegExp(`\\b${name.toLowerCase().replace(/[^a-z0-9 ]/g, '.')}`)));
      return Math.min(...found.filter((place) => place >= 0), Infinity);
    };
    const first = (where) => near.map((thing) => ({ thing, at: at(where, thing) }))
      .filter((one) => one.at < Infinity).sort((a, b) => a.at - b.at || b.thing.name.length - a.thing.name.length)
      .map((one) => iconOf(one.thing, command, text, from)).find(Boolean);
    return first(command) || (WAYS.includes(SHORT[command] || command) || here !== from ? first(text.toLowerCase()) : null) || null;
  }
  function iconOf(thing, command, text, from) {
    const inside = everyObject.filter((object) => thing.object && engine.parent(object) === thing.object);
    const said = (object) => everyThing.some((one) => one.object === object && nounSeen(one.noun, text.toLowerCase()));
    const open = data.opened && !/\bclosed?\b/i.test(`${command} ${text}`) && data.opened.objects.find(([object, contents]) =>
      object === thing.object && contents.every((one) => inside.includes(one)) && contents.some(said));
    if (open) return sheetPiece(open[2]);
    const own = spriteOf.get(thing.object), cut = own && !own.being ? null : cutOut(thing, from);
    const drawing = cut ? null : drawingOf(thing);
    if (!cut) return drawing;
    const found = inside.filter(said).map((object) => drawingOf({ object })).find(Boolean);
    if (!found) return cut;
    const both = document.createElement('div');
    found.classList.add('inside');
    both.append(cut, found);
    return both;
  }
  // The part of the room's picture that shows a thing.
  function cutOut(thing, from) {
    const room = [here, from].map((id) => rooms.get(id)).find((one) => one && one.image && views.has(one.id) &&
      (thing.map ? one.things.some((other) => other.map === thing.map && other.name === thing.name)
        : views.get(one.id).added.has(thing.object)));
    if (!room) return null;
    // As it is now, but not as it is without this thing.
    const shown = views.get(room.id).shown.filter((change) => !change.gone.includes(thing.object));
    const { map, added } = viewOf(room, shown, []), number = placeOf(thing, added), { mapWidth: width, mapHeight: height } = room;
    if (!largest.has(map)) largest.set(map, new Map());
    if (!largest.get(map).has(number)) largest.get(map).set(number, largestOf(map, width, height, number));
    const best = largest.get(map).get(number);
    if (!best) return null;
    const { left, right, top, bottom } = best;
    const side = Math.min(height, Math.max(right - left, bottom - top, height / 6) * 1.15);
    const x = Math.max(0, Math.min(width - side, (left + right - side) / 2));
    const y = Math.max(0, Math.min(height - side, (top + bottom - side) / 2));
    const canvas = document.createElement('canvas'), pixels = data.width / width;
    canvas.width = canvas.height = 224;
    paint(canvas, room, shown, x * pixels, y * pixels, side * pixels);
    return canvas;
  }
  // The largest region of a thing in an object map, as there may be two windows: {left, right, top, bottom}, or null.
  const largest = new WeakMap(); // object map: {number: that}
  function largestOf(map, width, height, number) {
    const done = new Uint8Array(map.length), next = new Int32Array(map.length), extent = extentsOf(map, width).get(number);
    let best = null;
    for (let i = extent ? extent.top * width : map.length; i < map.length && i < (extent.bottom + 1) * width; i++) {
      if (map[i] !== number || done[i]) continue;
      const one = { size: 0, left: width, right: 0, top: height, bottom: 0 };
      let count = 1;
      next[0] = i;
      done[i] = 1;
      for (; one.size < count; one.size++) {
        const j = next[one.size], x = j % width, y = (j - x) / width;
        if (x < one.left) one.left = x;
        if (x > one.right) one.right = x;
        if (y < one.top) one.top = y;
        if (y > one.bottom) one.bottom = y;
        if (x > 0 && map[j - 1] === number && !done[j - 1]) { done[j - 1] = 1; next[count++] = j - 1; }
        if (x < width - 1 && map[j + 1] === number && !done[j + 1]) { done[j + 1] = 1; next[count++] = j + 1; }
        if (y > 0 && map[j - width] === number && !done[j - width]) { done[j - width] = 1; next[count++] = j - width; }
        if (y < height - 1 && map[j + width] === number && !done[j + width]) { done[j + width] = 1; next[count++] = j + width; }
      }
      if (!best || one.size > best.size) best = one;
    }
    return best;
  }
  // Draws a part of a room's picture, with what has changed. x, y, across: in its pixels.
  // placed: what lies there, see arrange().
  function paint(canvas, room, changes, x = 0, y = 0, across = data.width, placed = []) {
    // What is on the page needs not be read again.
    const those = $('changes').dataset.room === String(room.id) ? $('changes').children : [];
    const ready = (element) => (element && element.complete && element.naturalWidth ? element : null);
    const layers = [{ image: room.image, box: [0, 0, data.width, data.height], drawn: picture.dataset.room === String(room.id) && ready(picture) },
      ...changes.map((change) => ({ ...change, drawn: ready(those[room.changes.indexOf(change)]) })), ...placed.map((one) => (
      { drawn: litSprite(room, one), box: [one.left, one.top, one.left + one.width, one.top + one.height] }))];
    const scale = canvas.width / across, context = canvas.getContext('2d');
    return Promise.all(layers.map((layer) => {
      if (layer.drawn) return layer.drawn;
      const image = new Image();
      image.src = layer.image;
      return image.decode().then(() => image);
    })).then((images) => images.forEach((image, i) => {
      const [left, top, right, bottom] = layers[i].box;
      context.drawImage(image, (left - x) * scale, (top - y) * scale, (right - left) * scale, (bottom - top) * scale);
    }), () => {});
  }

  // ---- going back: a picture for every time that the player came into a room

  const small = new Map(); // a room and its changes: the drawing
  const whenSeen = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      whenSeen.unobserve(target);
      const { room, changes, lying } = target.turn, canvas = target.querySelector('canvas');
      const key = JSON.stringify([room, changes.map((one) => rooms.get(room).changes.indexOf(one)), lying]);
      if (!small.has(key)) {
        const placed = lying.length ? viewOf(rooms.get(room), changes, lying).placed : [];
        small.set(key, paint(canvas, rooms.get(room), changes, 0, 0, data.width, placed).then(() => canvas));
      }
      else small.get(key).then((done) => canvas.getContext('2d').drawImage(done, 0, 0));
    }
  });
  function showSaves() {
    if (!state.history.length && !state.ahead.length) return;
    closeMenu();
    hush();
    const path = [...turns, ...later], now = state.history.length, cards = $('cards');
    const last = path.reduce((found, turn, i) => (i <= now && comesIn(path, i) ? i : found), 0);
    const card = (turn, at, title, note) => {
      const button = document.createElement('button'), room = rooms.get(turn.room), name = document.createElement('b');
      const about = document.createElement('span');
      button.type = 'button';
      button.turn = turn;
      button.dataset.at = at;
      name.textContent = title;
      about.textContent = [note, at ? `Move ${at}` : 'The beginning', score(turn.grid.split('\n').filter((line) => line.trim()))]
        .filter(Boolean).join(' · ');
      if (room && room.image) {
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = Math.round((320 * data.height) / data.width);
        canvas.classList.toggle('dark', turn.dark);
        button.append(canvas);
        whenSeen.observe(button);
      } else {
        const blank = document.createElement('i');
        blank.textContent = title;
        button.append(blank);
      }
      button.append(name, about);
      button.addEventListener('click', () => { $('saves').close(); turnTo(at); });
      return button;
    };
    const nameOf = (turn) => (rooms.has(turn.room) ? rooms.get(turn.room).name : turn === path[0] ? 'The beginning' : 'Elsewhere');
    cards.replaceChildren();
    if (now) {
      const back = moveFrom(now, -1);
      const before = card(path[back], back, 'One move back', `Before “${path[back + 1].command || 'Continue'}”`);
      before.classList.add('one');
      cards.append(before);
    }
    for (let i = path.length - 1; i >= 0; i--) {
      if (!comesIn(path, i) || (i === now && i === last)) continue;
      const one = card(path[i], i, nameOf(path[i]), i > now ? 'Later' : i === last ? 'This room' : '');
      one.classList.toggle('later', i > now);
      cards.append(one);
    }
    $('saves').showModal();
    cards.scrollTop = 0;
    const first = cards.querySelector('button:not(.later)');
    if (first) first.focus({ focusVisible: false });
  }
  $('saves').addEventListener('click', (event) => { // also on what is around it
    if (event.target === $('saves') || event.target.closest('#leave')) $('saves').close();
  });

  function showLog() {
    if (tv) return;
    const log = $('log'), now = turnsHere();
    log.replaceChildren(...turns.slice(-SHOWN_TURNS).map((turn) => turnElement(turn, now.includes(turn))));
    [...log.children].slice(0, -1).forEach((element) => element.classList.add('old'));
    if (engine.error) {
      const problem = document.createElement('p');
      problem.textContent = `The game stopped: ${engine.error}. Use Undo or Restart.`;
      log.append(problem);
    }
    if (log.lastChild) log.scrollTop = log.lastChild.offsetTop - log.offsetTop - 14;
  }

  function clearBox() {
    if (walking) walking();
    told = null;
    showBox(false);
    hush();
  }

  function show(arrived) {
    clearBox();
    steady.clear();
    describeRoom();
    lookForBeings();
    lookAround();
    findWays();
    findWords();
    showRoom(arrived);
    showLog();
    showStatus();
  }
  let shown = ''; // what the picture and the bag were made of
  const madeOf = () => JSON.stringify([unlit, description, [...noticed], things, bag, sprites.map(isLit)]);
  function showRoom(arrived) {
    shown = madeOf();
    setScene(arrived);
    showStrip();
    showArrows();
  }
  // When nothing has moved: the box is there already, and mostly this finds nothing new.
  function lookAgain() {
    const turn = turns[turns.length - 1];
    present = null;
    afterwards(() => {
      describeRoom();
      lookForBeings();
      lookAround();
      if (madeOf() !== shown) showRoom(false);
      findWays();
      findWords(true);
    }, () => turns[turns.length - 1] === turn);
  }

  function showStatus() {
    const grid = turns[turns.length - 1].grid.split('\n').filter((l) => l.trim());
    const last = turns[turns.length - 1];
    const card = grid.length > 2 || (engine.waiting === 'char' && !plainText(last.output).trim());
    const indent = Math.min(...grid.map((line) => line.search(/\S/)));
    $('grid').hidden = !card || !grid.length;
    $('grid').textContent = card ? grid.map((line) => line.slice(indent).trimEnd()).join('\n') : '';

    const asksKey = engine.waiting === 'char', over = atTheEnd();
    for (const element of document.querySelectorAll('.continue')) element.hidden = !asksKey || choices().length > 0;
    for (const element of document.querySelectorAll('.ended')) element.hidden = !over;
    $('typed').disabled = !engine.waiting; // some games still take a word: "amusing"
    $('typed').placeholder = over ? 'The game has ended' : asksKey ? 'Press a key, or type one' : 'Type any command';
    $('past').hidden = !state.history.length && !state.ahead.length;

    if (data.score) countPoints(grid, over);
    showProgress(grid);
  }
  let inCorner = null, atFirst = 0, telling = 0; // the score on the page, and how many turns there were when it was opened
  function showProgress(grid) {
    const now = score(grid), share = progress();
    $('progress').textContent = share && `(${state.progress}%)`;
    $('status').textContent = [placeName(), now, share].filter(Boolean).join('  ·  ');
    if (inCorner === null) atFirst = turns.length;
    else if (now && now !== inCorner && turns.length !== atFirst) { // in the place of the name, for a moment
      $('score').textContent = now;
      $('bar').classList.add('scored');
      clearTimeout(telling);
      telling = setTimeout(() => $('bar').classList.remove('scored'), 4000);
    }
    inCorner = now;
  }

  // "Score: 10  Moves: 3" from the game's own status line, when it has one.
  function score(grid) {
    const line = grid[0] || '', named = line.match(/score:?\s*(-?\d+)/i);
    if (data.score && !named) return `Score: ${counted}`; // "2/40" may be anything
    const found = named || line.match(/\s(-?\d+)\/\d+\s*$/);
    return found ? `Score: ${found[1]}` : '';
  }
  // The number next to the highest possible one in what a game says of its score. The same as read() in score.py.
  function pointsIn(text) {
    const { most, before } = data.score, found = [], number = /(^|[^\w.])(-?\d+)(?!\w)/g;
    for (let match = number.exec(text); match; match = number.exec(text)) found.push({ from: match.index + match[1].length, to: number.lastIndex, is: Number(match[2]) });
    let best = null, least = Infinity;
    for (let i = 1; i < found.length; i++) {
      const [a, b] = [found[i - 1], found[i]];
      if ((before ? b : a).is === most && b.from - a.to < least) { least = b.from - a.to; best = (before ? a : b).is; }
    }
    return best;
  }
  // What the player has now: from the game's status line, from its last words, or it is asked when there is time.
  let counted = 0;
  function countPoints(grid, over) {
    const turn = turns[turns.length - 1], line = (grid[0] || '').match(/score:?\s*(-?\d+)/i);
    if (line) counted = Number(line[1]);
    if (over) counted = Math.max(counted, pointsIn(plainText(turn.output)) || 0);
    if (!line && !over) afterwards(() => {
      const now = pointsIn(ask(data.score.command)), before = state.progress;
      if (now === null || now === counted) return;
      counted = now;
      showProgress(grid);
      if (state.progress !== before) saveSoon();
    }, () => turns[turns.length - 1] === turn);
  }
  // By the game's own score, if it says how many points there can be. Otherwise a rough guess: the share of the other
  // rooms that were visited, so it begins with 0. It never goes down.
  function progress() {
    const by = data.score ? 'score' : rooms.size > 1 ? 'rooms' : 'nothing'; // with one room there is nowhere to go
    if (state.by !== by) Object.assign(state, { by, progress: 0 });
    if (by === 'nothing') { delete state.progress; return ''; }
    const share = data.score ? counted / data.score.most : (visited.size - 1) / (rooms.size - 1);
    state.progress = Math.max(state.progress, Math.min(100, Math.round(100 * share)));
    return `Progress: ${state.progress}%`;
  }

  // ---- controls

  $('command').addEventListener('submit', (event) => {
    event.preventDefault();
    const command = $('typed').value.replace(/\s+/g, ' ').trim();
    if (!command && engine.waiting !== 'char') return;
    $('typed').value = '';
    act(command);
  });
  for (const element of document.querySelectorAll('.continue')) {
    element.addEventListener('click', anyKey);
  }
  $('past').addEventListener('click', showSaves);
  $('highlight').checked = state.highlight;
  $('highlight').addEventListener('change', () => {
    state.highlight = $('highlight').checked;
    showNames();
    showSpots();
    drawGlow();
    save();
  });

  $('tools').addEventListener('change', ({ target }) => { // after a click, the keys are for the game again
    if (!target.matches(':focus-visible')) target.blur();
  });

  // The line to type in, on the picture for one command. In the text mode it is always there.
  let typing = false;
  function openLine(open) {
    typing = open && !state.text;
    document.body.classList.toggle('open', typing);
    if (!open && $('panel').contains(document.activeElement)) document.activeElement.blur();
  }
  function type() {
    openLine(true);
    $('typed').focus();
  }

  // Pictures or text: the button in the upper right corner swaps them.
  function showMode() {
    const { text } = state, name = text ? 'Pictures instead of text' : 'Text instead of pictures';
    document.body.classList.toggle('text', text);
    $('swap').title = name;
    $('swap').setAttribute('aria-label', name);
    (text ? $('actions') : $('over')).append($('choices'), $('sentence'));
  }
  $('swap').addEventListener('click', () => {
    closeMenu();
    openPouch(false);
    openLine(false);
    hush();
    if (walking) walking();
    state.text = !state.text;
    showMode();
    showLog(); // which only now has a size
    showStrip();
    $('swap').blur();
    if (!state.text) { showSpots(); showArrows(); glitter(); } // around the buttons, which are there again
    else if (!matchMedia('(pointer: coarse)').matches) $('typed').focus(); // that would open the keyboard of a phone
    followStory();
    save();
  });

  document.body.style.setProperty('--ratio', data.width / data.height);
  showMode();
  showVoice();
  document.body.inert = true;
  loadSprites().then(resume).then(() => {
    document.body.inert = false;
    show(true);
    // The story begins, or it was left at a question.
    if (!state.history.length || engine.waiting !== 'line') tell('', []);
    if (tv) followStory(); // others want a click first
    else if (state.voice && !state.text) whenIdle(narrator.start, () => true);
    save();
  });
});
