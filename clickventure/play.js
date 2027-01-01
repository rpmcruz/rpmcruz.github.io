// The game page, made from web/page.html: gets the game after the # of the address and starts it. See openGame() in store.js.
'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const slug = decodeURIComponent(location.hash.slice(1)), listed = gamesList().find((game) => game.slug === slug);
  const title = listed ? listed.title : 'Clickventure', bar = $('bar').querySelector('h1');
  document.title = bar.textContent = title;

  const games = document.createElement('a');
  Object.assign(games, { id: 'games', href: 'index.html', textContent: '‹', title: 'All games. Yours is saved after every move' });
  games.setAttribute('aria-label', 'All games');
  $('bar').prepend(games);

  const loading = document.createElement('section');
  loading.id = 'loading';
  loading.innerHTML = '<h2></h2><p role="status"></p><progress max="1"></progress><button type="button" hidden>Try again</button><a href="index.html">All games</a>';
  loading.querySelector('h2').textContent = title;
  const again = loading.querySelector('button'), share = loading.querySelector('progress');
  document.body.append(loading);
  const say = (text, part) => {
    loading.querySelector('p').textContent = text;
    share.hidden = part === undefined;
    if (part !== undefined) share.value = part;
  };

  async function start() {
    again.hidden = true;
    say('Opening the game…', 0);
    try {
      await openGame(slug, say, () => whenPlaying(() => loading.remove()));
    } catch (error) {
      say(`${error.message}. ${navigator.onLine ? '' : 'You are not connected to the internet.'}`.trim());
      again.hidden = false;
      again.focus();
    }
  }
  again.addEventListener('click', start);
  addEventListener('hashchange', () => location.reload());
  start();
})();
