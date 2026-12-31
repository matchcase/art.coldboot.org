/* The Controls disclosure closes when the visitor returns to the work, and
   after actions that change what is on screen around it. */
const menu = document.getElementById('controls-menu');
const close = () => { menu.open = false; };

document.addEventListener('pointerdown', event => {
  if (menu.open && !menu.contains(event.target)) close();
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') close();
});
for (const id of ['btn-clean', 'btn-hud', 'btn-reset']) document.getElementById(id)?.addEventListener('click', close);
