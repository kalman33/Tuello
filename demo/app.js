// Tuello Playground — a fake shop whose only purpose is to demo the Tuello extension.
// Every network call targets the public dummyjson.com API so Tuello can intercept/mock it.

const API = 'https://dummyjson.com';
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const $ = (id) => document.getElementById(id);

const state = { products: [], cart: new Map() };

/* ---------- Analytics tag (for Tuello "Track" on HTTP requests) ---------- */
function track(event, data = {}) {
  const params = new URLSearchParams({ event, page: location.pathname, ...data });
  fetch(`${API}/http/200/analytics?${params}`, { keepalive: true }).catch(() => {});
}

/* ---------- Products: fetch() ---------- */
async function loadProducts() {
  const status = $('products-status');
  status.className = 'status';
  status.textContent = 'Loading products…';
  $('product-grid').replaceChildren();
  try {
    const res = await fetch(`${API}/products?limit=8&select=title,price,thumbnail,rating,stock,category`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.products = Array.isArray(data.products) ? data.products : [];
    status.textContent = state.products.length ? '' : 'No products available right now.';
    renderProducts();
  } catch (err) {
    status.className = 'status error';
    status.textContent = `Couldn't load products (${err.message}). `;
    const retry = document.createElement('button');
    retry.className = 'btn btn-ghost';
    retry.textContent = 'Retry';
    retry.addEventListener('click', loadProducts);
    status.append(retry);
  }
}

function renderProducts() {
  const query = $('product-filter').value.trim().toLowerCase();
  const list = state.products.filter((p) => String(p.title).toLowerCase().includes(query));
  $('product-grid').replaceChildren(...list.map(productCard));
  if (state.products.length && !list.length) {
    $('products-status').textContent = `No product matches “${query}”.`;
  } else if (state.products.length) {
    $('products-status').textContent = '';
  }
}

function productCard(p) {
  const li = document.createElement('li');
  li.className = 'product-card';
  li.dataset.productId = p.id;
  const titleId = `product-${p.id}-title`;
  li.setAttribute('aria-labelledby', titleId);

  const img = document.createElement('img');
  img.src = p.thumbnail;
  img.alt = '';
  img.loading = 'lazy';
  img.width = 300;
  img.height = 300;

  const body = document.createElement('div');
  body.className = 'product-body';

  const h3 = document.createElement('h3');
  h3.id = titleId;
  h3.textContent = p.title;

  const meta = document.createElement('div');
  meta.className = 'product-meta';
  const rating = document.createElement('span');
  rating.textContent = `★ ${Number(p.rating ?? 0).toFixed(1)}`;
  const stock = document.createElement('span');
  stock.textContent = p.stock > 10 ? 'In stock' : `Only ${p.stock} left`;
  if (p.stock <= 10) stock.className = 'stock-low';
  meta.append(rating, stock);

  const price = document.createElement('p');
  price.className = 'price';
  price.style.margin = '0';
  price.textContent = money.format(p.price);

  const btn = document.createElement('button');
  btn.className = 'btn btn-primary';
  btn.type = 'button';
  btn.textContent = 'Add to cart';
  btn.setAttribute('aria-describedby', titleId);
  btn.dataset.track = 'add-to-cart';
  btn.disabled = p.stock <= 0;
  btn.addEventListener('click', () => addToCart(p));

  body.append(h3, meta, price, btn);
  li.append(img, body);
  return li;
}

/* ---------- Team: XMLHttpRequest ---------- */
function loadTeam() {
  const xhr = new XMLHttpRequest();
  xhr.open('GET', `${API}/users?limit=4&select=firstName,lastName,image,company`);
  xhr.responseType = 'json';
  xhr.onload = () => {
    if (xhr.status !== 200 || !xhr.response) return teamError(`HTTP ${xhr.status}`);
    const users = xhr.response.users ?? [];
    $('team-status').textContent = users.length ? '' : 'No team members to show.';
    $('team-grid').replaceChildren(...users.map(member));
  };
  xhr.onerror = () => teamError('network error');
  xhr.send();
}

function teamError(reason) {
  const status = $('team-status');
  status.className = 'status error';
  status.textContent = `Couldn't load the team (${reason}).`;
}

function member(u) {
  const li = document.createElement('li');
  li.className = 'member';
  const img = document.createElement('img');
  img.src = u.image;
  img.alt = '';
  img.width = 48;
  img.height = 48;
  const div = document.createElement('div');
  const name = document.createElement('strong');
  name.textContent = `${u.firstName} ${u.lastName}`;
  const role = document.createElement('small');
  role.textContent = u.company?.title ?? '';
  div.append(name, role);
  li.append(img, div);
  return li;
}

/* ---------- Cart ---------- */
function addToCart(p) {
  const line = state.cart.get(p.id) ?? { product: p, quantity: 0 };
  line.quantity += 1;
  state.cart.set(p.id, line);
  track('add_to_cart', { product: p.id });
  renderCart();
}

function renderCart() {
  const lines = [...state.cart.values()];
  const count = lines.reduce((n, l) => n + l.quantity, 0);
  const total = lines.reduce((n, l) => n + l.quantity * l.product.price, 0);
  $('cart-count').textContent = count;
  $('cart-empty').hidden = count > 0;
  $('cart-total-row').hidden = count === 0;
  $('cart-total').textContent = money.format(total);
  $('cart-list').replaceChildren(
    ...lines.map((l) => {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = `${l.quantity} × ${l.product.title}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${l.product.title}`);
      remove.addEventListener('click', () => {
        state.cart.delete(l.product.id);
        renderCart();
      });
      li.append(label, remove);
      return li;
    })
  );
}

