// Music for a game, by its genre. It is composed while it plays, so there are no files and no composer to ask,
// and it follows the story: see mood(). `out` is an AudioContext, or an OfflineAudioContext to record it. A television
// plays recordings of it instead: see src/lg/music.py.
const Music = (() => {
  'use strict';
  // The first word that is found in the genre decides: "Fantasy, Humor" is fantasy.
  const GENRES = {
    fantasy: /fantas|zork|cave|dungeon|adventure|myth|histor/i, mystery: /myster|detective|crime|noir|thriller|espionage/i,
    science: /science|sci-?fi|space|cyber/i, western: /west/i, children: /child|humou?r|comed|fairy|colleg|school|puzzle/i,
    horror: /horror|gothic|lovecraft/i, calm: /life|romance/i };
  const MINOR = [0, 2, 3, 5, 7, 8, 10], MAJOR = [0, 2, 4, 5, 7, 9, 11];
  // root: a MIDI note. chords: steps of the scale, one for each bar. pad: [wave, how bright, how loud].
  // arp, bass: [beat, tone of the chord] to be played in each bar; lead: a melody of its own.
  const STYLES = {
    fantasy: { root: 50, scale: [0, 2, 3, 5, 7, 9, 10], chords: [0, 6, 3, 0, 2, 6, 3, 4], beat: .56, meter: 6, pad: ['triangle', 900, .022],
      arp: ['pluck', 12, .05, [[0, 0], [1, 1], [2, 2], [3, 3], [4, 2], [5, 1]]], bass: [.06, [[0, 0]]], lead: ['whistle', 24, .016] },
    mystery: { root: 48, scale: MINOR, chords: [0, 3, 0, 4, 5, 3, 1, 4], beat: .58, meter: 4, seventh: true, pad: ['triangle', 600, .014],
      arp: ['bell', 12, .022, [[1.66, 1], [2.66, 3], [3.66, 2]]], bass: [.085, [[0, 0], [1, 1], [2, 2], [3, 1]]], lead: ['bell', 24, .024] },
    science: { root: 45, scale: [0, 2, 4, 6, 7, 9, 11], chords: [0, 1, 0, 4], beat: 1.15, meter: 6, seventh: true, pad: ['sawtooth', 520, .014],
      arp: ['bell', 24, .014, [[.5, 3], [2, 1], [3.25, 2], [4.75, 0]]], bass: [.05, [[0, 0]]], lead: ['bell', 36, .012] },
    western: { root: 52, scale: MINOR, chords: [0, 0, 6, 5, 0, 2, 6, 0], beat: .44, meter: 8, pad: ['triangle', 500, .009],
      arp: ['pluck', 0, .055, [[0, 0], [1, 2], [2, 3], [3, 2], [4, 1], [5, 2], [6, 3], [7, 2]]], bass: [.06, [[0, 0], [4, 2]]], lead: ['whistle', 24, .024] },
    children: { root: 55, scale: MAJOR, chords: [0, 3, 0, 4, 5, 3, 4, 0], beat: .36, meter: 8, pad: ['triangle', 700, .007],
      arp: ['pluck', 12, .035, [[1, 1], [1.5, 2], [3, 1], [3.5, 2], [5, 1], [5.5, 2], [7, 2]]], bass: [.07, [[0, 0], [2, 2], [4, 0], [6, 2]]], lead: ['bell', 24, .026] },
    horror: { root: 38, scale: [0, 1, 3, 5, 6, 8, 10], chords: [0, 0, 1, 0, 4, 1], beat: 1.5, meter: 5, pad: ['sawtooth', 260, .03],
      arp: ['bell', 37, .009, [[2.4, 1]]], bass: [.06, [[0, 0]]], lead: ['whistle', 36, .005] },
    calm: { root: 53, scale: MAJOR, chords: [0, 5, 3, 4, 2, 5, 1, 4], beat: .8, meter: 4, seventh: true, pad: ['triangle', 700, .014],
      arp: ['pluck', 0, .045, [[0, 0], [.5, 2], [1, 3], [2, 1], [3, 2]]], bass: [.05, [[0, 0]]], lead: ['pluck', 12, .05] },
  };
  // What the rooms around the player feel like (areas.feel) changes the style of the game, but it stays that style.
  // slower: how long a beat gets. bright, arp, lead: how much of it. scale: other notes from the same root.
  const FEELS = {
    plain: {}, calm: { slower: 1.12, bright: .8, arp: .8, lead: .7 }, cheerful: { slower: .88, bright: 1.25, scale: MAJOR },
    curious: { slower: 1.05, scale: [0, 2, 3, 5, 7, 9, 10], arp: .7 }, eerie: { slower: 1.3, bright: .55, scale: [0, 1, 3, 5, 7, 8, 10], arp: .4, lead: .4 },
    tense: { slower: .92, bright: .8, scale: MINOR, lead: .3, pulse: true }, sad: { slower: 1.28, bright: .7, scale: MINOR, arp: .6 },
    wonder: { slower: 1.1, bright: 1.35, scale: [0, 2, 4, 6, 7, 9, 11] },
  };
  function styleFor(genre, feel) {
    const style = STYLES[styleOf(genre)], { slower = 1, bright = 1, scale = style.scale, arp = 1, lead = 1, pulse = false } = FEELS[feel] || {};
    return { ...style, scale, beat: style.beat * slower, pad: [style.pad[0], style.pad[1] * bright, style.pad[2]], often: { arp, lead }, pulse };
  }
  const styleOf = (genre) => Object.keys(GENRES).map((name) => [(genre || '').search(GENRES[name]), name])
    .filter(([at]) => at >= 0).sort((a, b) => a[0] - b[0]).map(([, name]) => name)[0] || 'calm';
  const pitch = (note) => 440 * Math.pow(2, (note - 69) / 12);

  // only: "base" or "layer", to record them apart
  function start(out, genre, { loud = 1, only = '' } = {}) {
    let style = styleFor(genre), feel = 'plain', deep = false;
    const level = out.createGain();
    level.gain.value = loud;
    level.connect(out.destination);
    let bus = null, mood = 'story', bar = 0, next = 0, motif = [], timer = 0;

    // Everything of one mood goes through one filter and one echo, and ends together.
    function open(bright) {
      const filter = out.createBiquadFilter(), all = out.createGain(), echo = out.createDelay(1), back = out.createGain(), layer = out.createGain();
      Object.assign(filter, { type: 'lowpass' });
      filter.frequency.value = bright;
      echo.delayTime.value = Math.min(.9, style.beat * .75);
      back.gain.value = .32;
      filter.connect(all);
      filter.connect(echo);
      echo.connect(back);
      back.connect(echo);
      back.connect(all);
      all.connect(level);
      layer.gain.value = deep || only === 'layer' ? 1 : 0;
      layer.connect(filter);
      bus = { into: filter, all, layer, base: filter };
    }
    function shut(seconds) {
      if (!bus) return;
      const { all } = bus, now = out.currentTime;
      all.gain.setValueAtTime(1, now);
      all.gain.linearRampToValueAtTime(0, now + seconds);
      setTimeout(() => all.disconnect(), seconds * 1000 + 100);
      bus = null;
    }

    // from, to: how loud at first and at last; up: seconds until it is as loud as it gets.
    function wave(type, note, at, length, high, up, bend = 0) {
      const source = out.createOscillator(), gain = out.createGain();
      source.type = type;
      source.frequency.value = pitch(note);
      source.detune.value = bend;
      gain.gain.setValueAtTime(.0001, at);
      if (up < .05) { // struck
        gain.gain.exponentialRampToValueAtTime(high, at + up);
        gain.gain.exponentialRampToValueAtTime(.0001, at + length);
      } else {
        gain.gain.linearRampToValueAtTime(high, at + up);
        gain.gain.setValueAtTime(high, Math.max(at + up, at + length - up));
        gain.gain.linearRampToValueAtTime(.0001, at + length);
      }
      source.connect(gain);
      source.start(at);
      source.stop(at + length + .02);
      return { source, gain };
    }
    const VOICES = {
      pluck(note, at, high) {
        wave('triangle', note, at, 1.5, high, .006).gain.connect(bus.into);
        wave('sine', note + 12, at, .5, high * .35, .004).gain.connect(bus.into);
      },
      bell(note, at, high) {
        wave('sine', note, at, 2.6, high, .005).gain.connect(bus.into);
        wave('sine', note + 19, at, 1.1, high * .3, .004).gain.connect(bus.into);
      },
      whistle(note, at, high, length = 1) {
        const { source, gain } = wave('sine', note, at, length, high, Math.min(.12, length / 3)), shaking = out.createOscillator(), far = out.createGain();
        shaking.frequency.value = 5.2;
        far.gain.setValueAtTime(0, at);
        far.gain.linearRampToValueAtTime(14, at + length); // cents
        shaking.connect(far);
        far.connect(source.detune);
        shaking.start(at);
        shaking.stop(at + length);
        gain.connect(bus.into);
      },
    };
    function pad(notes, at, length, [type, bright, high]) {
      const filter = out.createBiquadFilter();
      Object.assign(filter, { type: 'lowpass' });
      filter.frequency.setValueAtTime(bright * .7, at);
      filter.frequency.linearRampToValueAtTime(bright * 1.25, at + length / 2);
      filter.frequency.linearRampToValueAtTime(bright * .7, at + length);
      filter.connect(bus.into);
      for (const note of notes) for (const bend of [-6, 6]) wave(type, note, at, length, high, Math.min(1.4, length / 3), bend).gain.connect(filter);
    }

    const step = (degree) => style.root + 12 * Math.floor(degree / style.scale.length) + style.scale[((degree % style.scale.length) + style.scale.length) % style.scale.length];
    // A few notes that come back, so that it is a melody: [beat, steps above the chord, beats].
    function invent() {
      motif = [];
      for (let beat = 0, at = [0, 2, 4][Math.floor(Math.random() * 3)]; beat < style.meter - .5;) {
        const long = style.meter / [4, 4, 2, 8 / 3][Math.floor(Math.random() * 4)];
        if (Math.random() < .85) motif.push([beat, at, Math.min(long, style.meter - beat)]);
        beat += long;
        at = Math.max(-2, Math.min(7, at + [-2, -1, -1, 1, 1, 2][Math.floor(Math.random() * 6)]));
      }
    }
    let singing = true;
    // One more quiet instrument, which is only heard by those who stay: long notes that go up and down with the chords.
    function extra(at, length, chord) {
      const [voice, high] = style.lead[0] === 'whistle' ? ['bell', .036] : ['whistle', .011], up = [2, 4, 2, 0, 4, 2, 7, 4][bar % 8];
      bus.into = bus.layer;
      VOICES[voice](step(chord + up) + 12, at + .02, high, length * .95);
      if (bar % 2) VOICES[voice](step(chord + up + 2) + 12, at + length / 2, high * .7, length * .45);
      bus.into = bus.base;
    }
    const BARS = {
      story(at) {
        const { beat, meter, arp, bass, lead } = style, length = beat * meter, chord = style.chords[bar % style.chords.length];
        const tones = [0, 2, 4, ...(style.seventh ? [6] : [7])].map((one) => step(chord + one));
        if (only !== 'base') extra(at, length, chord);
        if (only === 'layer') return length;
        pad(tones.slice(0, style.seventh ? 4 : 3), at, length * 1.2, style.pad);
        const human = () => Math.random() * .014;
        for (const [when, tone] of arp[3]) if (Math.random() < .9 * style.often.arp) VOICES[arp[0]](tones[tone] + arp[1], at + when * beat + human(), arp[2] * (.75 + Math.random() * .35));
        for (const [when, tone] of bass[1]) wave('triangle', tones[tone] - 12, at + when * beat, Math.min(length, 1.3), bass[0], .012).gain.connect(bus.into);
        if (bar % 16 === 2) invent();
        if (style.pulse) for (let i = 0; i < meter; i++) wave('triangle', tones[0] - 12, at + i * beat, .22, i ? .03 : .05, .01).gain.connect(bus.into);
        if (bar >= 2 && [2, 3, 4, 6, 7].includes(bar % 8) && (bar % 8 === 2 || singing)) {
          if (bar % 8 === 2) singing = Math.random() < style.often.lead;
          if (!singing) return length;
          for (const [when, steps, long] of motif) VOICES[lead[0]](step(chord + steps + (bar % 8 === 7 ? 1 : 0)) + lead[1] - 12, at + when * beat + human(), lead[2], long * beat * .95);
        }
        return length;
      },
      // Nothing can be seen: only something low, and a drop now and then.
      dark(at) {
        pad([style.root - 12, style.root - 5], at, 7.5, ['sawtooth', 170, .032]);
        if (Math.random() < .7) VOICES.bell(style.root + 24 + [0, 3, 7][Math.floor(Math.random() * 3)], at + 1 + Math.random() * 4, .012);
        return 6;
      },
      // A heart that beats, and two notes too close to each other.
      danger(at) {
        const beat = .3;
        for (let i = 0; i < 8; i++) wave('triangle', style.root - 12 + (bar % 4 === 3 && i > 5 ? 1 : 0), at + i * beat, .26, i % 4 ? .07 : .13, .01).gain.connect(bus.into);
        pad([style.root, style.root + 1, style.root + 6], at, 8 * beat * 1.1, ['sawtooth', 480, .012]);
        if (bar % 2) for (const [i, up] of [[1, 13], [2.5, 12], [4, 18]]) VOICES.pluck(style.root + up, at + i * beat, .035);
        return 8 * beat;
      },
    };
    // The end of the game, once, and then it is quiet.
    const ENDINGS = {
      lost(at) {
        [[0, 12], [.45, 11], [.9, 8], [1.35, 7], [1.95, 3], [2.7, 0]].forEach(([after, up]) => VOICES.pluck(style.root + up, at + after, .1));
        pad([style.root - 12, style.root, style.root + 3, style.root + 7], at + 2.7, 4.5, ['sawtooth', 380, .022]);
      },
      won(at) {
        [[0, 0], [.16, 4], [.32, 7], [.48, 12], [.8, 7], [.96, 12], [1.12, 16], [1.28, 19]].forEach(([after, up]) => VOICES.bell(style.root + 12 + up, at + after, .07));
        pad([style.root, style.root + 4, style.root + 7, style.root + 12], at + 1.28, 4.5, ['sawtooth', 900, .022]);
      },
    };

    function go(until) { // composes what has to be heard before that time
      while (bus && BARS[mood] && next < until) {
        next += BARS[mood](Math.max(next, out.currentTime + .05));
        bar++;
      }
      return { next, bar }; // for src/lg/music.py
    }
    // A page that is busy may come late, and one in the background only once a second.
    const tick = () => { if (next < out.currentTime) next = out.currentTime + .05; go(out.currentTime + 2.5); };
    return {
      style: styleOf(genre),
      go,
      // "story", "dark", "danger", "lost", "won", or "" for silence; and for the story what it feels like: see FEELS
      mood(name, now = feel) {
        const other = name === 'story' && now !== feel;
        if (name === mood && !other && (bus || !name)) return;
        shut(name === 'dark' ? 1.5 : other && mood === 'story' ? 3 : .5);
        if (other) { feel = now; style = styleFor(genre, feel); deep = false; }
        clearInterval(timer);
        mood = name;
        bar = 0;
        next = out.currentTime + .25;
        if (!name) return;
        open(name === 'dark' ? 700 : 5000);
        if (ENDINGS[name]) ENDINGS[name](next + .3);
        else { tick(); if (!('startRendering' in out)) timer = setInterval(tick, 800); }
      },
      deep(on) { // the player stays here
        if (on === deep) return;
        deep = on;
        if (bus) bus.layer.gain.setTargetAtTime(on ? 1 : 0, out.currentTime, on ? 2.5 : 1);
      },
      loud(value) { level.gain.setTargetAtTime(value * loud, out.currentTime, .4); },
    };
  }
  // The first notes of its scale that make a chord: other sounds in them fit the music.
  const chordOf = (genre, feel) => { const { root, scale } = styleFor(genre, feel); return [0, 2, 4].map((i) => root + scale[i]); };
  return { start, styleOf, chordOf, styles: Object.keys(STYLES), feels: Object.keys(FEELS) };
})();
