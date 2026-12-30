// The first page: the games. Which there are, and which are in this browser already, is in store.js.
'use strict';

(async () => {
  const list = document.getElementById('games');
  const size = (bytes) => (bytes < 1e6 ? `${Math.round(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
  // How far the player is, from what web/page.js remembers.
  function progress(game) {
    try {
      const { history, progress: share } = JSON.parse(localStorage.getItem(`story2html:${game.id}`));
      return history.length ? `${history.length} ${history.length === 1 ? 'move' : 'moves'}${share === undefined ? '' : `, about ${share}% of the places seen`}` : '';
    } catch { return ''; }
  }
  function element(kind, name, ...inside) {
    const made = document.createElement(kind);
    if (name) made.className = name;
    made.append(...inside);
    return made;
  }

  // Asks again before the progress goes, on the button itself.
  function startAgain(game) {
    const button = element('button', 'again', 'Start again');
    let sure = false;
    button.type = 'button';
    button.addEventListener('click', () => {
      if (sure) { localStorage.removeItem(`story2html:${game.id}`); show(); return; }
      sure = true;
      button.textContent = 'Lose your progress?';
      setTimeout(() => { sure = false; button.textContent = 'Start again'; }, 4000);
    });
    return button;
  }

  function card(game) {
    const link = element('a', '', game.title), picture = new Image(), foot = element('p', 'foot');
    const far = progress(game), state = element('p', 'state', far);
    if (far) state.append('. ', startAgain(game));
    link.href = `play.html#${encodeURIComponent(game.slug)}`;
    Object.assign(picture, { src: pictureOf(game), alt: '', loading: 'lazy' });
    if (keptSlugs().includes(game.slug)) {
      const remove = element('button', '', 'Remove');
      remove.type = 'button';
      remove.addEventListener('click', async () => { await forget(game.slug).catch(() => {}); show(); }); // the progress stays
      foot.append('In this browser. ', remove);
    } else if (PACKS) foot.append(`${size(game.bytes + game.story.bytes)}, the story from ${game.story.from || 'the IF Archive'}`);
    if (game.licence) foot.append(` (${game.licence})`);
    const made = element('article', 'game', picture, element('h2', '', link),
      element('p', '', [game.author && `by ${game.author}`, game.year, game.genre].filter(Boolean).join(' · ')),
      element('p', 'rating', game.rating ? `★ ${game.rating.toFixed(1)} of 5, ${game.votes} ${game.votes === 1 ? 'rating' : 'ratings'}` : ''),
      state, foot);
    made.dataset.slug = game.slug;
    return made;
  }
  const show = () => list.replaceChildren(...gamesList().filter((game) => !game.low).map(card));

  show();
  addEventListener('pageshow', (event) => { if (event.persisted) show(); }); // back from a game
  const before = JSON.stringify(gamesList());
  await newerList().catch(() => {}); // no network: what is in this browser can still be played
  if (JSON.stringify(gamesList()) !== before) show();
})();
