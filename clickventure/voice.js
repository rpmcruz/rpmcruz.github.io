// The narrator: Flite's voice "rms", a deep man's, a quarter faster than he spoke. See src/lg/speech/. The voices of
// browsers and systems are not used: often there is no man among them, or no voice at all, as on televisions.
'use strict';

const narrator = (() => {
  let worker = null, ready = false, broken = false, sound = null;
  let waiting = [], making = [], number = 0; // texts that are not speech yet, and the numbers of those that are being made
  let later = null; // when to look again whether the next text is needed
  let playing = [], until = 0; // sounds that are heard now or next, and the sample at which the last one ends

  function start() {
    if (worker) return;
    // A page that is a file cannot start a worker from a file, but it can from a text.
    const script = document.createElement('script');
    script.src = 'speech.js';
    script.onload = () => {
      worker = new Worker(URL.createObjectURL(new Blob([window.SPEECH])));
      delete window.SPEECH;
      worker.onmessage = ({ data }) => {
        if (data === 'ready') ready = true;
        else if (data.id === making[0]) { // else it was stopped
          play(data.samples);
          if (data.last) making.shift();
        }
        next();
      };
      worker.onerror = fail;
    };
    script.onerror = fail;
    document.head.append(script);
    worker = {}; // only once
  }
  function fail() { // the game goes on without it
    ready = false;
    broken = true;
    waiting = [];
    document.dispatchEvent(new Event('narrator'));
  }
  // Not far ahead, because most are not heard to the end. But the next one is there already when a text is
  // done, as the page may be busy just then.
  function next() {
    if (!ready || making.length > 1 || !waiting.length) return;
    if (!sound) sound = window.AUDIO = window.AUDIO || new AudioContext(); // see openAudio() in web/page.js
    if (sound.state === 'suspended') sound.resume();
    clearTimeout(later);
    const ahead = until / sound.sampleRate - sound.currentTime;
    if (ahead > 5) { later = setTimeout(next, 1000 * (ahead - 5)); return; }
    making.push(++number);
    worker.postMessage({ id: number, text: waiting.shift(), rate: sound.sampleRate });
    next();
  }
  // The parts of a text have to follow each other to the sample, or there is a click.
  function play(samples) {
    if (!samples.length) return;
    const rate = sound.sampleRate, buffer = sound.createBuffer(1, samples.length, rate), source = sound.createBufferSource();
    buffer.getChannelData(0).set(samples);
    source.buffer = buffer;
    source.connect(sound.destination);
    if (until < sound.currentTime * rate) until = Math.ceil((sound.currentTime + .05) * rate);
    source.start(until / rate);
    until += samples.length;
    playing.push(source);
    source.onended = () => { playing = playing.filter((one) => one !== source); };
  }
  function cancel() {
    waiting = [];
    if (making.length) worker.postMessage(null);
    making = [];
    for (const source of playing) { source.onended = null; source.stop(); }
    playing = [];
    until = 0;
  }
  // Flite only knows the letters of English.
  const plain = (text) => text.replace(/[‘’]/g, "'").replace(/[“”«»]/g, '"').replace(/\s*[–—]\s*/g, ', ').replace(/…/g, '...')
    .normalize('NFD').replace(/[^\x20-\x7e]+/g, (other) => (/^[\u0300-\u036f]+$/.test(other) ? '' : ' '));
  function speak(text) {
    if (broken) return;
    start();
    // Sentence by sentence, so that the first is heard soon.
    waiting.push(...plain(text).replace(/([.!?:;]["')]*) +(?=[^a-z])/g, '$1\n').split('\n').filter((part) => /[a-z0-9]/i.test(part)));
    next();
  }

  return { start, speak, cancel, works: () => !broken };
})();
