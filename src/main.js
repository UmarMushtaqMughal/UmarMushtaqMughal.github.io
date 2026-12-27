import portraitUrl from './assets/portrait.webp';
import reliefUrl from './assets/portrait-relief.json?url';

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

/** Fetches a file while the code that needs it is still on its way. */
function preload(href, as) {
  const link = document.createElement('link');
  Object.assign(link, { rel: 'preload', as, crossOrigin: 'anonymous', href });
  document.head.append(link);
}

nameVersionLink();

if (root.classList.contains('film')) {
  preload(portraitUrl, 'image');
  preload(reliefUrl, 'fetch');
  import('./film.js')
    .then(({ startFilm }) => startFilm({ onFailure: showText }))
    .catch((error) => {
      console.error(error);
      showText();
    });
}
