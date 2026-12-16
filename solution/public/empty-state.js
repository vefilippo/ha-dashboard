// "Not set up yet" block shared by the pages of an empty install: the waiting opossum, a title and
// one line (texts from the active language, set by the page). One mascot per screen: Casa already
// shows the opossum in its house, so its block has no art.
export const emptyHtml = ({ art = true } = {}) => '<div class="empty-state" hidden>' +
  (art ? '<img class="es-art" src="img/mascot-waiting-on-dark.svg" alt="" aria-hidden="true">' : '') +
  '<h2 class="disp es-title"></h2><p class="es-line"></p></div>';

export function showEmpty(box, model) {
  box.hidden = !model;
  if (!model) return;
  const title = box.querySelector('.es-title');
  const line = box.querySelector('.es-line');
  if (title.textContent !== model.title) title.textContent = model.title;
  if (line.textContent !== model.line) line.textContent = model.line;
}
