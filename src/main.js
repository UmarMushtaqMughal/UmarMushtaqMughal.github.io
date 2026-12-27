import bustUrl from './assets/bust.json?url';
import bustMapUrl from './assets/bust.webp';
import bustReliefUrl from './assets/bust-relief.webp';

const root = document.documentElement;

/** Leaves the film and shows the same content as a normal page. */
function showText() {
  root.classList.remove('film', 'ready');
  nameVersionLink();
}

function nameVersionLink() {
  const link = document.getElementById('version');
  const filming = root.classList.contains('film');
  link.textContent = filming ? 'Text version' : '3D version';
  link.href = filming ? '?text' : '?film';
  link.hidden = !filming && !root.classList.contains('can-film');
}

/** Fetches a picture while the code that needs it is still on its way. */
function preloadImage(href) {
  const link = document.createElement('link');
  Object.assign(link, { rel: 'preload', as: 'image', crossOrigin: 'anonymous', href });
  document.head.append(link);
}

nameVersionLink();

if (root.classList.contains('film')) {
  // On the built site the page itself has already asked for the model and the pictures.
  const bust = (window.filmModel ?? fetch(bustUrl)).then((response) => response.json());
  [bustMapUrl, bustReliefUrl].forEach(preloadImage);
  import('./film.js')
    .then(({ startFilm }) => startFilm({ bust, onFailure: showText }))
    .catch((error) => {
      console.error(error);
      showText();
    });
}
