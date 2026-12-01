/* ── Nearby: the local shop ──────────────────────────────────────
   Vanilla JS, no build step. All data lives in localStorage.

   • Anyone can sign in (name + initial).
   • The shopkeeper has a secret name (ADMIN_ALIASES below): they list
     items, remove any listing, and show up as "The Shop" so nobody
     knows who they are. Shoppers browse, cart, check out and text them.
   • Product photos are auto-scanned from Wikimedia Commons.      */

(function () {
  'use strict';

  /* ── storage ─────────────────────────────────────────────── */

  const K = {
    users: 'nearby.users',
    products: 'nearby.products',
    messages: 'nearby.messages',
    cart: 'nearby.cart',
    orders: 'nearby.orders',
    session: 'nearby.session',
    seeded: 'nearby.seeded',
    seedVersion: 'nearby.seedVersion',
  };

  const SEED_VERSION = '3';
  // The shopkeeper. CHRISTYJOANASILLYGOONBAPAGE is the real admin name;
  // "Alfie's Shop" is an accepted alias that lands on the same account.
  const ADMIN_NAME = 'CHRISTYJOANASILLYGOONBAPAGE';
  const ADMIN_ALIASES = [ADMIN_NAME, "Alfie's Shop"];

  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

  const state = {
    users: [],
    products: [],
    messages: [],
    cart: [],
    orders: [],
    sessionId: null,
    query: '',
    chatWith: null,
  };

  let snapshot = '';

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.warn('Could not save to localStorage:', e);
    }
  }

  function makeSnapshot() {
    return [K.users, K.products, K.messages, K.cart, K.orders, K.session]
      .map((k) => localStorage.getItem(k) || '')
      .join('\u0000');
  }

  function saveAll(fromRemote) {
    write(K.users, state.users);
    write(K.products, state.products);
    write(K.messages, state.messages);
    write(K.cart, state.cart);
    write(K.orders, state.orders);
    write(K.session, state.sessionId);
    snapshot = makeSnapshot();
    // local edits get shared with the other devices (no-op without config)
    if (!fromRemote) schedulePush();
  }

  function loadAll() {
    state.users = read(K.users, []);
    state.products = read(K.products, []);
    state.messages = read(K.messages, []);
    state.cart = read(K.cart, []);
    state.orders = read(K.orders, []);
    state.sessionId = read(K.session, null);
    snapshot = makeSnapshot();
  }

  /* ── helpers ──────────────────────────────────────────────── */

  const uid = (p) => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  const norm = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();

  const adminKey = (s) => s.replace(/[^a-z0-9]/gi, '').toLowerCase();

  function isAdminName(text) {
    return ADMIN_ALIASES.some((n) => adminKey(n) === adminKey(text));
  }

  const capWord = (w) =>
    /^[a-z]/.test(w) && w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w;

  function isAdminUser(user) {
    return !!user && user.isAdmin === true;
  }

  function displayName(user) {
    if (!user) return 'Unknown';
    // the shopkeeper's real name is never shown anywhere
    if (isAdminUser(user)) return 'The Shop';
    return user.firstName + (user.initials ? ' ' + user.initials + '.' : '');
  }

  function initialsOf(user) {
    if (isAdminUser(user)) return 'TS'; // "The Shop" — the real name stays hidden
    return (user.firstName[0] + (user.initials ? user.initials[0] : '')).toUpperCase();
  }

  function userById(id) {
    return state.users.find((u) => u.id === id) || null;
  }

  function productById(id) {
    return state.products.find((p) => p.id === id) || null;
  }

  function timeAgo(ts) {
    const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (s < 45) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  }

  function clockTime(ts) {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function threadKey(a, b) {
    return [a, b].sort().join('|');
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // deterministic two-letter tile + hue, used when no photo exists
  function tileText(name) {
    const words = name.trim().split(/\s+/).filter(Boolean);
    if (words.length > 1) return (words[0][0] + words[1][0]).toUpperCase();
    return name.slice(0, 2).toUpperCase();
  }

  function tileStyle(name) {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
    return (
      'background:linear-gradient(135deg,hsl(' + h + ' 72% 88%),hsl(' +
      ((h + 34) % 360) + ' 72% 78%));color:hsl(' + h + ' 45% 32%)'
    );
  }

  /* ── image auto-scan (Wikimedia) ───────────────────────────── */

  const STOPWORDS = new Set(['the', 'and', 'with', 'for', 'set', 'night', 'a', 'an', 'of', 'to', 'in', 'on']);

  function keyWords(text) {
    const words = (text.toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter((w) => !STOPWORDS.has(w));
    return words;
  }

  // How well a title fits the product: every word we match counts, and
  // later words weigh more because "coffee TABLE" beats "oak PLYWOOD".
  function scoreTitle(title, words) {
    const t = title.toLowerCase();
    let score = 0;
    words.forEach((w, i) => {
      const forms = w.charAt(w.length - 1) === 's' ? [w, w.slice(0, -1)] : [w, w + 's'];
      if (forms.some((f) => t.includes(f))) score += 1 + (i + 1) * 0.1;
    });
    return score;
  }

  function pickBest(items, words) {
    let best = null;
    let bestScore = 0;
    items.forEach((it) => {
      const s = scoreTitle(it.title || '', words);
      if (s > bestScore) {
        bestScore = s;
        best = it;
      }
    });
    return bestScore >= 1 ? best : null; // unrelated results are ignored
  }

  async function scanForImage(name) {
    const words = keyWords(name);

    // 1) Wikimedia Commons file search — best for product-style photos
    try {
      const url =
        'https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*' +
        '&generator=search&gsrnamespace=6&gsrlimit=8&gsrsearch=' +
        encodeURIComponent('filetype:bitmap ' + name) +
        '&prop=imageinfo&iiprop=url&iiurlwidth=800';
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        const list = data.query && data.query.pages ? Object.values(data.query.pages) : [];
        const chosen = pickBest(list, words);
        const info = chosen && chosen.imageinfo && chosen.imageinfo[0];
        if (info && (info.thumburl || info.url)) return info.thumburl || info.url;
      }
    } catch (e) {
      /* offline or blocked — fall through */
    }

    // 2) English Wikipedia lead image — only if the page really is about it
    try {
      const url =
        'https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*' +
        '&generator=search&gsrnamespace=0&gsrlimit=5&gsrsearch=' +
        encodeURIComponent(name) +
        '&prop=pageimages&piprop=thumbnail&pithumbsize=800';
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        const list = data.query && data.query.pages ? Object.values(data.query.pages) : [];
        const page = pickBest(list, words);
        if (page && page.thumbnail && page.thumbnail.source) return page.thumbnail.source;
      }
    } catch (e) {
      /* fall through to tile */
    }
    return null;
  }

  function startImageScan(productId) {
    const p = productById(productId);
    if (!p) return;
    p.imageStatus = 'scanning';
    renderFeed();

    scanForImage(p.name).then((url) => {
      const live = productById(productId);
      if (!live) return;
      live.imageUrl = url || '';
      live.imageStatus = url ? 'ok' : 'none';
      saveAll();
      renderFeed();
      updateCartBadge();
    });
  }

  /* ── demo seed ────────────────────────────────────────────── */

  const DEMO_SHELF = [
    {
      name: 'Nike trainers',
      price: 79.99,
      description: 'Barely worn, UK size 9. Classic silhouette, original box included.',
    },
    {
      name: 'Vintage road bike',
      price: 180,
      description: 'Steel frame from the 80s. Serviced last month — new tyres, new bar tape.',
    },
    {
      name: 'Mechanical keyboard',
      price: 65,
      description: 'Hot-swappable switches, USB-C, quiet tactile keys. Spare keycaps included.',
    },
    {
      name: 'Oak coffee table',
      price: 50,
      description: 'Solid oak and solid build. A few scuffs on the legs — priced accordingly.',
    },
    {
      name: 'Wool winter jacket',
      price: 48,
      description: 'Size medium, warm wool blend, double breasted. Worn half a dozen times.',
    },
    {
      name: 'Retro desk lamp',
      price: 34.5,
      description: 'Brass base, cable freshly rewired, warm bulb fitted. Works perfectly.',
    },
    {
      name: 'Hand-thrown mug',
      price: 12,
      description: 'Handmade stoneware, dishwasher safe. Holds a properly big brew.',
    },
    {
      name: 'Board game night set',
      price: 22,
      description: 'Two family favourites plus a deck of cards. Complete, nothing missing.',
    },
  ];

  function seedIfNeeded() {
    // v2 changed the model (shopkeeper-only selling) — start fresh
    if (localStorage.getItem(K.seedVersion) === SEED_VERSION) return;
    Object.values(K).forEach((k) => localStorage.removeItem(k));

    const now = Date.now();
    const mins = (m) => now - m * 60000;

    const shopkeeper = {
      id: 'u_admin',
      firstName: ADMIN_NAME,
      initials: 'C',
      isAdmin: true,
      createdAt: mins(600),
    };

    const products = DEMO_SHELF.map((p, i) => ({
      id: 'p_' + i,
      name: p.name,
      price: p.price,
      description: p.description,
      sellerId: shopkeeper.id,
      createdAt: now - i * 550000,
      imageUrl: '',
      imageStatus: 'pending',
    }));

    write(K.users, [shopkeeper]);
    write(K.products, products);
    write(K.messages, []);
    write(K.cart, []);
    write(K.orders, []);
    write(K.session, null);
    localStorage.setItem(K.seeded, '1');
    localStorage.setItem(K.seedVersion, SEED_VERSION);
  }

  /* ── login: anyone, but Alfie's Shop is the shopkeeper ─────── */

  const loginScreen = document.getElementById('login-screen');
  const appScreen = document.getElementById('app-screen');
  const loginForm = document.getElementById('login-form');
  const nameInput = document.getElementById('name-input');
  const initialsInput = document.getElementById('initials-input');
  const loginError = document.getElementById('login-error');
  const userChip = document.getElementById('user-chip');

  function showError(msg) {
    loginError.textContent = msg;
    loginError.hidden = !msg;
  }

  function handleLogin(nameRaw, initialRaw) {
    const typed = nameRaw.replace(/\s+/g, ' ').trim();
    const initial = initialRaw.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 3);

    if (typed.length < 2) {
      showError('Type your name so we know who’s shopping.');
      nameInput.focus();
      return;
    }
    if (!initial) {
      showError('Add your initial (e.g. “B”).');
      initialsInput.focus();
      return;
    }

    showError('');

    const isAdmin = isAdminName(typed);
    let user;

    if (isAdmin) {
      // one shopkeeper account, whatever alias or initial they type
      user = state.users.find((u) => isAdminUser(u));
      if (!user) {
        user = { id: uid('u'), firstName: ADMIN_NAME, initials: initial, isAdmin: true, createdAt: Date.now() };
        state.users.push(user);
      }
    } else {
      const firstName = typed.split(' ').map(capWord).join(' ');
      user = state.users.find(
        (u) => !isAdminUser(u) &&
              u.firstName === firstName &&
              (u.initials || '').toUpperCase() === initial
      );
      if (!user) {
        user = { id: uid('u'), firstName, initials: initial, createdAt: Date.now() };
        state.users.push(user);
      }
    }

    login(user);
  }

  function login(user) {
    state.sessionId = user.id;
    saveAll();
    showApp();
    toast('Welcome, ' + displayName(user) + '!');
  }

  function logout() {
    state.sessionId = null;
    state.query = '';
    closeChat();
    closeCart();
    closeThreads();
    saveAll();
    showLogin();
  }

  function showLogin() {
    appScreen.hidden = true;
    loginScreen.hidden = false;
    loginForm.reset();
    showError('');
    nameInput.focus();
  }

  function showApp() {
    const me = userById(state.sessionId);
    if (!me) {
      showLogin();
      return;
    }
    loginScreen.hidden = true;
    appScreen.hidden = false;
    userChip.textContent = displayName(me);
    userChip.title = isAdminUser(me)
      ? 'Signed in as ' + displayName(me) + ' — shopkeeper'
      : 'Signed in as ' + displayName(me);
    searchInput.value = state.query;
    renderComposer();
    renderFeed();
    updateCartBadge();
    updateOrdersCount();
    updateChatsCount();
  }

  loginForm.addEventListener('submit', (e) => {
    e.preventDefault();
    handleLogin(nameInput.value, initialsInput.value);
  });
  nameInput.addEventListener('input', () => showError(''));
  initialsInput.addEventListener('input', () => showError(''));

  document.getElementById('logout-btn').addEventListener('click', logout);

  /* ── listing items (shopkeeper only) ───────────────────────── */

  const composerPanel = document.getElementById('composer-panel');
  const composerTitle = document.getElementById('composer-title');
  const postForm = document.getElementById('post-form');
  const itemNameInput = document.getElementById('item-name');
  const itemPriceInput = document.getElementById('item-price');
  const itemDescInput = document.getElementById('item-desc');
  const itemImageInput = document.getElementById('item-image');
  const buyerNote = document.getElementById('buyer-note');

  function renderComposer() {
    const admin = isAdminUser(userById(state.sessionId));
    postForm.hidden = !admin;
    buyerNote.hidden = admin;
    composerTitle.textContent = admin ? 'List an item' : 'About this shop';
  }

  postForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const me = userById(state.sessionId);
    if (!isAdminUser(me)) return; // only the shopkeeper sells

    const name = itemNameInput.value.replace(/\s+/g, ' ').trim();
    const price = parseFloat(itemPriceInput.value);
    const description = itemDescInput.value.replace(/\s+/g, ' ').trim();
    const givenUrl = itemImageInput.value.trim();

    if (name.length < 2) {
      toast('Give the item a name first.');
      itemNameInput.focus();
      return;
    }
    if (!isFinite(price) || price < 0) {
      toast('Enter a valid price.');
      itemPriceInput.focus();
      return;
    }

    const hasImage = /^https?:\/\//i.test(givenUrl);
    const product = {
      id: uid('p'),
      name: name.charAt(0).toUpperCase() + name.slice(1),
      price: Math.round(price * 100) / 100,
      description,
      sellerId: me.id,
      createdAt: Date.now(),
      imageUrl: hasImage ? givenUrl : '',
      imageStatus: hasImage ? 'ok' : 'pending',
    };

    state.products.push(product);
    saveAll();
    postForm.reset();
    if (state.query) {
      state.query = '';
      searchInput.value = '';
      updateClearBtn();
    }
    renderFeed();
    toast('On the shelf. ' + (hasImage ? '' : 'Scanning for a photo…'));
    itemNameInput.focus();

    if (!hasImage) startImageScan(product.id);
  });

  /* ── instant search ───────────────────────────────────────── */

  const searchInput = document.getElementById('search-input');
  const searchClear = document.getElementById('search-clear');
  const resultsMeta = document.getElementById('results-meta');
  const feed = document.getElementById('feed');
  const emptyState = document.getElementById('empty-state');
  const emptyTitle = document.getElementById('empty-title');

  function updateClearBtn() {
    searchClear.hidden = !state.query;
  }

  searchInput.addEventListener('input', () => {
    state.query = searchInput.value;
    updateClearBtn();
    renderFeed();
  });

  searchClear.addEventListener('click', () => {
    state.query = '';
    searchInput.value = '';
    updateClearBtn();
    renderFeed();
    searchInput.focus();
  });

  /* ── shelf rendering ───────────────────────────────────────── */

  function visibleProducts() {
    const q = norm(state.query);
    const list = state.products
      .filter((p) => !p.deleted)
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt);
    if (!q) return list;
    return list.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q)
    );
  }

  function cartLine(productId) {
    return state.cart.find((c) => c.productId === productId) || null;
  }

  function cardImage(p) {
    const box = el('div', 'card-img');

    if (p.imageUrl) {
      const img = document.createElement('img');
      img.src = p.imageUrl;
      img.alt = p.name;
      img.loading = 'lazy';
      img.addEventListener('error', () => {
        const live = productById(p.id);
        if (!live) return;
        live.imageUrl = '';
        live.imageStatus = 'none';
        saveAll();
        renderFeed();
      });
      box.appendChild(img);
      return box;
    }

    const scanning = p.imageStatus === 'scanning' || p.imageStatus === 'pending';
    const tile = el('div', 'ph' + (scanning ? ' shimmer' : ''), tileText(p.name));
    tile.setAttribute('style', tileStyle(p.name));
    box.appendChild(tile);
    return box;
  }

  function productCard(p) {
    const seller = userById(p.sellerId);
    const me = userById(state.sessionId);
    const mine = p.sellerId === state.sessionId;
    const admin = isAdminUser(me);
    const card = el('article', 'card');

    card.appendChild(cardImage(p));

    const head = el('div', 'card-head');
    head.appendChild(el('h3', 'card-name', p.name));
    head.appendChild(el('span', 'price', money.format(p.price)));
    card.appendChild(head);

    if (p.description) {
      const desc = el('p', 'card-desc', p.description);
      desc.title = p.description; // hover for the full text
      card.appendChild(desc);
    }

    const sellerName = seller ? displayName(seller) : 'Unknown seller';
    card.appendChild(
      el('p', 'card-meta', (mine ? 'You' : sellerName) + ' · ' + timeAgo(p.createdAt))
    );

    const actions = el('div', 'card-actions');

    if (mine) {
      actions.appendChild(el('span', 'own-tag', 'Your listing · unlimited stock'));
    } else {
      // shoppers (and the shopkeeper browsing someone else's item)
      const inCart = !!cartLine(p.id);
      const addBtn = el('button', 'btn btn-primary', inCart ? 'In Cart ✓' : 'Add to Cart');
      addBtn.type = 'button';
      addBtn.addEventListener('click', () => {
        if (cartLine(p.id)) openCart();
        else addToCart(p);
      });
      actions.appendChild(addBtn);
    }

    const row = el('div', 'card-row');

    if (mine) {
      const chatBtn = el('button', 'btn btn-ghost', admin ? 'Chats' : 'Open Chat');
      chatBtn.type = 'button';
      chatBtn.addEventListener('click', () => (admin ? openThreads() : openChat(mostRecentPeer())));
      row.appendChild(chatBtn);
    } else {
      const msgBtn = el('button', 'btn btn-ghost', 'Message Seller');
      msgBtn.type = 'button';
      msgBtn.addEventListener('click', () => openChat(p.sellerId));
      row.appendChild(msgBtn);
    }

    // the shopkeeper can take down ANY listing (their own included)
    if (admin || mine) {
      const delBtn = el('button', 'btn btn-ghost', 'Remove');
      delBtn.type = 'button';
      delBtn.addEventListener('click', () => {
        // leave a tombstone so the removal reaches every other device
        const live = productById(p.id);
        if (live) live.deleted = true;
        state.cart = state.cart.filter((c) => c.productId !== p.id);
        saveAll();
        renderFeed();
        updateCartBadge();
        toast('Taken off the shelf.');
      });
      row.appendChild(delBtn);
    }

    actions.appendChild(row);

    if (admin && p.imageStatus !== 'ok') {
      const scanBtn = el(
        'button',
        'btn btn-ghost btn-sm',
        p.imageStatus === 'scanning' ? 'Scanning photo…' : 'Scan photo'
      );
      scanBtn.type = 'button';
      scanBtn.disabled = p.imageStatus === 'scanning';
      scanBtn.addEventListener('click', () => startImageScan(p.id));
      actions.appendChild(scanBtn);
    }

    card.appendChild(actions);
    return card;
  }

  function renderFeed() {
    const list = visibleProducts();
    const q = state.query.trim();

    resultsMeta.textContent =
      list.length + (list.length === 1 ? ' item' : ' items') + (q ? ' matching “' + q + '”' : ' on the shelf');

    feed.innerHTML = '';
    list.forEach((p) => feed.appendChild(productCard(p)));

    const isEmpty = list.length === 0;
    emptyState.hidden = !isEmpty;
    if (isEmpty) {
      emptyTitle.textContent = q ? 'No items match “' + q + '”.' : 'The shelf is empty.';
    }
  }

  /* ── cart (unlimited stock — grab as much as you like) ─────── */

  const cartBtn = document.getElementById('cart-btn');
  const cartCount = document.getElementById('cart-count');
  const cartBackdrop = document.getElementById('cart-backdrop');
  const cartClose = document.getElementById('cart-close');
  const cartSub = document.getElementById('cart-sub');
  const cartItems = document.getElementById('cart-items');
  const cartTotal = document.getElementById('cart-total');
  const checkoutBtn = document.getElementById('checkout-btn');
  const ordersCount = document.getElementById('orders-count');

  function cartQty() {
    return state.cart.reduce((n, c) => {
      const p = productById(c.productId);
      return p && !p.deleted ? n + c.qty : n;
    }, 0);
  }

  function cartValue() {
    return state.cart.reduce((sum, c) => {
      const p = productById(c.productId);
      return p && !p.deleted ? sum + p.price * c.qty : sum;
    }, 0);
  }

  function updateCartBadge() {
    const n = cartQty();
    cartCount.hidden = n === 0;
    cartCount.textContent = n;
    cartBtn.title = n ? n + ' item(s) in your cart' : 'Your cart is empty';
  }

  function shopMode() {
    if (!remoteOk()) return 'data stays in this browser';
    return remote.failed ? 'offline — changes stay on this device' : 'live · same shop on every device';
  }

  function updateOrdersCount() {
    const n = state.orders.length;
    ordersCount.textContent =
      (n ? n + (n === 1 ? ' order placed · ' : ' orders placed · ') : '') + shopMode();
  }

  function addToCart(p) {
    const line = cartLine(p.id);
    if (line) line.qty += 1;
    else state.cart.push({ productId: p.id, qty: 1 });
    saveAll();
    updateCartBadge();
    renderFeed();
    toast('“' + p.name + '” added to cart.');
  }

  function setQty(productId, qty) {
    const line = cartLine(productId);
    if (!line) return;
    if (qty <= 0) state.cart = state.cart.filter((c) => c.productId !== productId);
    else line.qty = qty;
    saveAll();
    updateCartBadge();
    renderCart();
    renderFeed();
  }

  function openCart() {
    renderCart();
    cartBackdrop.hidden = false;
  }

  function closeCart() {
    cartBackdrop.hidden = true;
  }

  function renderCart() {
    cartItems.innerHTML = '';

    if (state.cart.length === 0) {
      cartItems.appendChild(el('div', 'cart-empty', 'Your cart is empty.'));
      cartSub.textContent = 'Nothing in here yet';
      cartTotal.textContent = money.format(0);
      checkoutBtn.disabled = true;
      return;
    }

    checkoutBtn.disabled = false;
    const n = cartQty();
    cartSub.textContent = n + (n === 1 ? ' item' : ' items') + ' · unlimited stock';

    state.cart.forEach((line) => {
      const p = productById(line.productId);
      if (!p || p.deleted) return;
      const seller = userById(p.sellerId);

      const row = el('div', 'cart-row');

      if (p.imageUrl) {
        const thumb = document.createElement('img');
        thumb.className = 'thumb';
        thumb.src = p.imageUrl;
        thumb.alt = '';
        thumb.addEventListener('error', () => thumb.replaceWith(tileSpan(p)));
        row.appendChild(thumb);
      } else {
        row.appendChild(tileSpan(p));
      }

      const info = el('div', 'info');
      info.appendChild(el('span', 'item-name', p.name));
      info.appendChild(
        el('span', 'item-sub', money.format(p.price) + ' each · ' + (seller ? displayName(seller) : 'seller'))
      );
      row.appendChild(info);

      const qty = el('div', 'qty');
      const minus = el('button', null, '−');
      minus.type = 'button';
      minus.setAttribute('aria-label', 'Decrease quantity of ' + p.name);
      minus.addEventListener('click', () => setQty(p.id, line.qty - 1));
      const plus = el('button', null, '+');
      plus.type = 'button';
      plus.setAttribute('aria-label', 'Increase quantity of ' + p.name);
      plus.addEventListener('click', () => setQty(p.id, line.qty + 1));
      qty.appendChild(minus);
      qty.appendChild(el('span', null, String(line.qty)));
      qty.appendChild(plus);
      row.appendChild(qty);

      row.appendChild(el('span', 'line-total', money.format(p.price * line.qty)));

      const remove = el('button', 'remove-btn', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove ' + p.name + ' from cart');
      remove.addEventListener('click', () => setQty(p.id, 0));
      row.appendChild(remove);

      cartItems.appendChild(row);
    });

    cartTotal.textContent = money.format(cartValue());
  }

  function tileSpan(p) {
    const span = el('span', 'thumb tile', tileText(p.name));
    span.setAttribute('style', tileStyle(p.name));
    return span;
  }

  function checkout() {
    if (state.cart.length === 0) return;

    const items = state.cart
      .map((c) => {
        const p = productById(c.productId);
        return p && !p.deleted
          ? { name: p.name, price: p.price, qty: c.qty, sellerId: p.sellerId }
          : null;
      })
      .filter(Boolean);

    const order = {
      id: uid('o'),
      items,
      total: Math.round(cartValue() * 100) / 100,
      buyerId: state.sessionId,
      createdAt: Date.now(),
    };
    state.orders.push(order);

    // drop the order into the chat with each seller so they can arrange
    // a pick-up / delivery date with the buyer
    let firstSeller = null;
    const sellers = [...new Set(items.map((i) => i.sellerId))];
    sellers.forEach((sid) => {
      if (sid === state.sessionId) return; // never message yourself
      const mine = items.filter((i) => i.sellerId === sid);
      const subtotal = mine.reduce((s, i) => s + i.price * i.qty, 0);
      const list = mine.map((i) => (i.qty > 1 ? i.qty + '× ' : '') + i.name).join(', ');
      const code = order.id.slice(-4).toUpperCase();
      state.messages.push({
        id: uid('m'),
        thread: threadKey(state.sessionId, sid),
        senderId: state.sessionId,
        text:
          '🧾 Order #' + code + ': ' + list + ' — ' + money.format(subtotal) +
          '. Could we arrange a date to collect?',
        createdAt: Date.now(),
      });
      if (!firstSeller) firstSeller = sid;
    });

    state.cart = [];
    saveAll();

    updateCartBadge();
    updateOrdersCount();
    updateChatsCount();
    renderCart();
    renderFeed();
    closeCart();
    toast('Order sent — pick a date with the shop.');
    if (firstSeller) openChat(firstSeller);
  }

  cartBtn.addEventListener('click', openCart);
  cartClose.addEventListener('click', closeCart);
  cartBackdrop.addEventListener('mousedown', (e) => {
    if (e.target === cartBackdrop) closeCart();
  });
  checkoutBtn.addEventListener('click', checkout);

  /* ── chats (threads list) ───────────────────────────────────── */

  const threadsBackdrop = document.getElementById('threads-backdrop');
  const threadsClose = document.getElementById('threads-close');
  const threadsSub = document.getElementById('threads-sub');
  const threadsList = document.getElementById('threads-list');
  const chatsBtn = document.getElementById('chats-btn');
  const chatsCount = document.getElementById('chats-count');

  function myThreads() {
    if (!state.sessionId) return [];
    const parts = (k) => k.split('|');
    const map = new Map();

    state.messages.forEach((m) => {
      const ids = parts(m.thread);
      if (!ids.includes(state.sessionId)) return;
      const peerId = ids.find((i) => i !== state.sessionId);
      if (!peerId) return;
      const cur = map.get(peerId);
      if (!cur || m.createdAt > cur.last.createdAt) {
        map.set(peerId, { peerId, last: m, count: (cur ? cur.count : 0) + 1 });
      } else {
        cur.count += 1;
      }
    });

    return [...map.values()].sort((a, b) => b.last.createdAt - a.last.createdAt);
  }

  function updateChatsCount() {
    const n = myThreads().length;
    chatsCount.hidden = n === 0;
    chatsCount.textContent = n;
    chatsBtn.title = n ? n + ' conversation(s)' : 'No conversations yet';
  }

  function openThreads() {
    renderThreads();
    threadsBackdrop.hidden = false;
  }

  function closeThreads() {
    threadsBackdrop.hidden = true;
  }

  function renderThreads() {
    const threads = myThreads();
    threadsSub.textContent = threads.length
      ? threads.length + (threads.length === 1 ? ' conversation' : ' conversations')
      : 'No conversations yet';

    threadsList.innerHTML = '';
    if (threads.length === 0) {
      threadsList.appendChild(
        el('div', 'threads-empty', 'No messages yet — open any item and tap “Message Seller”.')
      );
      return;
    }

    threads.forEach((t) => {
      const peer = userById(t.peerId);
      const row = el('button', 'thread-row');
      row.type = 'button';

      row.appendChild(el('span', 'avatar', peer ? initialsOf(peer) : '?'));

      const info = el('div', 't-info');
      info.appendChild(el('span', 't-name', peer ? displayName(peer) : 'Unknown'));
      info.appendChild(el('span', 't-prev', t.last.text));
      row.appendChild(info);

      row.appendChild(el('span', 't-time', timeAgo(t.last.createdAt)));
      row.addEventListener('click', () => {
        closeThreads();
        openChat(t.peerId);
      });
      threadsList.appendChild(row);
    });
  }

  chatsBtn.addEventListener('click', openThreads);
  threadsClose.addEventListener('click', closeThreads);
  threadsBackdrop.addEventListener('mousedown', (e) => {
    if (e.target === threadsBackdrop) closeThreads();
  });

  function mostRecentPeer() {
    const t = myThreads();
    return t.length ? t[0].peerId : state.sessionId;
  }

  /* ── chat ─────────────────────────────────────────────────── */

  const chatBackdrop = document.getElementById('chat-backdrop');
  const chatClose = document.getElementById('chat-close');
  const chatTitle = document.getElementById('chat-title');
  const chatSub = document.getElementById('chat-sub');
  const chatAvatar = document.getElementById('chat-avatar');
  const chatMessages = document.getElementById('chat-messages');
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');

  function openChat(peerId) {
    const peer = userById(peerId);
    if (!peer) return;

    state.chatWith = peerId;
    chatTitle.textContent = displayName(peer);
    chatSub.textContent = 'Seller · replies appear live';
    chatAvatar.textContent = initialsOf(peer);

    chatBackdrop.hidden = false;
    renderChat();
    chatInput.focus();
  }

  function closeChat() {
    state.chatWith = null;
    chatBackdrop.hidden = true;
    chatMessages.innerHTML = '';
    chatForm.reset();
  }

  function renderChat() {
    if (!state.chatWith) return;
    const key = threadKey(state.sessionId, state.chatWith);
    const msgs = state.messages
      .filter((m) => m.thread === key)
      .sort((a, b) => a.createdAt - b.createdAt);

    chatMessages.innerHTML = '';

    if (msgs.length === 0) {
      chatMessages.appendChild(
        el('div', 'msg system', 'No messages yet — say hi and work out the details.')
      );
      return;
    }

    msgs.forEach((m) => {
      const mine = m.senderId === state.sessionId;
      const sender = userById(m.senderId);
      const row = el('div', 'msg ' + (mine ? 'mine' : 'theirs'));
      if (!mine) row.appendChild(el('span', 'who', sender ? displayName(sender) : 'Unknown'));
      row.appendChild(el('div', 'bubble', m.text));
      row.appendChild(el('span', 'stamp', clockTime(m.createdAt)));
      chatMessages.appendChild(row);
    });

    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text || !state.chatWith) return;

    state.messages.push({
      id: uid('m'),
      thread: threadKey(state.sessionId, state.chatWith),
      senderId: state.sessionId,
      text,
      createdAt: Date.now(),
    });
    saveAll();
    chatInput.value = '';
    renderChat();
    updateChatsCount();
    chatInput.focus();
  });

  chatClose.addEventListener('click', closeChat);
  chatBackdrop.addEventListener('mousedown', (e) => {
    if (e.target === chatBackdrop) closeChat();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!chatBackdrop.hidden) closeChat();
    else if (!threadsBackdrop.hidden) closeThreads();
    else if (!cartBackdrop.hidden) closeCart();
  });

  /* ── toast ─────────────────────────────────────────────────── */

  const toastNode = document.getElementById('toast');
  let toastTimer = null;

  function toast(msg) {
    toastNode.textContent = msg;
    toastNode.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastNode.hidden = true;
    }, 2400);
  }

  /* ── cross-tab / live sync ─────────────────────────────────── */

  const WATCH = [K.users, K.products, K.messages, K.cart, K.orders, K.session];

  function rerenderAll() {
    if (state.sessionId && !userById(state.sessionId)) {
      state.sessionId = null;
      saveAll(true);
      showLogin();
      return;
    }

    if (state.sessionId) {
      userChip.textContent = displayName(userById(state.sessionId));
      renderComposer();
      renderFeed();
      updateCartBadge();
      updateOrdersCount();
      updateChatsCount();
      if (!cartBackdrop.hidden) renderCart();
      if (!threadsBackdrop.hidden) renderThreads();
      if (state.chatWith) {
        if (!userById(state.chatWith)) closeChat();
        else renderChat();
      }
    }
  }

  function syncFromStorage() {
    loadAll();
    rerenderAll();
  }

  window.addEventListener('storage', (e) => {
    if (e.key && WATCH.includes(e.key)) syncFromStorage();
  });

  // Poll as a fallback so edits from other tabs show up even if the
  // storage event does not fire (e.g. when opened via file://).
  setInterval(() => {
    const snap = makeSnapshot();
    if (snap !== snapshot) syncFromStorage();
  }, 900);

  /* ── shared shop: optional sync across devices ────────────────
     Fill in config.js with a free Supabase project and every phone
     sees the same listings, chats and orders. Without it the shop
     quietly lives in this browser only (localStorage).           */

  const cfg = window.NEARBY_CONFIG || {};
  const remote = {
    url: String(cfg.supabaseUrl || '').replace(/\/+$/, ''),
    key: cfg.supabaseAnonKey || '',
    table: /^[a-z0-9_]+$/i.test(cfg.table || '') ? cfg.table : 'shop_state',
    pushing: false,
    dirty: false,
    failed: false,
  };

  function remoteOk() {
    return !!remote.url && !!remote.key;
  }

  function remoteHeaders() {
    return {
      apikey: remote.key,
      Authorization: 'Bearer ' + remote.key,
      'Content-Type': 'application/json',
    };
  }

  // The cart and the session stay on each device; everything else is
  // the shared shop.
  function sharedBlob() {
    return {
      users: state.users,
      products: state.products,
      messages: state.messages,
      orders: state.orders,
    };
  }

  function mergeRemote(data) {
    if (!data || typeof data !== 'object') return false;
    let changed = false;

    (Array.isArray(data.users) ? data.users : []).forEach((u) => {
      if (u && u.id && !userById(u.id)) {
        state.users.push(u);
        changed = true;
      }
    });

    (Array.isArray(data.products) ? data.products : []).forEach((rp) => {
      if (!rp || !rp.id) return;
      const lp = productById(rp.id);
      if (!lp) {
        state.products.push(rp);
        changed = true;
      } else if (rp.deleted && !lp.deleted) {
        lp.deleted = true; // another device took it down
        changed = true;
      }
    });

    const absorb = (incoming, bucket) => {
      (Array.isArray(incoming) ? incoming : []).forEach((x) => {
        if (x && x.id && !bucket.some((y) => y.id === x.id)) {
          bucket.push(x);
          changed = true;
        }
      });
    };
    absorb(data.messages, state.messages);
    absorb(data.orders, state.orders);

    return changed;
  }

  let pushTimer = null;

  function schedulePush() {
    if (!remoteOk()) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(pushRemote, 400);
  }

  async function pushRemote() {
    if (!remoteOk()) return;
    if (remote.pushing) {
      remote.dirty = true;
      return;
    }
    remote.pushing = true;
    try {
      const url = remote.url + '/rest/v1/' + remote.table;
      let res = await fetch(url + '?id=eq.1', {
        method: 'PATCH',
        headers: Object.assign(remoteHeaders(), { Prefer: 'return=representation' }),
        body: JSON.stringify({ data: sharedBlob(), updated_at: new Date().toISOString() }),
      });
      let rows = res.ok ? await res.json() : null;
      if (res.ok && Array.isArray(rows) && rows.length === 0) {
        // no row yet — first device to sync creates it
        res = await fetch(url, {
          method: 'POST',
          headers: remoteHeaders(),
          body: JSON.stringify([
            { id: 1, data: sharedBlob(), updated_at: new Date().toISOString() },
          ]),
        });
      }
      remote.failed = !res.ok;
    } catch (e) {
      remote.failed = true;
    } finally {
      remote.pushing = false;
      updateOrdersCount();
      if (remote.dirty) {
        remote.dirty = false;
        schedulePush();
      }
    }
  }

  async function pullRemote() {
    if (!remoteOk() || remote.pushing) return;
    try {
      const res = await fetch(
        remote.url + '/rest/v1/' + remote.table + '?id=eq.1&select=data',
        { headers: remoteHeaders() }
      );
      if (!res.ok) {
        remote.failed = true;
        updateOrdersCount();
        return;
      }
      const rows = await res.json();
      remote.failed = false;
      const data = rows && rows[0] && rows[0].data;
      if (data && mergeRemote(data)) {
        saveAll(true);
        rerenderAll();
      }
    } catch (e) {
      remote.failed = true;
      updateOrdersCount();
    }
  }

  /* ── reset demo data ──────────────────────────────────────── */

  document.getElementById('reset-btn').addEventListener('click', () => {
    if (!confirm('Reset all listings, accounts, carts and messages?')) return;
    Object.values(K).forEach((k) => localStorage.removeItem(k));
    location.reload();
  });

  /* ── boot ─────────────────────────────────────────────────── */

  seedIfNeeded();
  loadAll();

  // backfill descriptions on shelves created before the field existed
  const DESC_VERSION = '1';
  if (localStorage.getItem('nearby.descVersion') !== DESC_VERSION) {
    let changed = false;
    state.products.forEach((p) => {
      if (p.description) return;
      const demo = DEMO_SHELF.find((d) => d.name === p.name);
      if (demo) {
        p.description = demo.description;
        changed = true;
      }
    });
    localStorage.setItem('nearby.descVersion', DESC_VERSION);
    if (changed) saveAll();
  }

  // re-scan photos when the matching algorithm improves
  const IMAGE_VERSION = '3';
  if (localStorage.getItem('nearby.imageVersion') !== IMAGE_VERSION) {
    state.products.forEach((p) => {
      p.imageUrl = '';
      p.imageStatus = 'pending';
    });
    localStorage.setItem('nearby.imageVersion', IMAGE_VERSION);
  }

  // queue photo scans for anything that never got one
  const toScan = state.products.filter((p) => !p.imageStatus || p.imageStatus === 'pending');
  toScan.forEach((p) => (p.imageStatus = 'pending'));

  if (state.sessionId && userById(state.sessionId)) showApp();
  else {
    state.sessionId = null;
    showLogin();
  }
  updateClearBtn();

  if (toScan.length) {
    saveAll();
    toScan.forEach((p, i) => setTimeout(() => startImageScan(p.id), 350 + i * 400));
  }

  // start sharing with other devices (no-op until config.js is filled in)
  if (remoteOk()) {
    pullRemote().then(() => schedulePush()); // merge first, then offer ours up
    setInterval(pullRemote, 3000);
  }
})();