/* ---------- Checkout: POST with a JSON body (for body-based mocks) ---------- */
const form = $('checkout-form');
const message = $('form-message');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  message.className = 'form-message';
  message.textContent = '';

  if (!state.cart.size) {
    message.className = 'form-message error';
    message.textContent = 'Your cart is empty — add a product first.';
    return;
  }
  if (!form.checkValidity()) {
    form.querySelectorAll('input, select').forEach((el) => syncAria(el));
    form.querySelector(':invalid')?.focus();
    return;
  }

  const button = $('place-order');
  button.disabled = true;
  button.textContent = 'Placing order…';
  try {
    const res = await fetch(`${API}/carts/add`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: 1,
        shipping: form.shipping.value,
        products: [...state.cart.values()].map((l) => ({ id: l.product.id, quantity: l.quantity }))
      })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const order = await res.json();
    track('purchase', { total: order.total ?? '' });
    $('order-dialog-body').textContent = `Thanks ${form.name.value}! Order #${order.id ?? '—'} — ${order.totalQuantity ?? 0} item(s), total ${money.format(order.discountedTotal ?? order.total ?? 0)}.`;
    $('order-dialog').showModal();
    state.cart.clear();
    renderCart();
    form.reset();
  } catch (err) {
    message.className = 'form-message error';
    message.textContent = `The order failed (${err.message}). Please try again.`;
  } finally {
    button.disabled = false;
    button.textContent = 'Place order';
  }
});

/* ---------- Keep aria-invalid in sync with :user-invalid ---------- */
function syncAria(el) {
  if (!el.matches?.('input, select')) return;
  const invalid = el.matches(':user-invalid') || (el.matches(':invalid') && el.dataset.submitted === '1');
  el.setAttribute('aria-invalid', String(invalid));
  const errorId = el.dataset.error;
  if (!errorId) return;
  const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter((id) => id && id !== errorId);
  if (invalid) ids.push(errorId);
  if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
  else el.removeAttribute('aria-describedby');
}
form.querySelectorAll('input, select').forEach((el) => syncAria(el));
form.addEventListener('blur', (e) => syncAria(e.target), true);
form.addEventListener('input', (e) => syncAria(e.target));
form.addEventListener(
  'invalid',
  (e) => {
    e.target.dataset.submitted = '1';
    syncAria(e.target);
  },
  true
);
form.addEventListener('reset', () =>
  setTimeout(() =>
    form.querySelectorAll('input, select').forEach((el) => {
      delete el.dataset.submitted;
      syncAria(el);
    })
  )
);

/* ---------- Release v2 switch (visual regression demo) ---------- */
const releaseToggle = $('release-toggle');
function applyRelease(v2) {
  if (v2) document.documentElement.dataset.release = '2';
  else delete document.documentElement.dataset.release;
  $('hero-promo').innerHTML = `Free shipping on orders over <strong>${v2 ? '$75' : '$50'}</strong>.`;
  $('shop-now').textContent = v2 ? 'Shop the collection' : 'Shop now';
}
releaseToggle.checked = document.documentElement.dataset.release === '2';
applyRelease(releaseToggle.checked);
releaseToggle.addEventListener('change', () => {
  try {
    if (releaseToggle.checked) localStorage.setItem('playground-release', '2');
    else localStorage.removeItem('playground-release');
  } catch {}
  applyRelease(releaseToggle.checked);
});

/* ---------- Init ---------- */
$('product-filter').addEventListener('input', renderProducts);
$('shop-now').addEventListener('click', () => track('hero_cta'));
track('page_view');
loadProducts();
loadTeam();
renderCart();
