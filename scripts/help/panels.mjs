// Small helpers for scenes that show the side panels.

/** Opens a panel of the Modeler by its button in the bar on the left (or right). */
export async function panel(app, name) {
  await app.mode('Modeler');
  if (!(await app.eval(n => [...document.querySelectorAll('button[title]')].some(b => b.title.startsWith(n) && /ctive/.test(b.className)), name))) await app.click(`css:button[title^="${name}"]`);
  await app.sleep(300);
}
