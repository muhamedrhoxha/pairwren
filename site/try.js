// The example account on the home page. Nothing is saved or sent.
const sums = { Emma: 640, Liam: 480 };
const euros = (n) => `€${n.toLocaleString('en-US')}`;
for (const tile of document.querySelectorAll('[data-name]')) {
  const name = tile.dataset.name;
  const out = tile.querySelector('[data-add="-20"]');
  tile.addEventListener('click', (e) => {
    const add = Number(e.target.closest('button')?.dataset.add);
    if (!add || sums[name] + add < 0) return;
    sums[name] += add;
    out.disabled = sums[name] < 20;
    tile.querySelector('.sum').textContent = euros(sums[name]);
    document.getElementById('total').textContent = euros(sums.Emma + sums.Liam);
    document.getElementById('last').textContent = `${name} ${add > 0 ? 'put in' : 'took out'} €20. Both phones show it.`;
  });
}
